import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("editing, restoring and importing a saved calculation keeps input and result matched", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByLabel("예제 선택").selectOption("h2");
  await page.getByLabel("계산 이름").fill("H₂ · 입력 복원 검사");
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  const coordinates = await page
    .getByLabel("원자 좌표", { exact: true })
    .inputValue();
  const resultLink = page.getByRole("link", { name: /결과 저장/ });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    resultLink.click(),
  ]);
  const path = testInfo.outputPath("h2-saved.json");
  await download.saveAs(path);
  const saved = JSON.parse(await readFile(path, "utf8"));
  expect(saved.result.energy_hartree).toBeCloseTo(-1.1167593075, 8);

  await page.getByLabel("예제 선택").selectOption("formaldehyde");
  await expect(
    page.getByRole("heading", { name: /포름알데히드/ }),
  ).toBeVisible();
  await expect(page.getByTestId("job-status")).toHaveText("계산 준비");
  await expect(resultLink).toHaveCount(0);
  const submissions: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/jobs"))
      submissions.push(request.url());
  });
  await page.getByLabel("구조 또는 계산 입력 파일").setInputFiles(path);
  await expect(page.getByLabel("계산 이름")).toHaveValue(saved.spec.name);
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveValue(
    coordinates,
  );
  await expect(resultLink).toHaveCount(0);
  expect(submissions).toHaveLength(0);

  await page.getByLabel("원자 좌표", { exact: true }).fill("H invalid entry");
  await page.getByRole("button", { name: "계산 기록 열기" }).click();
  await page
    .getByRole("button", { name: /H₂ · 입력 복원 검사/ })
    .first()
    .click();
  await expect(resultLink).toBeVisible();
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveValue(
    coordinates,
  );
  await page.getByLabel("원자 좌표", { exact: true }).fill("H bad");
  await expect(resultLink).toHaveCount(0);
});
