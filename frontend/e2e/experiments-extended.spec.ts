import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

async function selectTemplate(page: Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "학습 실험", exact: true }).click();
  await page.getByLabel("학습 실험 주제", { exact: true }).selectOption(id);
}
async function runExperiment(page: Page, count: number) {
  await page
    .getByRole("button", { name: `${count}개 조건 비교 시작`, exact: true })
    .click();
  await expect(page.getByTestId("experiment-status")).toContainText(
    `${count}개 계산 완료`,
    { timeout: 170000 },
  );
  const id = await page.evaluate(() =>
    localStorage.getItem("quantum-lab.experiment"),
  );
  expect(id).toBeTruthy();
  const response = await page.request.get(`/api/experiments/${id}`);
  expect(response.ok()).toBe(true);
  return response.json();
}
async function plotValues(page: Page) {
  return page
    .locator(".lab-observations .js-plotly-plot")
    .evaluate((element) => {
      const chart = element as HTMLElement & {
        data: {
          x: (number | string)[];
          y: (number | null)[];
          connectgaps: boolean;
        }[];
      };
      return {
        x: chart.data[0].x,
        y: chart.data[0].y,
        connectgaps: chart.data[0].connectgaps,
      };
    });
}

test("extended experiments: actual integration-grid comparison and frozen historical conditions", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await selectTemplate(page, "water_grid_v1");
  await expect(
    page.getByRole("heading", {
      name: "물의 적분 격자를 촘촘하게 하면?",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".lab-variable")).toContainText("적분 격자");
  await expect(page.locator(".lab-prediction h2")).toContainText("전체 에너지");
  await page.getByRole("button", { name: "낮아졌다가 높아져요" }).click();
  const experiment = await runExperiment(page, 3);
  expect(experiment.prediction).toBe("valley");
  expect(experiment.analysis.prediction_matches).toBe(true);
  await expect(page.getByText(/가장 낮은 값이 나온 격자/)).toBeVisible();
  expect(experiment.definition.variable).toBe("grid_level");
  expect(experiment.definition.values).toEqual([1, 3, 5]);
  expect(
    experiment.jobs.map(
      (job: { spec: { grid_level: number } }) => job.spec.grid_level,
    ),
  ).toEqual([1, 3, 5]);
  expect(
    new Set(
      experiment.jobs.map((job: { spec: { basis: string } }) => job.spec.basis),
    ).size,
  ).toBe(1);
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { energy_hartree: number }) => row.energy_hartree,
      ),
    );
  expect((await plotValues(page)).x).toEqual(
    experiment.rows.map((row: { label: string }) => row.label),
  );
  const plot = page.locator(".lab-observations .js-plotly-plot");
  const points = plot.locator(".scatterlayer path.point");
  await expect(points).toHaveCount(3);
  const energies = await page
    .getByTestId("experiment-energy")
    .allTextContents();
  expect(energies[1]).not.toBe(energies[2]);
  await plot.scrollIntoViewIfNeeded();
  for (const index of [1, 2]) {
    // Plotly handles pointer events on a transparent layer over the markers.
    await points.nth(index).hover({ force: true });
    await expect(plot.locator(".hoverlayer .hovertext")).toContainText(
      energies[index] + " Eh",
    );
  }
  const originalId = experiment.id;
  await page.reload();
  await expect(page.getByTestId("experiment-status")).toContainText(
    "3개 계산 완료",
  );
  await expect(page.getByLabel("학습 실험 주제", { exact: true })).toHaveValue(
    "water_grid_v1",
  );
  await page
    .getByLabel("학습 실험 주제", { exact: true })
    .selectOption("water_functional_v1");
  await expect(page.getByTestId("experiment-table")).toHaveCount(0);
  await expect(page.locator(".lab-variable")).toContainText("PBE0");
  await page
    .getByLabel("저장된 실험", { exact: true })
    .selectOption(originalId);
  await expect(page.getByLabel("학습 실험 주제", { exact: true })).toHaveValue(
    "water_grid_v1",
  );
  await expect(page.getByTestId("experiment-status")).toContainText(
    "3개 계산 완료",
  );
  await page.screenshot({
    path: "test-results/experiment-grid.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("extended experiments: actual H2 scan connects numeric samples to structures without claiming dynamics", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await selectTemplate(page, "hydrogen_dissociation_v1");
  await page.getByRole("button", { name: "낮아졌다가 높아져요" }).click();
  const experiment = await runExperiment(page, 5);
  expect(experiment.prediction).toBe("valley");
  expect(experiment.analysis.prediction_matches).toBe(true);
  await expect(page.locator(".lab-findings")).toContainText(
    "낮아졌다가 높아졌습니다",
  );
  const distances = [0.5, 0.74, 1, 1.5, 2];
  expect(experiment.definition.values).toEqual(distances);
  expect(experiment.rows.map((row: { value: number }) => row.value)).toEqual(
    distances,
  );
  await expect.poll(async () => (await plotValues(page)).x).toEqual(distances);
  expect((await plotValues(page)).y).toEqual(
    experiment.rows.map(
      (row: { energy_hartree: number }) => row.energy_hartree,
    ),
  );
  expect((await plotValues(page)).connectgaps).toBe(false);
  const structure = page.getByLabel("표시할 계산 구조", { exact: true });
  await structure.selectOption(experiment.rows[4].job_id);
  await expect(page.getByTestId("scan-structure-caption")).toContainText(
    experiment.rows[4].label,
  );
  await expect(page.getByTestId("scan-structure-caption")).toContainText(
    "실제 시간 궤적이 아닙니다",
  );
  await page.locator(".lab-coordinate-details summary").click();
  await expect(
    page.locator(".lab-coordinate-details tbody tr").nth(1),
  ).toContainText("2.000");
  await page
    .getByRole("button", { name: "구조 순서대로 보기", exact: true })
    .click();
  await expect
    .poll(() => structure.inputValue(), { timeout: 5000 })
    .not.toBe(experiment.rows[4].job_id);
  await page
    .getByRole("button", { name: "구조 순서 보기 멈춤", exact: true })
    .click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "실험 JSON 저장", exact: true }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(exported.definition.variable).toBe("bond_distance");
  expect(exported.definition.expected_specs).toHaveLength(5);
  expect(exported.rows).toEqual(experiment.rows);
  await page.screenshot({
    path: "test-results/experiment-scan.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("extended experiments: actual crystal FFT comparison preserves cell and per-atom energies", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await selectTemplate(page, "diamond_mesh_v1");
  await page.getByRole("button", { name: "낮아졌다가 높아져요" }).click();
  const experiment = await runExperiment(page, 3);
  expect(experiment.analysis.turning_pattern).toBe("valley");
  expect(experiment.analysis.prediction_matches).toBe(true);
  expect(experiment.domain).toBe("crystal");
  expect(
    experiment.jobs.map((job: { spec: { mesh: number[] } }) => job.spec.mesh),
  ).toEqual([
    [15, 15, 15],
    [21, 21, 21],
    [27, 27, 27],
  ]);
  for (const row of experiment.rows) {
    expect(row.comparable).toBe(true);
    expect(row.energy_per_atom_hartree).toBeCloseTo(row.energy_hartree / 2, 11);
  }
  await page
    .getByLabel("실험 그래프 지표", { exact: true })
    .selectOption("energy_per_atom");
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { energy_per_atom_hartree: number }) =>
          row.energy_per_atom_hartree,
      ),
    );
  await expect(page.getByTestId("experiment-table")).toContainText(
    "셀 에너지 / Eh",
  );
  await expect(page.getByTestId("experiment-table")).toContainText(
    "원자당 / Eh",
  );
  await page
    .getByLabel("실험 그래프 지표", { exact: true })
    .selectOption("delta_per_atom");
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { delta_previous_per_atom_hartree: number | null }) =>
          row.delta_previous_per_atom_hartree,
      ),
    );
  await page.screenshot({
    path: "test-results/experiment-crystal.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("one browser JSON replays all eight water geometries at the chosen bond length without importing energies", async ({
  page,
}) => {
  await page.goto("/guide.html#molecule");
  const run = page.getByRole("button", { name: "분자 에너지 계산하기" });
  await run.click();
  await expect(page.getByTestId("molecule-energy")).toBeVisible();
  await page.getByLabel("물 분자 결합 길이").press("ArrowRight");
  await expect(page.getByLabel("물 분자 결합 길이")).toHaveValue("0.9573");
  await run.click();
  await page.getByRole("button", { name: "각도 8개 비교 계산" }).click();
  const rows = page
    .getByRole("region", { name: "구조별 계산 비교표" })
    .locator("tbody tr");
  await expect(rows).toHaveCount(8);
  const mixed = page.getByRole("checkbox", { name: /다른 O–H 길이/ });
  await mixed.check();
  await expect(rows).toHaveCount(9);
  await expect(page.locator(".measurement-plots")).toHaveCount(0);
  await mixed.uncheck();
  await expect(rows).toHaveCount(8);
  const points = await rows.evaluateAll((list) =>
    list.map((tr) =>
      Array.from(tr.querySelectorAll("td"), (cell) => Number(cell.textContent)),
    ),
  );
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "각도 8개 입력 JSON 저장" }).click();
  const saved = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(saved.samples).toHaveLength(8);
  expect(saved.oh_length_angstrom).toBe(0.9573);
  await page.goto("/");
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/(jobs|experiments)$/.test(r.url()))
      sent.push(r.url());
  });
  const upload = async (record: unknown) =>
    page.getByLabel("구조 또는 계산 입력 파일").setInputFiles({
      name: "water-angle.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(record)),
    });
  const invalid = structuredClone(saved);
  invalid.samples[3].atoms[1].position[0] += 0.01;
  await upload(invalid);
  await expect(page.getByRole("alert")).toContainText("물 실험의 8개 각도");
  expect(sent).toHaveLength(0);
  await upload({ ...saved, energy_hartree: -1234 });
  await expect(page.getByLabel("학습 실험 주제", { exact: true })).toHaveValue(
    "water_angle_v1",
  );
  await expect(
    page.getByText(/브라우저의 8개 결합각과 O–H 0.9573 Å/),
  ).toBeVisible();
  expect(sent).toHaveLength(0);
  const experiment = await runExperiment(page, 8);
  expect(sent).toHaveLength(1);
  expect(experiment.definition.oh_length_angstrom).toBe(0.9573);
  for (const [index, point] of points.entries()) {
    const row = experiment.rows[index];
    expect(row.comparable).toBe(true);
    expect(row.angle_degrees).toBe(point[0]);
    expect(row.oh_length_angstrom).toBe(point[1]);
    expect(row.basis_source).toBe("Basis Set Exchange");
    expect(Math.abs(row.dipole_magnitude_debye - point[2])).toBeLessThan(
      0.000055,
    );
    expect(Math.abs(row.energy_hartree - point[4])).toBeLessThan(1e-7);
    expect(experiment.definition.expected_specs[index].atoms).toEqual(
      saved.samples[index].atoms,
    );
  }
  await page.reload();
  await expect(
    page.getByText("O–H 0.9573 Å 고정", { exact: false }).first(),
  ).toBeVisible();
});

test("water angle exercise reports computed dipoles and a fixed 104.5 degree energy reference", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "빠른 체험", exact: true }).click();
  await page.getByRole("tab", { name: "분자 계산" }).click();
  await page.getByRole("button", { name: "물의 결합각 8개 비교하기" }).click();
  await expect(page.getByLabel("학습 실험 주제", { exact: true })).toHaveValue(
    "water_angle_v1",
  );
  await page.getByRole("button", { name: "낮아졌다가 높아져요" }).click();
  const experiment = await runExperiment(page, 8);
  expect(experiment.analysis.prediction_matches).toBe(true);
  const angles = [90, 95, 100, 104.5, 110, 120, 150, 180];
  expect(experiment.values).toEqual(angles);
  expect(experiment.rows[3].dipole_magnitude_debye).toBeCloseTo(1.72593, 4);
  expect(experiment.rows[7].dipole_magnitude_debye).toBeCloseTo(0, 5);
  expect(experiment.rows[7].delta_vs_104_5_kj_mol).toBeCloseTo(294.161, 2);
  await expect(page.locator(".lab-findings")).toContainText("100°");
  await page.getByLabel("실험 그래프 지표").selectOption("dipole");
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { dipole_magnitude_debye: number }) => row.dipole_magnitude_debye,
      ),
    );
  expect((await plotValues(page)).x).toEqual(angles);
  await page
    .getByLabel("표시할 계산 구조", { exact: true })
    .selectOption(experiment.rows[7].job_id);
  await expect(page.getByTestId("scan-structure-caption")).toContainText(
    "180°",
  );
  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "실험 CSV 저장" }).click();
  const csv = await readFile(await (await downloaded).path(), "utf8");
  expect(csv).toContain(
    "dipole_magnitude_debye,angle_degrees,oh_length_angstrom,delta_vs_104_5_kj_mol",
  );
  expect(csv.trim().split(/\r?\n/)).toHaveLength(9);
  expect(csv).toContain(",180,0.9572,294.16");
});

test("functional predictions compare dipole magnitudes without ranking by total energy", async ({
  page,
}) => {
  await selectTemplate(page, "water_functional_v1");
  await page.getByRole("button", { name: "PBE0", exact: true }).click();
  const experiment = await runExperiment(page, 3);
  expect(experiment.analysis.prediction_matches).toBe(true);
  await expect(page.getByLabel("실험 그래프 지표")).toHaveValue("dipole");
  await expect(page.locator(".lab-observations")).toContainText("정확도 순위");
  expect(experiment.rows[1].dipole_magnitude_debye).toBeCloseTo(2.0109, 3);
  const metric = page.getByLabel("실험 그래프 지표");
  await page.reload();
  await expect(page.getByTestId("experiment-status")).toContainText(
    "3개 계산 완료",
  );
  await expect(metric).toHaveValue("dipole");
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { dipole_magnitude_debye: number }) => row.dipole_magnitude_debye,
      ),
    );
  await metric.selectOption("energy");
  await expect
    .poll(async () => (await plotValues(page)).y)
    .toEqual(
      experiment.rows.map(
        (row: { energy_hartree: number }) => row.energy_hartree,
      ),
    );
  const history = page.getByLabel("저장된 실험", { exact: true });
  await history.selectOption("");
  await expect(page.getByTestId("experiment-table")).toHaveCount(0);
  await history.selectOption(experiment.id);
  await expect(metric).toHaveValue("dipole");
});
