import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
});

async function navigateAwayAndBack(page: Page) {
  await page.getByRole("button", { name: "학습 실험", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
}

async function submit(page: Page) {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/jobs"),
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const result = await response;
  expect(result.status(), await result.text()).toBe(201);
  return (await result.json()).spec;
}

test("edited coordinates drive measurements and survive navigation through submission", async ({
  page,
}) => {
  const coords = page.getByLabel("원자 좌표", { exact: true });
  const input = "H 0 0 0\nH 0 0 1.50";
  await coords.fill(input);
  await page.getByRole("button", { name: "측정", exact: true }).click();
  const select = page.getByLabel("측정할 원자 번호");
  await select.selectOption({ label: "1 H" });
  await select.selectOption({ label: "2 H" });
  await expect(
    page.getByRole("region", { name: "분자 구조 측정" }),
  ).toContainText("거리 1.500 Å");
  await navigateAwayAndBack(page);
  await expect(coords).toHaveValue(input);
  const spec = await submit(page);
  expect(spec.atoms[1].position).toEqual([0, 0, 1.5]);
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료");
});

test("supercell uses the edited structure and never falls back to the example on invalid input", async ({
  page,
}) => {
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  const coords = page.getByLabel("원자 좌표", { exact: true });
  const lattice = page.getByLabel("격자 벡터", { exact: true });
  const cell = [
    [5, 0, 0],
    [0, 5, 0],
    [0, 0, 5],
  ];
  await coords.fill("Si 0 0 0");
  await lattice.fill("[[5]]");
  await navigateAwayAndBack(page);
  await expect(lattice).toHaveValue("[[5]]");
  await expect(lattice).toHaveAttribute("aria-invalid", "true");
  await page
    .getByText("결정 구조에서 표면·초격자 준비", { exact: true })
    .click();
  await page.getByLabel("구조 준비 작업").selectOption("supercell");
  const prepare = page.getByRole("button", {
    name: "결정 구조를 만들어 불러오기",
  });
  await expect(prepare).toBeDisabled();
  await lattice.fill(JSON.stringify(cell));
  await coords.fill("Si 0");
  await expect(prepare).toBeDisabled();
  await coords.fill("Si 0 0 0");
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/structures/crystal-prepare"),
  );
  await prepare.click();
  const result = await response;
  expect(result.ok(), await result.text()).toBeTruthy();
  expect(result.request().postDataJSON()).toMatchObject({
    atoms: [{ symbol: "Si", position: [0, 0, 0] }],
    lattice: cell,
    repeats: [2, 2, 1],
  });
  await expect(lattice).toHaveValue("[[10,0,0],[0,10,0],[0,0,5]]");
  expect(
    (await coords.inputValue()).split("\n").map((row) => row.split(" ")[0]),
  ).toEqual(["Si", "Si", "Si", "Si"]);
});

for (const example of ["co2_raman", "water_mp2"]) {
  test(`importing XYZ clears options from ${example} before starting a new job`, async ({
    page,
  }) => {
    await page.getByLabel("예제 선택").selectOption(example);
    if (example === "water_mp2") {
      await page.getByLabel("동결 오비탈 수").fill("1");
    }
    await page.getByLabel("구조 또는 계산 입력 파일").setInputFiles({
      name: "hydrogen.xyz",
      mimeType: "text/plain",
      buffer: Buffer.from("2\nH2\nH 0 0 0\nH 0 0 .74\n"),
    });
    await expect(page.getByLabel("계산 이름")).toHaveValue("hydrogen.xyz");
    const spec = await submit(page);
    expect(spec).toMatchObject({
      task: "single_point",
      method: "HF",
      frozen_orbitals: 0,
      ir_intensities: false,
    });
    expect(spec.raman_activities).toBeFalsy();
    await expect(page.getByTestId("job-status")).toHaveText("수렴 완료");
  });
}

test("switching from solvent optimization explains the gas-phase frequency calculation", async ({
  page,
}) => {
  await page.getByLabel("예제 선택").selectOption("water_solvent_optimize");
  const settings = page.locator(".settings-panel");
  const task = page.getByLabel("계산 작업", { exact: true });
  await expect(settings).toContainText("물 ddCOSMO와 D3(BJ)를 포함");
  await task.selectOption("frequencies");
  await expect(settings).not.toContainText("물 ddCOSMO와 D3(BJ)를 포함");
  await expect(settings).toContainText("기체상에서 진동수를 계산합니다.");
  await expect(page.getByLabel("계산 이름")).not.toHaveValue(
    /용액에서 구조 최적화/,
  );
  await page.getByLabel("계산 이름").fill("직접 입력한 제목");
  await task.selectOption("single_point");
  await expect(page.getByLabel("계산 이름")).toHaveValue("직접 입력한 제목");
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await expect(page.getByLabel("암시적 용매")).toHaveValue("");
  await expect(page.getByLabel("분산 보정", { exact: true })).toHaveValue("");
});

test("positive spin stays unrestricted across vibration and reaction tasks and clears Raman settings", async ({
  page,
}) => {
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("co2_raman");
  const spin = page.getByLabel("스핀", { exact: true });
  const task = page.getByLabel("계산 작업", { exact: true });
  const restricted = page.getByLabel("제한 궤도 (restricted)");
  const raman = page.getByLabel("라만 활성도와 정적 분극률 계산");
  await expect(raman).toBeChecked();
  await spin.fill("2");
  await expect(raman).not.toBeChecked();
  await expect(raman).toBeDisabled();
  for (const key of ["transition_state", "irc", "frequencies"]) {
    await task.selectOption(key);
    await expect(spin).toHaveValue("2");
    await expect(spin).toBeEditable();
    await expect(restricted).not.toBeChecked();
    await expect(restricted).toBeDisabled();
    await expect(page.getByLabel("ECP", { exact: false })).toBeDisabled();
  }
  await spin.fill("0");
  await expect(restricted).toBeChecked();
  await expect(raman).toBeEnabled();
  await expect(raman).not.toBeChecked();
});

test("expert method and basis overrides survive navigation and reset when selecting another input", async ({
  page,
}) => {
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  const basis = page.getByLabel("원소별 기저", { exact: false });
  const ecp = page.getByLabel("ECP", { exact: false });
  const map = '{"H":"sto-3g"}';
  await basis.fill(map);
  await ecp.fill('{"H":');
  await navigateAwayAndBack(page);
  await expect(basis).toHaveValue(map);
  await expect(page.locator(".metrics-row")).toContainText("원소별 기저");
  await expect(ecp).toHaveValue('{"H":');
  await page
    .getByLabel("계산 작업", { exact: true })
    .selectOption("frequencies");
  await expect(ecp).toHaveValue("");
  await page.getByLabel("예제 선택").selectOption("h2");
  await expect(basis).toHaveValue("");
  await expect(page.getByLabel("기저 집합", { exact: true })).toHaveValue(
    "sto-3g",
  );
});

test("analysis and emission settings apply only to their task and allow only valid method combinations", async ({
  page,
}) => {
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("h2");
  const task = page.getByLabel("계산 작업", { exact: true });
  const method = page.getByLabel("방법론");
  await task.selectOption("analysis");
  const kind = page.getByLabel("분석 항목");
  await kind.selectOption("counterpoise");
  await method.selectOption("MP2");
  await expect(kind).toHaveValue("counterpoise");
  await expect(page.getByLabel("동결 오비탈 수")).toHaveCount(0);
  await kind.selectOption("nmr");
  await expect(method).toHaveValue("HF");
  await expect(method.locator('option[value="MP2"]')).toHaveCount(0);
  await task.selectOption("emission");
  await expect(page.getByLabel("흡수 직후의 상태 번호")).toHaveValue("1");
  await expect(page.getByLabel("최적화 최대 단계")).toBeVisible();
  await task.selectOption("single_point");
  const spec = await submit(page);
  expect(spec.analysis).toBeUndefined();
  expect(spec.emission).toBeUndefined();
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료");
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  await task.selectOption("analysis");
  await expect(method).toHaveValue("DFT");
  await expect(kind.locator("option")).toHaveCount(2);
  await kind.selectOption("elastic");
  await expect(page.getByLabel("변형률", { exact: false })).toHaveValue("0.01");
});

test("OH radical keeps unrestricted spin through isotope substitution and qRRHO", async ({
  page,
}) => {
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("oh_radical");
  await expect(page.getByLabel("스핀", { exact: true })).toHaveValue("1");
  await expect(
    page.getByLabel("라만 활성도와 정적 분극률 계산"),
  ).toBeDisabled();
  await page.getByLabel("동위원소 질량 지정").check();
  await page
    .getByLabel("원자 순서대로 질량수 입력", { exact: false })
    .fill("0, 2");
  await page.getByLabel("저주파 엔트로피 보정", { exact: false }).check();
  const spec = await submit(page);
  expect(spec).toMatchObject({
    spin: 1,
    restricted: false,
    isotope_mass_numbers: [0, 2],
    qrrho_cutoff_cm1: 100,
  });
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료", {
    timeout: 100_000,
  });
  const id = await page.evaluate(() => localStorage.getItem("quantum-lab.job"));
  const job = await (await page.request.get("/api/jobs/" + id)).json();
  const modes = job.result.vibrations;
  expect(modes.expected_spin_square).toBe(0.75);
  expect(modes.spin_contaminated).toBe(false);
  expect(modes.reference_frequencies_cm1[0]).toBeCloseTo(4064.58, 0);
  expect(modes.frequencies_cm1[0]).toBeLessThan(
    modes.reference_frequencies_cm1[0],
  );
  expect(modes.modes[0].ir_intensity_km_mol).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: "진동·IR·열화학", exact: true })
    .click();
  const panel = page.getByTestId("vibrational-results");
  await expect(panel.getByTestId("spin-diagnostic")).toContainText(
    "목표값 0.75000",
  );
  await expect(panel.getByTestId("spin-diagnostic")).toContainText(
    modes.spin_square.toFixed(6),
  );
  await expect(panel).toContainText("qRRHO");
  await expect(panel).toContainText(
    modes.reference_frequencies_cm1[0].toFixed(2),
  );
  await expect(panel.getByTestId("vibration-modes")).toContainText(
    modes.frequencies_cm1[0].toFixed(2),
  );
});
