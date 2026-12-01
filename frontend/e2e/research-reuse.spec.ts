import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { defaultSpec, type Atom, type Job, type Spec } from "../src/types";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const savedId = new URLSearchParams(location.search).get("saved-job");
    if (savedId) {
      localStorage.setItem("quantum-lab.view", "workbench");
      localStorage.setItem("quantum-lab.job", savedId);
    }
  });
});

async function openSavedJob(page: Page, id: string) {
  await page.goto("/?saved-job=" + encodeURIComponent(id));
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await page
    .getByRole("button", { name: "연구 계산 결과", exact: true })
    .click();
}

async function runRealJob(page: Page, spec: Partial<Spec>): Promise<Job> {
  const response = await page.request.post("/api/jobs", { data: spec });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  let job: Job;
  await expect
    .poll(async () => {
      const jobResponse = await page.request.get("/api/jobs/" + id);
      job = await jobResponse.json();
      return job.status;
    })
    .toBe("succeeded");
  return job!;
}

async function selectedXyz(page: Page) {
  const pending = page.waitForEvent("download");
  await page
    .getByRole("link", { name: "선택한 구조 XYZ", exact: true })
    .click();
  const target = await (await pending).path();
  const [count, comment, ...rows] = (await readFile(target!, "utf8"))
    .trimEnd()
    .split("\n");
  expect(rows).toHaveLength(Number(count));
  return {
    atoms: rows.map((row) => {
      const [symbol, ...coordinates] = row.trim().split(/\s+/);
      return { symbol, position: coordinates.map(Number) };
    }),
    lattice: comment
      .match(/Lattice="([^"]+)"/)?.[1]
      .split(" ")
      .map(Number),
  };
}

async function submitPrepared(page: Page): Promise<Spec> {
  await expect(page.getByLabel("계산 작업", { exact: true })).toHaveValue(
    "single_point",
  );
  const pending = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/jobs") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(201);
  return response.request().postDataJSON();
}

test("real ammonia IRC endpoints reuse the same full-precision geometry as downloaded XYZ", async ({
  page,
}) => {
  const atoms: Atom[] = [
    { symbol: "N", position: [0, 0, 0.04] },
    { symbol: "H", position: [1, 0, 0] },
    { symbol: "H", position: [-0.5, 0.8660254037844386, 0] },
    { symbol: "H", position: [-0.5, -0.8660254037844386, 0] },
  ];
  const common = { method: "HF", basis: "sto-3g", threads: 1 } as const;
  const saddle = await runRealJob(page, {
    ...common,
    name: "암모니아 안장점 재사용 검증",
    task: "transition_state",
    atoms,
  });
  const irc = await runRealJob(page, {
    ...common,
    name: "암모니아 IRC 구조 재사용 검증",
    task: "irc",
    atoms: saddle.result?.atoms,
  });
  const reaction = irc.result?.reaction as {
    paths: {
      direction: "forward" | "backward";
      endpoint: { minimum: boolean; atoms: Atom[]; energy_hartree: number };
    }[];
  };
  expect(reaction.paths.map((path) => path.direction)).toEqual([
    "forward",
    "backward",
  ]);
  for (const { direction, endpoint } of reaction.paths) {
    expect(endpoint.minimum).toBe(true);
    await openSavedJob(page, irc.id);
    await expect(
      page.getByRole("button", {
        name: "시작 전이 상태로 새 계산",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByLabel("구조를 볼 방향", { exact: true })
      .selectOption(direction);
    const title =
      direction === "forward" ? "IRC 순방향 끝점" : "IRC 역방향 끝점";
    await page.getByLabel("저장 구조", { exact: true }).selectOption({
      label: title + " · " + endpoint.energy_hartree.toFixed(8) + " Eh",
    });
    const xyz = await selectedXyz(page);
    expect(xyz.atoms).toEqual(endpoint.atoms);
    await page
      .getByRole("button", { name: "선택한 구조로 새 계산", exact: true })
      .click();
    const next = await submitPrepared(page);
    expect(next.atoms).toEqual(xyz.atoms);
    expect(next.name).toContain(title);
  }
});

test("QE MD frontend regression fixture distinguishes terminal and evaluated frames with a legacy fallback", async ({
  page,
}) => {
  const evaluated = [{ symbol: "Si", position: [0.0012345678991, 0, 0] }];
  const terminal = [{ symbol: "Si", position: [0.012345678991, 0, 0] }];
  const lattice = [
    [3.00000001234, 0, 0],
    [0, 3, 0],
    [0, 0, 3],
  ];
  const spec: Spec = {
    ...defaultSpec,
    name: "QE 동역학 보관 기록",
    domain: "crystal",
    method: "DFT",
    task: "molecular_dynamics",
    atoms: evaluated,
    lattice: [
      [3, 0, 0],
      [0, 3, 0],
      [0, 0, 3],
    ],
    crystal_engine: "espresso",
    qe_md_steps: 2,
    qe_md_timestep_fs: 0.5,
    qe_ecutwfc_ry: 35,
    qe_ecutrho_ry: 280,
    qe_smearing_ev: 0.08,
  };
  const baseResult = {
    converged: true,
    energy_hartree: -8,
    atoms: evaluated,
    lattice,
  };
  const saved = {
    id: "qe-saved-md-fixture",
    status: "succeeded",
    spec,
    result: {
      ...baseResult,
      dynamics: {
        requested_steps: 2,
        completed_steps: 2,
        timestep_fs: 0.5,
        frames: [
          {
            step: 1,
            time_fs: 0.5,
            atoms: evaluated,
            lattice,
            energy_hartree: -8,
          },
          {
            step: 2,
            time_fs: 1,
            atoms: terminal,
            energy_hartree: null,
          },
        ],
      },
    },
  };
  const storedRecords: Record<string, Job> = {
    [saved.id]: saved,
    "qe-legacy-md-fixture": {
      ...saved,
      id: "qe-legacy-md-fixture",
      result: baseResult,
    },
  };
  await page.route("**/api/jobs/**", (route) => {
    const id = route.request().url().split("/").at(-1)!;
    if (storedRecords[id]) return route.fulfill({ json: storedRecords[id] });
    if (id === "history") return route.fulfill({ json: [] });
    return route.continue();
  });
  await page.route("**/api/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const id = "qe-prepared-single-point-fixture";
    const prepared = {
      id,
      status: "cancelled",
      spec: route.request().postDataJSON(),
    };
    storedRecords[id] = prepared;
    return route.fulfill({ status: 201, json: prepared });
  });
  const assertFollowup = (next: Spec, atoms: Atom[]) => {
    expect(next.atoms).toEqual(atoms);
    expect(next.lattice).toEqual(lattice);
    expect(next).toMatchObject({
      crystal_engine: "espresso",
      qe_ecutwfc_ry: 35,
      qe_ecutrho_ry: 280,
      qe_smearing_ev: 0.08,
    });
    expect(next.qe_md_steps).toBeUndefined();
    expect(next.qe_md_timestep_fs).toBeUndefined();
    expect(next).not.toHaveProperty("energy_hartree");
  };
  await openSavedJob(page, saved.id);
  const structures = page.getByLabel("저장 구조", { exact: true });
  await expect(structures.locator("option").first()).toContainText(
    "마지막 에너지 계산 구조",
  );
  await expect(structures.locator("option").last()).toContainText(
    "마지막 적분 구조 · 1.00 fs · 에너지 미계산",
  );
  await structures.selectOption("1");
  const xyz = await selectedXyz(page);
  expect(xyz.atoms).toEqual(terminal);
  expect(xyz.lattice).toEqual(lattice.flat());
  await page
    .getByRole("button", { name: "선택한 구조로 새 계산", exact: true })
    .click();
  assertFollowup(await submitPrepared(page), xyz.atoms);

  await openSavedJob(page, saved.id);
  await page
    .getByRole("button", { name: "마지막 적분 구조로 새 계산", exact: true })
    .click();
  assertFollowup(await submitPrepared(page), terminal);

  await openSavedJob(page, "qe-legacy-md-fixture");
  await page
    .getByRole("button", { name: "저장 구조로 새 계산", exact: true })
    .click();
  assertFollowup(await submitPrepared(page), evaluated);
});
