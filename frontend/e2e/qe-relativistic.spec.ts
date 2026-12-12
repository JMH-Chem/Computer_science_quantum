import { expect, test } from "@playwright/test";

test("QE Hubbard U and SOC are exclusive and clear when changing tasks", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("iron_magnetic");

  const correction = page.getByRole("combobox", {
    name: "평면파 전자구조 보정",
  });
  const spin = page.getByLabel("스핀 분극 계산 (nspin=2)");
  await correction.selectOption("hubbard");
  await expect(page.getByLabel("3d 원소")).toHaveValue("Fe");
  await page.getByLabel("유효 U / eV").fill("4.25");
  await page.getByLabel("설치한 QE 버전").selectOption("legacy");
  await expect(spin).toBeChecked();
  await correction.selectOption("soc");
  await expect(page.getByLabel("유효 U / eV")).toHaveCount(0);
  await expect(spin).not.toBeChecked();
  await expect(spin).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "이 구조로 수렴 비교 준비" }),
  ).toHaveCount(0);
  const task = page.getByLabel("계산 작업", { exact: true });
  await task.selectOption("cell_optimize");
  await expect(correction).toHaveCount(0);
  await task.selectOption("single_point");
  await expect(correction).toHaveValue("off");
  await expect(spin).toBeEnabled();
});
