// Run after scripts/build-site.sh. Serve the actual build on a loopback-only port.
import { chromium, firefox, webkit, expect } from "@playwright/test";
import { createServer } from "node:http";
import { existsSync } from "node:fs";

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("../../dist/site", import.meta.url));
const prefix = "/Computer_science_quantum";
const { version } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const releases =
  "https://github.com/JMH-Chem/Computer_science_quantum/releases";
async function checkLab(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 840 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(url + "#try-molecule");
    const trial = page.frameLocator("#calculator iframe");
    const xyz = trial.getByLabel("원자 좌표 (Å)");
    await expect(xyz).toBeVisible({ timeout: 15000 });
    await page.context().setOffline(true);
    await xyz.fill("O 0 0 0\nH 0 -.757 .587\nH 0 .757 .587");
    await trial.getByRole("button", { name: "분자 에너지 계산하기" }).click();
    await expect(trial.getByTestId("molecule-energy")).toHaveText(
      "-74.96306313 Eh",
    );
    await trial.getByLabel("분자 예시").selectOption({ label: "물 · H₂O" });
    await trial.getByRole("button", { name: "분자 에너지 계산하기" }).click();
    await trial.getByRole("button", { name: "180°로 펴서 비교 계산" }).click();
    await expect(trial.getByTestId("measurement-change")).toContainText(
      "1.7259 → 0.0000 D",
    );
    await trial.getByRole("button", { name: "각도 8개 비교 계산" }).click();
    await expect(trial.locator(".measurement-plots svg")).toHaveCount(2, {
      timeout: 20000,
    });
    await trial.getByRole("tab", { name: "H₂ 에너지" }).click();
    await trial.getByLabel("결합 거리", { exact: true }).fill("0.95");
    await expect(trial.getByTestId("trial-energy")).toHaveText("-1.079637 Eh");
    await trial.getByRole("tab", { name: "빛과 파장" }).click();
    await expect(trial.locator(".trial-reading:visible")).toContainText(
      "656.47 nm",
    );
    await expect(page).toHaveURL(/#try-spectrum$/);
    expect(errors).toEqual([]);
    console.log(browser.browserType().name() + " offline calculations passed.");
  } catch (e) {
    console.error(browser.browserType().name(), errors);
    for (const frame of page.frames())
      console.error(
        frame.url(),
        await frame
          .evaluate(() => document.body?.innerText.slice(0, 450))
          .catch(() => "detached"),
      );
    throw e;
  } finally {
    await page.context().close();
  }
}
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ??
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
});
const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  png: "image/png",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  txt: "text/plain",
};
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const path = pathname.slice(prefix.length);
  if (
    !pathname.startsWith(prefix + "/") ||
    (path !== "/index.html" && !/^\/intro\/[a-z0-9.-]+$/i.test(path))
  ) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(root + path);
    res.writeHead(200, {
      "content-type":
        types[path.split(".").at(-1)] ?? "application/octet-stream",
      "content-length": data.length,
    });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
try {
  await new Promise((ready, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const pending = new Set();
  page.on("requestfinished", (r) => pending.delete(r));
  page.on("requestfailed", (r) => {
    pending.delete(r);
    errors.push(r.url() + ": " + r.failure()?.errorText);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  page.on("request", (r) => {
    if (r.url().startsWith(origin + "/")) pending.add(r);
    else if (!/^(blob:|data:)/.test(r.url()))
      errors.push("External request to " + r.url());
  });
  await page.goto(origin + prefix + "/intro/index.html");
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".bar .brand img").evaluate((img) => img.decode());
  for (const width of [
    1440, 1101, 1024, 900, 810, 801, 768, 510, 390, 340, 320,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    expect(
      await page.evaluate(
        () =>
          document.querySelector("h1").offsetHeight /
          parseFloat(getComputedStyle(document.querySelector("h1")).lineHeight),
      ),
    ).toBeCloseTo(2, 1);
    expect(
      await page.locator(".bar .github").evaluate((link) => link.offsetHeight),
    ).toBeLessThanOrEqual(44);
  }
  expect(
    await page.locator(".bar .brand").evaluate((el) => el.offsetHeight),
  ).toBeLessThan(45);
  await page.locator("#menu").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("nav")).toBeHidden();
  await page.locator("#menu").click();
  await page.locator("nav a").first().click();
  await expect(page.locator("#features")).toBeInViewport();
  await page.locator("#prev").click();
  await expect(page.locator("#name")).toContainText("에탄올");
  await page.locator("#nextModel").click();
  await expect(page.locator("#name")).toContainText("카페인");
  const model = page.locator("#molecule");
  const pixels = () => model.evaluate((c) => c.toDataURL());
  const before = await pixels();
  await model.press("ArrowLeft");
  expect((await pixels()) !== before).toBe(true);
  await model.press("Home");
  expect((await pixels()) === before).toBe(true);
  const nitrogen = page.getByRole("button", { name: "질소 N 4개" });
  await nitrogen.click();
  await expect(nitrogen).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#model-tip")).toContainText("질소(N) 원자가 4개");
  expect((await pixels()) !== before).toBe(true);
  await nitrogen.click();
  expect((await pixels()) === before).toBe(true);
  await nitrogen.click();
  await page.locator("#nextModel").click();
  await expect(nitrogen).toHaveCount(0);
  await page.locator("#prev").click();
  await expect(nitrogen).toHaveAttribute("aria-pressed", "false");
  expect((await pixels()) === before).toBe(true);
  await page.locator("#rotate").click();
  await expect(page.locator("#rotate")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#rotate").click();
  await expect(page.locator("#rotate")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  for (const tab of await page.locator("[data-image]").all()) {
    await tab.click();
    const img = page.locator("#shot img");
    await img.scrollIntoViewIfNeeded();
    await img.evaluate((el) => el.decode());
    expect(
      await img.evaluate(
        (el) => el.src === el.parentElement.href && el.naturalWidth > 0,
      ),
    ).toBe(true);
  }
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll("a[href^='#']")).every((a) =>
        document.querySelector(a.hash),
      ),
    ),
  ).toBe(true);
  // All scientific explanations, step-by-step instructions and installation
  // commands stay on the site. Verify addressable panels and history.
  await page.setViewportSize({ width: 1280, height: 900 });
  const go = async (fragment) => {
    await page.evaluate((value) => {
      location.hash = value;
    }, fragment);
    await expect(page).toHaveURL(new RegExp("#" + fragment + "$"));
  };
  await go("features");
  const feature = page.locator("#tab-molecules");
  await feature.press("ArrowRight");
  await expect(page.locator("#optics")).toBeVisible();
  await expect(page).toHaveURL(/#optics$/);
  await page.locator("#tab-optics").press("End");
  await expect(page.locator("#materials")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#optics")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#materials")).toBeVisible();
  await go("energy");
  await expect(page.locator("#energy")).toBeVisible();
  await expect(page.locator("#shot img")).toHaveAttribute(
    "src",
    /molecule-result\.png$/,
  );
  await page.locator("#shot").click();
  await expect(page.locator("#large-shot")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#large-shot")).toBeHidden();
  await go("windows");
  await expect(page.getByText(/wsl --install/)).toBeVisible();
  await page.locator("#windows a[href='#linux']").click();
  await expect(page.locator("#linux")).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  await expect(page.locator(".lead .version")).toContainText(
    `Quantum Lab v${version}`,
  );
  await expect(
    page.locator('#linux a[href*="/releases/tag/"]'),
  ).toHaveAttribute("href", `${releases}/tag/v${version}`);
  for (const section of [".lead", "#windows", "#linux"]) {
    await expect(page.locator(section + " a[download]")).toHaveAttribute(
      "href",
      `${releases}/download/v${version}/quantum-lab-${version}-linux.zip`,
    );
  }
  const command = page.locator("#linux .commands pre");
  expect(
    await command.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  ).toBe(true);
  await page.locator("#linux [data-copy]").click();
  await expect(page.locator("#copy-status")).toContainText("복사했습니다");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "bash install-linux.sh\n.quantum-lab-venv/bin/quantum-lab serve",
  );
  await page.locator("#tab-browser").click();
  const download = page.waitForEvent("download");
  await page.locator("#browser [download]").click();
  const saved = await download;
  expect(
    (await readFile(await saved.path())).equals(
      await readFile(root + "/index.html"),
    ),
  ).toBe(true);
  await page.locator("#browser a[href='#try-molecule']").click();
  const frame = page.frameLocator("#calculator iframe");
  await expect(frame.getByRole("tab", { name: "분자 계산" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await frame.getByLabel("원자 좌표 (Å)").fill("H 0 0 0\nH 0 0 .95");
  await frame.getByRole("button", { name: "분자 에너지 계산하기" }).click();
  await expect(frame.getByTestId("molecule-energy")).toHaveText(
    "-1.07963693 Eh",
  );
  await page.locator("#nav a[href='#features']").click();
  await expect(page.locator("#tour")).toBeVisible();
  await page.locator("#nav a[href='#try']").click();
  await expect(page).toHaveURL(/#try-molecule$/);
  await expect(frame.getByTestId("molecule-energy")).toHaveText(
    "-1.07963693 Eh",
  );
  const preset = frame.getByLabel("분자 예시");
  await preset.selectOption({ label: "질소 · N₂" });
  await page.locator("#nav a[href='#features']").click();
  await page.locator("#tab-molecules").click();
  await page.locator("#molecules a[href='#try-water']").click();
  await expect(preset.locator("option:checked")).toHaveText("물 · H₂O");
  await expect(page.locator("#separate")).toContainText(
    "기본값으로 새 탭 열기",
  );
  await frame
    .getByRole("button", { name: "이전 분자 입력으로 돌아가기" })
    .click();
  await expect(preset.locator("option:checked")).toHaveText("질소 · N₂");
  await frame.getByRole("tab", { name: "빛과 파장" }).click();
  await expect(page).toHaveURL(/#try-spectrum$/);
  await expect(page.locator("#separate")).toHaveAttribute(
    "href",
    /index.html#spectrum$/,
  );
  // Wait for the spectrum and local assets (including the favicon) directly.
  // A frame with an active calculation worker need not reach networkidle.
  await expect(frame.locator(".trial-reading:visible")).toContainText(
    "656.47 nm",
  );
  await expect
    .poll(() => [...pending].map((request) => request.url()))
    .toEqual([]);
  await page.reload();
  await expect(frame.getByRole("tab", { name: "빛과 파장" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // A visitor may tap the run button as soon as it reaches the lower
  // edge of a small phone. Both values should come into view together.
  await page.setViewportSize({ width: 320, height: 640 });
  await frame.getByRole("tab", { name: "분자 계산" }).click();
  const run = frame.getByRole("button", { name: "분자 에너지 계산하기" });
  await run.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await run.click();
  for (const field of ["molecule-energy", "molecule-dipole"]) {
    const value = frame.getByTestId(field);
    await expect(value).toBeVisible();
    await expect
      .poll(async () => {
        const box = await value.boundingBox();
        return !!box && box.y >= 66 && box.y + box.height <= 640;
      })
      .toBe(true);
  }
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    for (const name of ["분자 계산", "H₂ 에너지", "빛과 파장"]) {
      await frame.getByRole("tab", { name }).click();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const frame = document.querySelector("iframe");
            return (
              frame.contentDocument.body.scrollWidth <= frame.clientWidth &&
              frame.contentDocument.body.offsetHeight <= frame.clientHeight + 1
            );
          }),
        )
        .toBeTruthy();
    }
  }
  await page.locator("#try .lab-actions a").first().click();
  await expect(page.locator("#tour")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 780 });
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  }
  await page.locator("#tab-browser").click();
  await page.locator("#browser a[href='#try-water']").click();
  await expect(preset.locator("option:checked")).toHaveText("물 · H₂O");
  await page.locator("#try .lab-actions a").first().click();
  const transfer = page
    .locator("#questions details")
    .filter({ hasText: "각도 8개 입력 JSON 저장" });
  await transfer.locator("summary").click();
  await expect(transfer.locator("p")).toBeVisible();
  await page.locator("#questions details").last().locator("summary").click();
  await expect(
    page.locator("#questions details").last().locator("p").first(),
  ).toBeVisible();

  expect(errors).toEqual([]);
  console.log(
    "Intro layout, molecule, tabs, downloads, installation, trial and navigation passed.",
  );
  const url = origin + prefix + "/intro/index.html";
  await checkLab(browser, url);
  if (process.env.QLAB_EXTRA_BROWSERS === "1") {
    for (const engine of [firefox, webkit]) {
      const other = await engine.launch();
      try {
        await checkLab(other, url);
      } finally {
        await other.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
