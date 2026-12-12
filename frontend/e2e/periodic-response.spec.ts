import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  await page.getByRole("button", { name: "재료", exact: true }).click();
});

test("supercell input reports displaced size and folded electronic mesh", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("silicon_dispersion");
  const scope = page.getByLabel("포논 계산 범위");
  await expect(scope).toHaveValue("2");
  await expect(page.getByText(/16원자 초격자에서 12회/)).toBeVisible();
  await expect(
    page.getByText(/변위 계산의 전자 k점 격자 2 × 2 × 2/),
  ).toBeVisible();
  await expect(scope.locator('option[value="4"]')).toBeDisabled();
  await scope.selectOption("3");
  await expect(page.getByText(/각 축에서 3의 배수/)).toBeVisible();
  await scope.selectOption("");
  await expect(page.getByText(/각 축에서 3의 배수/)).toHaveCount(0);
});

test("diamond PDOS and optical response can be inspected and downloaded", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.getByLabel("예제 선택").selectOption("diamond");
  await page.getByLabel(/광학 유전함수/).check();
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료", {
    timeout: 120000,
  });
  await page
    .getByRole("button", { name: "DOS·결정 물성", exact: true })
    .click();
  const pdos = page.getByTestId("projected-dos");
  await expect(pdos.locator(".js-plotly-plot")).toBeVisible();
  await pdos.getByLabel("기여도를 볼 원자").selectOption("1");
  await expect(pdos).toContainText("2번 C의 궤도별 가전자 수");
  const optical = page.getByTestId("optical-dielectric");
  await optical.getByLabel("전기장 방향").selectOption("xx");
  await expect(optical.locator(".js-plotly-plot")).toBeVisible();
  await expect(optical).toContainText("수직 전이 16쌍");
  for (const [label, column] of [
    ["PDOS CSV", "2_C_p_states_per_ev_per_cell"],
    ["유전 함수 CSV", "epsilon2_zz"],
  ]) {
    const waiting = page.waitForEvent("download");
    await page.getByRole("link", { name: label, exact: true }).click();
    const csv = await readFile((await (await waiting).path())!, "utf8");
    expect(csv.split("\n")[0]).toContain(column);
  }
  expect(errors).toEqual([]);
});
