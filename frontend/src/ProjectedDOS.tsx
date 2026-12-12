import { useMemo, useState } from "react";
import Chart from "./Chart";
import type { SampledDOS } from "./types";

export interface ProjectedDOS {
  method: string;
  max_density_sum_error: number;
  channels: {
    atom_index: number;
    symbol: string;
    angular_momentum: string;
    density_states_per_ev: number[];
    state_integral: number;
    electron_count: number;
  }[];
}

export function ProjectedDOSResults({
  pdos,
  dos,
  jobId,
  upperEdge,
}: {
  pdos: ProjectedDOS;
  dos: SampledDOS;
  jobId?: string;
  upperEdge?: number;
}) {
  const [selection, setSelection] = useState("all");
  const sites = [
    ...new Map(pdos.channels.map((c) => [c.atom_index, c.symbol])),
  ];
  const site = sites.find(([index]) => String(index) === selection);
  const curves = useMemo(() => {
    const combined = new Map<string, { values: number[]; electrons: number }>();
    const first = upperEdge
      ? Math.max(0, dos.energy_ev.findIndex((e) => e >= -5) - 1)
      : 0;
    const after = upperEdge
      ? dos.energy_ev.findIndex((e) => e > upperEdge)
      : -1;
    const energy = dos.energy_ev.slice(
      first,
      after < 0 ? undefined : after + 1,
    );
    for (const channel of pdos.channels) {
      if (site && channel.atom_index !== site[0]) continue;
      const angular = channel.angular_momentum;
      const contribution = combined.get(angular) ?? {
        values: Array<number>(energy.length).fill(0),
        electrons: 0,
      };
      for (let i = 0; i < energy.length; ++i) {
        contribution.values[i] += channel.density_states_per_ev[i + first];
      }
      contribution.electrons += channel.electron_count;
      combined.set(angular, contribution);
    }
    return { energy, data: [...combined] };
  }, [pdos, dos, site, upperEdge]);
  return (
    <section data-testid="projected-dos">
      <div className="section-header">
        <div>
          <h3>원자·궤도별 상태 밀도 (PDOS)</h3>
          <p>
            각 에너지에서 원자와 궤도가 전체 상태 밀도에 기여하는 정도를
            비교합니다.
          </p>
        </div>
        {jobId && (
          <a
            className="text-button"
            href={`/api/jobs/${jobId}/artifacts/sampled-pdos.csv`}
            download
          >
            PDOS CSV
          </a>
        )}
      </div>
      <label className="field">
        기여도를 볼 원자
        <select
          value={site ? selection : "all"}
          onChange={(event) => setSelection(event.target.value)}
        >
          <option value="all">전체 원자 합계</option>
          {sites.map(([index, symbol]) => (
            <option value={index} key={index}>
              {index + 1} · {symbol}
            </option>
          ))}
        </select>
      </label>
      <Chart
        xTitle="에너지 − SCF 격자 VBM / eV"
        yTitle="PDOS / states (eV cell)⁻¹"
        data={curves.data.map(([label, channel]) => ({
          x: curves.energy,
          y: channel.values,
          name: label,
          type: "scatter",
          mode: "lines",
        }))}
        layout={{ showlegend: true, legend: { orientation: "h", y: 1.15 } }}
      />
      <p>
        {site ? `${site[0] + 1}번 ${site[1]}` : "셀 전체"}의 궤도별 가전자 수 ·{" "}
        {curves.data
          .map(([l, c]) => l + " " + c.electrons.toFixed(3))
          .join(" · ")}
      </p>
      <p className="science-note">
        SCF k점의 겹침 행렬로 Löwdin 직교화한 기저에 투영합니다. 기저 선택에
        따라 배분이 달라집니다. 전자 수는 전체 에너지의 점유수 가중 합입니다.
        전체 PDOS와 DOS의 최대 차이{" "}
        {pdos.max_density_sum_error.toExponential(2)} states/(eV·cell).
      </p>
    </section>
  );
}
