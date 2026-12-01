import { expect, test, type Page } from "@playwright/test";

test("standalone hydrogen guide works with the calculation API unavailable", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  await page.route("**/api/**", (route) => {
    apiRequests.push(route.request().url());
    return route.abort();
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/guide.html");
  await expect(
    page.getByRole("heading", { name: "수소 분자의 결합 거리를 바꾸면?" }),
  ).toBeVisible();
  await expect(page.getByText("저장된 실제 계산 · H₂")).toBeVisible();
  const first = page.getByRole("radio", { name: "0.50 Å" });
  await first.focus();
  await first.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "0.74 Å" })).toBeChecked();
  await expect(page.getByText("-1.116759 Eh", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /계산한 다섯 거리 중 0.74/ }).click();
  await expect(page.getByRole("status")).toContainText("맞아요.");
  expect(apiRequests).toEqual([]);
});

async function runWater(page: Page, example: string, name: string) {
  await page.getByLabel("예제 선택").selectOption(example);
  await page.getByLabel("계산 이름").fill(name);
  const submitted = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/jobs") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await submitted;
  expect(response.ok()).toBe(true);
  const { id } = await response.json();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료", {
    timeout: 120_000,
  });
  const job = await page.request.get(`/api/jobs/${id}`);
  expect(job.ok()).toBe(true);
  return job.json();
}

test("electron energy comparison of gas and solvated water requires explicit opt-in", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  const gas = await runWater(page, "water", "용매 비교 테스트 · 기체");
  const solventName = "용매 비교 테스트 · 연속 용매";
  const solvated = await runWater(page, "water_solvent", solventName);
  expect(solvated.result.solvation.dielectric_constant).toBeGreaterThan(1);
  expect(solvated.result.dispersion.energy_hartree).toBeLessThan(0);

  await page.getByRole("button", { name: "계산 비교", exact: true }).click();
  await page.getByLabel("비교 기준 계산").selectOption(gas.id);
  const table = page.getByTestId("job-comparison");
  const row = table.getByRole("row").filter({ hasText: solventName });
  await expect(row).toHaveCount(0);
  await page.getByLabel("용매·분산 조건 비교").check();
  await expect(
    table.getByRole("columnheader", { name: "기준과 전자 총에너지 차이 / Eh" }),
  ).toBeVisible();
  await expect(row).toContainText("ddCOSMO · 물 + D3(BJ)");
  const difference = solvated.result.energy_hartree - gas.result.energy_hartree;
  await expect(
    row.getByRole("cell", { name: difference.toFixed(9), exact: true }),
  ).toBeVisible();
});
