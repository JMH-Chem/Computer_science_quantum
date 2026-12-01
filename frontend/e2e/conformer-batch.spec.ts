import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function openMolecularBuilder(page: Page) {
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  await page.getByText("분자 구조 만들기", { exact: true }).click();
}

test("ranks fixed butane conformers and reopens the persisted winning job", async ({
  page,
}) => {
  await page.goto("/");
  await openMolecularBuilder(page);
  await page.getByLabel("예제 선택").selectOption("h2");
  await page.getByLabel("구조 입력 방식").selectOption("smiles");
  await page.getByLabel("SMILES", { exact: true }).fill("CCCC");
  await page.getByLabel("후보 수").fill("8");
  await page.getByRole("button", { name: "3D 구조 생성", exact: true }).click();

  const submission = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/conformer-batches") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "컨포머 2개 계산", exact: true })
    .click();
  const response = await submission;
  expect(response.status(), await response.text()).toBe(201);
  const created = await response.json();
  expect(created.method).toBe("HF");
  expect(created.basis).toBe("sto-3g");

  await expect(page.getByText(/2\/2개 비교 가능/)).toBeVisible();
  const completed = await page.request.get(
    `/api/conformer-batches/${created.id}`,
  );
  expect(completed.ok()).toBe(true);
  const { rows } = (await completed.json()) as {
    rows: { rank: number; ordinal: number; job_id: string }[];
  };
  const winner = rows.find((row) => row.rank === 1);
  expect(winner).toBeDefined();

  const exported = page.waitForEvent("download");
  await page.getByRole("link", { name: "에너지 CSV", exact: true }).click();
  const download = await exported;
  expect(download.suggestedFilename()).toBe(
    `conformer-batch-${created.id}.csv`,
  );
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("relative_energy_kcal_mol");
  for (const row of rows) expect(csv).toContain(row.job_id);

  await page.reload();
  await openMolecularBuilder(page);
  await expect(page.getByLabel("저장된 컨포머 배치")).toHaveValue(created.id);
  const table = page.getByRole("table", { name: "컨포머 전자 에너지 순위" });
  const first = table.getByRole("row").nth(1);
  await expect(first.getByRole("cell").first()).toHaveText("1");
  await first
    .getByRole("button", { name: `후보 ${winner!.ordinal} 결과`, exact: true })
    .click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("quantum-lab.job")))
    .toBe(winner!.job_id);
});
