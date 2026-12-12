import { useState } from "react";
import type { Atom } from "./types";
import Chart from "./Chart";
import Viewer from "./Viewer";

type Axis = "x" | "y" | "z";
export type AdvancedOptions =
  | { kind: "gw_bse"; bse: boolean; tda: boolean }
  | {
      kind: "dmrg";
      electrons: number;
      orbitals: number;
      bond_dimension: number;
      sweeps: number;
    }
  | {
      kind: "real_time";
      axis: Axis;
      dt_au: number;
      steps: number;
      kick: number;
      damping_ev: number;
    }
  | {
      kind: "ehrenfest";
      state: number;
      dt_fs: number;
      steps: number;
      velocities?: number[][] | null;
    };

export type AdvancedResult =
  | {
      kind: "gw_bse";
      gap_ev: number;
      reference_gap_ev: number;
      auxiliary_basis: string;
      rpa_modes: number;
      tda?: boolean;
      rows: {
        orbital: number;
        occupied: boolean;
        reference_ev: number;
        quasiparticle_ev: number;
        weight: number;
      }[];
      excitations?: {
        state: number;
        energy_ev: number;
        oscillator_strength: number;
      }[];
    }
  | {
      kind: "dmrg";
      converged: boolean;
      block2_version: string;
      active_electrons: number;
      active_orbitals: number[];
      reference_hartree: number;
      rows: {
        sweep: number;
        bond_dimension: number;
        discarded_weight: number;
        energy_hartree: number;
      }[];
    }
  | {
      kind: "real_time";
      method: string;
      axis: Axis;
      energy_range_hartree: number;
      resolution_ev: number;
      damping_ev: number;
      spectrum: { energy_ev: number[]; strength_per_ev: number[] };
      rows: { time_fs: number; delta_parallel_au: number }[];
    }
  | {
      kind: "ehrenfest";
      symbols: string[];
      initial_singlet: number;
      determinants: number;
      energy_range_ev: number;
      rows: {
        time_fs: number;
        ground_probability: number;
        excited_probability: number;
        total_hartree: number;
        kinetic_hartree: number;
        positions_angstrom: number[][];
      }[];
    };

export function AdvancedSettings({
  options: a,
  atoms,
  change,
}: {
  options: AdvancedOptions;
  atoms: Atom[];
  change: (a: AdvancedOptions) => void;
}) {
  function number(
    label: string,
    value: number,
    onChange: (n: number) => void,
    min: number,
    max: number,
    step: number | "any" = 1,
  ) {
    return (
      <label className="field">
        {label}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(e.target.valueAsNumber)}
        />
      </label>
    );
  }
  switch (a.kind) {
    case "gw_bse":
      return (
        <>
          <p className="settings-explanation">
            한 전자를 더하거나 뺄 때의 준입자 에너지를 구합니다. 빛을 흡수해
            전자와 정공이 함께 생성되는 경우에는 BSE를 선택하세요.
          </p>
          <label className="check-field">
            <input
              type="checkbox"
              checked={a.bse}
              onChange={(e) =>
                change({ ...a, bse: e.target.checked, tda: false })
              }
            />
            단일항 BSE 여기 계산
          </label>
          <label className="check-field">
            <input
              type="checkbox"
              disabled={!a.bse}
              checked={a.tda}
              onChange={(e) => change({ ...a, tda: e.target.checked })}
            />
            BSE에 Tamm–Dancoff 근사 적용
          </label>
        </>
      );
    case "dmrg":
      return (
        <>
          <p className="settings-explanation">
            RHF에서 점유 경계 주변의 궤도를 선택합니다. Linux x86-64용 선택
            패키지가 필요합니다. 설치할 때{" "}
            <code>bash install-linux.sh --dmrg</code>를 실행하세요.
          </p>
          {number(
            "활성 전자 수",
            a.electrons,
            (electrons) => change({ ...a, electrons }),
            2,
            44,
            2,
          )}
          {number(
            "활성 궤도 수",
            a.orbitals,
            (orbitals) => change({ ...a, orbitals }),
            2,
            24,
          )}
          {number(
            "최대 결합 차원",
            a.bond_dimension,
            (bond_dimension) => change({ ...a, bond_dimension }),
            8,
            512,
          )}
          {number(
            "최대 스윕 수",
            a.sweeps,
            (sweeps) => change({ ...a, sweeps }),
            5,
            40,
          )}
        </>
      );
    case "real_time":
      return (
        <>
          <p className="settings-explanation">
            고정된 분자에 짧은 전기장 충격을 가합니다. 가까운 흡수선을
            분리하려면 총 전파 시간을 늘리세요. 현재 분해능은 약{" "}
            {(170.974 / (a.dt_au * a.steps)).toPrecision(3)} eV입니다.
          </p>
          <label className="field">
            충격 방향
            <select
              value={a.axis}
              onChange={(e) => change({ ...a, axis: e.target.value as Axis })}
            >
              {["x", "y", "z"].map((axis) => (
                <option key={axis}>{axis}</option>
              ))}
            </select>
          </label>
          {number(
            "충격 세기 / a.u.",
            a.kick,
            (kick) => change({ ...a, kick }),
            1e-5,
            0.02,
            "any",
          )}
          {number(
            "시간 간격 / a.u.",
            a.dt_au,
            (dt_au) => change({ ...a, dt_au }),
            0.005,
            0.25,
            "any",
          )}
          {number(
            "전파 단계 수",
            a.steps,
            (steps) => change({ ...a, steps }),
            16,
            4096,
          )}
          {number(
            "감쇠 폭 / eV",
            a.damping_ev,
            (damping_ev) => change({ ...a, damping_ev }),
            0.01,
            5,
            "any",
          )}
        </>
      );
    case "ehrenfest":
      return (
        <>
          <p className="settings-explanation">
            FCI 전자 상태와 고전 핵을 함께 전파합니다. 0은 바닥상태, 1은 첫 번째
            들뜬 단일항입니다. 2~8개 원자의 작은 기저부터 시도하세요.
          </p>
          {number(
            "초기 단일항 번호",
            a.state,
            (state) => change({ ...a, state }),
            0,
            5,
          )}
          {number(
            "시간 간격 / fs",
            a.dt_fs,
            (dt_fs) => change({ ...a, dt_fs }),
            0.001,
            0.05,
            "any",
          )}
          {number(
            "전파 단계 수",
            a.steps,
            (steps) => change({ ...a, steps }),
            1,
            150,
          )}
          <label className="check-field">
            <input
              type="checkbox"
              checked={!!a.velocities}
              onChange={(e) =>
                change({
                  ...a,
                  velocities: e.target.checked
                    ? atoms.map(() => [0, 0, 0])
                    : null,
                })
              }
            />
            원자별 초기 속도 지정 (기본 0 Å/fs)
          </label>
          {a.velocities?.map((row, i) => (
            <div key={i} className="velocity-fields">
              {row.map((v, j) => (
                <div key={j}>
                  {number(
                    `${atoms[i]?.symbol ?? ""}${i + 1} ${"xyz"[j]}`,
                    v,
                    (n) =>
                      change({
                        ...a,
                        velocities: a.velocities!.map((r, k) =>
                          i === k ? r.map((x, l) => (l === j ? n : x)) : r,
                        ),
                      }),
                    -0.1,
                    0.1,
                    "any",
                  )}
                </div>
              ))}
            </div>
          ))}
        </>
      );
  }
}

function Table({
  title,
  head,
  rows,
}: {
  title: string;
  head: string[];
  rows: (string | number)[][];
}) {
  return (
    <div className="table-wrap advanced-method-table">
      <table aria-label={title}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function population(p: number) {
  if (p > 0.99999999 && p < 1) return ">99.999999%";
  return Number((100 * Math.min(p, 1)).toPrecision(8)) + "%";
}

export function AdvancedResults({
  result: r,
  jobId,
}: {
  result: AdvancedResult;
  jobId?: string;
}) {
  const [index, setIndex] = useState(0);
  const csv = (file: string, label: string) =>
    jobId && (
      <a
        className="text-button"
        href={`/api/jobs/${jobId}/artifacts/${file}.csv`}
        download
      >
        {label} CSV
      </a>
    );
  switch (r.kind) {
    case "gw_bse":
      return (
        <>
          <p>
            기준 갭 {r.reference_gap_ev.toFixed(4)} eV · G₀W₀ 준입자 갭{" "}
            <strong>{r.gap_ev.toFixed(4)} eV</strong>
          </p>
          <p>
            {r.auxiliary_basis} 보조 기저 · 직접 RPA 모드 {r.rpa_modes}개. Z가
            작으면 해당 궤도를 하나의 준입자로 설명하기 어렵습니다.
          </p>
          {r.excitations && (
            <>
              <div className="section-header">
                <h3>{r.tda ? "BSE-TDA" : "BSE"} 단일항 여기</h3>
                {csv("bse", "BSE")}
              </div>
              <p>
                첫 여기 에너지 {r.excitations[0].energy_ev.toFixed(4)} eV ·
                진동자 세기가 거의 0인 전이는 흡수에서 약하게 나타납니다.
              </p>
              <Table
                title="단일항 여기"
                head={["상태", "에너지 / eV", "진동자 세기"]}
                rows={r.excitations.map((e) => [
                  e.state,
                  e.energy_ev.toFixed(5),
                  e.oscillator_strength.toPrecision(5),
                ])}
              />
            </>
          )}
          <h3>궤도별 준입자 에너지</h3>
          <Table
            title="준입자"
            head={["궤도", "점유", "기준 / eV", "G₀W₀ / eV", "Z"]}
            rows={r.rows.map((o) => [
              o.orbital,
              o.occupied ? "점유" : "비점유",
              o.reference_ev.toFixed(5),
              o.quasiparticle_ev.toFixed(5),
              o.weight.toFixed(5),
            ])}
          />
        </>
      );
    case "dmrg":
      return (
        <>
          <p>
            block2 {r.block2_version} · 활성 전자 {r.active_electrons}개 · RHF
            궤도 {r.active_orbitals.join(", ")}번
          </p>
          <p>
            RHF 기준 {r.reference_hartree.toFixed(9)} Eh ·{" "}
            {r.converged ? "스윕 수렴 확인" : "스윕 수렴 미확인"}. 결합 차원을
            늘려 에너지와 버린 가중치의 변화를 비교하세요.
          </p>
          <Table
            title="DMRG 스윕"
            head={["스윕", "결합 차원", "에너지 / Eh", "버린 가중치"]}
            rows={r.rows.map((s) => [
              s.sweep,
              s.bond_dimension,
              s.energy_hartree.toFixed(10),
              s.discarded_weight.toExponential(3),
            ])}
          />
        </>
      );
    case "real_time":
      return (
        <>
          <div className="section-header">
            <h3>
              {r.method} · {r.axis} 방향 응답
            </h3>
            {csv("response", "응답")}
          </div>
          <p>
            총 시간 {r.rows.at(-1)!.time_fs.toFixed(4)} fs · 에너지 변동 폭{" "}
            {r.energy_range_hartree.toExponential(3)} Eh
          </p>
          <Chart
            data={[
              {
                x: r.spectrum.energy_ev,
                y: r.spectrum.strength_per_ev,
                mode: "lines",
              },
            ]}
            xTitle="에너지 / eV"
            yTitle="방향별 세기 / eV⁻¹"
          />
          <p>
            유한 시간 분해능 약 {r.resolution_ev.toFixed(3)} eV · 감쇠 폭{" "}
            {r.damping_ev} eV. 분해능보다 가까운 피크의 위치와 개수는 추가
            전파로 확인하세요.
          </p>
        </>
      );
    case "ehrenfest": {
      const last = r.rows.length - 1,
        k = Math.min(index, last),
        row = r.rows[k];
      return (
        <>
          <p>
            초기 S{r.initial_singlet} · 행렬식 {r.determinants}개 · 총에너지
            변동 폭 {r.energy_range_ev.toExponential(3)} eV
          </p>
          <label className="field">
            핵 궤적 단계 {k} / {last} · {row.time_fs.toFixed(3)} fs
            <input
              type="range"
              min={0}
              max={last}
              value={k}
              onChange={(e) => setIndex(e.target.valueAsNumber)}
            />
          </label>
          <Viewer
            atoms={r.symbols.map((symbol, i) => ({
              symbol,
              position: row.positions_angstrom[i],
            }))}
          />
          <p>
            바닥상태 점유율 {population(row.ground_probability)} · 들뜬상태 합{" "}
            {population(row.excited_probability)}
          </p>
          <p>
            총에너지 {row.total_hartree.toFixed(9)} Eh · 핵 운동에너지{" "}
            {row.kinetic_hartree.toPrecision(5)} Eh
          </p>
        </>
      );
    }
  }
}
