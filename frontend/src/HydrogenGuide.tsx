import { useId, useState } from "react";
import samples from "./hydrogen-guide-samples.json";
import "./hydrogen-guide.css";

export const HYDROGEN_EXPERIMENT_ID = samples.template_id;

const points = samples.points;
const lowest = points.reduce((best, point) =>
  point.energy_hartree < best.energy_hartree ? point : best,
);
const energyTicks = [-1.1, -1, -0.9, -0.8];
const plotX = (distance: number) => 65 + ((distance - 0.5) / 1.5) * 328;
const plotY = (energy: number) => 169 - ((energy + 1.15) / 0.4) * 150;
const distanceText = (distance: number) => distance.toFixed(2);

function EnergyPlot({ selected }: { selected: number }) {
  return (
    <svg
      className="hydrogen-guide-plot"
      viewBox="0 0 420 219"
      aria-hidden="true"
    >
      <text x="53" y="13" className="hydrogen-guide-axis-label">
        전체 에너지 (Eh)
      </text>
      {energyTicks.map((energy) => (
        <g key={energy}>
          <line x1="53" x2="407" y1={plotY(energy)} y2={plotY(energy)} />
          <text x="44" y={plotY(energy) + 4} textAnchor="end">
            {energy.toFixed(2)}
          </text>
        </g>
      ))}
      <path className="hydrogen-guide-axis" d="M53 24V177H407" />
      <polyline
        className="hydrogen-guide-curve"
        points={points
          .map(
            (p) => `${plotX(p.distance_angstrom)},${plotY(p.energy_hartree)}`,
          )
          .join(" ")}
      />
      {points.map((point, index) => (
        <g key={point.distance_angstrom}>
          {selected === index && (
            <circle
              className="hydrogen-guide-focus"
              cx={plotX(point.distance_angstrom)}
              cy={plotY(point.energy_hartree)}
              r="10"
            />
          )}
          <circle
            className="hydrogen-guide-point"
            cx={plotX(point.distance_angstrom)}
            cy={plotY(point.energy_hartree)}
            r="5"
          />
          <text x={plotX(point.distance_angstrom)} y="193" textAnchor="middle">
            {distanceText(point.distance_angstrom)}
          </text>
        </g>
      ))}
      <text
        x="228"
        y="215"
        textAnchor="middle"
        className="hydrogen-guide-axis-label"
      >
        수소 분자의 결합 거리 (Å)
      </text>
    </svg>
  );
}

function Molecule({ distance }: { distance: number }) {
  const offset = distance * 46;
  return (
    <svg
      className="hydrogen-guide-molecule"
      viewBox="0 0 260 113"
      aria-hidden="true"
    >
      <line x1={130 - offset} x2={130 + offset} y1="55" y2="55" />
      {[130 - offset, 130 + offset].map((x) => (
        <g key={x}>
          <circle cx={x} cy="55" r="19" />
          <text x={x} y="61" textAnchor="middle">
            H
          </text>
        </g>
      ))}
      <text
        className="hydrogen-guide-distance"
        x="130"
        y="102"
        textAnchor="middle"
      >
        {distanceText(distance)} Å
      </text>
    </svg>
  );
}

export default function HydrogenGuide({
  onOpenLiveExperiment,
}: {
  onOpenLiveExperiment?: () => void;
}) {
  const titleId = useId();
  const selectorId = useId();
  const [selected, setSelected] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const point = points[selected];
  return (
    <main className="hydrogen-guide" aria-labelledby={titleId}>
      <header className="hydrogen-guide-heading">
        <p className="hydrogen-guide-source-label">저장된 실제 계산 · H₂</p>
        <h1 id={titleId} tabIndex={-1}>
          수소 분자의 결합 거리를 바꾸면?
        </h1>
        <p>
          결합 거리는 두 수소 원자 사이의 간격입니다. 거리를 하나씩 골라 구조와
          에너지가 어떻게 달라지는지 보세요.
        </p>
      </header>

      <section className="hydrogen-guide-panel" aria-label="거리와 에너지 탐색">
        <fieldset className="hydrogen-guide-picker">
          <legend>결합 거리 선택</legend>
          <p>Å(옹스트롬)는 원자 사이 거리를 나타내는 단위입니다.</p>
          <div>
            {points.map((p, index) => (
              <label key={p.distance_angstrom}>
                <input
                  type="radio"
                  name={selectorId}
                  checked={selected === index}
                  onChange={() => setSelected(index)}
                />
                {distanceText(p.distance_angstrom)} Å
              </label>
            ))}
          </div>
        </fieldset>
        <div className="hydrogen-guide-figures">
          <figure>
            <figcaption>수소 분자 구조 모식도</figcaption>
            <Molecule distance={point.distance_angstrom} />
          </figure>
          <figure>
            <figcaption>거리별 전체 에너지</figcaption>
            <EnergyPlot selected={selected} />
          </figure>
        </div>
        <p className="hydrogen-guide-reading" aria-live="polite">
          선택한 거리 <strong>{distanceText(point.distance_angstrom)} Å</strong>
          {" · "}전체 에너지{" "}
          <strong>{point.energy_hartree.toFixed(6)} Eh</strong>
        </p>
        <p>
          Eh(하트리)는 에너지 단위입니다. 그래프의 각 점은 그 결합 거리에서 따로
          계산한 값입니다.
        </p>
        <details>
          <summary>계산 조건과 전체 데이터</summary>
          <p>
            Quantum Lab의 H₂ 결합 거리 실험에서 두 수소 원자의 거리를 고정해
            각각 수렴한 저장 결과입니다. PySCF {samples.pyscf_version},
            RHF/STO-3G, 전하 0, 스핀 0으로 계산했습니다. 이 화면에서는 새 계산을
            실행하지 않습니다.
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
                  <th scope="row">{distanceText(p.distance_angstrom)}</th>
                  <td>{p.energy_hartree}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <section
        className="hydrogen-guide-panel hydrogen-guide-check"
        aria-label="이해 확인"
      >
        <h2>그래프에서 무엇을 말할 수 있나요?</h2>
        <div className="hydrogen-guide-answers">
          {[
            ["shortest", "가장 짧은 0.50 Å에서 에너지가 가장 낮아요."],
            ["sample", "계산한 다섯 거리 중 0.74 Å에서 에너지가 가장 낮아요."],
            ["exact", "수소 분자의 정확한 평형 거리는 0.74 Å예요."],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={answer === value}
              onClick={() => setAnswer(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="hydrogen-guide-feedback" role="status">
          {answer
            ? `${answer === "sample" ? "맞아요." : "다섯 점을 다시 비교해 보세요."} ${distanceText(lowest.distance_angstrom)} Å의 에너지가 다섯 값 중 가장 낮습니다. 정확한 평형 거리를 구하려면 더 촘촘한 거리 계산이나 구조 최적화가 필요합니다.`
            : ""}
        </p>
      </section>

      <div className="hydrogen-guide-next">
        {onOpenLiveExperiment ? (
          <>
            <button type="button" onClick={onOpenLiveExperiment}>
              수소 분자의 결합 거리 직접 계산하기
            </button>
            <a href="./guide.html">설치 없이 보는 버전</a>
          </>
        ) : (
          <a href="https://github.com/JMH-Chem/Computer_science_quantum#설치와-실행">
            직접 계산하려면 Quantum Lab 설치 안내 보기
          </a>
        )}
      </div>
    </main>
  );
}
