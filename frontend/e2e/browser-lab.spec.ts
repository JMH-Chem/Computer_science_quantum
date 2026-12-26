import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function fits(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

async function save(page: Page, name: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name, exact: true }).click(),
  ]);
  return {
    name: file.suggestedFilename(),
    text: await readFile(await file.path(), "utf8"),
  };
}

test("dragging the H atom changes distance and the pinned value follows the selected method", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/guide.html");
  const distance = page.getByLabel("결합 거리", { exact: true });
  await page.getByRole("button", { name: "비교 기준 고정" }).click();
  const atom = page.locator('[data-atom="1"]:visible').first();
  await atom.scrollIntoViewIfNeeded();
  const box = (await atom.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y, { steps: 4 });
  await page.mouse.up();
  expect(Number(await distance.inputValue())).toBeGreaterThan(0.74);
  await expect(page.locator(".trial-saved")).toContainText(
    "0.74 Å · -1.116759 Eh",
  );
  await page.getByRole("button", { name: "FCI", exact: true }).click();
  await expect(page.locator(".trial-saved")).toContainText(
    "0.74 Å · -1.137284 Eh",
  );
  await expect(page.locator(".trial-saved")).toContainText("고정한 것은 거리");
  await fits(page);
});

test("water measurements survive edits, compare only matching species and export a reproducible angle series", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/guide.html#molecule");
  const run = page.getByRole("button", { name: "분자 에너지 계산하기" });
  await run.click();
  await expect(page.getByTestId("molecule-dipole")).toHaveText("1.7259 D");
  const drawing = page.getByRole("img", { name: /입력한 원자 3개의 모형/ });
  await expect(drawing).toHaveAccessibleName(/결합각 104\.5°/);
  const slider = page.getByRole("slider", { name: "물 분자 결합각" });
  expect((await drawing.boundingBox())!.y).toBeLessThan(
    (await slider.boundingBox())!.y,
  );
  await drawing.press("ArrowRight");
  await expect(drawing).not.toHaveAccessibleName(/결합각/);
  await drawing.press("Home");
  await expect(drawing).toHaveAccessibleName(/결합각 104\.5°/);
  const bent = await save(page, "계산 결과 JSON 저장");
  await page.getByRole("button", { name: "180°로 펴서 비교 계산" }).click();
  const change = page.getByTestId("measurement-change");
  await expect(change).toContainText("1.7259 → 0.0000 D");
  await expect(change).toContainText("+294.161 kJ/mol");
  await expect(drawing).toHaveAccessibleName(/결합각 180°/);
  const straight = await save(page, "계산 결과 JSON 저장");
  expect(straight.name).not.toBe(bent.name);
  expect(JSON.parse(straight.text)).toMatchObject({
    angle_degrees: 180,
    oh_lengths_angstrom: [0.9572, 0.9572],
  });
  const log = page.getByRole("region", { name: "구조별 계산 비교표" });
  const rows = log.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await run.click();
  await expect(change).toBeVisible();
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "각도 8개 비교 계산" }).click();
  await expect(rows).toHaveCount(8, { timeout: 20000 });
  await expect(page.locator(".measurement-plots svg")).toHaveCount(2);
  await expect(page.locator(".measurement-log")).toContainText("100°의 에너지");
  await expect(page.locator(".measurement-log")).toContainText(
    "평형각을 정할 수 없습니다",
  );
  await expect(rows.locator("td:first-of-type")).toHaveText([
    "90",
    "95",
    "100",
    "104.5",
    "110",
    "120",
    "150",
    "180",
  ]);
  const csv = (await save(page, "비교표 CSV 저장")).text.trim().split(/\r?\n/);
  expect(csv).toHaveLength(9);
  expect(csv[0]).toContain('"angle_degrees"');
  expect(csv[0]).toContain('"atoms_angstrom_json"');
  expect(Number(csv[8].split(",")[12])).toBeCloseTo(294.161, 3);
  await rows.last().getByRole("radio").check();
  await expect(rows.nth(3)).toContainText("-294.161");
  const html = (await save(page, "실험 보고서 저장")).text;
  expect(html).not.toMatch(/<script|<input|<button|https?:\/\//i);
  const report = await page.context().newPage();
  await report.setContent(html);
  await expect(report.locator("tbody tr")).toHaveCount(8);
  await expect(report.locator("svg")).toHaveCount(2);
  await expect(report.locator("body")).toContainText("서로 상쇄");
  await expect(report.locator("body")).toContainText("소금이 녹을 때");
  await expect(report.locator("body")).toContainText("Basis Set Exchange");
  await expect(report.locator("svg").first()).toContainText("≈0");
  await expect(report.locator("details pre")).toHaveCount(8);
  await expect(report.locator("tr[data-base=true]")).toContainText("180");
  await fits(report);
  await report.close();
  await fits(page);
  await page.getByLabel("분자 예시").selectOption({ label: "질소 · N₂" });
  await expect(log).toHaveCount(0);
  await run.click();
  await expect(rows).toHaveCount(1);
  await expect(change).toHaveCount(0);
  await page.getByLabel("분자 예시").selectOption({ label: "물 · H₂O" });
  await expect(rows).toHaveCount(8);
  await expect(rows.last().getByRole("radio")).toBeChecked();
  await page.getByRole("button", { name: "기록 비우기" }).click();
  await page.getByRole("button", { name: "이 기록 지우기" }).click();
  await expect(log).toHaveCount(0);
  await page.getByLabel("분자 예시").selectOption({ label: "질소 · N₂" });
  await expect(rows).toHaveCount(1);
});

test("browser O2 warns before and after convergence, odd electron inputs never promise a result", async ({
  page,
}) => {
  await page.goto("/guide.html#molecule");
  const xyz = page.getByLabel("원자 좌표 (Å)");
  await xyz.fill("O 0 0 0\nO 0 0 1.21");
  await expect(page.getByText(/중성 O₂의 바닥상태는 삼중항/)).toBeVisible();
  const run = page.getByRole("button", { name: "분자 에너지 계산하기" });
  await run.click();
  await expect(page.getByTestId("molecule-energy")).toHaveText(
    "-147.55124893 Eh",
  );
  await expect(page.locator(".trial-outcome")).toContainText("삼중항");
  expect(
    JSON.parse((await save(page, "계산 결과 JSON 저장")).text).warnings.join(
      " ",
    ),
  ).toContain("삼중항");
  await xyz.fill("O 0 0 0\nH 0 0 0.97");
  await expect(page.getByText(/전자 수가 홀수입니다/)).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(page.getByTestId("molecule-energy")).toHaveCount(0);
  await expect(page.getByText(/쌍극자 모멘트를 구할 수 있습니다/)).toHaveCount(
    0,
  );
});

test("H2 evaluates new distances and optimizes each method, including on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/guide.html");
  const input = page.getByLabel("결합 거리", { exact: true });
  const result = page.getByTestId("trial-energy");
  await input.fill("0.95");
  await expect(result).toHaveText("-1.079637 Eh");
  await expect(page.locator(".trial-live")).toBeInViewport();
  await page.getByRole("button", { name: "비교 기준 고정" }).click();
  await input.fill("0.9531");
  await expect(page.locator(".trial-saved")).toContainText("기준 0.95 Å");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "거리별 에너지 CSV 저장" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("0.9531,");
  expect(csv).toContain("0.95,-1.0796369");
  const geometry = page.waitForEvent("download");
  const xyz = page.getByRole("button", { name: "현재 수소 구조 XYZ 저장" });
  await xyz.click();
  expect(await readFile(await (await geometry).path(), "utf8")).toContain(
    "H 0 0 0\nH 0 0 0.9531\n",
  );
  await input.fill("");
  await expect(xyz).toBeDisabled();
  await expect(result).toHaveText("계산 대기");
  await input.fill("3.1");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/0.30에서 3.00 사이/)).toBeVisible();
  const optimize = page.getByRole("button", { name: "최저점 찾기" });
  await optimize.click();
  await expect(input).toHaveValue("0.71223");
  await expect(result).toHaveText("-1.117506 Eh");
  await page.getByRole("button", { name: "FCI", exact: true }).click();
  await optimize.click();
  await expect(input).toHaveValue("0.73487");
  await expect(result).toHaveText("-1.137306 Eh");
  await fits(page);
  await page.getByRole("button", { name: "초기화", exact: true }).click();
  await expect(result).toHaveText("-1.116759 Eh");
  await expect(page.locator(".trial-saved")).toHaveCount(0);
});

test("an edited geometry, uploaded XYZ, and downloads use the current input only", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/guide.html#molecule");
  await expect(page.getByRole("tab", { name: "분자 계산" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const run = page.getByRole("button", { name: "분자 에너지 계산하기" });
  await expect(run).toHaveCSS("transition-duration", "0s");
  await run.click();
  const energy = page.getByTestId("molecule-energy");
  await expect(energy).toHaveText("-74.96293446 Eh");
  const angle = page.getByRole("slider", { name: "물 분자 결합각" });
  await angle.press("End");
  await expect(energy).toHaveCount(0);
  await run.click();
  await expect(page.getByTestId("molecule-dipole")).toHaveText("0.0000 D");
  await fits(page);
  const xyz = page.getByLabel("원자 좌표 (Å)");
  await xyz.fill("H 0 0 0\nH 0 0 0");
  await expect(run).toBeDisabled();
  await expect(page.getByText(/너무 가깝습니다/)).toBeVisible();
  await expect(energy).toHaveCount(0);
  await xyz.fill("O 0 0 0\nH 0 -.757 .587\nH 0 .757 .587");
  await run.click();
  await expect(energy).toHaveText("-74.96306313 Eh");
  await page.locator("input[type=file]").setInputFiles({
    name: "custom.xyz",
    mimeType: "text/plain",
    buffer: Buffer.from("2\nH2\nH 0 0 0\nH 0 0 .95\n"),
  });
  await expect(xyz).toHaveValue(/\.95/);
  await run.click();
  await expect(energy).toHaveText("-1.07963693 Eh");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "계산 결과 JSON 저장" }).click();
  const record = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(record.atoms[1].position).toEqual([0, 0, 0.95]);
  expect(record.energy_hartree).toBeCloseTo(-1.07963692821, 9);
  await page.locator("input[type=file]").setInputFiles({
    name: "large.xyz",
    mimeType: "text/plain",
    buffer: Buffer.alloc(16385),
  });
  await expect(page.getByRole("alert")).toHaveText(/16 KB.*기존 좌표/);
  await expect(xyz).toHaveValue(/\.95/);
  await expect(energy).toHaveCount(0);
  await run.click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(energy).toHaveText("-1.07963693 Eh");
  await fits(page);
  expect(errors).toEqual([]);
});

test("both legacy and current browser JSON restore only validated RHF inputs", async ({
  page,
}) => {
  await page.goto("/guide.html#molecule");
  await page.getByRole("button", { name: "분자 에너지 계산하기" }).click();
  const saved = JSON.parse((await save(page, "계산 결과 JSON 저장")).text);
  expect(saved.format).toBe("quantum-lab.browser-rhf.v1");
  await page.goto("/");
  const uploaded = page.getByLabel("구조 또는 계산 입력 파일");
  const name = page.getByLabel("계산 이름");
  const upload = async (data: unknown) =>
    uploaded.setInputFiles({
      name: "quantum-lab-rhf.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/jobs"))
      posts.push(r.url());
  });
  const legacy = {
    method: "RHF",
    basis: "STO-3G",
    charge: 0,
    spin: 0,
    atoms: [
      { symbol: "H", position: [0, 0, 0] },
      { symbol: "H", position: [0, 0, 0.95] },
    ],
    coordinate_unit: "angstrom",
    energy_hartree: -1.07963693,
    dipole_debye: 0,
  };
  await upload(legacy);
  await expect(name).toHaveValue(/브라우저 실험 · H2/);
  const coords = page.getByLabel("원자 좌표", { exact: true });
  await expect(coords).toHaveValue(/0\.95/);
  await upload({ ...legacy, coordinate_unit: "bohr" });
  await expect(page.getByText(/브라우저 계산의 단위·전하·스핀/)).toBeVisible();
  await expect(coords).toHaveValue(/0\.95/);
  await upload({
    ...saved,
    spec: { ...saved.spec, task: "optimize", method: "DFT" },
    energy_hartree: -9876,
  });
  await expect(name).toHaveValue(/브라우저 실험 · 물 104.5°/);
  await expect(page.getByTestId("job-status")).toHaveText("계산 준비");
  expect(posts).toHaveLength(0);
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  expect(posts).toHaveLength(1);
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /결과 저장/ }).click();
  const job = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(job.spec).toMatchObject({
    method: "HF",
    basis: "sto-3g",
    restricted: true,
    task: "single_point",
    atoms: saved.atoms,
  });
  expect(
    Math.abs(job.result.energy_hartree - saved.energy_hartree),
  ).toBeLessThan(1e-7);
});

test("the trial tabs support keys, browser navigation and mobile spectral lines", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/guide.html");
  await page.getByRole("tab", { name: "H₂ 에너지" }).press("End");
  await expect(page.getByRole("tab", { name: "빛과 파장" })).toBeFocused();
  await expect(page).toHaveURL(/#spectrum$/);
  await expect(
    page.getByText("656.47 nm", { exact: true }).first(),
  ).toBeVisible();
  const wave = page.getByTestId("photon-wave");
  const red = await wave.getAttribute("stroke");
  const shape = await wave.getAttribute("d");
  await page.getByLabel("처음 준위").selectOption("4");
  await expect(wave).not.toHaveAttribute("stroke", red!);
  await expect(wave).not.toHaveAttribute("d", shape!);
  await page.getByLabel("처음 준위").selectOption("3");
  await page.getByLabel("마지막 준위").selectOption("4");
  await expect(page.getByLabel("처음 준위")).toHaveValue("5");
  await expect(page.getByText(/처음 준위를 3에서 5로/)).toBeVisible();
  await expect(page.locator(".trial-reading:visible")).toContainText(
    "4052.28 nm",
  );
  await page.getByLabel("마지막 준위").selectOption("1");
  await expect(page.getByText(/처음 준위를 3에서 5로/)).toHaveCount(0);
  await page.getByLabel("처음 준위").selectOption("2");
  await expect(page.locator(".trial-reading:visible")).toContainText(
    "121.57 nm",
  );
  await expect(page.locator(".trial-reading:visible")).toContainText("자외선");
  await page.getByText(/방출선 전체 보기/).click();
  await fits(page);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "H₂ 에너지" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.goForward();
  await expect(page.getByLabel("마지막 준위")).toHaveValue("1");
});
