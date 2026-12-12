import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("stored periodic calculations give a reproducible neutral substitution energy", async ({
  page,
}) => {
  async function calculate(second: string) {
    const a = 3.5668;
    const submit = await page.request.post("/api/jobs", {
      data: {
        name: `결함 비교 C${second}`,
        domain: "crystal",
        task: "single_point",
        method: "DFT",
        basis: "gth-szv",
        mesh: [15, 15, 15],
        threads: 1,
        atoms: [
          { symbol: "C", position: [0, 0, 0] },
          { symbol: second, position: [a / 4, a / 4, a / 4] },
        ],
        lattice: [
          [0, a / 2, a / 2],
          [a / 2, 0, a / 2],
          [a / 2, a / 2, 0],
        ],
      },
    });
    expect(submit.ok()).toBeTruthy();
    const { id } = await submit.json();
    const read = async () => (await page.request.get(`/api/jobs/${id}`)).json();
    await expect
      .poll(async () => (await read()).status, { timeout: 75000 })
      .toBe("succeeded");
    return read();
  }
  const clean = await calculate("C"),
    defect = await calculate("Si");
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  await page.getByRole("button", { name: "계산 비교", exact: true }).click();
  const panel = page.getByTestId("material-balance");
  await panel.locator("summary").click();
  const selects = panel.getByRole("combobox");
  await selects.nth(0).selectOption("defect");
  await selects.nth(1).selectOption(defect.id);
  await selects.nth(2).selectOption(clean.id);
  await panel.getByRole("button", { name: /C의 μ 채우기/ }).click();
  const muC = Number(
    await panel.getByRole("spinbutton", { name: /^C / }).inputValue(),
  );
  expect(muC).toBeCloseTo(
    (clean.result.energy_hartree * 27.211386024367243) / 2,
    7,
  );
  await panel.getByRole("spinbutton", { name: /^Si / }).fill("-105");
  await panel.getByRole("button", { name: "조건 확인 후 계산" }).click();
  const expected =
    (defect.result.energy_hartree - clean.result.energy_hartree) *
      27.211386024367243 +
    muC +
    105;
  await expect(panel.getByRole("status")).toContainText(
    `${expected.toFixed(6)} eV/셀`,
  );
  const pending = page.waitForEvent("download");
  await panel.getByRole("link", { name: /JSON 저장/ }).click();
  const download = await pending;
  const report = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(report.sources.reference.job_id).toBe(clean.id);
  expect(report.sources.target.job_id).toBe(defect.id);
  expect(report.atom_changes).toEqual({ C: -1, Si: 1 });
  expect(report.formation_energy_ev).toBeCloseTo(expected, 7);
  await selects.nth(0).selectOption("surface");
  await expect(panel.getByRole("status")).toHaveCount(0);
});
