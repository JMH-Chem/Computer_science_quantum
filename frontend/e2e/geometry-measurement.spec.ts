import { expect, test } from "@playwright/test";
import { molecularPlaneAngles } from "../src/measureGeometry";

test("triatomic camera shows true distances in tilted and linear geometries", () => {
  for (const positions of [
    [
      [1, 2, 3],
      [1, 3.2, 3.7],
      [1, 0.8, 3.7],
    ],
    [
      [0.25, 1, 0],
      [0.5, 0, 1],
      [2, 1, 3],
    ],
    [
      [0, 0, -1.16],
      [0, 0, 0],
      [0, 0, 1.16],
    ],
    [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
  ]) {
    const original = structuredClone(positions);
    const [a, b, c] = molecularPlaneAngles(positions).map(
      (deg) => (deg * Math.PI) / 180,
    );
    // Apply the camera rotations to test the 2D projection independently.
    const xy = positions.map(([x, y, z]) => {
      const u = x * Math.cos(c) - y * Math.sin(c);
      const v = x * Math.sin(c) + y * Math.cos(c);
      const w = z * Math.cos(b) - u * Math.sin(b);
      return [
        u * Math.cos(b) + z * Math.sin(b),
        v * Math.cos(a) - w * Math.sin(a),
      ];
    });
    for (const [i, j] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ]) {
      const distance = (points: number[][]) =>
        Math.hypot(...points[i].map((n, k) => n - points[j][k]));
      expect(distance(xy)).toBeCloseTo(distance(original), 10);
    }
    expect(positions).toEqual(original);
  }
});

test("measures molecular geometry by picking atoms and by number as coordinates change", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/");
  const structure = page.locator(".structure-panel");
  const toggle = structure.getByRole("button", { name: "측정", exact: true });
  await toggle.click();
  const panel = structure.getByRole("region", { name: "분자 구조 측정" });
  const output = panel.getByRole("status");
  const select = panel.getByLabel("측정할 원자 번호");
  const canvas = structure.locator(".molecule-viewer canvas");
  await expect(canvas).toBeVisible();
  await expect(panel).toContainText("구조에서 원자를 차례로");
  // In the default H₂ view the two atom centres straddle the canvas centre.
  const box = (await canvas.boundingBox())!;
  for (const side of [-1, 1]) {
    await canvas.click({
      position: {
        x: box.width / 2 + side * box.height * 0.055,
        y: box.height / 2 + side * box.height * 0.02,
      },
    });
  }
  await expect(output).toContainText("거리 0.740 Å");

  await page.getByLabel("예제 선택").selectOption("water");
  await expect(output).toBeEmpty();
  await select.press("2");
  await expect(output).toHaveText("2 H");
  await select.selectOption({ label: "1 O" });
  await select.selectOption({ label: "3 H" });
  await expect(output).toContainText("2 H → 1 O → 3 H");
  await expect(output).toContainText("결합각 104.42°");
  await structure.screenshot({
    path: testInfo.outputPath("molecule-measure.png"),
  });
  await panel.getByRole("button", { name: "마지막 선택 취소" }).click();
  await expect(output).toContainText("거리 0.958 Å");

  const upload = page.getByLabel("구조 또는 계산 입력 파일");
  const loadTorsion = (fourth: string) =>
    upload.setInputFiles({
      name: "torsion.xyz",
      mimeType: "text/plain",
      buffer: Buffer.from(
        `4\nSigned torsion\nC 0 1 0\nC 0 0 0\nC 1 0 0\nC ${fourth}\n`,
      ),
    });
  await loadTorsion("1 0 1");
  await expect(select.getByRole("option", { name: "4 C" })).toBeAttached();
  for (const index of [1, 2, 3, 4])
    await select.selectOption({ label: `${index} C` });
  await expect(output).toContainText("이면각 90.00°");
  await loadTorsion("1 0 -1");
  await expect(output).toContainText("이면각 -90.00°");
  await loadTorsion("2 0 0");
  await expect(output).toContainText("이면각 측정 불가");
  await panel.getByRole("button", { name: "선택 지우기" }).click();
  await expect(output).toBeEmpty();
  await page.getByRole("button", { name: "재료", exact: true }).click();
  await page.getByLabel("예제 선택").selectOption("diamond");
  await expect(toggle).toHaveCount(0);
  await expect(panel).toHaveCount(0);
});
