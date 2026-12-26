import { useEffect, useId, useRef, useState } from "react";
import { ArrowDownToLine, Copy, FileText, Trash2 } from "lucide-react";
import {
  type Measurement,
  exportMeasurements,
  lengths,
  measurementsText,
  relativeEnergy,
} from "./moleculeRecord";
import { saveText } from "./download";
import { toXYZ } from "./geometry";
import { saveWaterSeries } from "./waterSeries";

function MeasurementPlot({
  rows,
  reference,
  energy,
}: {
  rows: Measurement[];
  reference: Measurement;
  energy: boolean;
}) {
  const title = energy ? "기준과 에너지 차이 (kJ/mol)" : "쌍극자 크기 (D)";
  const points = rows
    .map((row) => ({
      serial: row.serial,
      x: row.water!.angle,
      y: energy ? relativeEnergy(row, reference) : row.run.dipoleDebye,
    }))
    .sort((a, b) => a.x - b.x);
  const min = points[0].x,
    max = points[points.length - 1].x;
  const hi = Math.max(...points.map((p) => p.y)),
    lo = Math.min(...points.map((p) => p.y));
  const range = hi - lo;
  if (max === min || range < 1e-7) return null;
  const x = (v: number) => 85 + (245 * (v - min)) / (max - min);
  const y = (v: number) => 124 - (100 * (v - lo)) / range;
  // Floating-point residuals in a symmetric geometry are not physical dipoles.
  // Match the table precision while retaining the underlying data in CSV.
  const display = (v: number) => {
    const digits = energy ? 3 : 4;
    if (v !== 0 && Math.abs(v) < 0.5 * 10 ** -digits) return "≈0";
    return String(Number(v.toFixed(digits)));
  };
  const color = energy ? "#b43b1b" : "#23667a";
  const ticks = [lo, (lo + hi) / 2, hi];
  return (
    <figure>
      <figcaption>{title}</figcaption>
      <svg
        viewBox="0 0 360 192"
        role="img"
        aria-label={
          title + " 변화. 결합각별 계산값은 표에서 확인할 수 있습니다."
        }
        fontSize="14"
        fill="#494e48"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1="85" x2="330" y1={y(t)} y2={y(t)} stroke="#d4d2c6" />
            <text x="76" y={y(t) + 5} textAnchor="end">
              {display(t)}
            </text>
          </g>
        ))}
        {[min, (max + min) / 2, max].map((t) => (
          <text key={t} x={x(t)} y="150" textAnchor="middle">
            {Number(t.toFixed(2))}°
          </text>
        ))}
        <text x="207" y="178" textAnchor="middle">
          H–O–H 결합각
        </text>
        <polyline
          points={points.map((p) => x(p.x) + "," + y(p.y)).join(" ")}
          stroke={color}
          strokeWidth="2"
          fill="none"
          strokeDasharray="4 3"
        />
        {points.map((p) => (
          <circle
            key={p.serial}
            cx={x(p.x)}
            cy={y(p.y)}
            r="5"
            fill={color}
            stroke="#fff"
            strokeWidth="1.5"
          >
            <title>
              {p.x}° · {display(p.y)}
            </title>
          </circle>
        ))}
      </svg>
    </figure>
  );
}

function downloadReport(
  body: HTMLElement,
  reference: Measurement,
  rows: Measurement[],
) {
  // Clone only the calculated table, explanations and two self-contained SVGs.
  // The input text and filename never become HTML.
  const report = document.implementation.createHTMLDocument(
    "Quantum Lab · " + reference.formula,
  );
  report.documentElement.lang = "ko";
  const meta = report.createElement("meta");
  meta.setAttribute("charset", "utf-8");
  report.head.prepend(meta);
  const viewport = report.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width,initial-scale=1";
  report.head.append(viewport);
  const style = report.createElement("style");
  style.textContent = `body{font:15px/1.55 system-ui,sans-serif;max-width:940px;margin:24px auto;padding:0 14px;color:#202521;word-break:keep-all}
    h1{font-size:23px;color:#b43b1b}p{margin:8px 0}.trial-history-scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
    th,td{text-align:right;font-size:14px;padding:7px 9px;border-block:1px solid #d4d2c6;white-space:nowrap}th,tr[data-base=true]{background:#f8ece6}
    .measurement-plots{display:flex;flex-wrap:wrap;gap:16px;margin:20px 0}figure{margin:0;flex:1 1 280px}figcaption{font-weight:700;text-align:center}
    svg{display:block;width:100%}pre{overflow:auto;font-size:12px}@media print{body{font-size:11pt;margin:0}th,td{font-size:9pt;padding:4px}figure{break-inside:avoid}.trial-history-scroll{overflow:visible}details{display:none}}`;
  report.head.append(style);
  const heading = report.createElement("h1");
  heading.textContent =
    "Quantum Lab · " + reference.formula + " 구조별 계산 기록";
  const copy = body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("input").forEach((el) => el.remove());
  copy.querySelectorAll("[data-interactive]").forEach((el) => el.remove());
  copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  const details = report.createElement("details"),
    summary = report.createElement("summary");
  summary.textContent = "계산한 좌표 보기 · XYZ (Å)";
  details.append(summary);
  for (const row of rows) {
    const xyz = report.createElement("pre");
    xyz.textContent = "#" + row.serial + "\n" + toXYZ(row.atoms);
    details.append(xyz);
  }
  report.body.append(heading, copy, details);
  saveText(
    "quantum-lab-" + reference.formula + "-report.html",
    "<!doctype html>\n" + report.documentElement.outerHTML,
    "text/html;charset=utf-8",
  );
}

export function MeasurementLog({
  rows,
  reference,
  seriesLength,
  onPin,
  onClear,
}: {
  rows: Measurement[];
  reference: Measurement;
  seriesLength?: number;
  onPin: (sample: Measurement) => void;
  onClear: () => void;
}) {
  const id = useId(),
    report = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<"ok" | "manual" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const water = reference.water;
  const fixed =
    water &&
    rows.every(
      (r) => r.water?.first === water.first && r.water.second === water.second,
    );
  if (fixed) rows = [...rows].sort((a, b) => a.water!.angle - b.water!.angle);
  const plot =
    fixed &&
    rows.length >= 3 &&
    new Set(rows.map((r) => r.water!.angle)).size === rows.length;
  const bent =
    fixed &&
    water.first === water.second &&
    rows.find((r) => r.water!.angle === 104.5);
  const straight = fixed && rows.find((r) => r.water!.angle === 180);
  const lowest = rows.reduce((best, r) =>
    r.run.energy < best.run.energy ? r : best,
  );
  useEffect(() => {
    setCopied(null);
    setConfirm(false);
  }, [reference.key, rows.length]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(measurementsText(rows, reference));
      setCopied("ok");
    } catch {
      setCopied("manual");
    }
  }
  return (
    <section className="trial-card measurement-log" aria-labelledby={id}>
      <div className="trial-line">
        <h2 id={id}>
          {water ? "물의 결합각" : reference.formula} · 계산 기록 {rows.length}
          개
        </h2>
        <span className="trial-tag">이 탭에만 보관</span>
      </div>
      <div ref={report}>
        <p>
          중성 · 스핀 0 · RHF/STO-3G 단일점 · 브라우저 계산
          {fixed && ` · O–H ${lengths(water)} Å 고정`}
        </p>
        <p>
          번호는 계산 순서입니다. ΔE는 각 구조의 에너지에서 기준 #
          {reference.serial}의 에너지를 뺀 값입니다.
          <span data-interactive> 표의 첫 열에서 기준을 바꿀 수 있어요.</span>
        </p>
        {reference.warning && (
          <p className="trial-caution">{reference.warning}</p>
        )}
        <div
          className="trial-history-scroll"
          role="region"
          aria-label="구조별 계산 비교표"
          tabIndex={0}
        >
          <table data-fixed-length={Boolean(fixed)}>
            <thead>
              <tr>
                <th scope="col">기준</th>
                {water && (
                  <>
                    <th scope="col">각도 (°)</th>
                    <th scope="col">O–H (Å)</th>
                  </>
                )}
                <th scope="col">쌍극자 (D)</th>
                <th scope="col">ΔE (kJ/mol)</th>
                <th scope="col">에너지 (Eh)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} data-base={row.key === reference.key}>
                  <th scope="row">
                    <label>
                      <input
                        type="radio"
                        name={id + "-ref"}
                        checked={row.key === reference.key}
                        onChange={() => onPin(row)}
                        aria-label={`#${row.serial} ${row.label} 비교 기준`}
                      />
                      #{row.serial}
                    </label>
                  </th>
                  {row.water && (
                    <>
                      <td>{row.water.angle}</td>
                      <td>{lengths(row.water)}</td>
                    </>
                  )}
                  <td>{row.run.dipoleDebye.toFixed(4)}</td>
                  <td>{relativeEnergy(row, reference).toFixed(3)}</td>
                  <td>{row.run.energy.toFixed(8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p data-interactive className="trial-pan-hint">
          표를 옆으로 밀면 전체 에너지까지 볼 수 있어요.
        </p>
        {bent && straight && straight.run.dipoleDebye < 0.00005 && (
          <p className="trial-observation">
            <b>왜 물을 펴면 전하의 치우침이 사라질까요?</b> 두 O–H 길이를{" "}
            {bent.water!.first} Å로 유지하고 104.5°에서 180°로 펴자 쌍극자가{" "}
            {bent.run.dipoleDebye.toFixed(4)} D에서 약 0 D로 줄었습니다. 가상의
            직선 구조에서도 각 결합에는 극성이 남지만 두 방향이 반대라서 서로
            상쇄됩니다. 실제 물은 굽어 있어요. 소금이 녹을 때 물의 산소 쪽은
            양이온을, 수소 쪽은 음이온을 둘러싸 이온을 안정시킵니다. 이 실험에서
            계산한 대상은 물 한 분자입니다.
          </p>
        )}
        {plot && (
          <div className="measurement-plots">
            <MeasurementPlot rows={rows} reference={reference} energy={false} />
            <MeasurementPlot rows={rows} reference={reference} energy />
          </div>
        )}
        {water && rows.length > 1 && (
          <p className="trial-observation">
            {fixed ? (
              <>
                같은 O–H 길이에서 계산한 {rows.length}개 표본 중{" "}
                <b>{lowest.water!.angle}°</b>의 에너지가 가장 낮습니다. 이
                표본만으로 실제 물의 평형각을 정할 수 없습니다.{" "}
                {plot && "점선은 계산한 점을 잇는 안내선입니다."}
              </>
            ) : (
              "O–H 길이가 다른 기록이 있어요. 각도만 바꾼 효과를 보려면 두 결합 길이를 모두 고정하세요."
            )}
          </p>
        )}
        <p>
          같은 원자 구성의 계산만 모았습니다. 수렴해도 실제 바닥상태나 실험값과
          일치한다는 보장은 없습니다. 브라우저는 PySCF 내장 STO-3G에 맞춘 계수를
          쓰고 설치판은 Basis Set Exchange의 STO-3G를 사용해 마지막 자릿수에
          차이가 날 수 있습니다.
        </p>
      </div>
      <div className="trial-actions">
        <button
          type="button"
          onClick={() => exportMeasurements(rows, reference)}
        >
          <ArrowDownToLine />
          비교표 CSV 저장
        </button>
        <button type="button" onClick={() => void copy()}>
          <Copy />
          비교표 복사
        </button>
        <button
          type="button"
          onClick={() => downloadReport(report.current!, reference, rows)}
        >
          <FileText />
          실험 보고서 저장
        </button>
        <button
          type="button"
          className="measurement-clear"
          onClick={() => setConfirm(!confirm)}
        >
          <Trash2 />
          {confirm ? "취소" : "기록 비우기"}
        </button>
      </div>
      {seriesLength != null && (
        <div className="trial-series">
          <button type="button" onClick={() => saveWaterSeries(seriesLength)}>
            <ArrowDownToLine />
            각도 8개 입력 JSON 저장
          </button>
          <p>
            O–H {seriesLength.toFixed(4)} Å에서 90°부터 180°까지의 실험 조건을
            저장합니다. 설치판의 ‘XYZ / CIF / JSON’에서 열면 8개 계산을 한꺼번에
            준비합니다.
          </p>
        </div>
      )}
      {confirm && (
        <div className="trial-line">
          <p>
            {reference.formula} 기록 {rows.length}개를 지울까요?
          </p>
          <button type="button" onClick={onClear}>
            이 기록 지우기
          </button>
        </div>
      )}
      {copied && (
        <p role="status">
          {copied === "ok"
            ? "표를 복사했습니다. 스프레드시트에 붙여넣으세요."
            : "아래 표를 선택해 복사하세요."}
        </p>
      )}
      {copied === "manual" && (
        <textarea
          readOnly
          onFocus={(e) => e.currentTarget.select()}
          aria-label="복사할 비교표"
          value={measurementsText(rows, reference)}
        />
      )}
      <p>
        웹 주소에는 계산 결과가 담기지 않습니다. 다른 사람에게 보여 주려면
        새로고침하기 전에 표와 좌표가 담긴 HTML 보고서를 저장해 전달하세요.
      </p>
    </section>
  );
}
