import { expect, test, type Page } from "@playwright/test";
import type { AnalysisResult } from "../src/Analysis";
import type { EmissionResult } from "../src/Emission";
import type { Job } from "../src/types";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
});

async function run(page: Page, task: "analysis" | "emission") {
  await expect(page.getByLabel("계산 작업", { exact: true })).toHaveValue(task);
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/api/jobs"),
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const { id } = await response.json();
  let job: Job;
  await expect
    .poll(
      async () => {
        job = await (await page.request.get("/api/jobs/" + id)).json();
        return job.status;
      },
      { timeout: 145_000, intervals: [250, 500, 1000] },
    )
    .not.toMatch(/^(running|queued)$/);
  expect(job!.status, JSON.stringify(job!.error)).toBe("succeeded");
  const analysis = job!.result?.analysis;
  const expected =
    task === "emission"
      ? "수렴 완료"
      : analysis?.kind === "convergence"
        ? analysis.passed
          ? "허용 차이 이내"
          : "추가 세분 필요"
        : "분석 완료";
  await expect(page.getByTestId("job-status")).toContainText(expected);
  await expect(page.getByText("PySCF undefined")).toHaveCount(0);
  const structure = task === "analysis" ? "입력 구조" : "들뜬상태 최적 구조";
  await expect(page.locator(".structure-panel .small-tag")).toHaveText(
    structure,
  );
  await expect(
    page.getByRole("button", { name: structure + "로 새 계산", exact: true }),
  ).toBeVisible();
  const figure = page.getByTestId("workflow-chart");
  await expect(figure.locator(".js-plotly-plot")).toBeVisible();
  await expect(page.getByText("표시할 SCF 반복 기록이 없습니다.")).toHaveCount(
    0,
  );
  const panel = page.getByTestId(task + "-results");
  await expect(panel).toBeVisible();
  const link = await panel
    .getByRole("link", { name: /JSON/ })
    .getAttribute("href");
  expect(link).toBe(`/api/jobs/${id}/artifacts/${task}.json`);
  const json = await page.request.get(link!);
  expect(json.ok()).toBeTruthy();
  expect(await json.json()).toEqual(job!.result![task]);
  return { panel, result: job!.result![task]! };
}
async function analysis<K extends AnalysisResult["kind"]>(page: Page, kind: K) {
  await expect(page.getByLabel("분석 항목")).toHaveValue(kind);
  const { panel, result } = await run(page, "analysis");
  expect(result).toMatchObject({ kind });
  return { panel, data: result as Extract<AnalysisResult, { kind: K }> };
}

test("water dimer counterpoise shows the five energies and ghost-basis correction", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("water_counterpoise");
  await expect(
    page.getByLabel("조각 A의 원자 번호", { exact: false }),
  ).toHaveValue("1, 2, 3");
  const { panel, data } = await analysis(page, "counterpoise");
  const bars = await page
    .getByTestId("workflow-chart")
    .locator(".js-plotly-plot")
    .evaluate(
      (node) => (node as HTMLElement & { data: { y: number[] }[] }).data[0].y,
    );
  expect(bars).toEqual([data.uncorrected_kcal_mol, data.corrected_kcal_mol]);
  const e = data.energies_hartree;
  expect(data.corrected_kcal_mol).toBeCloseTo(
    (e.AB - e.A_AB - e.B_AB) * 627.509474,
    5,
  );
  expect(data.correction_kcal_mol).toBeGreaterThan(0);
  expect(data.spaces.A_AB.electrons).toBe(data.spaces.A.electrons);
  expect(data.spaces.A_AB.basis_functions).toBe(data.spaces.AB.basis_functions);
  await expect(panel.locator("tbody tr")).toHaveCount(5);
  await expect(panel).toContainText(
    data.corrected_kcal_mol.toFixed(5) + " kcal/mol",
  );
});

test("stretched H2 reveals spin instability and MP2 occupations", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("h2_stability");
  const { panel, data } = await analysis(page, "stability");
  expect(data.external_stable).toBe(false);
  expect(
    data.mp2_natural_occupations!.reduce((n, value) => n + value, 0),
  ).toBeCloseTo(2, 8);
  await expect(panel).toContainText("외부 불안정");
  await expect(panel).toContainText(
    data.mp2_natural_occupations![0].toFixed(5),
  );
  await page.reload();
  await expect(panel).toContainText("외부 불안정");
  await page.getByRole("button", { name: "수렴 과정", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "계산 기록 열기" }).click();
  await page.locator(".history-job.selected").click();
  await expect(panel).toContainText("외부 불안정");
});

test("water GIAO shielding has equivalent hydrogens and uses the user reference for shifts", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("water_nmr");
  await page.getByLabel("H 기준 차폐", { exact: false }).fill("31.3");
  const { panel, data } = await analysis(page, "nmr");
  const [o, h1, h2] = data.rows;
  expect(o.shift_ppm).toBeNull();
  expect(h1.isotropic_ppm).toBeCloseTo(h2.isotropic_ppm, 5);
  expect(h1.shift_ppm).toBeCloseTo(31.3 - h1.isotropic_ppm, 8);
  await expect(panel).toContainText(h1.shift_ppm!.toFixed(4));
  await panel.getByText(/H2 · 자기 차폐 텐서/).click();
  await expect(
    panel.getByText(h1.tensor_ppm[0][0].toFixed(4), { exact: true }).first(),
  ).toBeVisible();
});

test("water property sampling evaluates the requested basis sequence and exports CSV", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("예제 선택").selectOption("water_convergence");
  await expect(page.getByLabel("관심 물성")).toHaveValue("dipole");
  const { panel, data } = await analysis(page, "convergence");
  const navigation = page.getByRole("navigation", { name: "결과 탐색" });
  await expect(
    navigation.getByRole("button", { name: "연구 계산 결과" }),
  ).toHaveAttribute("aria-current", "true");
  expect(
    await navigation.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("workflow-value")).toContainText(
    data.rows.at(-1)!.delta!.toPrecision(5),
  );
  expect(data.unit).toBe("D");
  expect(data.rows.map((r) => r.setting)).toEqual([
    "sto-3g",
    "6-31g",
    "6-31g*",
  ]);
  expect(data.rows[0].delta).toBeNull();
  for (const [i, row] of data.rows.slice(1).entries()) {
    expect(row.delta).toBeCloseTo(Math.abs(row.value - data.rows[i].value), 8);
    expect(row.within_tolerance).toBe(row.delta! <= data.tolerance);
  }
  await expect(panel.locator("tbody tr")).toHaveCount(3);
  await expect(panel).toContainText(
    data.passed ? "허용 차이 이내" : "추가 세분 필요",
  );
  const url = await panel
    .getByRole("link", { name: "CSV", exact: true })
    .getAttribute("href");
  const csv = await page.request.get(url!);
  expect(csv.ok()).toBeTruthy();
  expect(await csv.text()).toContain("6-31g*");
});

test("LiH absorption and emission show the Stokes shift and state-following record", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("lih_emission");
  await expect(page.getByLabel("진동에 따른 흡수·방출선 추정")).toBeChecked();
  const { panel, result } = await run(page, "emission");
  const data = result as EmissionResult;
  const steps = data.excited_steps;
  const first = steps[0],
    last = steps[steps.length - 1];
  expect(first.energy_ev).toBeCloseTo(4.09866, 2);
  expect(last.energy_ev).toBeCloseTo(3.66177, 2);
  expect(data.stokes_shift_ev).toBeCloseTo(first.energy_ev - last.energy_ev, 8);
  expect(data.radiative!.lifetime_ns).toBeGreaterThan(0);
  expect(data.vibronic!.lines.length).toBeGreaterThan(1);
  await expect(panel).toContainText(
    "Stokes 이동 " + data.stokes_shift_ev.toFixed(4),
  );
  const transitions = panel.getByRole("table", { name: "수직 흡수와 방출" });
  await expect(transitions).toContainText(last.wavelength_nm.toFixed(2));
  await panel.getByText(/들뜬상태 추적 기록/).click();
  await expect(
    panel
      .getByRole("table", { name: "전이밀도 상태 추적" })
      .locator("tbody tr"),
  ).toHaveCount(steps.length);
});

test("LiH wavepacket inspection follows the final time and populations from the saved result", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("lih_wavepacket");
  await expect(page.getByLabel("LiH의 두 상태 핵 파동묶음 계산")).toBeChecked();
  const { panel, result } = await run(page, "emission");
  const packet = (result as EmissionResult).wavepacket!;
  const viewer = panel.getByTestId("wavepacket-results");
  const slider = viewer.getByRole("slider");
  await expect(slider).toHaveValue("0");
  await slider.press("End");
  const i = packet.time_fs.length - 1;
  expect(packet.time_fs[i]).toBe(30);
  expect(packet.lower_population[i] + packet.upper_population[i]).toBeCloseTo(
    1,
    8,
  );
  await expect(viewer).toContainText("30 fs");
  await expect(viewer).toContainText(
    packet.mean_r_angstrom[i].toFixed(3) + " Å",
  );
  await expect(viewer).toContainText(
    "X " + (100 * packet.lower_population[i]).toFixed(5) + "%",
  );
});

test("molecular GW and BSE resolve separate gaps and export the states", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("water_gw");
  const bse = page.getByLabel("단일항 BSE 여기 계산");
  await bse.uncheck();
  await expect(page.getByLabel("BSE에 Tamm")).toBeDisabled();
  await bse.check();
  const { panel, data } = await analysis(page, "gw_bse");
  expect(data.gap_ev).toBeCloseTo(16.78235, 3);
  await expect(
    panel.getByRole("table", { name: "단일항 여기" }).locator("tbody tr"),
  ).toHaveCount(40);
  const csv = await panel
    .getByRole("link", { name: "BSE CSV" })
    .getAttribute("href");
  expect(
    (await (await page.request.get(csv!)).text()).trim().split("\n"),
  ).toHaveLength(41);
  const report = await page.request.get(
    csv!.replace("/artifacts/bse.csv", "/report"),
  );
  expect(report.ok()).toBeTruthy();
  expect(await report.text()).toContain("BSE");
});

test("molecular DMRG shows active space and sweep diagnostics", async ({
  page,
}) => {
  test.skip(
    process.env.QUANTUM_LAB_REAL_DMRG !== "1",
    "Optional block2 dependency",
  );
  await page.getByLabel("예제 선택").selectOption("water_dmrg");
  await page.getByLabel("최대 결합 차원").fill("32");
  const { panel, data } = await analysis(page, "dmrg");
  expect(data.rows.at(-1)!.energy_hartree).toBeCloseTo(-74.9705031, 6);
  await expect(panel).toContainText("스윕 수렴 확인");
});

test("molecular real-time propagation shows time and energy response", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("h2_realtime");
  const { panel, data } = await analysis(page, "real_time");
  expect(data.rows.length).toBe(257);
  expect(data.energy_range_hartree).toBeLessThan(1e-8);
  await expect(panel.locator(".js-plotly-plot")).toBeVisible();
  const link = await panel
    .getByRole("link", { name: "응답 CSV" })
    .getAttribute("href");
  expect(
    (await (await page.request.get(link!)).text()).trim().split("\n"),
  ).toHaveLength(data.spectrum.energy_ev.length + 1);
});

test("molecular Ehrenfest trajectory allows per-atom velocities and frame inspection", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("h3plus_motion");
  await page.getByLabel("원자별 초기 속도 지정").check();
  await page.getByLabel("H1 x", { exact: true }).fill("0.001");
  const { panel, data } = await analysis(page, "ehrenfest");
  expect(data.rows).toHaveLength(21);
  await panel.getByRole("slider", { name: /핵 궤적/ }).press("End");
  await expect(panel).toContainText("0.400 fs");
  await expect(panel.locator(".viewer-shell canvas").first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});

test("molecular internal conversion estimates yield and reveals width dependence", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("lih_emission");
  await page.getByLabel("S₁ 내부전환 속도와 형광 수율 추정").check();
  await expect(page.getByLabel("비복사 속도 /")).toHaveCount(0);
  const { panel, result } = await run(page, "emission");
  const data = result as EmissionResult;
  expect(data.internal_conversion!.rate_per_second).toBeGreaterThan(0);
  expect(data.kinetics!.estimated_internal_conversion_per_second).toBe(
    data.internal_conversion!.rate_per_second,
  );
  await expect(
    panel
      .getByRole("table", { name: "선폭별 내부전환 추정" })
      .locator("tbody tr"),
  ).toHaveCount(3);
  await expect(panel).toContainText(">99.999%");
});
