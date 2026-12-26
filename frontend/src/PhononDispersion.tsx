import Chart, { plotColors } from "./Chart";
import type { Spec } from "./types";

export interface PhononDispersion {
  supercell_repeats: number[];
  supercell_kmesh: number[];
  path: string;
  labels: { distance: number; label: string }[];
  break_indices: number[];
  distance_angstrom_inverse: number[];
  q_fractional: number[][];
  frequencies_cm1: number[][];
  mesh_minimum_frequency_cm1: number;
  mesh_minimum_q_fractional: number[];
  dos: {
    qmesh: number[];
    width_cm1: number;
    frequency_cm1: number[];
    density_modes_per_cm1_cell: number[];
    integrated_modes_per_cell: number;
  };
}

export function PhononDispersionSettings({
  spec,
  update,
}: {
  spec: Spec;
  update: (patch: Partial<Spec>) => void;
}) {
  const factor = spec.phonon_supercell;
  const count = spec.atoms.length;
  const compatible = factor && spec.kmesh.every((k) => k % factor === 0);
  return (
    <>
      <label className="field">
        포논 계산 범위
        <select
          value={factor ?? ""}
          onChange={(e) =>
            update({
              phonon_supercell: e.target.value
                ? Number(e.target.value)
                : undefined,
            })
          }
        >
          <option value="">Γ점만 계산</option>
          {[2, 3, 4].map((n) => (
            <option key={n} value={n} disabled={n ** 3 * count > 96}>
              분산·진동 DOS · {n} × {n} × {n} 초격자 ({count * n ** 3}원자)
            </option>
          ))}
        </select>
      </label>
      {factor && (
        <div className="settings-explanation">
          <p>
            원래 셀에서 기준 힘을 구한 다음 {count * factor ** 3}원자 초격자에서{" "}
            {count * 6}회 변위 계산을 합니다. 작은 셀부터 시작해 초격자 크기를
            늘려 보세요.
          </p>
          {count * factor ** 3 > 96 && (
            <p role="alert">
              초격자 원자 수는 최대 96개입니다. 작은 배율을 선택하세요.
            </p>
          )}
          {compatible ? (
            <p>
              변위 계산의 전자 k점 격자{" "}
              {spec.kmesh.map((k) => k / factor).join(" × ")} · 진동 DOS의 포논
              q점 격자 12 × 12 × 12
            </p>
          ) : (
            <p role="alert">
              원래 셀의 전자 k점 격자를 각 축에서 {factor}의 배수로 설정하세요.
              예를 들어 {factor} × {factor} × {factor}를 입력하면 변위 계산은
              Γ점에서 수행됩니다.
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function PhononDispersionResults({
  dispersion,
  jobId,
}: {
  dispersion: PhononDispersion;
  jobId?: string;
}) {
  const {
    dos,
    labels,
    frequencies_cm1: modes,
    break_indices: breaks,
  } = dispersion;
  const x = dispersion.distance_angstrom_inverse.flatMap((d, i) =>
    breaks.includes(i) ? [null, d] : [d],
  );
  const min = dispersion.mesh_minimum_frequency_cm1;
  return (
    <section className="advanced-results" data-testid="phonon-dispersion">
      <div className="section-header">
        <div>
          <h3>포논 분산</h3>
          <p>
            초격자 {dispersion.supercell_repeats.join(" × ")} · 변위 계산의 전자
            k점 격자 {dispersion.supercell_kmesh.join(" × ")}
          </p>
        </div>
        {jobId && (
          <a
            className="text-button"
            href={`/api/jobs/${jobId}/artifacts/phonon-dispersion.csv`}
            download
          >
            분산 CSV
          </a>
        )}
      </div>
      <Chart
        xTitle="포논 파벡터 경로"
        yTitle="진동수 / cm⁻¹"
        data={modes[0].map((_, j) => ({
          x,
          y: modes.flatMap((row, i) =>
            breaks.includes(i) ? [null, row[j]] : [row[j]],
          ),
          type: "scatter",
          mode: "lines",
          connectgaps: false,
          line: {
            color: j < 3 ? plotColors.primary : plotColors.secondary,
            width: 1.6,
          },
          text: dispersion.q_fractional.flatMap((q, i) => {
            const label = "q = (" + q.map((v) => v.toFixed(3)).join(", ") + ")";
            return breaks.includes(i) ? ["", label] : [label];
          }),
          hovertemplate: "%{text}<br>%{y:.2f} cm⁻¹<extra></extra>",
        }))}
        layout={{
          xaxis: {
            tickvals: labels.map((t) => t.distance),
            ticktext: labels.map((t) => t.label),
            automargin: true,
            gridcolor: plotColors.grid,
          },
        }}
      />
      <p>
        각 파벡터에서 낮은 진동수부터 선을 연결했습니다. 음수는 허수 모드입니다.
        초격자 크기와 변위를 바꿔 결과를 확인하세요.
      </p>
      <div className="section-header">
        <div>
          <h3>진동 상태밀도</h3>
          <p>
            균일 q점 격자 {dos.qmesh.join(" × ")} · Gaussian 표준편차{" "}
            {dos.width_cm1} cm⁻¹ · 적분값{" "}
            {dos.integrated_modes_per_cell.toFixed(3)} 모드/입력 셀
          </p>
        </div>
        {jobId && (
          <a
            className="text-button"
            href={`/api/jobs/${jobId}/artifacts/phonon-dos.csv`}
            download
          >
            진동 DOS CSV
          </a>
        )}
      </div>
      <Chart
        xTitle="진동수 / cm⁻¹"
        yTitle="모드 수 / (cm⁻¹·셀)"
        data={[
          {
            x: dos.frequency_cm1,
            y: dos.density_modes_per_cm1_cell,
            type: "scatter",
            mode: "lines",
            fill: "tozeroy",
            line: { color: plotColors.primary },
          },
        ]}
      />
      <p className={min < -1 ? "science-note warning" : "science-note"}>
        q점 격자의 최저 진동수 {min.toFixed(2)} cm⁻¹ · 분수 좌표 (
        {dispersion.mesh_minimum_q_fractional
          .map((v) => v.toFixed(3))
          .join(", ")}
        ). 곡선의 폭에 따라 0 아래에도 꼬리가 보일 수 있습니다. 허수 모드는
        넓히기 전의 진동수로 판정하세요.
      </p>
    </section>
  );
}
