import { useMemo, useState } from "react";
import {
  ArrowDown,
  BookOpen,
  ChevronRight,
  Info,
  Layers,
  TrendingDown,
} from "lucide-react";
import type { Data } from "plotly.js";
import Chart, { plotColors } from "./Chart";
import { downloadCrystalGapCsv } from "./crystalGapCsv";
import {
  downloadEnergyCsv,
  energyReading,
  molecularDipole,
} from "./energyComparisonCsv";
import { basisSummary } from "./convergence";
import type { Catalog, Job, JobEvent, Result, Spec } from "./types";
import { taskLabels } from "./types";
import {
  comparisonProblem,
  crystalGapComparisonProblem,
  crystalGapRecordProblem,
  crystalGaps,
  espressoSettings,
  hasMolecularCorrections,
  isEnergyComparisonReference,
  isMolecularCorrectionComparison,
  usesEspresso,
} from "./jobComparison";

type RunOptions = Pick<
  Spec,
  | "domain"
  | "charge"
  | "spin"
  | "kmesh"
  | "conv_tol"
  | "max_cycle"
  | "threads"
  | "memory_mb"
>;

function RunSettings({ spec }: { spec: RunOptions }) {
  return (
    <>
      <div className="panel-heading">
        <h2>실행 조건</h2>
        <span className="small-tag">입력값 미리보기</span>
      </div>
      <dl className="run-settings">
        {spec.domain === "molecule" ? (
          <>
            <div>
              <dt>전체 전하</dt>
              <dd>
                {spec.charge > 0 ? "+" : ""}
                {spec.charge}
              </dd>
            </div>
            <div>
              <dt>
                스핀 <span>Nα − Nβ</span>
              </dt>
              <dd>{spec.spin}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>k점 격자</dt>
            <dd>{spec.kmesh.join(" × ")}</dd>
          </div>
        )}
        <div>
          <dt>SCF 허용오차</dt>
          <dd>{spec.conv_tol.toExponential()} Eh</dd>
        </div>
        <div>
          <dt>SCF 최대 반복</dt>
          <dd>{spec.max_cycle} 회</dd>
        </div>
        <div>
          <dt>CPU 스레드</dt>
          <dd>{spec.threads}</dd>
        </div>
        <div>
          <dt>메모리 예산</dt>
          <dd>{spec.memory_mb} MB</dd>
        </div>
      </dl>
      <p className="science-note">
        <Info size={15} aria-hidden />
        엔진이 SCF 반복값을 보내면, 전자 분포를 단계별로 고쳐 가는 과정을 이곳에
        그래프로 표시합니다.
      </p>
    </>
  );
}

export function Convergence({
  draft,
  events,
  onSelect,
  selected,
}: {
  draft?: RunOptions;
  events: JobEvent[];
  onSelect: (event: JobEvent) => void;
  selected: number | null;
}) {
  const iterations = useMemo(
    () => events.filter((e) => e.type === "scf_iteration"),
    [events],
  );
  const [metric, setMetric] = useState("energy_hartree");
  const chart = useMemo<Data[]>(
    () => [
      {
        x: iterations.map((_, i) => i + 1),
        y: iterations.map((e) =>
          typeof e.data[metric] === "number" && Number.isFinite(e.data[metric])
            ? (e.data[metric] as number)
            : null,
        ),
        type: "scatter",
        mode: "lines+markers",
        line: {
          color:
            metric === "energy_hartree"
              ? plotColors.primary
              : plotColors.secondary,
          width: 2,
        },
        marker: {
          size: iterations.map((e) => (e.seq === selected ? 11 : 7)),
          color: iterations.map((e) =>
            e.seq === selected ? plotColors.secondary : plotColors.primary,
          ),
        },
        customdata: iterations.map((e) => [
          Number(e.data.iteration),
          String(e.data.optimization_step ?? "-"),
        ]),
        hovertemplate:
          "기록 %{x} · SCF 반복 %{customdata[0]}<br>%{y:.10g}<extra></extra>",
      },
    ],
    [iterations, metric, selected],
  );
  const current =
    iterations.find((e) => e.seq === selected) ?? iterations.at(-1);
  if (draft) return <RunSettings spec={draft} />;
  const yTitle =
    metric === "energy_hartree"
      ? "에너지 / Eh"
      : metric === "gradient_norm"
        ? "궤도 기울기 노름 (로그)"
        : "밀도 변화 노름 (로그)";
  return (
    <>
      <div className="panel-heading">
        <div>
          <h2>
            SCF 수렴 기록{" "}
            <span className="count-pill">{iterations.length} STEPS</span>
          </h2>
        </div>
        <select
          aria-label="수렴 그래프 지표"
          value={metric}
          onChange={(e) => setMetric(e.target.value)}
        >
          <option value="energy_hartree">전체 에너지</option>
          <option value="gradient_norm">궤도 기울기</option>
          <option value="density_change">밀도 변화</option>
        </select>
      </div>
      {iterations.length ? (
        <>
          <Chart
            data={chart}
            xTitle="SCF 기록 순서"
            yTitle={yTitle}
            height={260}
            layout={{
              xaxis: {
                title: { text: "SCF 기록 순서" },
                tick0: 1,
                dtick: Math.max(1, Math.ceil(iterations.length / 6)),
                gridcolor: plotColors.grid,
                automargin: true,
              },
              yaxis: {
                type: metric === "energy_hartree" ? "linear" : "log",
                gridcolor: plotColors.grid,
                title: { text: yTitle },
                automargin: true,
              },
            }}
            onPoint={(i) => onSelect(iterations[i])}
          />
          <div className="iteration-readout">
            <span>
              선택한 SCF 반복{" "}
              <strong>{String(current?.data.iteration ?? "—")}</strong>
            </span>
            <span>
              ΔE{" "}
              <strong>
                {scientific(current?.data.delta_energy)} <small>Eh</small>
              </strong>
            </span>
            <span>
              밀도 변화{" "}
              <strong>{scientific(current?.data.density_change)}</strong>
            </span>
          </div>
        </>
      ) : (
        <div className="empty-chart">
          <TrendingDown size={32} />
          <strong>표시할 SCF 반복 기록이 없습니다.</strong>
        </div>
      )}
      <p className="science-note">
        <Info size={14} />
        SCF는 전자 분포를 조금씩 고쳐 가는 계산입니다. 가로축은 계산 순서입니다.
        에너지는 반복 중에 오르내릴 수 있습니다.
      </p>
    </>
  );
}
function scientific(v: unknown) {
  return typeof v === "number" && Number.isFinite(v) ? v.toExponential(3) : "—";
}
export function Orbitals({ result }: { result: Result | null | undefined }) {
  const orbitals = result?.orbital_energies_hartree;
  const [spin, setSpin] = useState(0);
  if (!orbitals?.length)
    return (
      <Empty
        label="전자 구조 결과를 기다립니다"
        description="분자 계산이 수렴하면 궤도 에너지와 점유수가 표시됩니다."
      />
    );
  const unrestricted = Array.isArray(orbitals[0]);
  const values = (unrestricted ? orbitals[spin] : orbitals) as (
    number | null
  )[];
  const raw = result?.occupations;
  const occ = (Array.isArray(raw?.[0]) ? raw?.[spin] : raw) as
    number[] | undefined;
  return (
    <>
      <div className="panel-heading">
        <div>
          <h2>전자 구조</h2>
        </div>
        {unrestricted && (
          <select
            aria-label="궤도 스핀 채널"
            value={spin}
            onChange={(e) => setSpin(Number(e.target.value))}
          >
            <option value={0}>α 스핀</option>
            <option value={1}>β 스핀</option>
          </select>
        )}
      </div>
      <Chart
        data={[
          {
            x: values.map((_, i) => i + 1),
            y: values.map((e) =>
              typeof e === "number" && Number.isFinite(e)
                ? e * 27.211386245988
                : null,
            ),
            type: "bar",
            marker: {
              color: values.map((_, i) =>
                (occ?.[i] ?? 0) > 0 ? plotColors.primary : plotColors.secondary,
              ),
            },
            customdata: values.map((_, i) => occ?.[i] ?? 0),
            hovertemplate:
              "MO %{x}<br>%{y:.5f} eV<br>점유수 %{customdata}<extra></extra>",
          },
        ]}
        xTitle="궤도 번호 (1부터)"
        yTitle="궤도 에너지 / eV"
      />
      <p className="science-note">
        <Info size={14} />각 막대는 전자 오비탈 하나의 에너지입니다. 분자 전체의
        에너지나 빛을 흡수하는 데 필요한 에너지와는 구분하세요. 3D 오비탈의 두
        색은 전하가 아니라 파동함수의 양·음 위상입니다.
      </p>
    </>
  );
}
export function Excitations({ result }: { result: Result | null | undefined }) {
  const allStates = result?.excitations ?? [];
  const states = allStates.filter(
    (s) =>
      s.converged !== false &&
      Number.isFinite(s.energy_ev) &&
      s.energy_ev > 0 &&
      Number.isFinite(s.oscillator_strength) &&
      s.oscillator_strength >= 0,
  );
  const [width, setWidth] = useState(0.15),
    [broadening, setBroadening] = useState("gaussian"),
    [animate, setAnimate] = useState(false);
  const data = useMemo<Data[]>(() => {
    if (!states.length) return [];
    const min = Math.max(0, Math.min(...states.map((s) => s.energy_ev)) - 1),
      max = Math.max(...states.map((s) => s.energy_ev)) + 1;
    const x = Array.from(
      { length: 500 },
      (_, i) => min + ((max - min) * i) / 499,
    );
    const y = x.map((e) =>
      states.reduce(
        (sum, s) =>
          sum +
          s.oscillator_strength *
            (broadening === "gaussian"
              ? Math.exp(-0.5 * ((e - s.energy_ev) / width) ** 2) /
                (width * Math.sqrt(2 * Math.PI))
              : width / Math.PI / ((e - s.energy_ev) ** 2 + width ** 2)),
        0,
      ),
    );
    return [
      {
        x,
        y,
        type: "scatter",
        mode: "lines",
        name: broadening === "gaussian" ? "Gaussian" : "Lorentzian",
        line: { color: plotColors.primary },
        fill: "tozeroy",
        fillcolor: plotColors.area,
        yaxis: "y2",
      },
      {
        x: states.flatMap((s) => [s.energy_ev, s.energy_ev, null]),
        y: states.flatMap((s) => [0, s.oscillator_strength, null]),
        type: "scatter",
        mode: "lines",
        name: "계산된 전이 세기",
        line: { color: plotColors.secondary, width: 2 },
        hovertemplate: "%{x:.4f} eV<br>f=%{y:.6f}<extra></extra>",
      },
    ];
  }, [states, width, broadening]);
  if (!states.length)
    return (
      <Empty
        label="여기 상태를 탐색해 보세요"
        description={
          allStates.length
            ? "수렴하고 유효한 여기 상태가 없습니다. 계산 진단과 원본 결과를 확인하세요."
            : "TDA 또는 TDDFT 계산 후 수직 여기 에너지, 흡수 세기와 상태도를 확인할 수 있습니다."
        }
      />
    );
  const max = Math.max(...states.map((s) => s.energy_ev));
  const provenance = result?.provenance as
    { response_solver?: { root_search?: unknown } } | undefined;
  const legacyResponse = !provenance?.response_solver?.root_search;
  return (
    <>
      {(!result?.converged || allStates.length !== states.length) && (
        <div className="warning-note">
          일부 여기 상태가 수렴하지 않았거나 유효하지 않습니다. 아래에는
          유효하고 수렴한 상태만 표시합니다. 전체 계산 결과는 연구용으로
          확정되지 않았습니다.
        </div>
      )}
      <div className="panel-heading">
        <div>
          <h2>흡수 스펙트럼과 상태도</h2>
        </div>
        <span className="small-tag">{states.length} states</span>
      </div>
      {legacyResponse && (
        <p
          className="science-note warning"
          role="status"
          data-testid="response-legacy-warning"
        >
          이전 방식으로 계산한 결과입니다. 낮은 여기 상태가 누락됐을 수 있으므로
          상태 순서는 새 계산으로 확인하세요. 저장된 계산값은 그대로 표시합니다.
        </p>
      )}
      <p className="science-note">
        원자 위치를 고정한 채 전자 상태를 바꾸는 데 필요한 에너지 차이입니다.
        실험 흡수 띠의 최대값이나 형광 에너지와 바로 같지는 않습니다. 막대
        높이의 전이 세기(oscillator strength)는 빛과 얼마나 강하게
        상호작용하는지를 나타냅니다.
      </p>
      <div className="spectrum-controls">
        <label>
          표시용 선폭
          <input
            aria-label="스펙트럼 선폭"
            type="range"
            min={0.03}
            max={0.5}
            step={0.01}
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          />
          <strong>{width.toFixed(2)} eV</strong>
        </label>
        <select
          aria-label="스펙트럼 퍼짐 함수"
          value={broadening}
          onChange={(e) => setBroadening(e.target.value)}
        >
          <option value="gaussian">Gaussian · σ</option>
          <option value="lorentzian">Lorentzian · HWHM</option>
        </select>
      </div>
      <Chart
        data={data}
        xTitle="여기 에너지 / eV"
        yTitle="Oscillator strength"
        layout={{
          showlegend: true,
          legend: { orientation: "h", y: 1.14, font: { size: 10 } },
          yaxis2: {
            overlaying: "y",
            side: "right",
            showgrid: false,
            title: { text: "Broadened / eV⁻¹" },
            rangemode: "tozero",
          },
        }}
      />
      <div className="state-layout">
        <div className={`state-diagram ${animate ? "animating" : ""}`}>
          <span className="state-axis">여기 에너지</span>
          <div className="state-line ground">
            <span>S₀</span>
            <b>0 eV</b>
          </div>
          {states.slice(0, 6).map((s) => (
            <div
              key={s.state}
              className="state-line excited"
              style={{ bottom: `${45 + (150 * s.energy_ev) / max}px` }}
            >
              <span>S{s.state}</span>
              <b>{s.energy_ev.toFixed(3)} eV</b>
            </div>
          ))}
          <div
            className="transition-path"
            style={{
              top: "auto",
              bottom: 45,
              height: (150 * states[0].energy_ev) / max,
            }}
          >
            <ArrowDown size={28} />
          </div>
          <span className="diagram-label">교육용 모식도 · 시간 궤적 아님</span>
        </div>
        <div className="state-description">
          <h3>S₁에서 S₀로 돌아간다는 것</h3>
          <p>
            S₀는 바닥상태, S₁은 첫 번째 들뜬 singlet 상태입니다. 아래 방향
            화살표는 낮은 상태로 돌아간다는 개념을 설명합니다. 현재 계산으로
            실제 방출 에너지·수명·전이 확률을 예측한 것은 아닙니다.
          </p>
          <button
            className="secondary-button"
            onClick={() => setAnimate((a) => !a)}
          >
            {animate ? "설명 애니메이션 정지" : "전이 개념 보기"}
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>상태</th>
              <th>여기 에너지 / eV</th>
              <th>Oscillator strength</th>
              <th>주요 NTO 가중치</th>
            </tr>
          </thead>
          <tbody>
            {states.map((s) => (
              <tr key={s.state}>
                <td>S{s.state}</td>
                <td>{s.energy_ev.toFixed(6)}</td>
                <td>{s.oscillator_strength.toFixed(6)}</td>
                <td>
                  {s.nto_weights
                    ?.slice(0, 3)
                    .map((n) => n.toFixed(4))
                    .join(" · ") ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="science-note">
        <Info size={14} />
        선폭을 넓히면 그림만 퍼지며, 계산된 전이 에너지와 세기 또는 계산
        정확도는 바뀌지 않습니다. NTO는 전이의 성격을 오비탈 쌍으로 요약하며
        엔진의 X-only 관례를 따릅니다.
      </p>
    </>
  );
}
export function Bands({ result }: { result: Result | null | undefined }) {
  const bands = result?.bands;
  if (!bands)
    return (
      <Empty
        label="결정의 밴드를 확인하세요"
        description="재료의 밴드 구조 계산 후 고대칭 경로의 Kohn–Sham 에너지를 표시합니다."
      />
    );
  const data: Data[] = Array.from(
    { length: bands.energies_ev[0]?.length ?? 0 },
    (_, i) => ({
      x: bands.distance.flatMap((d, k) =>
        bands.break_indices?.includes(k) ? [null, d] : [d],
      ),
      y: bands.energies_ev.flatMap((row, k) =>
        bands.break_indices?.includes(k) ? [null, row[i]] : [row[i]],
      ),
      type: "scatter",
      mode: "lines",
      connectgaps: false,
      line: {
        color:
          i < (Number(bands["n_occupied" as keyof typeof bands]) || 4)
            ? plotColors.primary
            : plotColors.secondary,
        width: 1.6,
      },
      hovertemplate: "k경로 %{x:.3f}<br>%{y:.5f} eV<extra></extra>",
    }),
  );
  return (
    <>
      <div className="panel-heading">
        <div>
          <h2>밴드 구조</h2>
        </div>
        {typeof bands.gap_ev === "number" && (
          <span className="small-tag">
            표본 KS gap {bands.gap_ev.toFixed(3)} eV
          </span>
        )}
      </div>
      <Chart
        data={data}
        yTitle="E − VBM / eV"
        height={360}
        layout={{
          xaxis: {
            tickvals: bands.labels.map((l) => l.distance),
            ticktext: bands.labels.map((l) => l.label),
            gridcolor: plotColors.grid,
            title: { text: "고대칭 k 경로" },
          },
          yaxis: {
            title: { text: "E − VBM / eV" },
            gridcolor: plotColors.grid,
            zerolinecolor: plotColors.secondary,
            zerolinewidth: 1.5,
          },
        }}
      />
      <p className="science-note">
        <Info size={14} />
        계산한 경로에서 전자 상태 사이의 간격을 찾은 KS 밴드갭입니다. 빛 흡수로
        측정한 광학 갭과 바로 비교해 정확도를 판단할 수 없습니다. 기저·k점·수치
        격자를 바꿔도 값이 안정적인지 별도로 확인하세요.
      </p>
      {bands.retained_bands_per_kpoint?.some(
        (count, k) => count < bands.energies_ev[k].length,
      ) && (
        <p className="science-note" data-testid="band-rank-reduction">
          일부 k점에서는 서로 구분하기 어려운 기저 방향을 수치적으로
          제외했습니다. 제외된 가상 상태는 빈 구간으로 표시하며 실제 에너지로
          연결하지 않습니다. 자세한 처리 조건은 계산 기록에 보존됩니다.
        </p>
      )}
    </>
  );
}
const comparisonSolvents = {
  water: "물",
  methanol: "메탄올",
  acetonitrile: "아세토니트릴",
  toluene: "톨루엔",
};

export function Compare({
  jobs,
  current,
}: {
  jobs: Job[];
  current: Job | null;
}) {
  const [showGaps, setShowGaps] = useState(false);
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [compatibleOnly, setCompatibleOnly] = useState(true);
  const [compareCorrections, setCompareCorrections] = useState(false);
  const [compareMagnetism, setCompareMagnetism] = useState(false);
  const [gapReferenceId, setGapReferenceId] = useState<string | null>(null);
  const [gapCompatibleOnly, setGapCompatibleOnly] = useState(false);
  const crystalJobs = jobs.filter(
    (job) => job.spec.domain === "crystal" && job.spec.task === "bands",
  );
  const gapMode = showGaps && crystalJobs.length > 0;
  const candidates = gapMode
    ? crystalJobs
    : jobs.filter(
        (job) =>
          typeof job.result?.energy_hartree === "number" &&
          Number.isFinite(job.result.energy_hartree) &&
          job.spec.task !== "volume",
      );
  const referenceChoices = candidates.filter((job) =>
    gapMode
      ? crystalGapRecordProblem(job) === null
      : isEnergyComparisonReference(job),
  );
  const reference = gapMode
    ? (referenceChoices.find((job) => job.id === gapReferenceId) ??
      referenceChoices.find((job) => job.id === current?.id) ??
      referenceChoices[0])
    : (referenceChoices.find((job) => job.id === referenceId) ??
      referenceChoices.find((job) => job.id === current?.id) ??
      referenceChoices[0]);
  const showCorrectionColumn =
    !gapMode && candidates.some(hasMolecularCorrections);
  const showPlaneWaveSettings = !gapMode && candidates.some(usesEspresso);
  const showCorrectionControl =
    showCorrectionColumn &&
    reference &&
    isMolecularCorrectionComparison(reference);
  const showMagnetism =
    !gapMode &&
    !!reference &&
    usesEspresso(reference) &&
    reference.spec.task === "single_point" &&
    candidates.some((job) => job.spec.qe_starting_magnetizations);
  const correctionMode = Boolean(showCorrectionControl && compareCorrections);
  const compare = (left: Job, right: Job) =>
    gapMode
      ? crystalGapComparisonProblem(left, right)
      : comparisonProblem(
          left,
          right,
          correctionMode,
          showMagnetism && compareMagnetism,
        );
  const referenceGaps = gapMode && reference ? crystalGaps(reference) : null;
  const gapChange = (value: number | null, base: number | null | undefined) =>
    value === null || base == null ? null : value - base;
  const referenceEnergy = reference && energyReading(reference);
  const rows = candidates
    .map((job) => {
      const problem = reference
        ? compare(reference, job)
        : ((gapMode ? crystalGapRecordProblem(job) : null) ??
          "수렴한 기준 계산 없음");
      const diagnosis =
        problem ??
        (job.id === reference?.id
          ? "기준"
          : gapMode
            ? "비교 조건 일치"
            : showMagnetism && compareMagnetism
              ? "자기 상태 비교"
              : correctionMode
                ? "용매·분산 이외 비교 조건 일치"
                : "구조·전자 모델·버전 일치");
      const gaps = gapMode ? crystalGaps(job) : null;
      const base = problem ? null : referenceGaps;
      const energy = energyReading(job);
      return {
        job,
        problem,
        diagnosis,
        energy,
        delta:
          !gapMode && !problem && energy != null && referenceEnergy != null
            ? energy - referenceEnergy
            : null,
        gaps: gaps && {
          ...gaps,
          scfDelta: gapChange(gaps.scf, base?.scf),
          combinedDelta: gapChange(gaps.combined, base?.combined),
        },
      };
    })
    .filter(
      (row) =>
        !(gapMode ? gapCompatibleOnly : compatibleOnly) || row.problem === null,
    );
  const perAtom = reference?.spec.domain === "crystal";
  const mixedDomains = rows.some(
    ({ job }) => (job.spec.domain === "crystal") !== perAtom,
  );
  const showDipole =
    !gapMode && rows.some(({ job }) => molecularDipole(job) !== null);
  const hiddenCount = candidates.length - rows.length;
  const fixed = (value: number | null | undefined, digits: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? value.toFixed(digits)
      : "—";
  return (
    <div className="advanced-results">
      <div className="panel-heading">
        <div>
          <h2>
            {gapMode
              ? "결정 밴드갭 비교"
              : correctionMode
                ? "용매·분산 조건에 따른 에너지 비교"
                : "같은 구조·모델의 수치 조건 비교"}
          </h2>
        </div>
        <Layers size={20} />
      </div>
      {candidates.length || crystalJobs.length ? (
        <>
          <div className="comparison-controls">
            {crystalJobs.length > 0 && (
              <div className="segmented" role="group" aria-label="비교 지표">
                <button
                  type="button"
                  className={gapMode ? undefined : "active"}
                  aria-pressed={!gapMode}
                  onClick={() => setShowGaps(false)}
                >
                  에너지
                </button>
                <button
                  type="button"
                  className={gapMode ? "active" : undefined}
                  aria-pressed={gapMode}
                  onClick={() => setShowGaps(true)}
                >
                  결정 밴드갭
                </button>
              </div>
            )}
            <label>
              기준 계산{" "}
              <select
                aria-label="비교 기준 계산"
                value={reference?.id ?? ""}
                disabled={referenceChoices.length === 0}
                onChange={(event) => {
                  if (gapMode) setGapReferenceId(event.target.value);
                  else {
                    setReferenceId(event.target.value);
                    setCompareCorrections(false);
                    setCompareMagnetism(false);
                  }
                }}
              >
                {referenceChoices.length === 0 && (
                  <option value="">기준 계산 없음</option>
                )}
                {referenceChoices.map((job) => (
                  <option value={job.id} key={job.id}>
                    {job.spec.name} · {job.id.slice(0, 8)}
                    {!gapMode &&
                      job.spec.conv_tol != null &&
                      ` · SCF ${job.spec.conv_tol.toExponential()}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={gapMode ? gapCompatibleOnly : compatibleOnly}
                onChange={(event) =>
                  (gapMode ? setGapCompatibleOnly : setCompatibleOnly)(
                    event.target.checked,
                  )
                }
              />
              비교 가능한 계산만 보기
            </label>
            {showMagnetism && (
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={compareMagnetism}
                  onChange={(e) => setCompareMagnetism(e.target.checked)}
                />
                자기 상태 비교
              </label>
            )}
            {showCorrectionControl && (
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={compareCorrections}
                  onChange={(event) =>
                    setCompareCorrections(event.target.checked)
                  }
                />
                용매·분산 조건 비교
              </label>
            )}
            {gapMode && (
              <button
                type="button"
                className="secondary-button"
                disabled={rows.length === 0}
                onClick={() => downloadCrystalGapCsv(rows, reference)}
              >
                밴드갭 비교 CSV
              </button>
            )}
            {!gapMode && (
              <button
                type="button"
                className="secondary-button"
                disabled={!rows.length}
                onClick={() => downloadEnergyCsv(rows, reference)}
              >
                에너지 비교 CSV
              </button>
            )}
          </div>
          {!gapMode && (
            <p className="comparison-summary" role="status">
              {rows.length}건 표시 ·{" "}
              {hiddenCount
                ? `조건이 맞지 않는 ${hiddenCount}건 숨김. ‘비교 가능한 계산만 보기’를 해제하면 이유를 볼 수 있습니다.`
                : "표에 보이는 계산을 CSV에 저장합니다."}
            </p>
          )}
          <div
            className={gapMode ? "table-wrap" : "table-wrap energy-table"}
            role="region"
            aria-label={gapMode ? "밴드갭 비교표" : "에너지 비교표"}
            tabIndex={0}
          >
            <table
              data-testid={
                gapMode ? "crystal-gap-comparison" : "job-comparison"
              }
            >
              <thead>
                <tr>
                  <th>계산</th>
                  {!gapMode && <th>방법 · 기저</th>}
                  {showMagnetism && <th>스핀 초기값 · 셀 모멘트 / μB</th>}
                  {showCorrectionColumn && <th>용매·분산</th>}
                  {gapMode && <th>기저</th>}
                  <th>
                    {gapMode
                      ? "격자 / k점"
                      : showPlaneWaveSettings
                        ? "격자·컷오프 / k점 · SCF"
                        : "수치 조건 · SCF"}
                  </th>
                  {gapMode && <th>전체 입력</th>}
                  {gapMode ? (
                    <>
                      <th>SCF 격자 기본 갭 / eV</th>
                      <th>SCF 격자 Δ갭 / eV</th>
                      <th>SCF 격자 + 밴드 경로 기본 갭 / eV</th>
                      <th>경로 포함 Δ갭 / eV</th>
                      <th>소요 시간 / s</th>
                      <th>최대 RSS / MiB</th>
                    </>
                  ) : (
                    <>
                      <th>
                        {correctionMode ? "전자 총에너지" : "에너지"} /{" "}
                        {mixedDomains
                          ? "행별 단위"
                          : perAtom
                            ? "Eh atom⁻¹"
                            : "Eh"}
                      </th>
                      <th>
                        {correctionMode
                          ? "기준과 전자 총에너지 차이"
                          : "기준과 ΔE"}{" "}
                        / {perAtom ? "Eh atom⁻¹" : "Eh"}
                      </th>
                    </>
                  )}
                  <th>비교 진단</th>
                  {showDipole && <th>쌍극자 / D</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ job, energy, delta, diagnosis, gaps }) => {
                  const pw = usesEspresso(job) ? espressoSettings(job) : null;
                  const solvent = job.spec.solvent;
                  const download = (
                    <a
                      href={`/api/jobs/${job.id}/export?format=json`}
                      target="_blank"
                      rel="noreferrer"
                      title={job.id}
                    >
                      입력·결과
                    </a>
                  );
                  return (
                    <tr
                      key={job.id}
                      className={job.id === reference?.id ? "selected-row" : ""}
                    >
                      <td>
                        {job.spec.name}
                        {!gapMode && (
                          <small className="comparison-id" title={job.id}>
                            {job.id.slice(0, 8)} · {download}
                          </small>
                        )}
                      </td>
                      {!gapMode && (
                        <td>
                          {pw && "Quantum ESPRESSO · "}
                          {job.spec.method}
                          {job.spec.method === "DFT"
                            ? ` / ${job.spec.functional}`
                            : ""}
                          {" · "}
                          {pw ? "평면파" : basisSummary(job.spec)}
                          <small className="comparison-id">
                            {taskLabels[job.spec.task]} · 전하 {job.spec.charge}{" "}
                            / 스핀 {job.spec.spin}
                          </small>
                          <small className="comparison-id">
                            {job.result?.engine?.name}{" "}
                            {job.result?.engine?.version}
                          </small>
                        </td>
                      )}
                      {showMagnetism && (
                        <td>
                          {pw
                            ? job.spec.qe_starting_magnetizations
                              ? `nspin=2 [${job.spec.qe_starting_magnetizations.join(", ")}] · ${fixed(job.result?.magnetism?.total_magnetization_mu_b ?? null, 4)}`
                              : "nspin=1 · 비분극"
                            : "—"}
                        </td>
                      )}
                      {showCorrectionColumn && (
                        <td>
                          {job.spec.domain === "molecule" ? (
                            <>
                              {solvent
                                ? `ddCOSMO · ${comparisonSolvents[solvent]}`
                                : "기체상"}
                              {job.spec.dispersion === "d3bj" && " + D3(BJ)"}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      )}
                      {gapMode && (
                        <td>{pw ? "평면파" : basisSummary(job.spec)}</td>
                      )}
                      <td>
                        {pw ? (
                          <>
                            {pw.wavefunctionCutoff} / {pw.densityCutoff} Ry ·{" "}
                            {job.spec.kmesh?.join("×") ?? "—"}
                            <br />
                            {pw.smearing === null
                              ? "고정 점유"
                              : `Gaussian ${pw.smearing} eV`}
                          </>
                        ) : job.spec.domain === "crystal" ? (
                          `${job.spec.mesh?.join("×") ?? "—"} / ${job.spec.kmesh?.join("×") ?? "—"}`
                        ) : job.spec.method === "DFT" ? (
                          `DFT grid ${job.spec.grid_level}`
                        ) : null}
                        {!gapMode && (
                          <div className="comparison-settings">
                            SCF {job.spec.conv_tol?.toExponential() ?? "—"} Eh ·
                            최대 {job.spec.max_cycle ?? "—"}회
                          </div>
                        )}
                      </td>
                      {gapMode && <td>{download}</td>}
                      {gaps ? (
                        <>
                          <td className="number-cell">{fixed(gaps.scf, 6)}</td>
                          <td className="number-cell">
                            {fixed(gaps.scfDelta, 6)}
                          </td>
                          <td className="number-cell">
                            {fixed(gaps.combined, 6)}
                          </td>
                          <td className="number-cell">
                            {fixed(gaps.combinedDelta, 6)}
                          </td>
                          <td className="number-cell">
                            {fixed(job.result?.elapsed_seconds, 1)}
                          </td>
                          <td className="number-cell">
                            {fixed(job.result?.peak_memory_mb, 1)}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="number-cell">
                            {fixed(energy, 9)}
                            {mixedDomains &&
                              (job.spec.domain === "crystal"
                                ? " Eh atom⁻¹"
                                : " Eh")}
                            {(job.status !== "succeeded" ||
                              job.result?.converged !== true) &&
                              " (미수렴)"}
                          </td>
                          <td
                            className="number-cell"
                            data-testid="comparison-delta"
                          >
                            {fixed(delta, 9)}
                          </td>
                        </>
                      )}
                      <td className="comparison-diagnosis">{diagnosis}</td>
                      {showDipole && (
                        <td className="number-cell">
                          {fixed(molecularDipole(job), 6)}
                          {job.result?.dipole_reference && (
                            <small className="comparison-id">
                              {job.result.dipole_reference}
                            </small>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && (
            <p>
              선택한 기준과 비교 가능한 계산이 없습니다. 전체 계산을 표시하면
              제외 사유를 확인할 수 있습니다.
            </p>
          )}
        </>
      ) : (
        <Empty
          label="비교할 계산이 아직 없습니다"
          description="같은 구조에서 기저나 수치 격자를 바꾸어 계산을 추가해 보세요."
        />
      )}
      <p className="science-note">
        <Info size={14} />{" "}
        {gapMode ? (
          <>
            두 값은 서로 다른 k점 집합에서 구한 표본 Kohn–Sham 기본 갭입니다.
            전도대 최저점과 가전자대 최고점이 같은 k점에 있을 수도 있습니다. k점
            하나로 직접·간접 여부를 판정할 수 없습니다. Δ갭은 현재 행에서 기준
            계산을 뺀 값이며, 기저·FFT 격자·SCF 기준·실제 밴드 경로까지 맞는
            경우에 계산합니다. 소요 시간과 최대 RSS는 각 작업의 실측값입니다.
          </>
        ) : correctionMode ? (
          <>
            ΔE는 같은 구조·기저·방법·SCF 기준에서 용매 또는 분산 조건을 바꾼
            전자 총에너지 차이입니다. 용액 자유에너지에는 기준 상태와 열역학
            항의 별도 검토가 필요합니다.
          </>
        ) : (
          <>
            최종 구조·전하·스핀·방법·함수형·핵심 전자 처리·용매·분산·엔진 버전이
            같은 수렴 결과만 차이를 계산합니다. 좌표 정렬이나 에너지 보정은 하지
            않습니다. 기저·수치 격자·k점·허용오차는 달라도 표에 함께 표시하므로
            한 조건씩 비교하세요. 다른 방법의 비교는 학습 실험의 방법 비교를
            사용하세요.
            {showPlaneWaveSettings &&
              " 평면파 계산은 가상퍼텐셜·컷오프·점유 방식도 확인합니다."}
          </>
        )}
      </p>
    </div>
  );
}
export function Learn({
  catalog,
  result,
  jobId,
}: {
  catalog: Catalog;
  result: Result | null | undefined;
  jobId?: string;
}) {
  const { matrix_artifact, trace_artifact, ...diagnostics } =
    result?.education ?? {};
  return (
    <>
      <div className="panel-heading">
        <div>
          <h2>계산 뒤의 물리 이해하기</h2>
        </div>
        <BookOpen size={21} />
      </div>
      <p className="science-note">
        처음에는 SCF, 기저, 오비탈 설명부터 읽어 보세요. 전체 에너지의 단위 Eh는
        하트리입니다. 음수는 선택한 에너지 기준에 따른 부호이므로 그 숫자만으로
        다른 분자의 안정성이나 다른 계산 방법의 정확도를 판단하지 않습니다.
      </p>
      {result?.education && (
        <section className="education-result" aria-label="자체 RHF 풀이 기록">
          <h3>자체 RHF 풀이 기록</h3>
          <p>
            PySCF가 제공한 적분으로 자체 NumPy 풀이기가 SCF 반복을 수행합니다.
            행렬 파일에서 원자 궤도 사이의 겹침을, 반복 기록에서 각 단계의
            에너지와 밀도 행렬 변화를 확인하세요.
          </p>
          {!result.converged && (
            <p>수렴하지 않은 계산입니다. 저장된 행렬은 중간값입니다.</p>
          )}
          {jobId && matrix_artifact === "education_matrices.json" && (
            <a
              className="secondary-button"
              href={`/api/jobs/${jobId}/artifacts/${matrix_artifact}`}
              download
            >
              RHF 행렬 저장 · JSON
            </a>
          )}{" "}
          {jobId && trace_artifact === "education_trace.jsonl" && (
            <a
              className="secondary-button"
              href={`/api/jobs/${jobId}/artifacts/${trace_artifact}`}
              download
            >
              SCF 반복 기록 저장 · JSONL
            </a>
          )}
          {Object.entries(diagnostics).map(([key, value]) => (
            <details key={key}>
              <summary>{key}</summary>
              <pre>
                {typeof value === "string"
                  ? value
                  : JSON.stringify(value, null, 2)}
              </pre>
            </details>
          ))}
        </section>
      )}
      <div className="lesson-grid">
        {catalog.lessons.length ? (
          catalog.lessons.map((l, i) => {
            const body = l.body ?? l.content ?? "";
            const boundary = body.indexOf(". ");
            const introduction =
              boundary < 0 ? body : body.slice(0, boundary + 1);
            const detail = boundary < 0 ? "" : body.slice(boundary + 2);
            return (
              <article className="lesson-card" key={l.id ?? i}>
                <span className="lesson-number">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3>{l.title}</h3>
                <p>{introduction}</p>
                {detail && (
                  <details className="scientific-details">
                    <summary>자세히 읽기</summary>
                    <p>{detail}</p>
                  </details>
                )}
                {(l.source ?? l.url) && (
                  <a href={l.source ?? l.url} target="_blank" rel="noreferrer">
                    공식 자료 <ChevronRight size={12} />
                  </a>
                )}
              </article>
            );
          })
        ) : (
          <article className="lesson-card">
            <h3>계산은 질문에서 시작됩니다</h3>
            <p>
              어떤 구조가 안정적인가요? 어떤 빛을 흡수하나요? 원하는 물리량에
              맞춰 계산 방법을 선택하고 수렴을 확인하세요.
            </p>
          </article>
        )}
      </div>
    </>
  );
}
export function Empty({
  label,
  description,
}: {
  label: string;
  description: string;
}) {
  return (
    <div className="empty-result">
      <BookOpen size={28} />
      <h3>{label}</h3>
      <p>{description}</p>
    </div>
  );
}
