import { expect, test } from "@playwright/test";

test("first learner calculation runs the prepared hydrogen example in one click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const errors: string[] = [];
  const submissions: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/jobs"))
      submissions.push(request.url());
  });

  await page.goto("/");
  const run = page.getByRole("button", {
    name: "H₂ 첫 계산 시작",
    exact: true,
  });
  await expect(run).toBeInViewport();
  await expect(page.getByLabel("전하", { exact: true })).toHaveValue("0");
  await expect(page.getByLabel("스핀", { exact: true })).toHaveValue("0");
  await expect(page.getByLabel("방법론", { exact: true })).toHaveValue("HF");
  await expect(page.getByLabel("기저 집합", { exact: true })).toHaveValue(
    "sto-3g",
  );
  const coordinates = await page
    .getByLabel("원자 좌표", { exact: true })
    .inputValue();
  expect(
    coordinates
      .trim()
      .split("\n")
      .map((row) => row.split(/\s+/)[0]),
  ).toEqual(["H", "H"]);
  await expect(page.getByTestId("job-status")).toHaveText("계산 준비");
  expect(submissions).toHaveLength(0);
  await expect(page.getByLabel("기저 집합", { exact: true })).toHaveAttribute(
    "aria-describedby",
    "basis-help",
  );

  await run.press("Enter");
  const liveStatus = page.getByTestId("learner-run-status");
  await expect(liveStatus).toHaveAttribute("role", "status");
  await expect(liveStatus).toContainText("수렴 완료", { timeout: 120_000 });
  await expect(liveStatus).toBeInViewport();
  expect(submissions).toHaveLength(1);
  const jobId = await page.evaluate(() =>
    localStorage.getItem("quantum-lab.job"),
  );
  const response = await page.request.get(`/api/jobs/${jobId}`);
  expect(response.ok()).toBeTruthy();
  const saved = await response.json();
  expect(saved.spec.atoms).toEqual([
    { symbol: "H", position: [0, 0, 0] },
    { symbol: "H", position: [0, 0, 0.74] },
  ]);
  expect(saved.result.energy_hartree).toBeCloseTo(-1.116759307507584, 8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );

  const jump = page.getByRole("button", { name: "결과 보기", exact: true });
  await expect(jump).toBeInViewport();
  await jump.press("Enter");
  const resultTitle = page.getByRole("heading", { name: "H₂ · 첫 SCF 계산" });
  await expect(resultTitle).toBeFocused();
  await expect(resultTitle).toBeInViewport();
  await expect(page.getByTestId("learner-convergence-note")).toContainText(
    "실험값과 얼마나 맞는지",
  );
  await expect(page.getByText("Eh는 에너지 단위 하트리입니다.")).toBeVisible();

  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "계산 시작", exact: true }),
  ).toHaveCount(1);
  await expect(page.getByLabel("SCF 최대 반복", { exact: true })).toBeVisible();
  await expect(page.getByTestId("learner-convergence-note")).toHaveCount(0);
  const after = await (await page.request.get(`/api/jobs/${jobId}`)).json();
  expect(after.spec).toEqual(saved.spec);
  expect(after.result.energy_hartree).toBe(saved.result.energy_hartree);

  await page.getByRole("button", { name: "학습", exact: true }).click();
  await page
    .getByRole("button", { name: "수소 분자의 결합 거리 체험 열기" })
    .press("Enter");
  const guideTitle = page.getByRole("heading", {
    name: "수소 분자의 결합 거리를 바꾸면?",
  });
  await expect(guideTitle).toBeFocused();
  await expect(guideTitle).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);

  await page
    .getByRole("button", { name: "수소 분자의 결합 거리 직접 계산하기" })
    .press("Enter");
  const liveTitle = page.getByRole("heading", {
    name: "수소 분자의 결합을 늘려 보면?",
  });
  await expect(liveTitle).toBeFocused();
  await expect(liveTitle).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.getByLabel("학습 실험 주제")).toHaveValue(
    "hydrogen_dissociation_v1",
  );
  expect(submissions).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("editing the draft at 390px still runs the entered molecule and explains its result", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page
    .getByLabel("원자 좌표", { exact: true })
    .fill("O 0 0 0\nH 0 -0.757 0.587\nH 0 0.757 0.587");
  await expect(
    page.getByRole("button", { name: "H₂ 첫 계산 시작" }),
  ).toHaveCount(0);
  await page.getByLabel("계산 이름").fill("물 사용자 입력");
  const source = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/api/jobs"),
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  expect((await source).postDataJSON()).toMatchObject({
    name: "물 사용자 입력",
    atoms: [
      { symbol: "O", position: [0, 0, 0] },
      { symbol: "H", position: [0, -0.757, 0.587] },
      { symbol: "H", position: [0, 0.757, 0.587] },
    ],
  });
  await expect(page.getByTestId("learner-run-status")).toContainText(
    "물 사용자 입력 · 수렴 완료",
    { timeout: 120_000 },
  );
  await page.getByRole("button", { name: "결과 보기", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "물 사용자 입력" }),
  ).toBeFocused();
  await page.getByText("물 분자에서 전하는 얼마나 치우칠까요?").click();
  const dipole = page.getByText(/이 계산에서 물의 쌍극자 크기는 [\d.]+ D/);
  await expect(dipole).toBeVisible();
  const jobId = await page.evaluate(() =>
    localStorage.getItem("quantum-lab.job"),
  );
  const job = await (await page.request.get(`/api/jobs/${jobId}`)).json();
  expect(job.result.properties.dipole_magnitude_debye).toBeGreaterThan(0);
  await expect(dipole).toContainText(
    job.result.properties.dipole_magnitude_debye.toFixed(3),
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});
