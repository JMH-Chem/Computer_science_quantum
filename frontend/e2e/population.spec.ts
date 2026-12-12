import { expect, test } from "@playwright/test";

function hydrogen(distance: number) {
  return `Hydrogen ${distance}
     RDKit          3D

  2  1  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0
    0.0000    0.0000    ${distance.toFixed(4)} H   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0
M  END
$$$$
`;
}

test("optimizes SDF candidates, merges the same minimum and exports populations", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("로컬 엔진 연결됨")).toBeVisible();
  await page.getByRole("button", { name: "전문가", exact: true }).click();
  await page.getByRole("button", { name: "계산 작업", exact: true }).click();
  await page.getByLabel("예제 선택", { exact: true }).selectOption("h2");
  await page.getByLabel("구조 또는 계산 입력 파일").setInputFiles({
    name: "hydrogen.sdf",
    mimeType: "chemical/x-mdl-sdfile",
    buffer: Buffer.from(hydrogen(0.74) + hydrogen(0.84)),
  });
  await page.getByRole("button", { name: "점유율 계산 준비" }).click();
  const task = page.getByLabel("계산 작업", { exact: true });
  await expect(task).toHaveValue("population");
  await expect(page.getByLabel("원자 좌표", { exact: true })).toHaveAttribute(
    "readonly",
    "",
  );
  const panel = page.getByRole("region", { name: "점유율 계산 조건" });
  await panel.getByLabel("온도 1 / K").fill("250");
  await panel.getByLabel("준조화 엔트로피 보정").check();
  const pending = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/jobs") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "계산 시작", exact: true }).click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(201);
  const job = await response.json();
  expect(job.spec.population).toMatchObject({
    temperatures_kelvin: [250, 298.15, 400],
    degeneracies: [1, 1],
    qrrho_cutoff_cm1: 100,
  });
  const result = page.getByTestId("population-results");
  await expect(
    result.getByRole("table", { name: "컨포머 최소점 검사" }),
  ).toContainText("후보 1 중복");
  await expect(page.getByTestId("workflow-chart")).toContainText(
    "컨포머 점유율 · 250 K",
  );
  const rows = result
    .getByRole("table", { name: "온도별 컨포머 점유율" })
    .locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("100.000");
  await expect(page.locator(".structure-panel .small-tag")).toHaveText(
    "후보 1 구조",
  );
  await expect(
    page.getByRole("button", { name: "후보 1 구조로 새 계산", exact: true }),
  ).toBeVisible();
  const href = await result
    .getByRole("link", { name: "점유율 CSV" })
    .getAttribute("href");
  const csv = await page.request.get(href!);
  expect(csv.ok()).toBeTruthy();
  expect(await csv.text()).toContain("population_percent");
});
