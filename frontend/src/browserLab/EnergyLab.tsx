import { useId, useMemo, useState } from "react";
import { ArrowDownToLine, LocateFixed, Pin, RotateCcw, X } from "lucide-react";
import samples from "../hydrogen-guide-samples.json";
import {
  fmtDistance,
  hydrogen,
  hydrogenCurve,
  hydrogenMinimum,
  maxDistance,
  minDistance,
  type Method,
  type HydrogenInput,
  type EnergyPoint,
} from "./hydrogen.ts";
import { toXYZ } from "./geometry";
import type { Center } from "./integrals";
import { Model } from "./Model";
import { saveText } from "./download";

const methods: Method[] = ["rhf", "fci"];
const points = samples.points;
const lowest = points.reduce((a, b) =>
  a.energy_hartree < b.energy_hartree ? a : b,
);
const x = (d: number) =>
  54 + ((d - minDistance) * 425) / (maxDistance - minDistance);
const y = (e: number) => 24 + (-0.55 - e) * 300;
function Plot({
  point,
  method,
  saved,
  curve,
  choose,
}: {
  point: EnergyPoint | null;
  method: Method;
  saved: EnergyPoint | null;
  curve: EnergyPoint[];
  choose: (d: number) => void;
}) {
  const other = method === "rhf" ? "fci" : "rhf";
  return (
    <svg
      className="trial-plot"
      viewBox="0 0 500 249"
      aria-hidden="true"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * 500;
        if (px >= 54 && px <= 479)
          choose(
            Number(
              (
                minDistance +
                ((px - 54) / 425) * (maxDistance - minDistance)
              ).toFixed(3),
            ),
          );
      }}
    >
      <text x="10" y="17">
        Eh
      </text>
      {[-0.6, -0.7, -0.8, -0.9, -1, -1.1].map((e) => (
        <g key={e}>
          <path
            d={"M54 " + y(e) + "H479"}
            stroke="#d4d2c6"
            strokeDasharray="4 4"
          />
          <text x="44" y={y(e) + 4} textAnchor="end">
            {e.toFixed(1)}
          </text>
        </g>
      ))}
      <path d="M54 27V214H479" stroke="#9a9e94" fill="none" />
      {[0.3, 0.75, 1.2, 1.65, 2.1, 2.55, 3].map((d) => (
        <text key={d} x={x(d)} y="236" textAnchor="middle">
          {d}
        </text>
      ))}
      <text x="490" y="235">
        Å
      </text>
      {([other, method] as Method[]).map((k) => (
        <polyline
          key={k}
          fill="none"
          stroke={k === "rhf" ? "#b43b1b" : "#23667a"}
          strokeWidth={k === method ? 3.5 : 2}
          strokeDasharray={k === method ? undefined : "6 4"}
          points={curve.map((p) => x(p.distance) + "," + y(p[k])).join(" ")}
        />
      ))}
      {saved && (
        <rect
          x={x(saved.distance) - 5}
          y={y(saved[method]) - 5}
          width="10"
          height="10"
          stroke="#fff"
          strokeWidth="2"
          fill="#202521"
        />
      )}
      {point && (
        <g fill={method === "rhf" ? "#b43b1b" : "#23667a"}>
          <path
            d={"M" + x(point.distance) + " 27V214"}
            stroke="currentColor"
            opacity=".5"
            strokeDasharray="3 3"
          />
          <circle
            cx={x(point.distance)}
            cy={y(point[method])}
            r="13"
            opacity=".15"
          />
          <circle
            cx={x(point.distance)}
            cy={y(point[method])}
            r="6.5"
            stroke="white"
            strokeWidth="2.5"
          />
        </g>
      )}
    </svg>
  );
}

function SampleCheck() {
  const [answer, setAnswer] = useState("");
  return (
    <div className="trial-grid trial-bottom">
      <section className="trial-card">
        <h2>저장된 실제 계산 · H₂</h2>
        <p>
          이 표는 위에서 선택한 방법과 관계없이 설치판 PySCF{" "}
          {samples.pyscf_version}의 RHF/STO-3G 결과입니다. 위에서 RHF로 같은
          거리를 고르고 에너지를 대조해 보세요.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">거리 (Å)</th>
              <th scope="col">전체 에너지 (Eh)</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.distance_angstrom}>
                <th scope="row">{fmtDistance(p.distance_angstrom)}</th>
                <td>{p.energy_hartree.toFixed(9)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="trial-card">
        <h2>다섯 점에서 무엇을 알 수 있나요?</h2>
        <p>저장된 다섯 값만으로 내릴 수 있는 결론을 골라 보세요.</p>
        <div className="trial-answers">
          {[
            ["first", "가장 짧은 0.50 Å에서 에너지가 가장 낮아요."],
            ["sample", "계산한 다섯 거리 중 0.74 Å에서 에너지가 가장 낮아요."],
            ["exact", "수소 분자의 정확한 평형 거리는 0.74 Å예요."],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={answer === key}
              onClick={() => setAnswer(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="trial-feedback" role="status">
          {answer
            ? (answer === "sample"
                ? "맞아요. "
                : "표의 다섯 값을 다시 비교해 보세요. ") +
              fmtDistance(lowest.distance_angstrom) +
              " Å에서 가장 낮지만, 두 점 사이에 더 낮은 값이 있을 수 있어요. 위에서 ‘최저점 찾기’를 눌러 보세요."
            : ""}
        </p>
      </section>
    </div>
  );
}

export default function EnergyLab({
  initial,
  onOpen,
  onUse,
}: {
  initial?: HydrogenInput;
  onOpen?: () => void;
  onUse?: (atoms: Center[], method: Method) => void;
}) {
  const id = useId();
  const [raw, setRaw] = useState(String(initial?.distance ?? 0.74));
  const [method, setMethod] = useState<Method>(initial?.method ?? "rhf");
  const [saved, setSaved] = useState<EnergyPoint | null>(null);
  const distance = Number(raw);
  const valid =
    Number.isFinite(distance) &&
    distance >= minDistance &&
    distance <= maxDistance;
  const point = useMemo(
    () => (valid ? hydrogen(distance) : null),
    [distance, valid],
  );
  const curve = useMemo(hydrogenCurve, []);
  const minimum = useMemo(() => hydrogenMinimum(method), [method]);
  const choose = (value: number) => setRaw(fmtDistance(value));
  const atoms: Center[] = [
    { symbol: "H", position: [0, 0, 0] },
    { symbol: "H", position: [0, 0, distance] },
  ];
  function exportCurve() {
    const rows = [
      ...curve,
      ...(saved ? [saved] : []),
      ...(point ? [point] : []),
    ].sort((a, b) => a.distance - b.distance);
    saveText(
      "H2-STO-3G.csv",
      [
        "distance_angstrom,rhf_hartree,fci_hartree",
        ...rows
          .filter((p, i) => !i || p.distance !== rows[i - 1].distance)
          .map((p) => [p.distance, p.rhf, p.fci].join(",")),
      ].join("\r\n") + "\r\n",
    );
  }
  return (
    <>
      <div className="trial-heading">
        <div>
          <h1 tabIndex={-1}>수소 분자의 결합 거리를 바꾸면?</h1>
          <p>
            H 표시를 옆으로 끌거나 아래 거리를 골라 보세요. 브라우저가 그
            자리에서 에너지를 계산합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSaved(null);
            setRaw("0.74");
            setMethod("rhf");
          }}
        >
          <RotateCcw />
          초기화
        </button>
      </div>
      <div className="trial-grid">
        <section className="trial-card">
          <div className="trial-line">
            <h2>수소 원자 사이 거리</h2>
            <span className="trial-tag">H₂ · 중성</span>
          </div>
          {point ? (
            <Model
              atoms={atoms}
              bondLength={point.distance}
              onDistance={(value) =>
                choose(
                  Math.round(
                    Math.min(maxDistance, Math.max(minDistance, value)) * 1000,
                  ) / 1000,
                )
              }
            />
          ) : (
            <div className="trial-model trial-empty">
              유효한 거리를 입력해 주세요.
            </div>
          )}
          <div className="trial-line">
            <label htmlFor={id}>결합 거리</label>
            <span className="trial-number">
              <input
                id={id}
                type="number"
                inputMode="decimal"
                value={raw}
                min={minDistance}
                max={maxDistance}
                step="any"
                onChange={(e) => setRaw(e.target.value)}
                aria-invalid={!valid}
                aria-describedby={id + "-help"}
              />{" "}
              Å
            </span>
          </div>
          <input
            type="range"
            min={minDistance}
            max={maxDistance}
            step=".001"
            value={point ? point.distance : minDistance}
            aria-label="결합 거리 슬라이더"
            aria-valuetext={point ? point.distance + " Å" : "거리 선택"}
            onChange={(e) => choose(Number(e.target.value))}
          />
          <div className="trial-line trial-ticks">
            <span>0.30 Å</span>
            {point && (
              <b aria-hidden="true" className="trial-live">
                {method.toUpperCase()} · {point[method].toFixed(6)} Eh
              </b>
            )}
            <span>3.00 Å</span>
          </div>
          {point && (
            <p className="trial-meaning">
              {Math.abs(distance - minimum.distance) < 0.00001 ? (
                "이 방법으로 찾은 최저점입니다."
              ) : (
                <>
                  <b>
                    {distance > minimum.distance
                      ? "조금 더 가까이"
                      : "조금 더 멀리"}
                  </b>{" "}
                  옮기면 에너지가 낮아져요.
                </>
              )}{" "}
              같은 방법으로 계산한 수소 분자는 값이 더 낮을수록 안정해요. 예를
              들어 −1.1은 −0.8보다 낮아요.
            </p>
          )}
          <fieldset className="trial-picks">
            <legend>거리 바로 선택</legend>
            <div>
              {points.map((p) => (
                <label key={p.distance_angstrom}>
                  <input
                    type="radio"
                    name={id + "-distance"}
                    checked={p.distance_angstrom === distance}
                    onChange={() => choose(p.distance_angstrom)}
                  />
                  <span>{fmtDistance(p.distance_angstrom)} Å</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p
            id={id + "-help"}
            className={!valid ? "trial-error" : ""}
            aria-live="polite"
          >
            {!valid
              ? "0.30에서 3.00 사이의 거리를 입력하세요."
              : "Å(옹스트롬)는 거리, Eh(하트리)는 에너지의 단위입니다. 1 Å은 0.1 나노미터예요."}
          </p>
        </section>
        <section className="trial-card">
          <div className="trial-line">
            <h2>전체 에너지</h2>
            <div
              className="trial-choice"
              role="group"
              aria-label="수소 계산 방법"
            >
              {methods.map((k) => (
                <button
                  type="button"
                  key={k}
                  aria-pressed={method === k}
                  onClick={() => setMethod(k)}
                  data-method={k}
                >
                  {k.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="trial-reading" aria-live="polite" aria-atomic="true">
            <strong data-testid="trial-energy">
              {point ? point[method].toFixed(6) + " Eh" : "계산 대기"}
            </strong>
            <span>
              {point ? point.distance + " Å · " : ""}
              {method.toUpperCase()}/STO-3G
            </span>
          </div>
          <Plot
            point={point}
            method={method}
            saved={saved}
            curve={curve}
            choose={choose}
          />
          <p className="trial-legend">
            <span data-method="rhf" data-active={method === "rhf"}>
              RHF
            </span>
            <span data-method="fci" data-active={method === "fci"}>
              FCI
            </span>
            <span>가로축은 결합 거리</span>
          </p>
          {point && (
            <p className="trial-difference">
              두 방법의 차이 (RHF − FCI){" "}
              <b>{(point.rhf - point.fci).toFixed(6)} Eh</b>
            </p>
          )}
          <div className="trial-actions">
            <button
              type="button"
              className="trial-primary"
              onClick={() => choose(minimum.distance)}
            >
              <LocateFixed />
              최저점 찾기
            </button>
            <button
              type="button"
              disabled={!point}
              onClick={() => setSaved(point)}
            >
              <Pin />
              {saved ? "기준 바꾸기" : "비교 기준 고정"}
            </button>
            <button
              type="button"
              onClick={exportCurve}
              aria-label="거리별 에너지 CSV 저장"
            >
              <ArrowDownToLine />
              CSV
            </button>
            <button
              type="button"
              disabled={!point}
              onClick={() => saveText("H2.xyz", toXYZ(atoms))}
              aria-label="현재 수소 구조 XYZ 저장"
            >
              <ArrowDownToLine />
              XYZ
            </button>
          </div>
          {onUse && point && (
            <button type="button" onClick={() => onUse(atoms, method)}>
              {point.distance} Å · {method.toUpperCase()} 조건을 계산 작업에
              적용
            </button>
          )}
          {saved && (
            <div className="trial-saved">
              <span>
                기준 {saved.distance} Å · {saved[method].toFixed(6)} Eh
                <small>
                  고정한 것은 거리입니다. 방법을 바꾸면 기준 에너지도 그
                  방법으로 다시 계산합니다.
                </small>
                {point && (
                  <b>
                    현재 − 기준 {(point[method] - saved[method]).toFixed(6)} Eh
                  </b>
                )}
              </span>
              <button
                type="button"
                aria-label="비교 기준 해제"
                onClick={() => setSaved(null)}
              >
                <X />
              </button>
            </div>
          )}
        </section>
      </div>
      <section className="trial-note">
        <h2>
          {point
            ? Math.abs(distance - minimum.distance) < 0.00001
              ? "에너지가 가장 낮은 거리를 찾았어요."
              : distance > minimum.distance
                ? "두 원자를 더 가까이 옮겨 볼까요?"
                : "두 원자를 조금 더 떼어 볼까요?"
            : "거리와 에너지의 관계"}
        </h2>
        <p>
          수소 원자들이 너무 가까우면 두 원자핵 사이의 반발이 커지고, 너무
          멀어지면 결합에 의한 안정화가 줄어들어요.{" "}
          {point && (
            <>
              {method.toUpperCase()} 곡선의 최저점과의 차이는{" "}
              <b>
                {Math.max(0, point[method] - minimum[method]).toFixed(6)} Eh
              </b>
              입니다.{" "}
            </>
          )}
          최저점은 선택한 방법과 기저에서 찾은 값입니다. 실제 평형 거리는 실험
          자료와 따로 비교해야 합니다.
        </p>
        <details>
          <summary>RHF와 FCI 곡선이 갈라지는 이유</summary>
          <p>
            RHF는 두 전자가 같은 공간 오비탈을 공유한다고 가정합니다. 결합이
            늘어나 전자가 두 원자에 하나씩 남는 상황을 잘 묘사하기 어렵습니다.
            FCI는 주어진 기저 안에서 가능한 전자 배치를 함께 고려합니다.
          </p>
          <p>
            두 방법 모두 최소 기저 STO-3G를 사용합니다. FCI도 기저가 작으면
            실험과 차이가 납니다. 곡선은 0.025 Å 간격으로 계산한 109개 점을
            연결한 것입니다. 입력값은 별도로 계산하고 최저점은 0.30–3.00 Å
            사이에서 수치로 찾습니다.
          </p>
        </details>
      </section>
      <SampleCheck />
      {onOpen && (
        <section className="trial-footer">
          <p>
            설치판의 PySCF에서 다섯 거리를 계산하고 기록으로 남길 수 있습니다.
          </p>
          <button type="button" className="trial-primary" onClick={onOpen}>
            수소 분자의 결합 거리 직접 계산하기
          </button>
        </section>
      )}
    </>
  );
}
