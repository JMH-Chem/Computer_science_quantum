import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const exampleFile = fileURLToPath(
  new URL("../../examples/butane-conformers.sdf", import.meta.url),
);

test.use({ viewport: { width: 700, height: 1000 }, deviceScaleFactor: 2 });

async function openExpertWorkbench(page: Page) {
  await expect(page.getByText("로컬 엔진 연결됨")).toBeAttached();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
}

function exampleAtoms(text: string) {
  return text
    .split("$$$$")
    .filter((record) => record.trim())
    .map((record) => {
      const lines = record.trimStart().split(/\r?\n/);
      const count = Number(lines[3].slice(0, 3));
      return lines.slice(4, 4 + count).map((line) => ({
        symbol: line.slice(31, 34).trim(),
        position: [0, 10, 20].map((column) =>
          Number(line.slice(column, column + 10)),
        ),
      }));
    });
}

async function startButaneBatch(
  page: Page,
  file: string | { name: string; mimeType: string; buffer: Buffer },
  candidateNames: string[],
) {
  await page.goto("/");
  await openExpertWorkbench(page);
  await page.getByLabel("예제 선택", { exact: true }).selectOption("h2");
  await page
    .getByLabel("구조 또는 계산 입력 파일", { exact: true })
    .setInputFiles(file);
  await expect(page.getByLabel("구조 입력 방식")).toHaveValue("sdf");
  const candidates = page.getByLabel("구조 후보");
  await expect(candidates.locator("option")).toHaveText(
    candidateNames.map((name, i) => `${i + 1} · ${name}`),
  );

  const submission = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/conformer-batches") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "컨포머 2개 계산", exact: true })
    .click();
  const submitted = await submission;
  expect(submitted.status(), await submitted.text()).toBe(201);
  const created = await submitted.json();
  expect(created.method).toBe("HF");
  expect(created.basis).toBe("sto-3g");

  const ranking = page.getByRole("region", { name: "컨포머 에너지 비교" });
  await expect(ranking.getByText(/2\/2개 비교 가능/)).toBeVisible();
  return { created, ranking };
}

test("uploads named SDF butane coordinates, ranks real calculations, exports CSV, and reopens a saved job", async ({
  page,
}, testInfo) => {
  const { created, ranking } = await startButaneBatch(page, exampleFile, [
    "Butane anti",
    "Butane gauche",
  ]);
  await expect(
    ranking.getByText("butane-conformers.sdf", { exact: true }),
  ).toBeVisible();
  const table = ranking.getByRole("table", { name: "컨포머 전자 에너지 순위" });
  const candidateRows = table.locator("tbody tr");
  await expect(candidateRows).toHaveCount(2);
  await expect(candidateRows.nth(0)).toContainText("Butane anti");
  await expect(candidateRows.nth(1)).toContainText("Butane gauche");
  await expect(candidateRows.nth(0).getByRole("cell").first()).toHaveText("1");
  await expect(candidateRows.nth(1).getByRole("cell").first()).toHaveText("2");

  const batchResponse = await page.request.get(
    `/api/conformer-batches/${created.id}`,
  );
  expect(batchResponse.ok()).toBe(true);
  const { rows, definition } = (await batchResponse.json()) as {
    definition: { preview: Record<string, unknown> };
    rows: {
      rank: number;
      ordinal: number;
      job_id: string;
      energy_hartree: number;
      relative_energy_kcal_mol: number;
    }[];
  };
  const first = rows.find((row) => row.rank === 1)!;
  const second = rows.find((row) => row.rank === 2)!;
  expect(first.relative_energy_kcal_mol).toBe(0);
  expect(second.energy_hartree).toBeGreaterThan(first.energy_hartree);
  expect(second.relative_energy_kcal_mol).toBeGreaterThan(0);
  const fixture = await readFile(exampleFile);
  expect(definition.preview).toMatchObject({
    source: "sdf",
    filename: "butane-conformers.sdf",
    source_sha256: createHash("sha256").update(fixture).digest("hex"),
    force_field: null,
    seed: null,
  });
  const originalAtoms = exampleAtoms(fixture.toString("utf8"));
  for (const row of rows) {
    const jobResponse = await page.request.get(`/api/jobs/${row.job_id}`);
    expect(jobResponse.ok()).toBe(true);
    const job = await jobResponse.json();
    expect(job.status).toBe("succeeded");
    expect(job.result.scf_converged).toBe(true);
    expect(job.spec.atoms).toEqual(originalAtoms[row.ordinal - 1]);
  }

  const exported = page.waitForEvent("download");
  await ranking.getByRole("link", { name: "에너지 CSV", exact: true }).click();
  const download = await exported;
  expect(download.suggestedFilename()).toBe(
    `conformer-batch-${created.id}.csv`,
  );
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv.trim().split(/\r?\n/)).toHaveLength(3);
  expect(csv).toContain("relative_energy_kcal_mol");
  expect(csv).toContain("Butane anti");
  expect(csv).toContain("Butane gauche");
  for (const row of rows) expect(csv).toContain(row.job_id);
  await ranking.screenshot({ path: testInfo.outputPath("sdf-ranking.png") });

  await page.reload();
  await openExpertWorkbench(page);
  await page.getByText("분자 구조 만들기", { exact: true }).click();
  await expect(page.getByLabel("저장된 컨포머 배치")).toHaveValue(created.id);
  await table
    .getByRole("button", { name: "후보 1 · Butane anti 결과", exact: true })
    .click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("quantum-lab.job")))
    .toBe(first.job_id);
});

test("downloads ranked SDF with original structures and energy metadata in source order", async ({
  page,
}, testInfo) => {
  const input = (await readFile(exampleFile, "utf8")).replaceAll("\r\n", "\n");
  const sourceOrder = input.split("$$$$\n").filter(Boolean).reverse();
  const { created, ranking } = await startButaneBatch(
    page,
    {
      name: "gauche-first.sdf",
      mimeType: "chemical/x-mdl-sdfile",
      buffer: Buffer.from(sourceOrder.map((r) => r + "$$$$\n").join("")),
    },
    ["Butane gauche", "Butane anti"],
  );

  const batch = await page.request.get(`/api/conformer-batches/${created.id}`);
  expect(batch.ok()).toBe(true);
  const { rows } = await batch.json();
  const link = ranking.getByRole("link", { name: "SDF 저장", exact: true });
  await expect(link).toHaveAttribute(
    "href",
    `/api/conformer-batches/${created.id}/export?format=sdf`,
  );
  await expect(link).toBeVisible();
  await ranking.screenshot({ path: testInfo.outputPath("sdf-ranking.png") });
  const downloading = page.waitForEvent("download");
  await link.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.sdf$/i);
  const exported = (
    await readFile((await download.path())!, "utf8")
  ).replaceAll("\r\n", "\n");
  const records = exported.split(/^\$\$\$\$\n?/m);
  expect(records.pop()).toBe("");
  expect(records).toHaveLength(2);
  for (const [index, record] of records.entries()) {
    expect(record.split("M  END\n")[0]).toBe(
      sourceOrder[index].split("M  END\n")[0],
    );
    const fields = new Map(
      [...record.matchAll(/^>[^\n<]*<([^>]+)>[^\n]*\n([^\n]*)/gm)].map(
        (match) => [match[1], match[2]],
      ),
    );
    expect(fields.get("Preparation")).toContain("RDKit ETKDGv3");
    const row = rows.find((r: { ordinal: number }) => r.ordinal === index + 1);
    expect(row.rank).toBe(2 - index);
    expect(fields.get("QUANTUM_LAB_JOB_ID")).toBe(row.job_id);
    expect(fields.get("QUANTUM_LAB_STATUS")).toBe("succeeded");
    expect(fields.get("QUANTUM_LAB_RANK")).toBe(String(row.rank));
    expect(Number(fields.get("QUANTUM_LAB_ENERGY_HARTREE"))).toBeCloseTo(
      row.energy_hartree,
      8,
    );
    expect(
      Number(fields.get("QUANTUM_LAB_RELATIVE_ENERGY_KCAL_MOL")),
    ).toBeCloseTo(row.relative_energy_kcal_mol, 6);
  }
});
