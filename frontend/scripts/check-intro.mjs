// Run after scripts/build-intro.sh. No server or external requests are needed.
import { chromium, expect } from "@playwright/test";
import { existsSync } from "node:fs";

const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ??
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
});
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (r) => errors.push(r.url()));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== "http://localhost" ||
      !/^\/intro\/[a-z0-9.-]+$/i.test(url.pathname)
    )
      return route.abort();
    return route.fulfill({
      path: new URL("../../dist" + url.pathname, import.meta.url).pathname,
    });
  });
  await page.goto("http://localhost/intro/index.html");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 1024, 810, 768, 390, 320]) {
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
  }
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
  expect(errors).toEqual([]);
  console.log(
    "Intro layout, keyboard, molecule, navigation and screenshots passed.",
  );
} finally {
  await browser.close();
}
