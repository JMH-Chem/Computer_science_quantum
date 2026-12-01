import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Spec } from "../src/types";

const gapHeaders = [
  "SCF 격자 간접 갭 / eV",
  "SCF 격자 + 밴드 경로 간접 갭 / eV",
  "SCF 격자 Δ갭 / eV",
  "경로 포함 Δ갭 / eV",
];

async function openWorkbench(page: Page) {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
}

async function completedBands(page: Page) {
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료", {
    timeout: 150000,
  });
  const id = await page.evaluate(() => localStorage.getItem("quantum-lab.job"));
  expect(id).toBeTruthy();
  const response = await page.request.get(`/api/jobs/${id}`);
  expect(response.ok()).toBeTruthy();
  const job = await response.json();
  expect(job.result.scf_converged).toBe(true);
  expect(job.result.sampled_scf_gap_ev).toBeGreaterThan(0);
  expect(job.result.bands.gap_ev).toBeGreaterThan(0);
  return job;
}

async function openGapComparison(page: Page) {
  await page.getByRole("button", { name: "계산 비교", exact: true }).click();
  await page.getByRole("button", { name: "결정 밴드갭", exact: true }).click();
  const table = page.getByTestId("crystal-gap-comparison");
  await expect(table).toBeVisible();
  return table;
}

async function downloadGapComparison(page: Page) {
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "밴드갭 비교 CSV", exact: true })
    .click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("crystal-gap-comparison.csv");
  const text = await readFile((await download.path())!, "utf8");
  const [header, ...lines] =
    text.replace(/^\uFEFF/, "").match(/(?:"(?:[^"]|"")*"|[^"\r\n])+/g) ?? [];
  const fieldsIn = (line: string) =>
    Array.from(
      line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))(?=,|$)/g),
      ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain,
    );
  const columns = fieldsIn(header);
  const rows = lines.map((line) => {
    const fields = fieldsIn(line);
    expect(fields).toHaveLength(columns.length);
    return Object.fromEntries(columns.map((column, i) => [column, fields[i]]));
  });
  return { text, rows };
}

function namedRow(table: Locator, name: string) {
  return table.getByRole("row").filter({ hasText: name });
}

async function expectGaps(
  table: Locator,
  name: string,
  values: [string, string, string, string],
) {
  const columns = await table.getByRole("columnheader").allTextContents();
  const row = namedRow(table, name);
  await expect(row).toBeVisible();
  for (const [index, header] of gapHeaders.entries()) {
    const column = columns.indexOf(header);
    expect(column, header).toBeGreaterThanOrEqual(0);
    await expect(row.getByRole("cell").nth(column)).toHaveText(values[index]);
  }
}

test("crystal gap comparison displays both measured gaps and differences from two real diamond jobs", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  await expect(page.getByLabel("계산 작업")).toHaveValue("bands");
  const prefix = `다이아몬드 밴드갭 ${Date.now()}`;
  const gammaName = `${prefix} Γ`;
  const denseName = `${prefix} 2³, "비교"`;
  await page.getByLabel("계산 이름").fill(gammaName);
  await page.getByRole("button", { name: "계산 시작" }).click();
  const gamma = await completedBands(page);
  expect(gamma.spec.kmesh).toEqual([1, 1, 1]);

  await page.getByRole("button", { name: "조건 복사", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("계산 준비");
  await page.getByLabel("k점 격자").selectOption("2,2,2");
  await page.getByLabel("계산 이름").fill(denseName);
  await page.getByRole("button", { name: "계산 시작" }).click();
  const dense = await completedBands(page);
  expect(dense.id).not.toBe(gamma.id);
  expect(dense.spec.kmesh).toEqual([2, 2, 2]);
  expect(dense.spec.mesh).toEqual(gamma.spec.mesh);
  expect(dense.result.bands.kpoints_scaled).toEqual(
    gamma.result.bands.kpoints_scaled,
  );

  const table = await openGapComparison(page);
  await page.getByLabel("비교 기준 계산").selectOption(gamma.id);
  await expectGaps(table, gammaName, [
    gamma.result.sampled_scf_gap_ev.toFixed(6),
    gamma.result.bands.gap_ev.toFixed(6),
    "0.000000",
    "0.000000",
  ]);
  const expectedDelta = [
    dense.result.sampled_scf_gap_ev - gamma.result.sampled_scf_gap_ev,
    dense.result.bands.gap_ev - gamma.result.bands.gap_ev,
  ];
  await expectGaps(table, denseName, [
    dense.result.sampled_scf_gap_ev.toFixed(6),
    dense.result.bands.gap_ev.toFixed(6),
    expectedDelta[0].toFixed(6),
    expectedDelta[1].toFixed(6),
  ]);
  const columns = await table.getByRole("columnheader").allTextContents();
  const denseCells = namedRow(table, denseName).getByRole("cell");
  await expect(denseCells.nth(columns.indexOf("소요 시간 / s"))).toHaveText(
    dense.result.elapsed_seconds.toFixed(1),
  );
  await expect(denseCells.nth(columns.indexOf("최대 RSS / MiB"))).toHaveText(
    dense.result.peak_memory_mb.toFixed(1),
  );
  await page.getByLabel("비교 기준 계산").selectOption(dense.id);
  await expectGaps(table, gammaName, [
    gamma.result.sampled_scf_gap_ev.toFixed(6),
    gamma.result.bands.gap_ev.toFixed(6),
    (-expectedDelta[0]).toFixed(6),
    (-expectedDelta[1]).toFixed(6),
  ]);
  const { text, rows } = await downloadGapComparison(page);
  expect(text).toContain(`"${prefix} 2³, ""비교"""`);
  expect(rows.find((row) => row.job_id === gamma.id)).toMatchObject({
    job_name: gammaName,
    scf_gap_ev: String(gamma.result.sampled_scf_gap_ev),
    combined_gap_ev: String(gamma.result.bands.gap_ev),
    scf_gap_delta_ev: String(-expectedDelta[0]),
    combined_gap_delta_ev: String(-expectedDelta[1]),
    reference_job_id: dense.id,
    reference_job_name: denseName,
    reference_scf_gap_ev: String(dense.result.sampled_scf_gap_ev),
    reference_combined_gap_ev: String(dense.result.bands.gap_ev),
  });
  expect(rows.find((row) => row.job_id === dense.id)).toMatchObject({
    job_name: denseName,
    scf_gap_delta_ev: "0",
    combined_gap_delta_ev: "0",
    elapsed_seconds: String(dense.result.elapsed_seconds),
    peak_rss_mib: String(dense.result.peak_memory_mb),
  });
  expect(errors).toEqual([]);
});

test("crystal gap comparison fixtures distinguish compatible, mismatched and legacy path records", async ({
  page,
}) => {
  const response = await page.request.get("/api/examples");
  expect(response.ok()).toBeTruthy();
  const examples: { id: string; spec: Spec }[] = await response.json();
  const spec = examples.find(({ id }) => id === "diamond")!.spec;
  const fixture = (suffix: number, name: string) => ({
    id: `20000000-0000-4000-8000-00000000000${suffix}`,
    status: "succeeded",
    created_at: "2026-11-13T16:00:00Z",
    updated_at: "2026-11-13T16:00:00Z",
    spec: { ...structuredClone(spec), name },
    result: {
      converged: true,
      scf_converged: true,
      energy_hartree: -10,
      sampled_scf_gap_ev: 7,
      atoms: structuredClone(spec.atoms),
      lattice: structuredClone(spec.lattice),
      engine: { name: "UI fixture engine", version: "test" },
      provenance: {
        basis_provider: "UI fixture",
        basis_provider_version: "test",
        numpy_version: "test",
        libxc_version: "test",
      },
      bands: {
        path: "GX",
        kpoints_scaled: [
          [0, 0, 0],
          [0.5, 0, 0],
        ],
        energies_ev: [
          [0, 6.5],
          [-0.2, 6.3],
        ],
        distance: [0, 1],
        labels: [
          { distance: 0, label: "Γ" },
          { distance: 1, label: "X" },
        ],
        reference: "VBM",
        gap_ev: 6.3,
      },
    },
  });
  const reference = fixture(1, '=기준, "밴드 fixture"\n참고');
  const compatible = fixture(2, "일치하는 경로 fixture");
  const mismatch = fixture(3, "다른 경로 fixture");
  const legacy = fixture(4, "이전 경로 기록 fixture");
  const engine = fixture(5, "다른 버전 fixture");
  const basis = fixture(6, "다른 기저 fixture");
  const mesh = fixture(7, "다른 FFT 격자 fixture");
  const failed = fixture(8, "미수렴 fixture");
  const old = fixture(9, "이전 SCF 기록 fixture");
  for (const job of [compatible, mismatch, legacy, engine, basis, mesh, old]) {
    job.spec.kmesh = [2, 2, 2];
    job.result.sampled_scf_gap_ev = 7.5;
    job.result.bands.gap_ev = 6.4;
  }
  mismatch.result.bands.kpoints_scaled[1][0] = 0.45;
  const legacyJob = {
    ...legacy,
    result: {
      ...legacy.result,
      bands: {
        ...legacy.result.bands,
        path: undefined,
        kpoints_scaled: undefined,
      },
    },
  };
  const legacyScf = {
    ...old,
    result: { ...old.result, scf_converged: undefined },
  };
  engine.result.engine.version = "different";
  basis.spec.basis = "gth-dzvp";
  mesh.spec.mesh = [21, 21, 21];
  failed.status = "unconverged";
  failed.result.converged = false;
  failed.result.scf_converged = false;
  const exclusions = [
    { job: mismatch, reason: "실제 밴드 경로 표본이 다름" },
    { job: legacyJob, reason: "실제 밴드 경로 기록 없음" },
    { job: engine, reason: "엔진·버전이 다르거나 기록 없음" },
    { job: basis, reason: "주기계 기저가 다름" },
    { job: mesh, reason: "FFT 격자가 다름" },
    { job: legacyScf, reason: "최종 SCF 수렴 기록 없음" },
  ];
  const fixtures = [
    reference,
    compatible,
    ...exclusions.map(({ job }) => job),
    failed,
  ];
  await page.addInitScript((id) => {
    localStorage.setItem("quantum-lab.job", id);
    localStorage.setItem("quantum-lab.view", "workbench");
  }, reference.id);
  await page.route("**/api/jobs", (route) => route.fulfill({ json: fixtures }));
  await page.route(`**/api/jobs/${reference.id}`, (route) =>
    route.fulfill({ json: reference }),
  );
  await page.route(`**/api/jobs/${reference.id}/history`, (route) =>
    route.fulfill({ json: [] }),
  );
  await openWorkbench(page);
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  const table = await openGapComparison(page);
  await page.getByLabel("비교 기준 계산").selectOption(reference.id);
  await expectGaps(table, compatible.spec.name, [
    "7.500000",
    "6.400000",
    "0.500000",
    "0.100000",
  ]);
  for (const { job, reason } of exclusions) {
    await expectGaps(table, job.spec.name, ["7.500000", "6.400000", "—", "—"]);
    await expect(namedRow(table, job.spec.name)).toContainText(reason);
  }
  await expectGaps(table, failed.spec.name, ["—", "—", "—", "—"]);
  await expect(namedRow(table, failed.spec.name)).toContainText(
    "최종 SCF 수렴 기록 없음",
  );
  const unfiltered = await downloadGapComparison(page);
  expect(unfiltered.rows.map((row) => row.job_id)).toEqual(
    fixtures.map((job) => job.id),
  );
  expect(unfiltered.rows[0]).toMatchObject({
    job_name: `'${reference.spec.name}`,
    reference_job_name: `'${reference.spec.name}`,
  });
  for (const { job, reason } of exclusions) {
    expect(unfiltered.rows.find((row) => row.job_id === job.id)).toMatchObject({
      scf_gap_ev: "7.5",
      combined_gap_ev: "6.4",
      scf_gap_delta_ev: "",
      combined_gap_delta_ev: "",
      comparison_diagnosis: reason,
    });
  }
  expect(unfiltered.rows.find((row) => row.job_id === failed.id)).toMatchObject(
    {
      scf_gap_ev: "",
      combined_gap_ev: "",
      scf_gap_delta_ev: "",
      combined_gap_delta_ev: "",
    },
  );
  await page.getByLabel("비교 가능한 계산만 보기").check();
  await expect(namedRow(table, compatible.spec.name)).toBeVisible();
  for (const { job } of exclusions) {
    await expect(namedRow(table, job.spec.name)).toHaveCount(0);
  }
  await expect(namedRow(table, failed.spec.name)).toHaveCount(0);
  const filtered = await downloadGapComparison(page);
  expect(filtered.rows).toEqual(unfiltered.rows.slice(0, 2));
});
