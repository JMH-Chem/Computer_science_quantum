import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function openWorkbench(page: Page) {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
}
async function finishedJob(page: Page) {
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료", {
    timeout: 150000,
  });
  const id = await page.evaluate(() => localStorage.getItem("quantum-lab.job"));
  expect(id).toBeTruthy();
  const response = await page.request.get(`/api/jobs/${id}`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function downloadText(page: Page, label: string) {
  const promise = page.waitForEvent("download");
  if (label === "에너지 비교 CSV")
    await page.getByRole("button", { name: label, exact: true }).click();
  else await page.getByRole("link", { name: label, exact: true }).click();
  const download = await promise;
  return readFile((await download.path())!, "utf8");
}

test("advanced molecule: actual MP2, reference properties, report and reproducible archive", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByLabel("예제 선택").selectOption("water_mp2");
  await page.getByLabel("계산 이름").fill("물 MP2 <보고서 검증>");
  await expect(page.getByLabel("방법론")).toHaveValue("MP2");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const job = await finishedJob(page);
  expect(job.result.correlation.converged).toBe(true);
  expect(job.result.correlation_energy_hartree).toBeLessThan(0);
  expect(job.result.energy_hartree).toBeCloseTo(
    job.result.reference_energy_hartree + job.result.correlation_energy_hartree,
    10,
  );
  await page.getByRole("button", { name: "전자 상관", exact: true }).click();
  await expect(page.getByTestId("correlation-results")).toContainText(
    job.result.correlation_energy_hartree.toFixed(9),
  );
  await expect(page.locator(".volume-tools")).toContainText("RHF");
  await page.getByRole("button", { name: "물성·전하", exact: true }).click();
  await expect(
    page.getByTestId("atomic-charges").locator("tbody tr"),
  ).toHaveCount(3);
  expect(
    job.result.properties.mulliken_charges.reduce(
      (a: number, b: number) => a + b,
      0,
    ),
  ).toBeCloseTo(0, 8);
  const charges = await downloadText(page, "전하 데이터 CSV");
  expect(charges).toContain("mulliken");
  const dipole = await downloadText(page, "쌍극자 CSV");
  expect(dipole).toContain(
    "dipole_x_debye,dipole_y_debye,dipole_z_debye,magnitude_debye",
  );
  const components = dipole.trim().split(/\r?\n/)[1].split(",").map(Number);
  expect(Math.hypot(...components.slice(0, 3))).toBeCloseTo(components[3], 9);
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "계산 보고서", exact: true }).click();
  const report = await popup;
  await expect(
    report.getByText("쌍극자 모멘트 · 성분과 크기 / D"),
  ).toBeVisible();
  await expect(
    report.getByText("물 MP2 <보고서 검증>", { exact: false }).first(),
  ).toBeVisible();
  expect(await report.locator("script").count()).toBe(0);
  await report.close();
  const archivePromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "재현 자료 ZIP", exact: true }).click();
  const archive = await archivePromise;
  expect(archive.suggestedFilename()).toContain(".zip");
  const bytes = await readFile((await archive.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  await page.reload();
  await page.getByRole("button", { name: "전자 상관", exact: true }).click();
  await expect(page.getByTestId("correlation-results")).toBeVisible();
  await page.screenshot({
    path: "test-results/correlation-workspace.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("vibrations: optimized water becomes a new input, actual Hessian IR and mode illustration", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByLabel("예제 선택").selectOption("water_vibrations");
  await page.getByLabel("계산 작업").selectOption("optimize");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const optimized = await finishedJob(page);
  expect(optimized.result.geometry_converged).toBe(true);
  await page
    .getByRole("button", { name: "최종 구조로 새 계산", exact: true })
    .click();
  await expect(page.getByTestId("job-status")).toContainText("계산 준비");
  await page.getByLabel("계산 작업").selectOption("frequencies");
  await page.getByLabel("IR 세기 계산", { exact: false }).check();
  await page.getByRole("button", { name: "계산 시작" }).click();
  const job = await finishedJob(page);
  expect(job.id).not.toBe(optimized.id);
  expect(job.spec.atoms).toEqual(optimized.result.atoms);
  expect(job.result.vibrations.modes).toHaveLength(3);
  expect(job.result.vibrations.ir.computed).toBe(true);
  expect(job.result.vibrations.stationary).toBe(true);
  expect(job.result.vibrations.thermochemistry).toBeTruthy();
  await expect(page.locator(".volume-tools")).not.toContainText(
    "전체 상관 에너지와 계산 수준이 다릅니다",
  );
  await page
    .getByRole("button", { name: "진동·IR·열화학", exact: true })
    .click();
  await expect(
    page.getByTestId("vibration-modes").locator("tbody tr"),
  ).toHaveCount(3);
  await expect(page.getByTestId("thermochemistry")).toBeVisible();
  await expect(page.getByTestId("vibrational-results")).toContainText(
    job.result.vibrations.modes[0].frequency_cm1.toFixed(2),
  );
  await page
    .getByRole("button", { name: "진동 모드 2 선택", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "진동 모드 2 선택", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "모드 모식도 재생", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "모드 정지", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".vibration-view canvas")).toBeVisible();
  await expect(page.locator(".viewer-error")).toHaveCount(0);
  await page.getByLabel("IR 표시 폭").fill("35");
  const csv = await downloadText(page, "데이터 CSV");
  expect(csv).toContain("frequency");
  await page.screenshot({
    path: "test-results/vibrations-workspace.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "모드 정지", exact: true }).click();
  expect(errors).toEqual([]);
});

test("materials settings: expert k mesh stays selected in learning view", async ({
  page,
}) => {
  await openWorkbench(page);
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  const kmesh = page.getByLabel("k점 격자");
  await expect(kmesh.locator('option[value="4,4,4"]')).toHaveCount(0);
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await kmesh.selectOption("4,4,4");
  await expect(
    page.getByText("촘촘한 격자는 계산 시간과 메모리 사용량을 늘립니다."),
  ).toBeVisible();
  await page.getByRole("button", { name: "학습", exact: true }).click();
  await expect(kmesh).toHaveValue("4,4,4");
});

test("diamond: one k point gives no classification, then a real band path resolves a lower sampled gap", async ({
  page,
}) => {
  await openWorkbench(page);
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  const task = page.getByLabel("계산 작업", { exact: true });
  await task.selectOption("single_point");
  const start = page.getByRole("button", { name: "계산 시작", exact: true });
  await start.click();
  const one = await finishedJob(page);
  expect(one.result.sampled_band_edges.classification).toBe(
    "undetermined on one k-point",
  );
  const material = page.getByRole("button", {
    name: "DOS·결정 물성",
    exact: true,
  });
  await material.click();
  const gaps = page.getByRole("region", { name: "k점 표본별 밴드갭" });
  await expect(gaps).toContainText("k점 1개 · 판정 보류");
  await expect(gaps).not.toContainText("표본 직접갭");
  await expect(page.getByTestId("diamond-sampling-note")).toContainText(
    "다이아몬드는 간접갭 물질",
  );
  const submissions: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/jobs"))
      submissions.push(r.url());
  });
  await page
    .getByRole("button", { name: "같은 조건으로 밴드 경로 준비" })
    .click();
  await expect(task).toHaveValue("bands");
  await expect(page.getByTestId("job-status")).toHaveText("계산 준비");
  expect(submissions).toHaveLength(0);
  await start.click();
  const expanded = await finishedJob(page);
  expect(submissions).toHaveLength(1);
  for (const key of [
    "atoms",
    "lattice",
    "kmesh",
    "mesh",
    "basis",
    "pseudo",
    "method",
    "functional",
    "conv_tol",
    "max_cycle",
  ])
    expect(expanded.spec[key]).toEqual(one.spec[key]);
  const edges = expanded.result.sampled_band_edges;
  expect(edges.scf_mesh.indirect_gap_ev).toBeCloseTo(
    one.result.sampled_scf_gap_ev,
    5,
  );
  expect(edges.indirect_gap_ev).toBeLessThan(edges.scf_mesh.indirect_gap_ev);
  expect(edges.cbm.source).toBe("band_path");
  await material.click();
  await expect(gaps.locator("tbody tr")).toHaveCount(2);
  await expect(gaps).toContainText("표본 간접갭");
  await expect(gaps).toContainText(edges.indirect_gap_ev.toFixed(6));
  await expect(gaps).toContainText(edges.scf_mesh.indirect_gap_ev.toFixed(6));
  // A hidden overflow on the outer panel can mask a clipped table even when
  // the document fits the viewport. Check the panel and both tables directly.
  const panel = page.getByTestId("material-results");
  for (const width of [768, 375, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(
      panel.getByRole("region", {
        name: /k점 표본별 밴드갭|밴드 끝점의 분수 k 좌표/,
      }),
    ).toHaveCount(2);
    await expect
      .poll(() =>
        panel.evaluate((root) =>
          Math.max(
            ...[
              root,
              ...root.querySelectorAll(".band-sampling .table-wrap"),
            ].map((node) => node.scrollWidth - node.clientWidth),
          ),
        ),
      )
      .toBeLessThanOrEqual(1);
  }
  const report = await (
    await page.request.get(`/api/jobs/${expanded.id}/report`)
  ).text();
  expect(report).toContain("k점 1개 · 판정 보류");
  expect(report).toContain("표본 간접갭");
  expect(report).toContain("다이아몬드는 간접갭 물질");
});

test("materials: actual diamond DOS has correct states, band-edge labels and CSV", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const job = await finishedJob(page);
  const dos = job.result.sampled_dos;
  expect(dos.state_integral).toBeCloseTo(dos.expected_states, 4);
  expect(dos.electron_integral).toBeCloseTo(dos.expected_electrons, 4);
  await page
    .getByRole("button", { name: "DOS·결정 물성", exact: true })
    .click();
  await expect(page.getByTestId("material-results")).toContainText(
    job.result.crystal_properties.volume_angstrom3.toFixed(4),
  );
  const trace = await page
    .getByTestId("material-results")
    .locator(":scope > .js-plotly-plot")
    .evaluate((element) => {
      const data = (
        element as HTMLElement & { data: { x: number[]; y: number[] }[] }
      ).data;
      return { x: data[0].x, y: data[0].y };
    });
  expect(trace.x).toEqual(dos.energy_ev);
  expect(trace.y).toEqual(dos.density_states_per_ev);
  const csv = await downloadText(page, "데이터 CSV");
  expect(csv).toContain("energy_ev");
  await page.screenshot({
    path: "test-results/dos-workspace.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("active space and EOM: real NEVPT2 and EOM-CCSD with no invented absorption", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByLabel("예제 선택").selectOption("h2");
  await page.getByLabel("방법론").selectOption("NEVPT2");
  await expect(page.getByLabel("활성 전자 수")).toHaveValue("2");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const nevpt = await finishedJob(page);
  expect(nevpt.result.correlation.method).toBe("NEVPT2");
  await page.getByRole("button", { name: "전자 상관", exact: true }).click();
  await expect(page.getByTestId("correlation-results")).toContainText(
    "CAS(2, 2)",
  );
  await page.getByRole("button", { name: "조건 복사", exact: true }).click();
  await page.getByLabel("계산 작업").selectOption("eomccsd");
  await expect(page.getByLabel("방법론")).toHaveValue("CCSD");
  await page.getByLabel("계산할 여기 상태 수").fill("1");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const eom = await finishedJob(page);
  expect(eom.result.eom.converged).toBe(true);
  await page.getByRole("button", { name: "여기 상태", exact: true }).click();
  await expect(page.getByTestId("eom-states").locator("tbody tr")).toHaveCount(
    1,
  );
  await expect(page.getByTestId("eom-results")).toContainText(
    "oscillator strength·흡수 스펙트럼·NTO와 상태 수명은 계산하지 않았습니다",
  );
  await expect(
    page.getByRole("heading", { name: "흡수 스펙트럼과 상태도" }),
  ).toHaveCount(0);
  const csv = await downloadText(page, "데이터 CSV");
  expect(csv).toContain("energy_ev");
  expect(errors).toEqual([]);
});

test("TDHF: actual singlet roots rendered and method settings remain explicit", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWorkbench(page);
  await page.getByLabel("예제 선택").selectOption("formaldehyde_tdhf");
  await expect(page.getByLabel("방법론")).toHaveValue("HF");
  await page.getByRole("button", { name: "계산 시작" }).click();
  const job = await finishedJob(page);
  expect(job.result.excitations).toHaveLength(3);
  await page.getByRole("button", { name: "여기 상태", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "흡수 스펙트럼과 상태도" }),
  ).toBeVisible();
  await expect(page.locator(".result-content tbody tr")).toHaveCount(3);
  await page.getByRole("button", { name: "물성·전하", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("comparison diagnostics (UI fixtures): changed model, geometry and unconverged values never receive a delta", async ({
  page,
}) => {
  const source = (await (await page.request.get("/api/examples")).json()).find(
    (example: { id: string }) => example.id === "h2",
  ).spec;
  const fixture = (suffix: string, name: string, energy: number) => ({
    id: `10000000-0000-4000-8000-00000000000${suffix}`,
    status: "succeeded",
    created_at: "2026-11-13T16:00:00Z",
    updated_at: "2026-11-13T16:00:00Z",
    spec: { ...structuredClone(source), name },
    result: {
      converged: true,
      scf_converged: true,
      energy_hartree: energy,
      atoms: structuredClone(source.atoms),
      engine: { name: "UI fixture engine", version: "test" },
      provenance: {
        basis_provider: "UI fixture",
        basis_provider_version: "test",
        numpy_version: "test",
        libxc_version: "test",
      },
    },
  });
  const baseline = fixture("1", "기준 fixture", -1);
  const compatible = fixture("2", "다른 기저 fixture", -1.1);
  compatible.spec.basis = "def2-svp";
  compatible.spec.conv_tol = 1e-3;
  compatible.spec.max_cycle = 45;
  const geometry = fixture("3", "다른 구조 fixture", -1.2);
  geometry.spec.atoms[1].position[2] = 1.2;
  geometry.result.atoms[1].position[2] = 1.2;
  const method = fixture("4", "다른 방법 fixture", -1.3);
  method.spec.method = "DFT";
  const failed = fixture("5", "미수렴 fixture", -1.4);
  failed.spec.name = "=미수렴 fixture";
  failed.status = "unconverged";
  failed.result.converged = false;
  const missingVersion = fixture("6", "버전 누락 fixture", -1.5);
  missingVersion.result.provenance.numpy_version = "";
  const invalidGeometry = fixture("7", "좌표 누락 fixture", -1.6);
  invalidGeometry.result.atoms[0].position = [0, 0];
  const records = [
    baseline,
    compatible,
    geometry,
    method,
    failed,
    missingVersion,
    invalidGeometry,
  ];
  await page.addInitScript((id) => {
    localStorage.setItem("quantum-lab.job", id);
    localStorage.setItem("quantum-lab.view", "workbench");
  }, baseline.id);
  await page.route("**/api/jobs", (route) => route.fulfill({ json: records }));
  await page.route(`**/api/jobs/${baseline.id}`, (route) =>
    route.fulfill({ json: baseline }),
  );
  await page.route(`**/api/jobs/${baseline.id}/history`, (route) =>
    route.fulfill({ json: [] }),
  );
  await openWorkbench(page);
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await page.getByRole("button", { name: "계산 비교", exact: true }).click();
  const comparison = page.getByRole("region", { name: "에너지 비교표" });
  const rows = page.getByTestId("job-comparison").locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).not.toContainText("DFT grid");
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect
    .poll(() => comparison.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await expect(rows.filter({ hasText: "다른 기저 fixture" })).toContainText(
    "SCF 1e-3 Eh · 최대 45회",
  );
  await expect(rows.first()).toContainText(baseline.id.slice(0, 8));
  await page.getByRole("button", { name: "계산 기록 열기" }).click();
  const history = page
    .locator(".history-job")
    .filter({ hasText: "다른 기저 fixture" });
  await expect(history).toContainText(compatible.id.slice(0, 8));
  await expect(history).toContainText("SCF 1e-3 Eh");
  await page.getByRole("button", { name: "계산 기록 닫기" }).click();
  const filtered = await downloadText(page, "에너지 비교 CSV");
  expect(filtered.trim().split(/\r?\n/)).toHaveLength(3);
  expect(filtered).toContain("scf_tolerance_hartree");
  expect(filtered).toContain("reference_job_id");
  expect(filtered).toContain(compatible.id);
  expect(filtered).not.toContain(failed.id);
  expect(filtered).toContain("0.001,45,");
  expect(filtered).toContain("-0.10000000");
  await expect(
    rows
      .filter({ hasText: "다른 기저 fixture" })
      .getByTestId("comparison-delta"),
  ).toHaveText("-0.100000000");
  await page.getByLabel("비교 가능한 계산만 보기").uncheck();
  await expect(rows).toHaveCount(7);
  const all = await downloadText(page, "에너지 비교 CSV");
  expect(all.trim().split(/\r?\n/)).toHaveLength(8);
  expect(all).toContain("'=미수렴 fixture");
  expect(all).toContain(',"false","최종 수렴 에너지 없음"');
  expect(all).toContain(',"false","최종 구조·원자 순서가 다름');
  for (const name of [
    "다른 구조 fixture",
    "다른 방법 fixture",
    "미수렴 fixture",
  ]) {
    await expect(
      rows.filter({ hasText: name }).getByTestId("comparison-delta"),
    ).toHaveText("—");
  }
});
