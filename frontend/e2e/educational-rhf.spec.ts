import { expect, test } from "@playwright/test";

test("educational RHF downloads the water matrices and per-iteration SCF trace", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("예제 선택").selectOption("rhf");
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await page.getByRole("button", { name: "함께 배우기", exact: true }).click();
  const record = page.getByRole("region", { name: "자체 RHF 풀이 기록" });
  async function download(name: string, filename: string) {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      record.getByRole("link", { name, exact: true }).click(),
    ]);
    expect(file.suggestedFilename()).toBe(filename);
    const stream = await file.createReadStream();
    let contents = "";
    for await (const chunk of stream.setEncoding("utf8")) contents += chunk;
    return contents;
  }

  const matrices = JSON.parse(
    await download("RHF 행렬 저장 · JSON", "education_matrices.json"),
  );
  const { density, overlap } = matrices;
  expect(overlap).toHaveLength(matrices.ao_labels.length);
  // Tr(DS) for neutral water must give ten electrons.
  let electrons = 0;
  for (let i = 0; i < overlap.length; i++)
    for (let j = 0; j < overlap.length; j++)
      electrons += density[i][j] * overlap[j][i];
  expect(electrons).toBeCloseTo(10, 8);

  const trace = await download(
    "SCF 반복 기록 저장 · JSONL",
    "education_trace.jsonl",
  );
  const steps = trace
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(steps[0].iteration).toBe(1);
  expect(steps.at(-1).iteration).toBe(steps.length);
  expect(steps.at(-1).fock).toHaveLength(overlap.length);
});
