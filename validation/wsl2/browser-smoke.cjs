// Run with the host browser against a live installed Quantum Lab server.
// An optional path selects a copy of frontend with its locked dependencies.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { existsSync } = require("node:fs");
const { readFile } = require("node:fs/promises");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");

const browserProject = process.argv[2] ?? resolve(__dirname, "../../frontend");
const browserRequire = createRequire(resolve(browserProject, "package.json"));
const { expect } = browserRequire("@playwright/test");
const { chromium } = browserRequire("playwright");

const baseURL = process.env.QUANTUM_LAB_URL ?? "http://127.0.0.1:8000";
const executablePath =
  process.env.CHROMIUM_PATH ??
  (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);

async function json(responsePromise) {
  const response = await responsePromise;
  assert.ok(response.ok(), `${response.status()} ${response.url()}`);
  return response.json();
}

function checkCube(cube) {
  const lines = cube.trimEnd().split(/\r?\n/);
  const atomCount = Number(lines[2]?.trim().split(/\s+/)[0]);
  assert.equal(atomCount, 2, "The CUBE must describe the two hydrogen atoms.");
  const grid = lines
    .slice(3, 6)
    .map((line) => Number(line.trim().split(/\s+/)[0]));
  assert.equal(grid.length, 3);
  assert.ok(grid.every((value) => Number.isInteger(value) && value > 0));
  const samples = lines
    .slice(6 + atomCount)
    .join(" ")
    .trim()
    .split(/\s+/);
  assert.equal(
    samples.length,
    grid.reduce((total, size) => total * size, 1),
  );
  assert.ok(samples.every((sample) => Number.isFinite(Number(sample))));
  return grid;
}

async function reconnectAndDownloadCube(context) {
  const original = await context.newPage();
  await original.goto("/");
  await expect(original.getByText("로컬 엔진 연결됨")).toBeVisible();
  const submission = original.waitForResponse(
    (response) =>
      response.url().endsWith("/api/jobs") &&
      response.request().method() === "POST",
  );
  await original
    .getByRole("button", { name: "H₂ 첫 계산 시작", exact: true })
    .click();
  const created = await json(submission);
  const endpoint = `/api/jobs/${created.id}`;
  await original.waitForFunction(
    (jobId) => localStorage.getItem("quantum-lab.job") === jobId,
    created.id,
  );
  await original.close();
  const detached = await json(context.request.get(endpoint));
  assert.ok(["queued", "running"].includes(detached.status));

  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened.getByTestId("job-status")).toContainText("수렴 완료", {
    timeout: 120_000,
  });
  await expect(
    reopened.locator(".convergence-panel .count-pill"),
  ).not.toHaveText("0 STEPS");
  assert.equal(
    await reopened.evaluate(() => localStorage.getItem("quantum-lab.job")),
    created.id,
  );
  const completed = await json(reopened.request.get(endpoint));
  const { result } = completed;
  const events = await json(reopened.request.get(`${endpoint}/history`));
  assert.ok(events.some((event) => event.type === "scf_iteration"));
  assert.equal(events.at(-1).data.status, "succeeded");
  assert.ok(Math.abs(result.energy_hartree - -1.116759307507584) < 1e-8);

  await reopened
    .getByRole("button", { name: "격자 생성", exact: true })
    .click();
  const cube = reopened.getByRole("link", { name: "CUBE 저장", exact: true });
  await expect(cube).toBeVisible({ timeout: 120_000 });
  const download = reopened.waitForEvent("download");
  await cube.click();
  const received = await download;
  assert.match(received.suggestedFilename(), /\.cube$/i);
  const grid = checkCube(await readFile(await received.path(), "utf8"));
  return {
    page: reopened,
    spec: completed.spec,
    metrics: {
      detached_status: detached.status,
      history_events: events.length,
      energy_hartree: result.energy_hartree,
      elapsed_seconds: result.elapsed_seconds,
      peak_memory_mb: result.peak_memory_mb,
      cube_grid: grid,
    },
  };
}

async function cancelQueuedAndRunning(page, moleculeSpec) {
  const examples = await json(page.request.get("/api/examples"));
  const diamond = examples.find(({ id }) => id === "diamond").spec;
  const suffix = randomUUID().slice(0, 8);
  const runningName = `WSL2 running cancellation check ${suffix}`;
  const running = await json(
    page.request.post("/api/jobs", {
      data: {
        ...diamond,
        name: runningName,
        kmesh: [3, 3, 3],
        mesh: [27, 27, 27],
        threads: 1,
      },
    }),
  );
  const current = `/api/jobs/${running.id}`;
  await expect
    .poll(async () => (await json(page.request.get(current))).status, {
      timeout: 30_000,
    })
    .toBe("running");

  const draft = await json(
    page.request.post("/api/jobs", {
      data: {
        ...moleculeSpec,
        name: `WSL2 queued cancellation check ${suffix}`,
      },
    }),
  );
  const queued = `/api/jobs/${draft.id}`;
  assert.equal((await json(page.request.get(queued))).status, "queued");
  assert.equal(
    (await json(page.request.post(`${queued}/cancel`))).status,
    "cancelled",
  );
  const queuedEvents = await json(page.request.get(`${queued}/history`));
  assert.ok(
    !queuedEvents.some(
      (event) => event.type === "status" && event.data.status === "running",
    ),
  );

  await page
    .getByRole("button", { name: "계산 기록 열기", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "계산 기록", exact: true })
    .getByRole("button")
    .filter({ hasText: runningName })
    .click();
  await page.waitForFunction(
    (jobId) => localStorage.getItem("quantum-lab.job") === jobId,
    running.id,
  );
  await page.getByRole("button", { name: "계산 취소", exact: true }).click();
  await expect(page.getByTestId("job-status")).toContainText("취소됨");
  const runningEvents = await json(page.request.get(`${current}/history`));
  assert.ok(
    runningEvents.some(
      (event) => event.type === "status" && event.data.status === "running",
    ),
  );
  assert.equal(runningEvents.at(-1).data.status, "cancelled");
  return {
    queued: queuedEvents.at(-1).data.status,
    running: runningEvents.at(-1).data.status,
  };
}

async function checkAmmoniaRates(request) {
  const examples = await json(request.get("/api/examples"));
  const { spec } = examples.find(({ id }) => id === "ammonia_tst");
  const job = await json(request.post("/api/jobs", {
    data: { ...spec, tst_temperatures_kelvin: [298.15], threads: 1 },
  }));
  const endpoint = `/api/jobs/${job.id}`;
  await expect.poll(async () => {
    const { status } = await json(request.get(endpoint));
    return ["queued", "running"].includes(status) ? null : status;
  }, { timeout: 120_000 }).toBe("succeeded");
  const { result } = await json(request.get(endpoint));
  const rates = result.reaction.tst.rows;
  assert.deepEqual(rates.map(row => row.origin).sort(), ["backward", "forward"]);
  for (const row of rates) {
    assert.equal(row.temperature_kelvin, 298.15);
    assert.ok(Math.abs(row.activation_gibbs_kj_mol - 41.78) < 0.05);
    assert.ok(Math.abs(row.rate_s_inverse - 297000) < 5000);
  }
  const csv = await request.get(`${endpoint}/artifacts/tst-rates.csv`);
  assert.ok(csv.ok() && (await csv.text()).includes("activation_gibbs_kj_mol"));
  return rates.map(row => row.rate_s_inverse);
}

async function main() {
  const browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
  });
  try {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1440, height: 1100 },
    });
    const health = await json(context.request.get("/api/health"));
    assert.equal(health.version, browserRequire("./package.json").version);
    const { page, spec, metrics } = await reconnectAndDownloadCube(context);
    const cancelled = await cancelQueuedAndRunning(page, spec);
    const rates = await checkAmmoniaRates(context.request);
    console.log(
      JSON.stringify({
        server_version: health.version,
        browser_host_platform: process.platform,
        browser_version: browser.version(),
        hydrogen_reconnect: metrics,
        ammonia_rates_s_inverse: rates,
        cancelled,
      }),
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
