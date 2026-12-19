import { expect, test, type Page } from "@playwright/test";

async function run(page: Page) {
  const job = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/jobs"),
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await job;
  expect(response.status(), await response.text()).toBe(201);
  const { id } = await response.json();
  const state = async () => (await page.request.get("/api/jobs/" + id)).json();
  await expect.poll(async () => (await state()).status).toEqual("succeeded");
  return state();
}

test("O2 model warning is visible before and after a closed shell calculation and its triplet is opt-in", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("원자 좌표", { exact: true })
    .fill("O 0 0 0\nO 0 0 1.21");
  await expect(page.locator(".spin-advisory").first()).toContainText(
    "중성 O₂의 바닥상태는 삼중항",
  );
  const singlet = await run(page);
  expect(singlet.result.energy_hartree).toBeCloseTo(-147.55124893, 6);
  expect(singlet.result.warnings.join(" ")).toContain("Nα−Nβ = 2");
  await expect(
    page.getByRole("complementary", { name: "전자 상태 확인" }),
  ).toBeVisible();
  expect(
    await (
      await page.request.get("/api/jobs/" + singlet.id + "/report")
    ).text(),
  ).toContain("중성 O₂");
  await page.getByRole("button", { name: "삼중항 예시 적용" }).click();
  await expect(page.getByLabel("스핀", { exact: true })).toHaveValue("2");
  await expect(page.locator(".spin-advisory")).toHaveCount(0);
  const triplet = await run(page);
  expect(triplet.spec).toMatchObject({ spin: 2, charge: 0, restricted: false });
  expect(triplet.result.energy_hartree).toBeLessThan(
    singlet.result.energy_hartree,
  );
  expect(triplet.result.warnings.join(" ")).not.toContain("중성 O₂");
});

test("identical effective hydrogen bases give no verdict and no artificial zero interval", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("h2");
  await page.getByLabel("계산 작업", { exact: true }).selectOption("analysis");
  await page.getByLabel("분석 항목").selectOption("convergence");
  await page.getByLabel(/기저 이름 · 작은 기저부터/).fill("6-31g,6-31g*");
  const job = await run(page);
  expect(job.result.analysis).toMatchObject({
    passed: null,
    distinct_settings: 1,
    checked_intervals: 0,
  });
  await expect(page.getByTestId("job-status")).toHaveText("판정 보류");
  await expect(page.locator(".metrics-row")).toContainText("6-31g → 6-31g*");
  await expect(page.getByTestId("analysis-results")).toContainText(
    "동일한 기저 · 제외",
  );
  await expect(page.getByTestId("workflow-chart")).toHaveCount(0);
  const csv = await (
    await page.request.get("/api/jobs/" + job.id + "/artifacts/analysis.csv")
  ).text();
  expect(csv).toContain(job.id);
  expect(csv).toContain("kcal/mol");
  expect(csv).toContain("duplicate_of");
  const report = await (
    await page.request.get("/api/jobs/" + job.id + "/report")
  ).text();
  expect(report).toContain("판정 보류");
  expect(report).toContain("6-31g → 6-31g*");
});
