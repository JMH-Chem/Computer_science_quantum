import { useMemo } from "react";
import { Info } from "lucide-react";
import type { Data } from "plotly.js";
import Chart, { plotColors } from "./Chart";
import type { Result } from "./types";

// These jobs have multiple electronic energies. Avoid presenting one of
// them as the total energy of the entire workflow.
export function workflowMetric(result?: Result | null) {
  const a = result?.analysis;
  if (a?.kind === "gw_bse")
    return {
      label: "준입자 갭",
      value: a.gap_ev.toFixed(5),
      unit: "eV",
      detail: `기준 갭 ${a.reference_gap_ev.toFixed(5)} eV`,
    };
  if (a?.kind === "ehrenfest")
    return {
      label: "총에너지 변동 폭",
      value: a.energy_range_ev.toExponential(3),
      unit: "eV",
      detail: "궤적에서 총에너지의 최댓값과 최솟값 차이",
    };
  if (a?.kind === "real_time")
    return {
      label: "전자 전파 시간",
      value: a.rows.at(-1)!.time_fs.toFixed(4),
      unit: "fs",
      detail: `에너지 분해능 약 ${a.resolution_ev.toFixed(3)} eV`,
    };
  if (a?.kind === "convergence") {
    const delta = a.rows.filter((row) => row.delta != null).at(-1)?.delta;
    if (a.passed == null)
      return {
        label: "서로 다른 조건",
        value: String(a.distinct_settings ?? 0),
        unit: "개",
        detail: "두 개 이상의 기저 정의가 필요합니다.",
      };
    if (delta != null)
      return {
        label: "마지막 구간의 변화량",
        value: delta.toPrecision(5),
        unit: a.unit,
        detail: `허용 차이 ${a.tolerance} ${a.unit} · 전체 판정은 실행 상태에서 확인`,
      };
  }
  if (a?.kind === "neb")
    return {
      label: "순방향 경로 장벽",
      value: a.barrier_kcal_mol?.toFixed(4) ?? "판정 보류",
      unit: a.barrier_kcal_mol == null ? "" : "kcal/mol",
      detail: "양 끝 구조를 고정한 전자 에너지 경로",
    };
  const emission = result?.emission;
  const end = emission?.excited_steps.at(-1);
  if (emission && end)
    return {
      label: "수직 방출 에너지",
      value: end.energy_ev.toFixed(5),
      unit: "eV",
      detail: `흡수 ${emission.excited_steps[0].energy_ev.toFixed(5)} eV · Stokes 이동 ${emission.stokes_shift_ev.toFixed(5)} eV`,
    };
  const p = result?.population;
  if (p?.converged)
    return {
      label: "서로 다른 최소점",
      value: String(p.unique_count),
      unit: "개",
      detail: `입력 후보 ${p.candidates.length}개 · 온도 ${p.temperatures_kelvin.length}개에서 점유율 계산`,
    };
}

interface Figure {
  title: string;
  unit: string;
  labels: string[];
  values: number[];
  note: string;
  line?: boolean;
  time?: boolean;
  threshold?: number;
}

// Each series shares one physical quantity and one set of units. Do not join
// unrelated wavefunction optimizations into an apparent SCF history.
function series(result: Result): Figure | undefined {
  const a = result.analysis;
  switch (a?.kind) {
    case "gw_bse":
      return {
        title: "갭과 최저 단일항 여기",
        unit: "eV",
        labels: [
          "기준 갭",
          "준입자 갭",
          ...(a.excitations ? ["BSE 여기"] : []),
        ],
        values: [
          a.reference_gap_ev,
          a.gap_ev,
          ...(a.excitations ? [a.excitations[0].energy_ev] : []),
        ],
        note: "준입자 갭은 전자를 추가하고 제거하는 에너지와 관련됩니다. 중성 분자의 여기에는 전자와 정공 사이의 상호작용도 작용합니다.",
      };
    case "dmrg":
      return {
        title: "스윕별 활성 공간 에너지",
        unit: "Eh",
        line: true,
        labels: a.rows.map((s) => String(s.sweep)),
        values: a.rows.map((s) => s.energy_hartree),
        note: "마지막 두 스윕에서 목표 결합 차원에 도달했을 때 에너지 변화를 확인합니다.",
      };
    case "real_time":
      return {
        title: "시간에 따른 유도 쌍극자",
        unit: "a.u.",
        line: true,
        time: true,
        labels: a.rows.map((s) => String(s.time_fs)),
        values: a.rows.map((s) => s.delta_parallel_au),
        note: "충격 방향의 쌍극자 변화입니다. 아래 응답 그래프에서 주파수별 세기를 확인하세요.",
      };
    case "ehrenfest":
      return {
        title: "바닥상태 점유율",
        unit: "%",
        line: true,
        time: true,
        labels: a.rows.map((s) => String(s.time_fs)),
        values: a.rows.map((s) => 100 * s.ground_probability),
        note: "각 시점의 원자 배치에서 전자 상태를 바닥상태에 투영한 값입니다. 핵 궤적은 아래에서 확인하세요.",
      };
    case "counterpoise":
      return {
        title: "두 조각의 상호작용 에너지",
        unit: "kcal/mol",
        labels: ["보정 전", "보정 후"],
        values: [a.uncorrected_kcal_mol, a.corrected_kcal_mol],
        note: "보정 후에는 이합체와 두 조각에 같은 기저를 씁니다. 음수는 이합체의 에너지가 분리된 두 조각의 합보다 낮다는 뜻입니다.",
      };
    case "convergence": {
      const intervals = a.rows.filter((row) => row.delta != null);
      if (!intervals.length) return undefined;
      return {
        title: "직전 조건과의 차이",
        unit: a.unit,
        labels: intervals.map((row) => String(row.setting)),
        values: intervals.map((row) => row.delta!),
        threshold: a.tolerance,
        note: `점선은 허용 차이 ${a.tolerance} ${a.unit}입니다. 첫 조건 ${a.rows[0].setting}부터 순서대로 비교합니다.${a.rows.some((row) => row.duplicate_of) ? " 중복 기저는 제외했습니다." : ""}`,
      };
    }
    case "stability":
      if (a.mp2_natural_occupations) {
        return {
          title: "MP2 자연 궤도 점유수",
          unit: "전자 수",
          values: a.mp2_natural_occupations,
          labels: a.mp2_natural_occupations.map((_, i) => String(i + 1)),
          note: "점유수가 큰 궤도부터 표시합니다. 점유수가 2와 0에서 멀어지면 단일 전자 배치의 한계를 점검하세요.",
        };
      }
      return;
    case "nmr":
      return {
        title: "핵별 등방 자기 차폐",
        unit: "ppm",
        values: a.rows.map((r) => r.isotropic_ppm),
        labels: a.rows.map((r) => r.symbol + r.atom),
        note: "같은 원소의 핵끼리 비교하세요. 원소별 기준값을 입력한 경우 아래 표에서 화학 이동도 확인할 수 있습니다.",
      };
    case "elastic":
      return {
        title: "기준 셀의 잔류 응력",
        unit: "GPa",
        values: a.residual_stress_gpa,
        labels: ["xx", "yy", "zz", "yz", "xz", "xy"],
        note: "어느 한 성분이라도 절댓값이 0.5 GPa를 넘으면 무응력 조건의 안정성 판정을 보류합니다.",
      };
    case "neb":
      if (!a.trajectory?.length) return;
      return {
        title: "반응 경로 최적화",
        unit: "최대 힘 / eV·Å⁻¹",
        values: a.trajectory.map((r) => r.max_force_ev_angstrom),
        labels: a.trajectory.map((r) => String(r.step)),
        line: true,
        note: "가로축은 최적화 단계입니다. 각 단계에서 경로를 조정하는 힘 중 가장 큰 값을 표시합니다.",
      };
  }
  const emission = result.emission;
  if (emission?.excited_steps.length) {
    return {
      title: "들뜬상태 이완 중 수직 전이 에너지",
      unit: "eV",
      values: emission.excited_steps.map((r) => r.energy_ev),
      labels: emission.excited_steps.map((r) => String(r.step)),
      line: true,
      note: "가로축은 구조 최적화 순서입니다. 시작점에서 흡수, 끝점에서 방출에 해당하는 전자 상태 간격을 읽을 수 있습니다.",
    };
  }
  const p = result.population;
  if (p?.converged && p.rows.length) {
    const t = p.temperatures_kelvin[0];
    const rows = p.rows.filter((r) => r.temperature_kelvin === t);
    return {
      title: `컨포머 점유율 · ${t} K`,
      unit: "%",
      values: rows.map((r) => r.population_percent),
      labels: rows.map((r) => `후보 ${r.ordinal}`),
      note: "중복을 제외한 최소점의 자유에너지와 축퇴도에서 구한 평형 분포입니다. 온도별 차이는 연구 계산 결과에서 확인하세요.",
    };
  }
}

export default function WorkflowChart({ result }: { result: Result }) {
  const plot = useMemo(() => series(result), [result]);
  if (!plot) {
    const a = result.analysis;
    return (
      <>
        <div className="panel-heading">
          <h2>계산 진단</h2>
        </div>
        {a?.kind === "stability" ? (
          <dl className="run-settings">
            <div>
              <dt>내부 안정성</dt>
              <dd>{a.internal_stable ? "안정" : "불안정"}</dd>
            </div>
            <div>
              <dt>외부 안정성</dt>
              <dd>{a.external_stable ? "안정" : "불안정"}</dd>
            </div>
            <div>
              <dt>궤도 에너지 차이</dt>
              <dd>{a.orbital_gap_ev.toFixed(5)} eV</dd>
            </div>
          </dl>
        ) : (
          <p className="science-note">
            연구 계산 결과에서 각 단계의 수치와 경고를 확인하세요.
          </p>
        )}
      </>
    );
  }
  const { labels, values, line, unit, threshold } = plot;
  const data: Data[] = [
    {
      x: plot.time ? labels.map(Number) : labels,
      y: values,
      type: line ? "scatter" : "bar",
      ...(line
        ? {
            mode:
              labels.length > 100
                ? ("lines" as const)
                : ("lines+markers" as const),
          }
        : labels.length <= 6
          ? {
              text: values.map((v) => Number(v.toPrecision(5)).toString()),
              textposition: "auto" as const,
            }
          : {}),
      marker: {
        color:
          threshold == null
            ? plotColors.primary
            : values.map((v) =>
                v > threshold ? "#995020" : plotColors.primary,
              ),
      },
      hovertemplate: "%{x} · %{y:.7g} " + unit + "<extra></extra>",
    },
  ];
  return (
    <div data-testid="workflow-chart">
      <div className="panel-heading">
        <h2>{plot.title}</h2>
        <span className="small-tag">{unit}</span>
      </div>
      <Chart
        data={data}
        yTitle={unit}
        xTitle={plot.time ? "시간 / fs" : plot.title}
        height={242}
        layout={{
          xaxis: {
            type: plot.time ? "linear" : "category",
            automargin: true,
            nticks: 7,
          },
          ...(threshold == null
            ? {}
            : {
                yaxis: {
                  title: { text: unit },
                  automargin: true,
                  range: [0, Math.max(threshold, ...values) * 1.12],
                  gridcolor: plotColors.grid,
                },
              }),
          bargap: 0.45,
          shapes:
            threshold == null
              ? []
              : [
                  {
                    type: "line",
                    xref: "paper",
                    x0: 0,
                    x1: 1,
                    y0: threshold,
                    y1: threshold,
                    line: { color: plotColors.primary, dash: "dot", width: 2 },
                  },
                ],
        }}
      />
      <p className="science-note">
        <Info size={14} />
        {plot.note}
      </p>
    </div>
  );
}
