import { useState } from "react";
import Chart from "./Chart";
import { Artifact } from "./ScienceResults";
import type {
  PreparedStructure,
  StructurePreparation,
} from "./StructureBuilder";
import type { Atom, Spec } from "./types";
import Viewer from "./Viewer";

export interface PopulationOptions {
  preparation: StructurePreparation;
  preview_fingerprint: string;
  degeneracies: number[];
  temperatures_kelvin: number[];
  pressure_pa: number;
  qrrho_cutoff_cm1?: number | null;
}

interface Candidate {
  ordinal: number;
  name?: string | null;
  degeneracy: number;
  warning: string | null;
  duplicate_of: number | null;
  rmsd_angstrom?: number;
  imaginary_modes?: number;
  frequencies_cm1?: number[];
  point_group?: string;
  rotational_symmetry_number?: number;
  energy_hartree?: number;
  atoms?: Atom[];
}

export interface PopulationResult {
  smiles: string;
  pressure_pa: number;
  temperatures_kelvin: number[];
  qrrho_cutoff_cm1?: number | null;
  candidates: Candidate[];
  unique_count: number;
  duplicate_rmsd_angstrom: number;
  converged: boolean;
  warnings: string[];
  rows: {
    temperature_kelvin: number;
    ordinal: number;
    degeneracy: number;
    gibbs_hartree: number;
    relative_gibbs_kj_mol: number;
    population_percent: number;
  }[];
}

function modelSupported(spec: Spec) {
  return (
    spec.domain === "molecule" &&
    (spec.method === "HF" ||
      (spec.method === "DFT" &&
        ["PBE", "PBE0", "B3LYP"].includes(spec.functional.toUpperCase()))) &&
    spec.restricted &&
    !spec.ecp &&
    !spec.dispersion &&
    !spec.solvent
  );
}

export function validatePopulation(spec: Spec) {
  if (spec.task !== "population") return;
  const options = spec.population;
  if (!options || !modelSupported(spec) || spec.spin !== 0)
    throw new Error(
      "기체상 닫힌껍질 HF 또는 PBE·PBE0·B3LYP를 선택하고 ECP와 용매·분산 보정을 끄세요.",
    );
  const temps = options.temperatures_kelvin;
  if (
    !temps.length ||
    temps.length > 12 ||
    new Set(temps).size !== temps.length ||
    !temps.every((t) => t >= 1 && t <= 5000)
  )
    throw new Error("1~5000 K 범위에서 서로 다른 온도를 1~12개 입력하세요.");
  if (
    options.degeneracies.some((g) => !Number.isInteger(g) || g < 1 || g > 1000)
  )
    throw new Error("후보마다 축퇴도를 1~1000 사이의 정수로 입력하세요.");
  if (!(options.pressure_pa >= 1 && options.pressure_pa <= 1e8))
    throw new Error("압력은 1~100000000 Pa 범위입니다.");
  const cutoff = options.qrrho_cutoff_cm1;
  if (cutoff != null && !(cutoff >= 1 && cutoff <= 500))
    throw new Error("준조화 엔트로피 전환 진동수를 1~500 cm⁻¹로 입력하세요.");
}

export function PreparePopulation({
  spec,
  prepared,
  disabled,
  onPrepare,
}: {
  spec: Spec;
  prepared: { input: StructurePreparation; result: PreparedStructure };
  disabled: boolean;
  onPrepare: (next: Spec) => void;
}) {
  const { input, result } = prepared;
  const count = result.conformers.length;
  const first = result.conformers[0].atoms;
  const supported =
    spec.task === "single_point" &&
    modelSupported(spec) &&
    !result.spin &&
    first.length >= 2 &&
    first.length <= 24;

  function prepare() {
    const next = {
      ...spec,
      name: result.name.slice(0, 86) + " · 컨포머 점유율",
      task: "population" as const,
      atoms: first,
      charge: result.charge,
      spin: 0,
      population: {
        preparation: input,
        preview_fingerprint: result.fingerprint,
        degeneracies: result.conformers.map(() => 1),
        temperatures_kelvin: [200, 298.15, 400],
        pressure_pa: 101325,
      },
    };
    onPrepare(next);
    requestAnimationFrame(() =>
      document.getElementById("population-settings")?.focus(),
    );
  }
  return (
    <section className="conformer-batches" aria-label="컨포머 점유율 준비">
      <h3>온도별 점유율</h3>
      <p className="settings-explanation">
        후보 {count}개를 각각 최적화하고 진동수로 최소점을 확인합니다. 같은
        구조는 한 번만 세고 자유 에너지로 평형 비율을 계산합니다. 분자당 원자
        2~24개, 기저함수 최대 128개를 지원합니다.
      </p>
      {!supported && (
        <p className="settings-explanation">
          기체상 제한 HF 또는 PBE·PBE0·B3LYP 단일점을 선택하세요. 홀전자, ECP,
          용매·분산 보정은 지원하지 않습니다.
        </p>
      )}
      <button
        className="secondary-button"
        type="button"
        disabled={disabled || !supported}
        onClick={prepare}
      >
        점유율 계산 준비
      </button>
    </section>
  );
}

function NumberField({
  label,
  value,
  max,
  onChange,
  integer,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
  integer?: boolean;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="number"
        min={1}
        max={max}
        step={integer ? 1 : "any"}
        required
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  );
}

export function PopulationSettings({
  spec,
  update,
}: {
  spec: Spec;
  update: (patch: Partial<Spec>) => void;
}) {
  const options = spec.population;
  if (!options || spec.task !== "population") return null;
  const temperatures = options.temperatures_kelvin;
  const change = (patch: Partial<PopulationOptions>) =>
    update({ population: { ...options, ...patch } });

  function addTemperature() {
    let next = 300;
    while (temperatures.includes(next)) next += 50;
    change({ temperatures_kelvin: [...temperatures, next] });
  }

  return (
    <section
      id="population-settings"
      className="method-settings"
      aria-label="점유율 계산 조건"
      tabIndex={-1}
    >
      <strong>컨포머 점유율 · 후보 {options.degeneracies.length}개</strong>
      <p className="settings-explanation">
        첫 후보의 좌표가 표시됩니다. 모든 후보에 같은 계산 조건을 적용합니다.
        구조를 바꾸려면 단일점 계산으로 돌아가 후보를 다시 준비하세요.
        {options.preparation.format === "sdf" &&
          " 작업 입력과 내보낸 JSON에 원본 SDF가 포함됩니다."}
      </p>
      {temperatures.map((value, index) => (
        <div key={index} className="field-row">
          <NumberField
            label={`온도 ${index + 1} / K`}
            value={value}
            max={5000}
            onChange={(t) =>
              change({
                temperatures_kelvin: temperatures.map((x, i) =>
                  i === index ? t : x,
                ),
              })
            }
          />
          {temperatures.length > 1 && (
            <button
              className="text-button"
              type="button"
              aria-label={`온도 ${index + 1} 삭제`}
              onClick={() =>
                change({
                  temperatures_kelvin: temperatures.filter(
                    (_, i) => i !== index,
                  ),
                })
              }
            >
              삭제
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        className="secondary-button"
        onClick={addTemperature}
        disabled={temperatures.length >= 12}
      >
        온도 추가
      </button>
      <NumberField
        label="기체 압력 / Pa"
        value={options.pressure_pa}
        max={1e8}
        onChange={(pressure_pa) => change({ pressure_pa })}
      />
      <label className="check-field">
        <input
          type="checkbox"
          checked={options.qrrho_cutoff_cm1 != null}
          onChange={(e) =>
            change({ qrrho_cutoff_cm1: e.target.checked ? 100 : null })
          }
        />
        준조화 엔트로피 보정 (qRRHO)
      </label>
      {options.qrrho_cutoff_cm1 != null && (
        <NumberField
          label="전환 진동수 / cm⁻¹"
          value={options.qrrho_cutoff_cm1}
          max={500}
          onChange={(qrrho_cutoff_cm1) => change({ qrrho_cutoff_cm1 })}
        />
      )}
      <p className="settings-explanation">
        축퇴도는 각 후보가 대표하는 동등한 형태의 수입니다. 예를 들어 뷰테인에서
        gauche 한 구조로 좌우 두 형태를 대표하면 2, 둘 다 넣었으면 각각 1입니다.
        회전 대칭수는 별도로 계산합니다.
      </p>
      {options.degeneracies.map((value, index) => (
        <NumberField
          key={index}
          label={`후보 ${index + 1} 축퇴도`}
          value={value}
          max={1000}
          integer
          onChange={(g) =>
            change({
              degeneracies: options.degeneracies.map((x, i) =>
                i === index ? g : x,
              ),
            })
          }
        />
      ))}
    </section>
  );
}

function candidateName(c: Candidate) {
  return c.name ? `${c.ordinal}. ${c.name}` : `후보 ${c.ordinal}`;
}

export function PopulationResults({
  result,
  jobId,
}: {
  result: PopulationResult;
  jobId?: string;
}) {
  const [selected, setSelected] = useState(0);
  const current = result.candidates[selected] ?? result.candidates[0];
  const temperatures = [...result.temperatures_kelvin].sort((a, b) => a - b);
  const points = (ordinal: number) =>
    result.rows
      .filter((row) => row.ordinal === ordinal)
      .sort((a, b) => a.temperature_kelvin - b.temperature_kelvin);
  return (
    <section className="advanced-results" data-testid="population-results">
      <div className="section-header">
        <div>
          <h2>컨포머 평형 점유율</h2>
          <p>
            기체상 · {result.pressure_pa} Pa ·{" "}
            {result.qrrho_cutoff_cm1
              ? `qRRHO ${result.qrrho_cutoff_cm1} cm⁻¹`
              : "RRHO"}
          </p>
        </div>
        {result.converged && (
          <Artifact jobId={jobId} file="population.csv">
            점유율 CSV
          </Artifact>
        )}
        <Artifact jobId={jobId} file="population.json">
          구조·진동수 JSON
        </Artifact>
      </div>
      {result.converged ? (
        <>
          <p>
            입력 {result.candidates.length}개에서 확인한 서로 다른 최소점{" "}
            {result.unique_count}개의 합을 100%로 둡니다. 누락된 구조, 용매
            효과와 실제 전환 속도는 반영하지 않습니다.
          </p>
          <Chart
            xTitle="온도 / K"
            yTitle="점유율 / %"
            layout={{ showlegend: true, legend: { orientation: "h" } }}
            data={result.candidates
              .filter((c) => !c.duplicate_of)
              .map((c) => ({
                type: "scatter",
                mode: temperatures.length > 1 ? "lines+markers" : "markers",
                name: `후보 ${c.ordinal}`,
                x: temperatures,
                y: points(c.ordinal).map((r) => r.population_percent),
              }))}
          />
          <div className="table-wrap">
            <table aria-label="온도별 컨포머 점유율">
              <thead>
                <tr>
                  <th>온도 / K</th>
                  <th>후보</th>
                  <th>축퇴도</th>
                  <th>G / Eh</th>
                  <th>ΔG / kJ·mol⁻¹</th>
                  <th>점유율 / %</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={`${row.temperature_kelvin}-${row.ordinal}`}>
                    <th>{row.temperature_kelvin}</th>
                    <td>{candidateName(result.candidates[row.ordinal - 1])}</td>
                    <td>{row.degeneracy}</td>
                    <td>{row.gibbs_hartree.toFixed(8)}</td>
                    <td>{row.relative_gibbs_kj_mol.toFixed(3)}</td>
                    <td>{row.population_percent.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            ΔG는 각 온도에서 가장 낮은 G에 대한 차이입니다. 점유율에는
            축퇴도까지 반영합니다.
          </p>
        </>
      ) : (
        <p role="alert">
          최소점이나 중복 여부를 판정하지 못한 후보가 있어 점유율 계산을
          보류했습니다.
        </p>
      )}
      <div className="table-wrap">
        <table aria-label="컨포머 최소점 검사">
          <thead>
            <tr>
              <th>후보</th>
              <th>전자 에너지 / Eh</th>
              <th>최저 진동수 / cm⁻¹</th>
              <th>점군 · 회전 대칭수</th>
              <th>판정</th>
            </tr>
          </thead>
          <tbody>
            {result.candidates.map((c) => (
              <tr key={c.ordinal}>
                <th>{candidateName(c)}</th>
                <td>{c.energy_hartree?.toFixed(8) ?? "—"}</td>
                <td>
                  {c.frequencies_cm1?.length
                    ? Math.min(...c.frequencies_cm1).toFixed(2)
                    : "—"}
                </td>
                <td>
                  {c.point_group
                    ? `${c.point_group} · ${c.rotational_symmetry_number}`
                    : "—"}
                </td>
                <td>
                  {c.warning ??
                    (c.duplicate_of
                      ? `후보 ${c.duplicate_of} 중복 · ${c.rmsd_angstrom?.toFixed(4)} Å`
                      : "최소점")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        중복 판정은 수소를 포함한 최적 구조의 RMSD{" "}
        {result.duplicate_rmsd_angstrom} Å 이내에서 회전과 등가 원자 교환을
        허용합니다. 거울 반사는 허용하지 않습니다.
      </p>
      {result.candidates.some((c) => c.atoms) && (
        <>
          <label className="field">
            후보별 최종 좌표
            <select
              value={current.ordinal - 1}
              onChange={(e) => setSelected(Number(e.target.value))}
            >
              {result.candidates.map((c, i) => (
                <option key={i} value={i}>
                  {candidateName(c)}
                </option>
              ))}
            </select>
          </label>
          {current.atoms ? (
            <Viewer atoms={current.atoms} />
          ) : (
            <p>최종 좌표가 없습니다.</p>
          )}
        </>
      )}
    </section>
  );
}
