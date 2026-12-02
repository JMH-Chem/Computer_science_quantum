import { expect, test, type Page } from "@playwright/test";
import type { Job } from "../src/types";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
});

async function example(page: Page, id: string) {
  await page.getByLabel("예제 선택").selectOption(id);
}

async function submit(page: Page) {
  const pending = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/jobs") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as Job;
}

async function result(
  page: Page,
  id: string,
  expected = "succeeded",
  timeout = 155_000,
) {
  let job: Job;
  await expect
    .poll(
      async () => {
        job = await (await page.request.get("/api/jobs/" + id)).json();
        return job.status;
      },
      { timeout, intervals: [300, 700, 1200] },
    )
    .toBe(expected);
  await expect(page.getByTestId("job-status")).toContainText(
    expected === "succeeded" ? "수렴 완료" : "미수렴",
  );
  return job!;
}
async function artifact(page: Page, label: string, contents: string) {
  const href = await page
    .getByRole("link", { name: label, exact: true })
    .getAttribute("href");
  const response = await page.request.get(href!);
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain(contents);
}

test("scientific methods: relaxed scan range, stored structures and skipped targets", async ({
  page,
}) => {
  await example(page, "butane_pes");
  await expect(page.getByLabel("구속 좌표", { exact: true })).toHaveValue(
    "dihedral",
  );
  await expect(page.getByLabel("구속 원자 4")).toHaveValue("4");
  await page.getByRole("button", { name: /한 바퀴/ }).click();
  await expect(page.getByLabel("목표값 / °", { exact: true })).toHaveValue(
    /-180, -150.*180/,
  );

  await example(page, "h2");
  await page.getByLabel("계산 작업", { exact: true }).selectOption("pes_scan");
  await page.getByLabel("목표 입력 방식").selectOption("range");
  await page.getByLabel("시작값", { exact: true }).fill("0.70");
  await page.getByLabel("끝값", { exact: true }).fill("0.80");
  await page.getByLabel("간격", { exact: true }).fill("0.05");
  const job = await submit(page);
  expect(job.spec.pes_scan?.targets).toEqual([0.7, 0.75, 0.8]);
  await result(page, job.id);
  const panel = page.getByTestId("pes-results");
  await expect(
    panel.getByRole("table", { name: "PES 목표별 결과" }).locator("tbody tr"),
  ).toHaveCount(3);
  await expect(
    panel.getByLabel("거리 / Å 대 상대 에너지 / kcal·mol⁻¹ 그래프"),
  ).toBeVisible();
  await expect(page.getByLabel("3D 표시 종류")).toHaveCount(0);
  await artifact(page, "스캔 CSV", "relative_energy_kcal_mol");
  await panel.getByLabel("저장 구조").selectOption("2");
  await panel.getByRole("button", { name: "선택한 구조로 새 계산" }).click();
  await expect(page.getByLabel("계산 작업", { exact: true })).toHaveValue(
    "single_point",
  );
  const next = await submit(page);
  expect(next.spec.pes_scan).toBeFalsy();

  await example(page, "water");
  await page.getByLabel("계산 작업", { exact: true }).selectOption("pes_scan");
  await page.getByLabel("구속 좌표", { exact: true }).selectOption("angle");
  await page.getByLabel("구속 원자 1").selectOption("2");
  await page.getByLabel("구속 원자 2").selectOption("1");
  await page.getByLabel("목표값 / °", { exact: true }).fill("120, 125");
  await page.getByLabel("최적화 최대 단계", { exact: false }).fill("1");
  const incomplete = await submit(page);
  await result(page, incomplete.id, "unconverged");
  await expect(panel.getByRole("table").getByText("미실행")).toBeVisible();
});

test("scientific methods: IRC endpoints produce directional temperature-dependent rates", async ({
  page,
}) => {
  await example(page, "ammonia_tst");
  const temperatures = page.getByLabel("TST 온도 / K");
  await temperatures.fill("298.15, 298.15");
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByText(/서로 다른 값 1~12개/)).toBeVisible();
  await temperatures.fill("250, 350");
  const job = await submit(page);
  expect(job.spec.tst_temperatures_kelvin).toEqual([250, 350]);
  await result(page, job.id);
  const rows = page
    .getByRole("table", { name: "온도별 단분자 속도" })
    .locator("tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: "순방향 끝점" })).toHaveCount(2);
  await expect(rows.filter({ hasText: "역방향 끝점" })).toHaveCount(2);
  await artifact(page, "속도 CSV", "activation_gibbs_kj_mol");
  await page.reload();
  await expect(temperatures).toHaveValue("250, 350");
});

test("scientific methods: corrected optimization retains solvent and dispersion across compatible tasks", async ({
  page,
}) => {
  await example(page, "water_solvent_optimize");
  const task = page.getByLabel("계산 작업", { exact: true });
  await task.selectOption("single_point");
  await task.selectOption("optimize");
  await expect(page.getByLabel("암시적 용매", { exact: true })).toHaveValue(
    "water",
  );
  await expect(page.getByLabel("분산 보정", { exact: true })).toHaveValue(
    "d3bj",
  );
  const job = await submit(page);
  const completed = await result(page, job.id);
  expect(completed.result!.optimization!.length).toBeGreaterThan(1);
  await expect(page.getByTestId("solvation-results")).toContainText("ddCOSMO");
  await expect(page.getByTestId("dispersion-results")).toContainText("D3(BJ)");
  await expect(page.getByLabel("최적화 단계 선택")).toBeVisible();
  await page.getByText("단계별 에너지와 기울기", { exact: true }).click();
  await expect(
    page.getByRole("table", { name: "보정 최적화 단계" }).locator("tbody tr"),
  ).toHaveCount(completed.result!.optimization!.length);
  await task.selectOption("frequencies");
  await task.selectOption("single_point");
  await expect(page.getByLabel("암시적 용매", { exact: true })).toHaveValue("");
});

test("scientific methods: CO2 IR and Raman selection rules and response tensor", async ({
  page,
}) => {
  await example(page, "co2_raman");
  await expect(page.getByLabel("라만 활성도와 정적 분극률 계산")).toBeChecked();
  const job = await submit(page);
  const completed = await result(page, job.id);
  const modes = completed.result!.vibrations!.modes;
  expect(
    modes.some(
      (m) =>
        (m.raman_activity_a4_amu ?? 0) > 1 && m.ir_intensity_km_mol! < 1e-5,
    ),
  ).toBe(true);
  expect(
    modes.some(
      (m) => m.ir_intensity_km_mol! > 100 && m.raman_activity_a4_amu! < 1e-5,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("table", { name: "정적 분극률 텐서" }).locator("tbody tr"),
  ).toHaveCount(3);
  await expect(
    page.getByTestId("vibration-modes").getByText("라만 활성도 / Å⁴·u⁻¹"),
  ).toBeVisible();
  await artifact(page, "진동·라만 CSV", "raman_activity_a4_amu");
  await artifact(page, "분극률 응답 JSON", "polarizability");
  await artifact(page, "분극률 CSV", "field_x_alpha_au");
  await page
    .getByLabel("계산 작업", { exact: true })
    .selectOption("single_point");
  const next = await submit(page);
  expect(next.spec.raman_activities).toBeFalsy();
});

test("scientific methods: periodic examples distinguish Gamma displacements and collinear spin", async ({
  page,
}) => {
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await example(page, "silicon_phonons");
  await expect(page.getByLabel("포논 변위 / Å")).toHaveValue("0.01");
  await example(page, "iron_magnetic");
  const spin = page.getByLabel("스핀 분극 계산 (nspin=2)");
  await expect(spin).toBeChecked();
  await expect(page.getByLabel("전자 점유 방식")).toHaveValue("gaussian");
  await expect(
    page.getByRole("button", { name: "이 구조로 수렴 비교 준비" }),
  ).toHaveCount(0);
  await page.getByLabel("전자 점유 방식").selectOption("fixed");
  await expect(spin).not.toBeChecked();
  await spin.check();
  await expect(page.getByLabel("전자 점유 방식")).toHaveValue("gaussian");
  await page.getByLabel("원자별 초기 스핀 분율").fill("1");
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByText(/원자마다 −1보다 크고/)).toBeVisible();
});

test("scientific methods: real QE silicon phonons and iron magnetic energy comparison", async ({
  page,
}) => {
  test.skip(
    !process.env.QUANTUM_LAB_REAL_QE_SCIENCE,
    "Requires pw.x with Si.UPF and Fe.UPF",
  );
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await example(page, "silicon_phonons");
  const phononJob = await submit(page);
  await result(page, phononJob.id);
  await expect(
    page.getByRole("table", { name: "Γ점 포논 진동수" }).locator("tbody tr"),
  ).toHaveCount(6);
  await artifact(page, "포논 CSV", "frequency");
  await example(page, "iron_magnetic");
  const magnetic = await submit(page);
  await result(page, magnetic.id);
  const mag = page.getByTestId("magnetism-results");
  await expect(mag).toContainText("원자당 평균 모멘트");
  await artifact(page, "자화 CSV", "magnetization");
  await page.getByLabel("스핀 분극 계산 (nspin=2)").uncheck();
  await page.getByLabel("계산 이름").fill("Fe · 비분극 대조");
  const unpolarized = await submit(page);
  await result(page, unpolarized.id);
  await page.getByRole("button", { name: "계산 비교", exact: true }).click();
  await page.getByLabel("비교 기준 계산").selectOption(unpolarized.id);
  const compare = page.getByTestId("job-comparison");
  await expect(
    compare.getByRole("row").filter({ hasText: magnetic.spec.name }),
  ).toHaveCount(0);
  await page.getByLabel("자기 상태 비교").check();
  await expect(
    compare.getByRole("row").filter({ hasText: "nspin=2" }).first(),
  ).toContainText("자기 상태 비교");
});

test("scientific methods: butane completes a full rotation and gives sampled barriers", async ({
  page,
}) => {
  test.setTimeout(480_000);
  await example(page, "butane_pes");
  const job = await submit(page);
  const completed = await result(page, job.id, "succeeded", 450_000);
  const scan = completed.result!.pes_scan!;
  expect(scan.closed_periodic).toBe(true);
  expect(scan.barriers.length).toBeGreaterThan(1);
  const panel = page.getByTestId("pes-results");
  await expect(
    panel.getByRole("heading", { name: "표본 극소에서 인접 극대까지의 장벽" }),
  ).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(scan.barriers.length);
  await expect(panel.getByLabel("저장 구조").locator("option")).toHaveCount(13);
});
