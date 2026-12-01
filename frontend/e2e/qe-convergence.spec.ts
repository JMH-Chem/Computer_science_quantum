import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const lattice = [
  [2.8637824638055176, 0, 0],
  [0, 2.8637824638055176, 0],
  [0, 0, 14.025],
];

async function prepareAlSlab(page: Page) {
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "재료", exact: true }).click();
  const engine = page.getByLabel("결정 계산 엔진", { exact: true });
  await expect(engine.locator('option[value="espresso"]')).toBeEnabled();
  await engine.selectOption("espresso");

  await page
    .getByLabel("계산 이름", { exact: true })
    .fill("Al (001) k-point series");
  await page
    .getByLabel("원자 좌표", { exact: true })
    .fill("Al 1.4318912319027588 1.4318912319027588 6\nAl 0 0 8.025");
  await page
    .getByLabel("격자 벡터", { exact: true })
    .fill(JSON.stringify(lattice));
  await page.getByLabel("파동함수 컷오프 / Ry", { exact: true }).fill("20");
  await page.getByLabel("밀도 컷오프 / Ry", { exact: true }).fill("100");
  await page
    .getByLabel("전자 점유 방식", { exact: true })
    .selectOption("gaussian");
  await page.getByLabel("스미어링 폭 / eV", { exact: true }).fill("0.2");
  await page.getByLabel("k점 a축", { exact: true }).fill("4");
  await page.getByLabel("k점 b축", { exact: true }).fill("4");
  await expect(page.getByLabel("k점 c축", { exact: true })).toHaveValue("1");

  await page
    .getByRole("button", { name: "이 구조로 수렴 비교 준비", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "평면파 수렴 비교", exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("비교할 값", { exact: true })).toHaveValue(
    "2 × 2 × 1\n4 × 4 × 1",
  );
}

test("retries a lost Al slab series response after reload and exports real PWscf results", async ({
  page,
}) => {
  test.skip(
    process.env.QUANTUM_LAB_REAL_QE_SERIES !== "1",
    "Requires a configured pw.x and PBE Al.UPF.",
  );
  await page.goto("/");
  const previousJobs = await (await page.request.get("/api/jobs")).json();
  await prepareAlSlab(page);
  const accepted: { status: number; id: string; requestId: string }[] = [];
  await page.route("**/api/qe-convergence", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    accepted.push({
      status: response.status(),
      id: (await response.json()).id,
      requestId: route.request().postDataJSON().request_id,
    });
    await route.abort();
  });
  await page
    .getByRole("button", { name: "비교 계산 시작", exact: true })
    .click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(accepted).toHaveLength(1);
  expect(accepted[0].status).toBe(201);
  await page.unroute("**/api/qe-convergence");
  await page.reload();
  await prepareAlSlab(page);

  const pending = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/qe-convergence") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "비교 계산 시작", exact: true })
    .click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(201);
  const created = await response.json();
  expect(response.request().postDataJSON().request_id).toBe(
    accepted[0].requestId,
  );
  expect(created.id).toBe(accepted[0].id);
  expect(await (await page.request.get("/api/jobs")).json()).toHaveLength(
    previousJobs.length + 2,
  );
  expect(created.base_spec.lattice).toEqual(lattice);
  expect(created.base_spec.kmesh).toEqual([4, 4, 1]);
  expect(created.base_spec.atoms[0].position[0]).toBe(1.4318912319027588);
  await expect(page.getByTestId("qe-series-criterion")).toContainText(
    "마지막 인접 차이",
  );
  const table = page.getByRole("table", { name: "평면파 수렴 비교 결과" });
  const last = table.getByRole("row", { name: /4 × 4 × 1/ });
  await expect(last.getByRole("cell").nth(1)).toHaveText(/^-?\d+\.\d+$/);

  const exported = page.waitForEvent("download");
  await page
    .getByRole("link", { name: "비교·재현 정보 CSV", exact: true })
    .click();
  const csv = await readFile((await (await exported).path())!, "utf8");
  expect(csv).toContain("delta_previous_mev_atom");
  expect(csv).toContain(created.rows[1].job_id);
  expect(csv).toContain("executable_sha256");
  expect(csv).toContain("Al.UPF");
  await last.getByRole("button").click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
});
