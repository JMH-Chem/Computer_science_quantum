import { expect, test } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

test("the downloadable guide operates as a single offline document", async ({
  context,
}, testInfo) => {
  let page = await context.newPage();
  const requests: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  const file = pathToFileURL(resolve("dist/guide.html")).href;
  await context.setOffline(true);
  try {
    await page.goto(file);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes("ERR_BLOCKED_BY_ADMINISTRATOR")
    )
      throw error;
    // Managed Chromium can disallow file URLs. Exercise the exact downloaded document offline.
    testInfo.annotations.push({
      type: "environment",
      description:
        "Local file navigation is disabled by browser policy. Tested the same standalone HTML bytes offline.",
    });
    await page.close();
    page = await context.newPage();
    await page.setContent(await readFile(resolve("dist/guide.html"), "utf8"));
  }
  const distance = page.getByRole("radio", { name: "0.50 Å" });
  await distance.focus();
  await distance.press("ArrowRight");
  await expect(page.getByText("-1.116759 Eh", { exact: true })).toBeVisible();
  expect(
    requests.filter((url) => url !== file && !url.startsWith("data:")),
  ).toEqual([]);
});
