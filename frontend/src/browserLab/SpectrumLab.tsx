import { useId, useState } from "react";
import { ArrowDownToLine, RotateCcw } from "lucide-react";
import { emission } from "./hydrogen";
import { saveText } from "./download";

const levels = Array.from({ length: 12 }, (_, i) => i + 1);
const series = ["라이먼", "발머", "파셴", "브래킷"];
const region = (nm: number) =>
  nm < 380 ? "자외선" : nm > 780 ? "적외선" : "가시광선";
const color = (nm: number) =>
  nm < 380 || nm > 780
    ? "#fff"
    : nm < 435
      ? "#a37dff"
      : nm < 475
        ? "#73aaff"
        : nm < 500
          ? "#52ebff"
          : nm < 565
            ? "#72f3a3"
            : nm < 590
              ? "#ffe643"
              : nm < 630
                ? "#ffaa5c"
                : "#ff6559";

function wave(nm: number) {
  // Same horizontal scale for every line. Draw a 1,600 nm interval.
  return Array.from({ length: 241 }, (_, i) => {
    const t = i / 240;
    return (
      (i ? "L" : "M") +
      (205 + 183 * t).toFixed(2) +
      " " +
      (99 - 12 * Math.sin((2 * Math.PI * 1600 * t) / nm)).toFixed(2)
    );
  }).join(" ");
}

function colorName(nm: number) {
  if (nm < 380 || nm > 780) return region(nm);
  if (nm < 435) return "보랏빛";
  if (nm < 475) return "파란빛";
  if (nm < 500) return "청록빛";
  if (nm < 565) return "초록빛";
  if (nm < 590) return "노란빛";
  if (nm < 630) return "주황빛";
  return "붉은빛";
}

export default function SpectrumLab() {
  const id = useId();
  const [upper, setUpper] = useState(3);
  const [lower, setLower] = useState(2);
  const [adjustment, setAdjustment] = useState("");
  function selectUpper(n: number) {
    setUpper(n);
    setAdjustment("");
  }
  const line = emission(upper, lower);
  const lines = levels.filter((n) => n > lower).map((n) => emission(n, lower));
  const x = (v: number) =>
    ((v - lines.at(-1)!.nm) / (lines[0].nm - lines.at(-1)!.nm)) * 374 + 33;
  function download() {
    saveText(
      "H-spectrum.csv",
      [
        "initial_n,final_n,vacuum_nm,photon_eV",
        ...lines.map((l) => [l.upper, l.lower, l.nm, l.eV].join(",")),
      ].join("\r\n") + "\r\n",
    );
  }
  return (
    <>
      <div className="trial-heading">
        <div>
          <h1 tabIndex={-1}>수소 원자는 어떤 빛을 낼까요?</h1>
          <p>
            전자가 높은 에너지 준위에서 낮은 준위로 내려오면, 그 차이만큼의
            에너지를 빛으로 내보냅니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLower(2);
            selectUpper(3);
          }}
        >
          <RotateCcw />
          초기화
        </button>
      </div>
      <div className="trial-grid">
        <section className="trial-card">
          <h2>전자의 이동</h2>
          <div className="trial-transitions">
            <label>
              처음 준위
              <select
                value={upper}
                onChange={(e) => selectUpper(Number(e.target.value))}
              >
                {levels
                  .filter((n) => n > lower)
                  .map((n) => (
                    <option key={n} value={n}>
                      n = {n}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              마지막 준위
              <select
                value={lower}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setLower(n);
                  setAdjustment(
                    upper <= n
                      ? `빛을 내려면 처음 준위가 마지막 준위보다 높아야 해서 처음 준위를 ${upper}에서 ${n + 1}로 바꿨어요. 두 조건이 함께 바뀌었습니다.`
                      : "",
                  );
                  setUpper(Math.max(upper, n + 1));
                }}
              >
                {series.map((s, i) => (
                  <option key={s} value={i + 1}>
                    n = {i + 1} · {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {adjustment && (
            <p className="trial-caution" role="status">
              {adjustment}
            </p>
          )}
          <div className="trial-model trial-levels">
            <svg viewBox="0 0 440 218" aria-hidden="true">
              <defs>
                <marker
                  id={id}
                  markerWidth="6"
                  markerHeight="6"
                  refX="3"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0 0L6 3L0 6Z" fill="#2451e4" />
                </marker>
              </defs>
              {[upper, lower].map((n, i) => (
                <g key={n} transform={"translate(0," + (i ? 170 : 46) + ")"}>
                  <text x="27" y="6" fontSize="18" fill="#172a4c">
                    n = {n}
                  </text>
                  <path d="M99 0H402" stroke="#91aae1" strokeWidth="2" />
                  <text
                    x="402"
                    y="-11"
                    textAnchor="end"
                    fontSize="16"
                    fill="#284678"
                  >
                    {(-13.59829 / (n * n)).toFixed(3)} eV
                  </text>
                </g>
              ))}
              <circle cx="180" cy="46" r="11" fill="#2451e4" />
              <path
                d="M180 56V155"
                stroke="#2451e4"
                strokeWidth="4"
                markerEnd={"url(#" + id + ")"}
              />
              <rect
                x="195"
                y="78"
                width="204"
                height="42"
                rx="9"
                fill="#142947"
              />
              <path
                data-testid="photon-wave"
                d={wave(line.nm)}
                fill="none"
                stroke={color(line.nm)}
                strokeDasharray={
                  region(line.nm) === "가시광선" ? undefined : "5 3"
                }
                strokeWidth="3"
              />
              <text
                x="296"
                y="143"
                textAnchor="middle"
                fill="#145e6b"
                fontSize="17"
              >
                {line.nm.toFixed(2)} nm · {colorName(line.nm)}
              </text>
            </svg>
          </div>
          <p>
            물결의 가로 폭은 항상 1,600 nm입니다. 물결이 촘촘할수록 파장이
            짧아요. 화살표는 이동 방향만 보여 줍니다. 마지막 준위를 고정하고
            처음 준위를 높여 보세요.
          </p>
        </section>
        <section className="trial-card">
          <div className="trial-line">
            <h2>진공 파장</h2>
            <span className="trial-tag">{series[lower - 1]} 계열</span>
          </div>
          <div className="trial-reading" aria-live="polite">
            <strong>{line.nm.toFixed(2)} nm</strong>
            <span>
              {upper} → {lower} · {region(line.nm)}
              {region(line.nm) === "가시광선"
                ? " (" + colorName(line.nm) + ")"
                : ""}{" "}
              · {line.eV.toFixed(4)} eV
            </span>
          </div>
          <svg
            viewBox="0 0 440 140"
            className="trial-spectrum"
            aria-label="선택한 계열의 방출선. 아래 표에서 각 파장을 확인할 수 있습니다."
            role="img"
          >
            {lines.map((l) => (
              <path
                key={l.upper}
                d={"M" + x(l.nm) + " 35V95"}
                stroke={color(l.nm)}
                strokeWidth={l.upper === upper ? 5 : 1.5}
              />
            ))}
            <path fill="white" d={"M" + x(line.nm) + " 27l-6 -9h12Z"} />
            <text x="18" y="122">
              {lines.at(-1)!.nm.toFixed(2)} nm
            </text>
            <text x="422" y="122" textAnchor="end">
              {lines[0].nm.toFixed(2)} nm
            </text>
          </svg>
          <p>
            삼각형이 선택한 전이입니다. 가시광선은 근사 색으로, 눈에 보이지 않는
            자외선과 적외선은 흰색으로 표시했습니다.
          </p>
          <details>
            <summary>방출선 전체 보기 · n ≤ 12</summary>
            <table>
              <thead>
                <tr>
                  <th>전이</th>
                  <th>파장 (nm)</th>
                  <th>에너지 (eV)</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.upper}>
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => selectUpper(l.upper)}
                        aria-pressed={upper === l.upper}
                      >
                        {l.upper} → {lower}
                      </button>
                    </th>
                    <td>{l.nm.toFixed(2)}</td>
                    <td>{l.eV.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <button type="button" onClick={download}>
            <ArrowDownToLine />
            방출선 CSV 저장
          </button>
        </section>
      </div>
      <section className="trial-note">
        <h2>왜 특정 파장에서만 선이 생길까요?</h2>
        <p>
          수소 원자에서 전자가 가질 수 있는 에너지는 띄엄띄엄 정해져 있습니다.
          두 준위 사이의 차이가 클수록 에너지가 큰 광자가 나와 파장은
          짧아집니다.
        </p>
        <details>
          <summary>계산식과 적용 범위</summary>
          <p>
            리드베리 식 1/λ = R<sub>H</sub> (1/n²<sub>마지막</sub> − 1/n²
            <sub>처음</sub>)에 수소 상수 10,967,758.34 m⁻¹를 사용합니다. 미세
            구조와 선의 세기는 포함하지 않습니다. 수소 분자 H₂의 스펙트럼과는
            다릅니다.
          </p>
        </details>
      </section>
    </>
  );
}
