import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function fits(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("H2 evaluates new distances and optimizes each method, including on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/guide.html");
  const input = page.getByLabel("결합 거리", { exact: true });
  const result = page.getByTestId("trial-energy");
  await input.fill("0.95");
  await expect(result).toHaveText("-1.079637 Eh");
  await expect(page.locator(".trial-live")).toBeInViewport();
  await page.getByRole("button", { name: "비교 기준 고정" }).click();
  await input.fill("0.9531");
  await expect(page.locator(".trial-saved")).toContainText("기준 0.95 Å");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "거리별 에너지 CSV 저장" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("0.9531,");
  expect(csv).toContain("0.95,-1.0796369");
  const geometry = page.waitForEvent("download");
  const xyz = page.getByRole("button", { name: "현재 수소 구조 XYZ 저장" });
  await xyz.click();
  expect(await readFile(await (await geometry).path(), "utf8")).toContain(
    "H 0 0 0\nH 0 0 0.9531\n",
  );
  await input.fill("");
  await expect(xyz).toBeDisabled();
  await expect(result).toHaveText("계산 대기");
  await input.fill("3.1");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/0.30에서 3.00 사이/)).toBeVisible();
  const optimize = page.getByRole("button", { name: "최저점 찾기" });
  await optimize.click();
  await expect(input).toHaveValue("0.71223");
  await expect(result).toHaveText("-1.117506 Eh");
  await page.getByRole("button", { name: "FCI", exact: true }).click();
  await optimize.click();
  await expect(input).toHaveValue("0.73487");
  await expect(result).toHaveText("-1.137306 Eh");
  await fits(page);
  await page.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(result).toHaveText("-1.116759 Eh");
  await expect(page.locator(".trial-saved")).toHaveCount(0);
});

test("an edited geometry, uploaded XYZ, and downloads use the current input only", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/guide.html#molecule");
  await expect(page.getByRole("tab", { name: "분자 계산" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const run = page.getByRole("button", { name: "분자 에너지 계산하기" });
  await expect(run).toHaveCSS("transition-duration", "0s");
  await run.click();
  const energy = page.getByTestId("molecule-energy");
  await expect(energy).toHaveText("-74.96293446 Eh");
  const angle = page.getByRole("slider", { name: "물 분자 결합각" });
  await angle.press("End");
  await expect(energy).toHaveCount(0);
  await run.click();
  await expect(page.getByTestId("molecule-dipole")).toHaveText("0.0000 D");
  await fits(page);
  const xyz = page.getByLabel("원자 좌표 (Å)");
  await xyz.fill("H 0 0 0\nH 0 0 0");
  await expect(run).toBeDisabled();
  await expect(page.getByText(/너무 가깝습니다/)).toBeVisible();
  await expect(energy).toHaveCount(0);
  await xyz.fill("O 0 0 0\nH 0 -.757 .587\nH 0 .757 .587");
  await run.click();
  await expect(energy).toHaveText("-74.96306313 Eh");
  await page.locator("input[type=file]").setInputFiles({
    name: "custom.xyz",
    mimeType: "text/plain",
    buffer: Buffer.from("2\nH2\nH 0 0 0\nH 0 0 .95\n"),
  });
  await expect(xyz).toHaveValue(/\.95/);
  await run.click();
  await expect(energy).toHaveText("-1.07963693 Eh");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "계산 결과 JSON 저장" }).click();
  const record = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(record.atoms[1].position).toEqual([0, 0, 0.95]);
  expect(record.energy_hartree).toBeCloseTo(-1.07963692821, 9);
  await page.locator("input[type=file]").setInputFiles({
    name: "large.xyz",
    mimeType: "text/plain",
    buffer: Buffer.alloc(16385),
  });
  await expect(page.getByRole("alert")).toHaveText(/16 KB.*기존 좌표/);
  await expect(xyz).toHaveValue(/\.95/);
  await expect(energy).toHaveCount(0);
  await run.click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(energy).toHaveText("-1.07963693 Eh");
  await fits(page);
  expect(errors).toEqual([]);
});

test("the trial tabs support keys, browser navigation and mobile spectral lines", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/guide.html");
  await page.getByRole("tab", { name: "H₂ 에너지" }).press("End");
  await expect(page.getByRole("tab", { name: "빛과 파장" })).toBeFocused();
  await expect(page).toHaveURL(/#spectrum$/);
  await expect(
    page.getByText("656.47 nm", { exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel("마지막 준위").selectOption("1");
  await page.getByLabel("처음 준위").selectOption("2");
  await expect(page.locator(".trial-reading:visible")).toContainText(
    "121.57 nm",
  );
  await expect(page.locator(".trial-reading:visible")).toContainText("자외선");
  await page.getByText(/방출선 전체 보기/).click();
  await fits(page);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "H₂ 에너지" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.goForward();
  await expect(page.getByLabel("마지막 준위")).toHaveValue("1");
});
