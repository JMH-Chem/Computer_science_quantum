import { useState } from "react";
import Chart, { plotColors } from "./Chart";

export interface OpticalDielectric {
  energy_ev: number[];
  epsilon1: number[][];
  epsilon2: number[][];
  static_electronic: number[];
  direct_gap_scf_ev: number;
  components: string[];
  kpoint_count: number;
  interband_pairs: number;
  damping_ev: number;
  step_bohr_inverse: number;
  minimum_occupied_overlap: number;
  limitations: string[];
}

export function OpticalDielectricResults({
  data,
  jobId,
}: {
  data: OpticalDielectric;
  jobId?: string;
}) {
  const [direction, setDirection] = useState("average");
  const index = data.components.indexOf(direction);
  const component = (values: number[][]) =>
    index < 0
      ? data.energy_ev.map(
          (_, i) =>
            values.reduce((sum, axis) => sum + axis[i], 0) / values.length,
        )
      : values[index];
  return (
    <section data-testid="optical-dielectric">
      <div className="section-header">
        <div>
          <h3>전자 유전 함수</h3>
          <p>
            실수부는 전기장에 대한 분극 응답을, 허수부는 빛의 에너지 흡수를
            나타냅니다.
          </p>
        </div>
        {jobId && (
          <a
            className="text-button"
            href={`/api/jobs/${jobId}/artifacts/optical-dielectric.csv`}
            download
          >
            유전 함수 CSV
          </a>
        )}
      </div>
      <label className="field">
        전기장 방향
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="average">대각 성분 평균</option>
          {data.components.map((name) => (
            <option value={name} key={name}>
              ε{name}
            </option>
          ))}
        </select>
      </label>
      <Chart
        xTitle="광자 에너지 / eV"
        yTitle="상대 유전율"
        data={[
          {
            x: data.energy_ev,
            y: component(data.epsilon1),
            name: "ε₁ 실수부",
            mode: "lines",
            type: "scatter",
            line: { color: plotColors.primary },
          },
          {
            x: data.energy_ev,
            y: component(data.epsilon2),
            name: "ε₂ 허수부",
            mode: "lines",
            type: "scatter",
            line: { color: plotColors.secondary },
          },
        ]}
        layout={{ showlegend: true, legend: { orientation: "h", y: 1.15 } }}
      />
      <p>
        0 eV에서의 전자 기여 ·{" "}
        {data.components
          .map(
            (name, i) =>
              "ε" + name + " " + data.static_electronic[i].toFixed(3),
          )
          .join(" · ")}
      </p>
      <p>
        SCF k점 {data.kpoint_count}개 · 수직 전이{" "}
        {data.interband_pairs.toLocaleString("ko-KR")}쌍 · 표본 직접갭{" "}
        {data.direct_gap_scf_ev.toFixed(3)} eV · 감쇠 계수 {data.damping_ev} eV
      </p>
      <p className="science-note">
        독립입자 근사입니다. 엑시톤, 국소장, 격자 운동은 포함하지 않습니다. 밴드
        사이의 전이 세기와 감쇠에 따라 그래프의 흡수 시작점과 직접갭은 다를 수
        있습니다.
      </p>
      {data.kpoint_count < 9 && (
        <p className="science-note warning">
          k점이 적어 유전율이 크게 달라질 수 있습니다. 더 조밀한 격자에서 반복해
          보세요.
        </p>
      )}
    </section>
  );
}
