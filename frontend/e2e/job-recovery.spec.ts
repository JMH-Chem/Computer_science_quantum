import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const retryLabel = "같은 계산 요청 다시 보내기";

async function startWithLostResponse(page: Page, name: string) {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByLabel("계산 이름", { exact: true }).fill(name);
  let accepted: { id: string; key: string; body: string } | undefined;
  await page.route("**/api/jobs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    accepted = {
      id: (await response.json()).id,
      key: route.request().headers()["idempotency-key"],
      body: route.request().postData()!,
    };
    await route.abort();
  });
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  await expect(page.getByRole("button", { name: retryLabel })).toBeVisible();
  await page.unroute("**/api/jobs");
  expect(accepted?.id).toBeTruthy();
  expect(accepted?.key).toBeTruthy();
  return accepted!;
}

async function submit(page: Page, button: string) {
  const result = page.waitForResponse(
    (r) => r.url().endsWith("/api/jobs") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: button, exact: true }).click();
  const response = await result;
  expect(response.ok()).toBeTruthy();
  return {
    job: await response.json(),
    key: response.request().headers()["idempotency-key"],
    body: response.request().postData(),
  };
}

test("job recovery: restores examples and catalog after a startup outage", async ({
  page,
}) => {
  let unavailable = true;
  for (const path of ["examples", "catalog"]) {
    await page.route(`**/api/${path}`, (route) =>
      unavailable
        ? route.fulfill({
            status: 503,
            json: { detail: "temporarily offline" },
          })
        : route.continue(),
    );
  }
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("계산 서버 연결");
  await expect(page.getByLabel("예제 선택").locator("option")).toHaveCount(1);
  await page.getByLabel("구조 또는 계산 입력 파일").setInputFiles({
    name: "invalid-input.json",
    mimeType: "application/json",
    buffer: Buffer.from("["),
  });
  await expect(page.getByRole("alert")).toContainText("JSON 파일을 읽을 수 없습니다.");
  const metadata = page.waitForResponse(
    (r) => r.url().endsWith("/api/catalog") && r.ok(),
  );
  unavailable = false;
  await metadata;
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await expect(
    page.getByLabel("예제 선택").locator('option[value="h2"]'),
  ).toHaveCount(1);
  await expect(page.getByRole("alert")).toContainText("JSON 파일을 읽을 수 없습니다.");
  await page.getByRole("button", { name: "알림 닫기" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("job recovery: reopens the original H₂ after a lost response and reload; a later run gets its own ID", async ({
  page,
}) => {
  const name = `H₂ retry ${randomUUID()}`;
  const accepted = await startWithLostResponse(page, name);
  await page.reload();
  await expect(page.getByLabel("계산 이름", { exact: true })).toHaveValue(name);
  const retried = await submit(page, retryLabel);
  expect(retried.key).toBe(accepted.key);
  expect(retried.body).toBe(accepted.body);
  expect(retried.job.id).toBe(accepted.id);
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  const matches = async () =>
    (
      (await (await page.request.get("/api/jobs")).json()) as {
        id: string;
        spec: { name: string };
      }[]
    ).filter((j) => j.spec.name === name);
  expect(await matches()).toHaveLength(1);
  const fresh = await submit(page, "계산 시작");
  expect(fresh.key).not.toBe(accepted.key);
  expect(fresh.job.id).not.toBe(accepted.id);
  expect(fresh.job.spec).toEqual(retried.job.spec);
  expect(await matches()).toHaveLength(2);
});

test("job recovery: an edited draft starts a new request after a lost response", async ({
  page,
}) => {
  const name = `H₂ edit ${randomUUID()}`;
  const accepted = await startWithLostResponse(page, name);
  await page.getByLabel("계산 이름", { exact: true }).fill(`${name} edited`);
  await expect(page.getByRole("button", { name: retryLabel })).toHaveCount(0);
  const fresh = await submit(page, "계산 시작");
  expect(fresh.job.spec.name).toBe(`${name} edited`);
  expect(fresh.key).not.toBe(accepted.key);
  expect(fresh.job.id).not.toBe(accepted.id);
});

test("job recovery: restores the selected calculation and its SCF history after a transient read failure", async ({
  page,
}) => {
  await page.goto("/");
  const { job } = await submit(page, "H₂ 첫 계산 시작");
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  let unavailable = true;
  await page.route(`**/api/jobs/${job.id}/history`, (route) =>
    unavailable
      ? route.fulfill({ status: 503, json: { detail: "temporarily offline" } })
      : route.continue(),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("계산 기록을 다시");
  unavailable = false;
  await expect(page.getByTestId("job-status")).toContainText("수렴 완료");
  await expect(page.locator(".convergence-panel .count-pill")).toHaveText(
    /[1-9]\d* STEPS/,
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
});
