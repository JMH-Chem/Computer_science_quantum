import { useState } from "react";
import Chart, { plotColors } from "./Chart";

export interface WavepacketResult {
  r_angstrom: number[];
  time_fs: number[];
  lower_population: number[];
  upper_population: number[];
  potential_ev: [number, number][];
  mean_r_angstrom: number[];
  density_per_angstrom: number[][];
  snapshot_step_fs: number;
  time_step_fs: number;
  diagnostics: {
    max_norm_error: number;
    energy_range_ev: number;
    max_time_population_difference: number;
    max_grid_population_difference: number;
    max_edge_probability: number;
  };
}

export function Wavepacket({ packet }: { packet: WavepacketResult }) {
  const [frame, setFrame] = useState(0);
  const t = packet.snapshot_step_fs * frame;
  const i = Math.round(t / packet.time_fs[1]);
  const d = packet.diagnostics;
  const densityMax = Math.max(
    ...packet.density_per_angstrom.map((row) => Math.max(...row)),
  );
  return (
    <section data-testid="wavepacket-results">
      <h3>LiH 핵 파동묶음 · 0~30 fs</h3>
      <p>
        아래는 FCI/STO-3G로 구한 두 단일항 Σ⁺ 상태의 결합 길이 방향 운동입니다.
        순간적으로 위 상태 A를 준비한 뒤 전자와 핵의 결합 때문에 아래 상태 X의
        확률이 얼마나 변하는지 살펴보세요. 광자 방출과 다른 전자 상태는
        제외했으므로 이 확률로 형광 수명을 구할 수 없습니다.
      </p>
      <label className="field">
        여기 후 경과 시간 · {t.toFixed(0)} fs
        <input
          type="range"
          min={0}
          max={packet.density_per_angstrom.length - 1}
          step={1}
          value={frame}
          onChange={(e) => setFrame(Number(e.target.value))}
        />
      </label>
      <p aria-live="polite">
        평균 결합 길이 <strong>{packet.mean_r_angstrom[i].toFixed(3)} Å</strong>{" "}
        · X {(100 * packet.lower_population[i]).toFixed(5)}% · A{" "}
        {(100 * packet.upper_population[i]).toFixed(5)}%
      </p>
      <Chart
        xTitle="Li–H 결합 길이 / Å"
        yTitle="핵 확률밀도 / Å⁻¹"
        layout={{
          yaxis: {
            title: { text: "핵 확률밀도 / Å⁻¹" },
            range: [0, 1.05 * densityMax],
          },
        }}
        data={[
          {
            type: "scatter",
            mode: "lines",
            name: "확률밀도",
            x: packet.r_angstrom,
            y: packet.density_per_angstrom[frame],
            fill: "tozeroy",
            line: { color: plotColors.primary },
            hovertemplate: "%{x:.3f} Å · %{y:.4f} Å⁻¹<extra></extra>",
          },
        ]}
      />
      <Chart
        xTitle="시간 / fs"
        yTitle="아래 상태 X의 확률 / %"
        data={[
          {
            type: "scatter",
            mode: "lines",
            name: "아래 상태",
            x: packet.time_fs,
            y: packet.lower_population.map((p) => p * 100),
            line: { color: plotColors.secondary },
            hovertemplate: "%{x:.2f} fs · %{y:.6f}%<extra></extra>",
          },
          {
            type: "scatter",
            mode: "markers",
            name: "선택 시간",
            x: [t],
            y: [100 * packet.lower_population[i]],
            marker: { color: "#183b50", size: 9 },
          },
        ]}
      />
      <details>
        <summary>전자 상태별 에너지 곡선과 수치 검증</summary>
        <Chart
          xTitle="Li–H 결합 길이 / Å"
          yTitle="상대 에너지 / eV"
          layout={{ showlegend: true, legend: { orientation: "h", y: 1.13 } }}
          data={[0, 1].map((index) => ({
            type: "scatter" as const,
            mode: "lines" as const,
            name: index === 0 ? "X ¹Σ⁺" : "A ¹Σ⁺",
            x: packet.r_angstrom,
            y: packet.potential_ev.map((p) => p[index]),
            line: {
              color: index === 0 ? plotColors.secondary : plotColors.primary,
            },
          }))}
        />
        <p>
          에너지 기준은 X 곡선의 격자 최저점입니다. 결합 길이{" "}
          {packet.r_angstrom.length}점과 {packet.time_step_fs} fs 간격으로
          계산했습니다. 확률 합의 최대 오차는{" "}
          {d.max_norm_error.toExponential(2)}, 총에너지 변동 폭은{" "}
          {d.energy_range_ev.toExponential(2)} eV, 경계 부근의 최대 확률은{" "}
          {d.max_edge_probability.toExponential(2)}입니다.
        </p>
        <p>
          시간 간격을 두 배로 늘린 계산과의 X 확률 차이는 최대{" "}
          {d.max_time_population_difference.toExponential(2)}, 핵 운동 공간 격자
          간격을 두 배로 늘리면 최대{" "}
          {d.max_grid_population_difference.toExponential(2)}입니다. 이 차이는
          전자구조 근사의 정확도를 포함하지 않습니다.
        </p>
      </details>
    </section>
  );
}
