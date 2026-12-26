import { test, expect, type Page } from "@playwright/test";

async function loaded(page: Page) {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeAttached();
  await expect(page.locator(".structure-panel canvas")).toBeVisible();
}
async function fits(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
}

test("the first structure needs no plotting library and a failed graph can recover without recomputing", async ({
  page,
}) => {
  const plots = /\/plotly[^/]*\.js(?:\?.*)?$/i;
  const failures: string[] = [];
  let loads = 0;
  let submissions = 0;
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/jobs"))
      submissions++;
  });
  await page.route(plots, (route) => {
    loads++;
    return route.abort("failed");
  });
  await loaded(page);
  expect(loads).toBe(0);
  await page.getByRole("button", { name: "H₂ 첫 계산 시작" }).click();
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료", {
    timeout: 120000,
  });
  await expect(page.getByText(/그래프를 불러오지 못했습니다/)).toBeVisible();
  expect(loads).toBeGreaterThan(0);
  const energy = await page.getByTestId("energy").innerText();
  await page.unroute(plots);
  await page.reload();
  await expect(
    page.locator(".convergence-panel .js-plotly-plot"),
  ).toBeVisible();
  await expect(page.getByTestId("energy")).toHaveText(energy);
  expect(submissions).toBe(1);
  expect(failures).toEqual([]);
});

test("the learner distance control changes actual coordinates and the energy sent to the engine", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await loaded(page);
  await expect(page.locator(".molecule-viewer")).toBeInViewport({
    ratio: 0.65,
  });
  await expect(page.locator(".run-button")).toBeInViewport();
  const slider = page.getByLabel("수소 원자 사이 거리");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("0.75");
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveValue(
    /0\.750000/,
  );
  const source = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/api/jobs"),
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const data = (await source).postDataJSON();
  expect(data.atoms[1].position).toEqual([0, 0, 0.75]);
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료", {
    timeout: 120000,
  });
  await expect(page.getByTestId("energy")).toContainText("-1.11615");
  await fits(page);
});

test("a chosen distance and FCI method transfer between the workbench and trial without automatic submission", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loaded(page);
  const submissions: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/jobs"))
      submissions.push(request.postDataJSON());
  });
  await page.getByLabel("수소 원자 사이 거리").press("ArrowRight");
  await page
    .getByRole("button", { name: "브라우저에서 빠르게 실험하기" })
    .click();
  const input = page.getByLabel("결합 거리", { exact: true });
  await expect(input).toHaveValue("0.75");
  await input.fill("0.9531");
  await page.getByRole("button", { name: "FCI", exact: true }).click();
  await expect(page.getByTestId("trial-energy")).toHaveText("-1.110732 Eh");
  await page
    .getByRole("button", { name: "0.9531 Å · FCI 조건을 계산 작업에 적용" })
    .click();
  await expect(page.getByLabel("수소 원자 사이 거리")).toHaveAttribute(
    "aria-valuetext",
    "0.9531 Å",
  );
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveValue(
    /0\.953100/,
  );
  await fits(page);
  expect(submissions).toEqual([]);
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByTestId("job-status")).toHaveText("수렴 완료", {
    timeout: 120000,
  });
  expect(submissions).toHaveLength(1);
  expect(submissions[0]).toMatchObject({
    method: "FCI",
    basis: "sto-3g",
    atoms: [
      { symbol: "H", position: [0, 0, 0] },
      { symbol: "H", position: [0, 0, 0.9531] },
    ],
  });
  await expect(page.getByTestId("energy")).toContainText("-1.11073182");
  await page.getByRole("button", { name: "빠른 체험", exact: true }).click();
  await expect(input).toHaveValue("0.9531");
  await expect(
    page.getByRole("button", { name: "FCI", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await fits(page);
});

test("search, glossary and view mode preserve the current scientific input", async ({
  page,
}) => {
  const submissions: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/jobs"))
      submissions.push(r.url());
  });
  await loaded(page);
  const help = page.getByRole("button", { name: "용어 사전", exact: true });
  await help.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await dialog.getByRole("searchbox").fill("SCF");
  await expect(dialog.getByText(/자기 일관 장/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(help).toBeFocused();
  await page.getByRole("button", { name: "예제 찾기", exact: true }).click();
  await dialog.getByRole("button", { name: "빛과 진동" }).click();
  await dialog.getByRole("searchbox").fill("co2 raman");
  await expect(dialog.locator(".resource-example")).toHaveCount(1);
  await dialog.locator(".resource-example").click();
  await expect(page.getByLabel("계산 작업", { exact: true })).toHaveValue(
    "frequencies",
  );
  const coords = page.getByLabel("원자 좌표", { exact: true });
  const initial = await coords.inputValue();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await expect(page.getByLabel("라만 활성도와 정적 분극률 계산")).toBeChecked();
  await expect(coords).toHaveValue(initial);
  await page.getByRole("button", { name: "예제 찾기", exact: true }).click();
  await dialog.getByRole("searchbox").fill("GW");
  await dialog.getByRole("button", { name: /G₀W₀와 BSE/ }).click();
  await expect(page.getByLabel("계산 이름")).toHaveValue(/BSE/);
  expect(submissions).toEqual([]);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "전문가", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("keyboard rotation, display styles, and fullscreen never edit the molecule", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loaded(page);
  const viewer = page.getByLabel("분자 및 결정 3D 구조");
  const coords = page.getByLabel("원자 좌표", { exact: true });
  const before = await coords.inputValue();
  await viewer.press("ArrowLeft");
  await viewer.press("Home");
  const style = page.getByLabel("분자 모형 표시 방식");
  await style.selectOption("thin");
  await style.selectOption("space");
  await expect(style).toHaveValue("space");
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await page.getByRole("button", { name: "구조 전체 화면" }).click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBeTruthy();
    await page.getByRole("button", { name: "전체 화면 종료" }).click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBeFalsy();
  }
  await expect(coords).toHaveValue(before);
  await expect(page.locator(".viewer-error")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("mobile workbench and quick lab exchange a draft without submitting it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loaded(page);
  await page.getByRole("button", { name: "빠른 체험", exact: true }).click();
  await page.getByRole("tab", { name: "분자 계산" }).click();
  await page.getByLabel("분자 예시").selectOption("1");
  await page.getByRole("button", { name: "분자 에너지 계산하기" }).click();
  await expect(page.getByTestId("molecule-energy")).toHaveText(/-55\./);
  await fits(page);
  await page.getByRole("button", { name: "계산 작업에 구조 적용" }).click();
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveValue(
    /^N.*\nH.*\nH.*\nH/,
  );
  await expect(page.getByTestId("job-status")).toHaveText("계산 준비");
  await expect(page.locator(".run-button")).toBeInViewport();
  await page.getByRole("button", { name: "예제 찾기", exact: true }).click();
  await page.getByRole("dialog").getByRole("searchbox").fill("nonexistent");
  await expect(page.getByText(/조건에 맞는 예제가 없습니다/)).toBeVisible();
  await page.keyboard.press("Escape");
  await fits(page);
  for (const width of [320, 360, 390, 720, 820, 860, 1024, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    await fits(page);
  }
});
