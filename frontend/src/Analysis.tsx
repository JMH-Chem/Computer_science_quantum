import {
  AdvancedSettings,
  AdvancedResults,
  type AdvancedOptions,
  type AdvancedResult,
} from "./AdvancedMethods";
import { useState } from "react";
import Chart from "./Chart";
import { convergenceLabel } from "./convergence";
import type { Spec } from "./types";

type Axis = "basis" | "grid_level" | "kmesh" | "mesh";
type Observable = "energy" | "dipole" | "gap";
type Convergence = {
  kind: "convergence";
  axis: Axis;
  values: (number | string)[];
  observable: Observable;
  tolerance: number;
};
export type AnalysisOptions =
  | AdvancedOptions
  | Convergence
  | { kind: "stability" }
  | { kind: "counterpoise"; fragment_a: number[]; charge_a: number }
  | { kind: "nmr"; reference_ppm: Record<string, number> }
  | { kind: "elastic"; strain: number }
  | { kind: "neb"; product: number[][]; images: number; fmax: number };

export type AnalysisResult =
  | AdvancedResult
  | {
      kind: "counterpoise";
      energies_hartree: Record<string, number>;
      spaces: Record<string, { electrons: number; basis_functions: number }>;
      uncorrected_kcal_mol: number;
      corrected_kcal_mol: number;
      correction_kcal_mol: number;
    }
  | {
      kind: "convergence";
      axis: Axis;
      observable: Observable;
      unit: string;
      tolerance: number;
      passed: boolean | null;
      distinct_settings?: number;
      checked_intervals?: number;
      rows: {
        duplicate_of?: string | null;
        compared_to?: string | number | null;
        basis_functions?: number | null;
        setting: number | string;
        value: number;
        energy_hartree: number;
        delta: number | null;
        within_tolerance: boolean | null;
      }[];
    }
  | {
      kind: "nmr";
      rows: {
        atom: number;
        symbol: string;
        isotropic_ppm: number;
        reference_ppm: number | null;
        shift_ppm: number | null;
        tensor_ppm: number[][];
      }[];
    }
  | {
      kind: "stability";
      internal_stable: boolean;
      external_stable: boolean;
      orbital_gap_ev: number;
      mp2_natural_occupations?: number[];
    }
  | {
      kind: "neb";
      converged: boolean;
      barrier_kcal_mol: number | null;
      trajectory?: { step: number; max_force_ev_angstrom: number }[];
      rows: {
        image: number;
        energy_hartree: number;
        relative_kcal_mol: number;
        positions: number[][];
      }[];
    }
  | {
      kind: "elastic";
      strain: number;
      stiffness_gpa: number[][];
      eigenvalues_gpa: number[];
      residual_stress_gpa: number[];
      positive_definite: boolean | null;
    };
const names = {
  gw_bse: "G₀W₀ · 준입자와 BSE",
  dmrg: "DMRG · 활성 공간",
  real_time: "실시간 TDHF · TDDFT",
  ehrenfest: "FCI 에렌페스트 · 비단열 동역학",
  convergence: "물성별 수렴 검사",
  counterpoise: "분자 간 상호작용 · BSSE 보정",
  nmr: "NMR · GIAO 자기 차폐",
  stability: "SCF 안정성 · 다중참조 진단",
  elastic: "탄성 상수 · 기계적 안정성",
  neb: "반응 경로 탐색 · CI-NEB",
};
const axes = {
  basis: "기저 집합",
  grid_level: "DFT 적분 격자",
  kmesh: "k점 격자",
  mesh: "FFT 격자",
};
const labels = {
  energy: "전체 에너지",
  gap: "SCF 표본 갭",
  dipole: "쌍극자 크기",
};
function defaults(axis: Axis, spec: Spec) {
  if (axis === "basis")
    return spec.domain === "crystal"
      ? ["gth-szv", "gth-dzvp"]
      : [
          "sto-3g",
          "6-31g",
          spec.atoms.every((atom) => atom.symbol === "H")
            ? "6-31g**"
            : "6-31g*",
        ];
  return { grid_level: [1, 2, 3], kmesh: [1, 2, 3], mesh: [15, 21, 27] }[axis];
}
export function initialAnalysis(
  spec: Spec,
  kind: AnalysisOptions["kind"] = "convergence",
): AnalysisOptions {
  const crystal = spec.domain === "crystal";
  switch (kind) {
    case "gw_bse":
      return { kind, bse: true, tda: false };
    case "dmrg":
      return { kind, electrons: 4, orbitals: 4, bond_dimension: 64, sweeps: 8 };
    case "real_time":
      return {
        kind,
        axis: "z",
        kick: 0.001,
        dt_au: 0.1,
        steps: 256,
        damping_ev: 0.5,
      };
    case "ehrenfest":
      return { kind, state: 1, dt_fs: 0.02, steps: 20 };
    case "stability":
      return { kind };
    case "counterpoise":
      return {
        kind,
        fragment_a: Array.from(
          { length: Math.max(1, Math.floor(spec.atoms.length / 2)) },
          (_, i) => i + 1,
        ),
        charge_a: 0,
      };
    case "nmr":
      return { kind, reference_ppm: {} };
    case "neb":
      return {
        kind,
        product: spec.atoms.map((a) => a.position),
        images: 5,
        fmax: 0.05,
      };
    case "elastic":
      return { kind, strain: 0.01 };
    default: {
      const axis = crystal
        ? "kmesh"
        : spec.method === "DFT"
          ? "grid_level"
          : "basis";
      return {
        kind,
        axis,
        values: defaults(axis, spec),
        observable: "energy",
        tolerance: crystal ? 1 : 0.1,
      };
    }
  }
}

function ListField({
  value,
  label,
  onChange,
  rows,
}: {
  value: unknown;
  label: string;
  onChange: (text: string) => unknown;
  rows?: number;
}) {
  const format = () =>
    (value as (number | string | number[])[])
      .map((r) => (Array.isArray(r) ? r.join(" ") : r))
      .join(rows ? "\n" : ", ");
  const [draft, set] = useState({ source: value, text: format() });
  if (value !== draft.source) set({ source: value, text: format() });
  const props = {
    value: draft.text,
    onChange: (
      e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      const text = e.target.value;
      const source = onChange(text);
      set({ source, text });
    },
  };
  return (
    <label className="field">
      {label}
      {rows ? <textarea rows={rows} {...props} /> : <input {...props} />}
    </label>
  );
}
export function AnalysisSettings({
  spec,
  update,
}: {
  spec: Spec;
  update: (s: Partial<Spec>) => void;
}) {
  const a = spec.analysis ?? initialAnalysis(spec);
  const crystal = spec.domain === "crystal";
  const select = (kind: AnalysisOptions["kind"]) =>
    update({
      analysis: initialAnalysis(spec, kind),
      ...(["dmrg", "ehrenfest"].includes(kind) ||
      !["HF", "DFT"].includes(spec.method)
        ? { method: "HF" }
        : {}),
      ...(["neb", "nmr", "real_time"].includes(kind) &&
      !["PBE", "PBE0", "B3LYP"].includes(spec.functional.toUpperCase())
        ? { functional: "PBE" }
        : {}),
    });
  const unit =
    a.kind === "convergence" && a.observable === "dipole"
      ? "D"
      : a.kind === "convergence" && a.observable === "gap"
        ? "eV"
        : crystal
          ? "meV/원자"
          : "kcal/mol";
  const field = (
    label: string,
    v: number | undefined,
    onChange: (n: number) => void,
    min: number,
    max: number,
    step: number | "any" = 1,
  ) => (
    <label className="field">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={v ?? ""}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </label>
  );
  return (
    <section className="method-settings">
      <label className="field">
        분석 항목
        <select
          value={a.kind}
          onChange={(e) => select(e.target.value as AnalysisOptions["kind"])}
        >
          {(Object.keys(names) as AnalysisOptions["kind"][])
            .filter((k) =>
              crystal
                ? ["elastic", "convergence"].includes(k)
                : k !== "elastic",
            )
            .map((k) => (
              <option value={k} key={k}>
                {names[k]}
              </option>
            ))}
        </select>
      </label>
      {(a.kind === "gw_bse" ||
        a.kind === "dmrg" ||
        a.kind === "real_time" ||
        a.kind === "ehrenfest") && (
        <AdvancedSettings
          options={a}
          atoms={spec.atoms}
          change={(analysis) => update({ analysis })}
        />
      )}
      {a.kind === "convergence" && (
        <>
          <label className="field">
            변경할 조건
            <select
              value={a.axis}
              onChange={(e) => {
                const axis = e.target.value as Axis;
                update({
                  analysis: { ...a, axis, values: defaults(axis, spec) },
                });
              }}
            >
              {(Object.keys(axes) as Axis[])
                .filter(
                  (k) =>
                    k === "basis" ||
                    (crystal
                      ? ["mesh", "kmesh"].includes(k)
                      : k === "grid_level" && spec.method === "DFT"),
                )
                .map((k) => (
                  <option key={k} value={k}>
                    {axes[k]}
                  </option>
                ))}
            </select>
          </label>
          <ListField
            label={
              a.axis === "basis"
                ? "기저 이름 · 작은 기저부터 쉼표로 구분"
                : "격자 수준 · 오름차순으로 2~8개"
            }
            value={a.values}
            onChange={(text) => {
              const values = text
                .split(",")
                .map((v) =>
                  a.axis === "basis" ? v.trim() : v.trim() ? Number(v) : NaN,
                );
              update({ analysis: { ...a, values } });
              return values;
            }}
          />
          <label className="field">
            관심 물성
            <select
              value={a.observable}
              onChange={(e) => {
                const observable = e.target.value as Observable;
                update({
                  analysis: {
                    ...a,
                    observable,
                    tolerance:
                      observable === "energy" ? (crystal ? 1 : 0.1) : 0.01,
                  },
                });
              }}
            >
              <option value="energy">{labels.energy}</option>
              {crystal ? (
                <option value="gap">{labels.gap}</option>
              ) : (
                <option value="dipole">{labels.dipole}</option>
              )}
            </select>
          </label>
          {field(
            "허용 차이 / " + unit,
            a.tolerance,
            (tolerance) => update({ analysis: { ...a, tolerance } }),
            1e-10,
            1e4,
            "any",
          )}
          <p>
            서로 다른 조건의 마지막 두 구간을 검사합니다. 두 조건이면 한 구간을
            봅니다.{" "}
            {a.axis === "basis" &&
              "실제 기저가 같은 단계는 제외합니다. 수소에서 6-31G와 6-31G*는 같습니다. 수소의 편극 함수를 추가하려면 6-31G**를 쓰세요."}
            {crystal &&
              a.axis !== "basis" &&
              "격자 수준은 세 축에 동일하게 적용합니다."}
          </p>
        </>
      )}
      {a.kind === "counterpoise" && (
        <>
          <ListField
            label="조각 A의 원자 번호 · 1부터 시작"
            value={a.fragment_a}
            onChange={(text) => {
              const fragment_a = text.split(",").map(Number);
              update({ analysis: { ...a, fragment_a } });
              return fragment_a;
            }}
          />
          {field(
            "조각 A 전하",
            a.charge_a,
            (charge_a) => update({ analysis: { ...a, charge_a } }),
            -20,
            20,
          )}
          <p>
            조각 B ·{" "}
            {spec.atoms
              .map((b, i) =>
                a.fragment_a.includes(i + 1) ? "" : b.symbol + (i + 1),
              )
              .filter(Boolean)
              .join(", ") || "원자를 남겨 주세요"}{" "}
            · 전하 {spec.charge - a.charge_a}
          </p>
          <p>
            두 조각의 좌표를 고정하고 총 5회 계산합니다. 각 조각은
            닫힌껍질이어야 합니다.
          </p>
        </>
      )}
      {a.kind === "nmr" && (
        <>
          <p>
            기준 물질의 등방 차폐값을 입력한 원소만 화학적 이동까지 구합니다.
            같은 방법과 기저로 계산한 값을 쓰세요.
          </p>
          {[...new Set(spec.atoms.map((x) => x.symbol))].map((s) => (
            <label key={s} className="field">
              {s} 기준 차폐 / ppm (선택)
              <input
                type="number"
                step="any"
                value={a.reference_ppm[s] ?? ""}
                onChange={(e) => {
                  const reference_ppm = { ...a.reference_ppm };
                  if (e.target.value === "") delete reference_ppm[s];
                  else reference_ppm[s] = e.target.valueAsNumber;
                  update({ analysis: { ...a, reference_ppm } });
                }}
              />
            </label>
          ))}
        </>
      )}
      {a.kind === "stability" && (
        <p>
          현재 전자 배치에서 에너지를 더 낮출 수 있는 궤도 회전이나 스핀 변화가
          있는지 검사합니다. HF에서는 MP2 자연 점유수도 확인합니다.
        </p>
      )}
      {a.kind === "elastic" && (
        <>
          {field(
            "변형률 · 0.01 = 1%",
            a.strain,
            (strain) => update({ analysis: { ...a, strain } }),
            0.001,
            0.03,
            0.001,
          )}
          <p>
            분율 좌표를 고정한 43회 계산입니다. 무응력에 가까운 평형 셀을
            사용하세요.
          </p>
        </>
      )}
      {a.kind === "neb" && (
        <>
          <ListField
            rows={5}
            label="생성물 x y z / Å · 같은 원자 순서로 한 줄씩"
            value={a.product}
            onChange={(text) => {
              const product = text
                .trim()
                .split("\n")
                .map((row) => row.trim().split(/\s+/).map(Number));
              update({ analysis: { ...a, product } });
              return product;
            }}
          />
          {field(
            "양 끝을 포함한 구조 수",
            a.images,
            (images) => update({ analysis: { ...a, images } }),
            3,
            13,
          )}
          {field(
            "경로의 힘 수렴 기준 / eV·Å⁻¹",
            a.fmax,
            (fmax) => update({ analysis: { ...a, fmax } }),
            0.005,
            0.2,
            0.005,
          )}
          <p>
            같은 원자 순서의 두 최소점을 넣으면 이동과 회전을 정렬합니다. 입력과
            생성물 사이를 직선 보간한 뒤 내부 경로를 최적화합니다.
          </p>
        </>
      )}
    </section>
  );
}
function Matrix({ matrix }: { matrix: number[][] }) {
  return (
    <div className="table-wrap">
      <table>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v.toFixed(4)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function AnalysisResults({
  result: r,
  jobId,
}: {
  result: AnalysisResult;
  jobId?: string;
}) {
  const stable = (v: boolean) => (v ? "안정" : "불안정");
  return (
    <section className="advanced-results" data-testid="analysis-results">
      <div className="section-header analysis-heading">
        <h3>{names[r.kind]}</h3>
        {jobId &&
          ["json", ...("rows" in r ? ["csv"] : [])].map((ext) => (
            <a
              className="text-button"
              key={ext}
              href={`/api/jobs/${jobId}/artifacts/analysis.${ext}`}
              download
            >
              {ext.toUpperCase()}
            </a>
          ))}
      </div>
      {(r.kind === "gw_bse" ||
        r.kind === "dmrg" ||
        r.kind === "real_time" ||
        r.kind === "ehrenfest") && (
        <AdvancedResults key={jobId} result={r} jobId={jobId} />
      )}
      {r.kind === "counterpoise" && (
        <>
          <h3>
            보정 후 상호작용 에너지 {r.corrected_kcal_mol.toFixed(5)} kcal/mol
          </h3>
          <p>
            보정 전 {r.uncorrected_kcal_mol.toFixed(5)} · 보정량{" "}
            {r.correction_kcal_mol.toFixed(5)} kcal/mol
          </p>
          <p>
            A_AB와 B_AB는 상대의 기저함수만 빌려 쓴 조각입니다. 구조 이완과 열
            보정은 포함하지 않습니다.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>구조</th>
                  <th>전자</th>
                  <th>기저함수</th>
                  <th>에너지 / Eh</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(r.energies_hartree).map(([k, v]) => (
                  <tr key={k}>
                    <th>{k}</th>
                    <td>{r.spaces[k].electrons}</td>
                    <td>{r.spaces[k].basis_functions}</td>
                    <td>{v.toFixed(10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {r.kind === "convergence" && (
        <>
          <h3>
            {labels[r.observable]} · {convergenceLabel(r)}
          </h3>
          <p>
            {r.observable === "dipole" &&
              "쌍극자는 두 벡터의 차이 크기로 판정합니다. "}
            {r.axis === "basis" && r.distinct_settings == null
              ? "이전 버전으로 저장한 결과입니다. 실제 기저가 같아도 통과했을 수 있으니 다시 검사하세요."
              : r.passed == null
                ? "서로 다른 기저가 두 개 미만입니다. 다른 기저를 추가해 다시 계산하세요."
                : `서로 다른 조건의 마지막 ${r.checked_intervals ?? Math.min(2, r.rows.length - 1)}개 구간에서 절대 변화량을 ${r.tolerance} ${r.unit}와 비교했습니다. 다른 물성이나 계산 조건의 정확도는 별도로 확인하세요.`}
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{axes[r.axis]}</th>
                  {r.axis === "basis" && <th>기저 함수 수</th>}
                  <th>에너지 / Eh</th>
                  {r.observable !== "energy" && (
                    <th>
                      {labels[r.observable]} / {r.unit}
                    </th>
                  )}
                  <th>이전 유효 조건과 차이 / {r.unit}</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.setting}>
                    <th>{x.setting}</th>
                    {r.axis === "basis" && <td>{x.basis_functions ?? "—"}</td>}
                    <td>{x.energy_hartree.toFixed(10)}</td>
                    {r.observable !== "energy" && <td>{x.value.toFixed(6)}</td>}
                    <td>
                      {x.duplicate_of
                        ? `${x.duplicate_of}와 동일한 기저 · 제외`
                        : (x.delta?.toPrecision(5) ?? "—")}{" "}
                      {x.within_tolerance == null
                        ? ""
                        : r.axis === "basis" && r.distinct_settings == null
                          ? "재확인"
                          : x.within_tolerance
                            ? "통과"
                            : "초과"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {r.kind === "stability" && (
        <>
          <h3>
            내부 {stable(r.internal_stable)} · 외부 {stable(r.external_stable)}
          </h3>
          <p>
            분자 궤도 에너지 차이 {r.orbital_gap_ev.toFixed(4)} eV. 안정성은
            국소 판정입니다. 다른 전자 배치와 비교하세요.
          </p>
          {r.mp2_natural_occupations && (
            <>
              <h4>MP2 자연 궤도 점유수</h4>
              <p>
                {r.mp2_natural_occupations.map((v) => v.toFixed(5)).join(" · ")}
              </p>
              <p>
                2와 0에서 크게 벗어나는 값은 다중참조 계산이 필요한지 살펴볼
                근거입니다. MP2 자체의 근사 오차가 있을 수 있습니다.
              </p>
            </>
          )}
        </>
      )}
      {r.kind === "nmr" && (
        <>
          <p>
            화학적 이동 δ ≈ 기준 물질의 차폐 − 해당 원자의 차폐. 기준값이 없으면
            차폐만 표시합니다.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>원자</th>
                  <th>등방 차폐 / ppm</th>
                  <th>기준 / ppm</th>
                  <th>δ / ppm</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.atom}>
                    <th>
                      {x.symbol}
                      {x.atom}
                    </th>
                    <td>{x.isotropic_ppm.toFixed(4)}</td>
                    <td>{x.reference_ppm ?? "—"}</td>
                    <td>{x.shift_ppm?.toFixed(4) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.rows.map((x) => (
            <details key={x.atom}>
              <summary>
                {x.symbol}
                {x.atom} · 자기 차폐 텐서 / ppm
              </summary>
              <Matrix matrix={x.tensor_ppm} />
            </details>
          ))}
        </>
      )}
      {r.kind === "elastic" && (
        <>
          <h3>
            {r.positive_definite === null
              ? "잔류 응력으로 판정 보류"
              : r.positive_definite
                ? "탄성 행렬 양의 정부호"
                : "기계적 불안정 가능성"}
          </h3>
          <p>
            고정 이온 탄성 행렬 / GPa · xx, yy, zz, yz, xz, xy · 공학 전단
            변형률
          </p>
          <Matrix matrix={r.stiffness_gpa} />
          <p>
            고유값 / GPa ·{" "}
            {r.eigenvalues_gpa.map((x) => x.toFixed(3)).join(", ")}
          </p>
          <p>
            잔류 응력 / GPa ·{" "}
            {r.residual_stress_gpa.map((x) => x.toFixed(3)).join(", ")}
          </p>
        </>
      )}
      {r.kind === "neb" && (
        <>
          <h3>
            {r.barrier_kcal_mol == null
              ? "장벽 판정 보류"
              : `경로 장벽 ${r.barrier_kcal_mol.toFixed(3)} kcal/mol`}
          </h3>
          <Chart
            title="반응 경로"
            xTitle="경로 구조 번호"
            yTitle="상대 에너지 / kcal·mol⁻¹"
            data={[
              {
                type: "scatter",
                mode: "lines+markers",
                x: r.rows.map((p) => p.image),
                y: r.rows.map((p) => p.relative_kcal_mol),
              },
            ]}
          />
          {r.rows.map((row) => (
            <details key={row.image}>
              <summary>
                {row.image} · {row.relative_kcal_mol.toFixed(4)} kcal/mol
              </summary>
              <pre>
                {row.positions
                  .map((p) => p.map((x) => x.toFixed(8)).join(" "))
                  .join("\n")}
              </pre>
            </details>
          ))}
        </>
      )}
    </section>
  );
}
