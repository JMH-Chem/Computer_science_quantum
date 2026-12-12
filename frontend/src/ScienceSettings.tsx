import { QeRelativisticSettings } from "./QeRelativistic";
import { EmissionSettings } from "./Emission";
import { AnalysisSettings } from "./Analysis";
import { PhononDispersionSettings } from "./PhononDispersion";
import { useState } from "react";
import { measureGeometry } from "./measureGeometry";
import type { Atom, ScanCoordinate, ScanInput, Spec } from "./types";

const coordinateLabels = {
  distance: "원자 사이 거리",
  angle: "결합각",
  dihedral: "이면각",
};
const atomCounts = { distance: 2, angle: 3, dihedral: 4 };
export const resetScience = {
  emission: undefined,
  analysis: undefined,
  population: undefined,
  qe_relativistic: undefined,
  optical_dielectric: undefined,
  phonon_supercell: undefined,
  qrrho_cutoff_cm1: undefined,
  isotope_mass_numbers: undefined,
  tst_wigner: false,
  pes_scan: undefined,
  tst_temperatures_kelvin: undefined,
  raman_activities: false,
  raman_field_au: undefined,
  raman_step_bohr_sqrt_amu: undefined,
  qe_starting_magnetizations: undefined,
  phonon_displacement_angstrom: undefined,
};
export function initialScan(
  coordinate: ScanCoordinate,
  atoms: Atom[],
): ScanInput {
  const atom_indices = Array.from(
    { length: atomCounts[coordinate] },
    (_, i) => i + 1,
  );
  const measured = measureGeometry(
    atoms.slice(0, atom_indices.length).map((atom) => atom.position),
  );
  const fallback = { distance: 1, angle: 109.5, dihedral: 180 };
  return {
    coordinate,
    atom_indices,
    targets: [Number((measured ?? fallback[coordinate]).toFixed(4))],
  };
}
export function validateScience(spec: Spec) {
  if (spec.task === "pes_scan") {
    const scan = spec.pes_scan;
    if (
      spec.atoms.length < 2 ||
      spec.atoms.length > 40 ||
      spec.ecp ||
      spec.spin ||
      !spec.restricted ||
      !(
        spec.method === "HF" ||
        (spec.method === "DFT" &&
          ["PBE", "PBE0", "B3LYP"].includes(spec.functional.toUpperCase()))
      )
    )
      throw new Error(
        "PES 스캔은 ECP 없는 닫힌껍질 2~40원자 분자의 HF 또는 PBE/PBE0/B3LYP를 지원합니다.",
      );
    if (
      !scan ||
      scan.atom_indices.length !== atomCounts[scan.coordinate] ||
      new Set(scan.atom_indices).size !== scan.atom_indices.length ||
      scan.atom_indices.some(
        (i) => !Number.isInteger(i) || i < 1 || i > spec.atoms.length,
      )
    )
      throw new Error("구속 좌표에 사용할 서로 다른 원자 번호를 선택하세요.");
    const { targets } = scan;
    if (
      !targets.length ||
      targets.length > 37 ||
      !targets.every(Number.isFinite)
    )
      throw new Error("목표값 1~37개를 숫자로 입력하세요.");
    if (scan.coordinate === "distance" && targets.some((v) => v <= 0 || v > 20))
      throw new Error("거리 목표는 0보다 크고 20 Å 이하여야 합니다.");
    if (scan.coordinate === "angle" && targets.some((v) => v <= 0 || v >= 180))
      throw new Error("결합각은 0°보다 크고 180°보다 작아야 합니다.");
    if (
      scan.coordinate === "dihedral" &&
      (targets.some((v) => Math.abs(v) > 720) ||
        Math.max(...targets) - Math.min(...targets) > 360)
    )
      throw new Error(
        "이면각은 −720°~720° 안에서 최대 한 바퀴(360°)까지 지정하세요.",
      );
    const sign = Math.sign(targets[1] - targets[0]);
    if (targets.some((v, i) => i > 0 && (v - targets[i - 1]) * sign <= 0))
      throw new Error("목표값을 오름차순 또는 내림차순으로 입력하세요.");
  }
  const temperatures = spec.tst_temperatures_kelvin;
  if (
    temperatures &&
    (temperatures.length === 0 ||
      temperatures.length > 12 ||
      new Set(temperatures).size !== temperatures.length ||
      temperatures.some((v) => !(v >= 1 && v <= 5000)))
  )
    throw new Error(
      "TST 온도는 1~5000 K 범위의 서로 다른 값 1~12개로 입력하세요.",
    );
  const fractions = spec.qe_starting_magnetizations;
  if (
    fractions &&
    (fractions.length !== spec.atoms.length ||
      !fractions.some((v) => v !== 0) ||
      fractions.some((v) => !Number.isFinite(v) || Math.abs(v) >= 1))
  )
    throw new Error(
      "원자마다 −1보다 크고 1보다 작은 초기 스핀 분율을 하나씩 입력하세요. 적어도 한 값은 0이 아니어야 합니다.",
    );
}

function NumberList({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
}) {
  const [field, setField] = useState({ source: value, text: value.join(", ") });
  if (field.source !== value)
    setField({ source: value, text: value.join(", ") });
  return (
    <label className="field">
      {label}
      <input
        aria-label={label}
        value={field.text}
        onChange={(event) => {
          const text = event.target.value;
          const parts = text.trim().split(/\s*,\s*|\s+/);
          const values = parts.every(
            (part) => part.length && Number.isFinite(Number(part)),
          )
            ? parts.map(Number)
            : [];
          setField({ source: values, text });
          onChange(values);
        }}
      />
    </label>
  );
}
type Update = (patch: Partial<Spec>) => void;

function RangeTargets({
  scan,
  onChange,
}: {
  scan: ScanInput;
  onChange: (targets: number[]) => void;
}) {
  const [range, setRange] = useState(() => {
    const start = scan.targets[0] ?? 0;
    const end = scan.targets.at(-1) ?? start;
    return [
      String(start),
      String(end),
      String(
        scan.targets.length > 1
          ? Number((scan.targets[1] - start).toFixed(8))
          : scan.coordinate === "distance"
            ? 0.1
            : 30,
      ),
    ];
  });
  function edit(index: number, input: string) {
    const next = range.map((value, i) => (i === index ? input : value));
    setRange(next);
    const [start, end, step] = next.map(Number);
    const count = (end - start) / step;
    const valid =
      next.every((s) => s.trim() !== "") &&
      next.map(Number).every(Number.isFinite) &&
      step !== 0 &&
      count >= 0 &&
      count <= 36 + 1e-8 &&
      Math.abs(count - Math.round(count)) < 1e-8;
    onChange(
      valid
        ? Array.from({ length: Math.round(count) + 1 }, (_, i) =>
            Number((start + i * step).toFixed(8)),
          )
        : [],
    );
  }
  return (
    <div className="field-row">
      {["시작값", "끝값", "간격"].map((label, i) => (
        <label className="field" key={label}>
          {label}
          <input
            type="number"
            step="any"
            aria-label={label}
            value={range[i]}
            onChange={(e) => edit(i, e.target.value)}
          />
        </label>
      ))}
    </div>
  );
}

function ScanSettings({
  scan,
  atoms,
  update,
}: {
  scan: ScanInput;
  atoms: Atom[];
  update: Update;
}) {
  const [rangeMode, setRangeMode] = useState(false);
  const patch = (p: Partial<ScanInput>) =>
    update({ pes_scan: { ...scan, ...p } });
  const unit = scan.coordinate === "distance" ? "Å" : "°";
  const current = scan.atom_indices.every((i) => !!atoms[i - 1])
    ? measureGeometry(scan.atom_indices.map((i) => atoms[i - 1].position))
    : null;
  return (
    <section className="method-settings" aria-label="구속 좌표 설정">
      <p className="settings-explanation">
        선택한 좌표를 고정하고 나머지 자유도를 최적화합니다. 목표가 하나면 구속
        최적화, 여러 개면 완화 PES 스캔입니다.
      </p>
      <label className="field">
        구속 좌표
        <select
          aria-label="구속 좌표"
          value={scan.coordinate}
          onChange={(e) => {
            setRangeMode(false);
            update({
              pes_scan: initialScan(e.target.value as ScanCoordinate, atoms),
            });
          }}
        >
          {(Object.keys(coordinateLabels) as ScanCoordinate[]).map((c) => (
            <option key={c} value={c} disabled={atoms.length < atomCounts[c]}>
              {coordinateLabels[c]}
            </option>
          ))}
        </select>
      </label>
      <div className="field-row">
        {scan.atom_indices.map((selected, index) => (
          <label className="field" key={index}>
            원자 {index + 1}
            <select
              aria-label={`구속 원자 ${index + 1}`}
              value={selected}
              onChange={(e) =>
                patch({
                  atom_indices: scan.atom_indices.map((v, i) =>
                    i === index ? Number(e.target.value) : v,
                  ),
                })
              }
            >
              {atoms.map((atom, i) => (
                <option key={i} value={i + 1}>
                  {i + 1} {atom.symbol}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="settings-explanation">
        현재 값{" "}
        {current == null ? "정의되지 않음" : current.toFixed(3) + " " + unit}.
        원자 번호는 위 좌표의 줄 순서입니다.
      </p>
      <label className="field">
        목표 입력 방식
        <select
          aria-label="목표 입력 방식"
          value={rangeMode ? "range" : "list"}
          onChange={(e) => {
            const range = e.target.value === "range";
            setRangeMode(range);
            if (range && scan.targets.length > 2) {
              const step =
                (scan.targets.at(-1)! - scan.targets[0]) /
                (scan.targets.length - 1);
              patch({
                targets: scan.targets.map((_, i) =>
                  Number((scan.targets[0] + i * step).toFixed(8)),
                ),
              });
            }
          }}
        >
          <option value="list">목표값 직접 입력</option>
          <option value="range">시작·끝·간격 지정</option>
        </select>
      </label>
      {rangeMode ? (
        <RangeTargets scan={scan} onChange={(targets) => patch({ targets })} />
      ) : (
        <NumberList
          label={`목표값 / ${unit}`}
          value={scan.targets}
          onChange={(targets) => patch({ targets })}
        />
      )}
      {scan.coordinate === "dihedral" && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setRangeMode(false);
            patch({
              targets: Array.from({ length: 13 }, (_, i) => -180 + 30 * i),
            });
          }}
        >
          한 바퀴 · −180°에서 180° (30° 간격)
        </button>
      )}
      <small>
        총 {scan.targets.length}점 · 최대 37점.{" "}
        {rangeMode
          ? "일정한 간격으로 끝값에 도달해야 합니다."
          : "여러 값은 쉼표로 나누세요."}
      </small>
    </section>
  );
}
function NumericInput({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value || ""}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function EntropyOptions({ spec, update }: { spec: Spec; update: Update }) {
  return (
    <>
      <label className="check-field">
        <input
          type="checkbox"
          checked={spec.qrrho_cutoff_cm1 != null}
          onChange={(e) =>
            update({ qrrho_cutoff_cm1: e.target.checked ? 100 : undefined })
          }
        />
        저주파 엔트로피 보정 · qRRHO
      </label>
      {spec.qrrho_cutoff_cm1 != null && (
        <NumericInput
          label="보정 기준 / cm⁻¹"
          value={spec.qrrho_cutoff_cm1}
          min={1}
          max={500}
          step={1}
          onChange={(qrrho_cutoff_cm1) => update({ qrrho_cutoff_cm1 })}
        />
      )}
    </>
  );
}
export default function ScienceSettings({
  spec,
  atoms,
  update,
}: {
  spec: Spec;
  atoms: Atom[];
  update: Update;
}) {
  if (spec.task === "emission")
    return <EmissionSettings spec={{ ...spec, atoms }} update={update} />;
  if (spec.task === "analysis")
    return <AnalysisSettings spec={{ ...spec, atoms }} update={update} />;
  if (spec.task === "pes_scan" && spec.pes_scan)
    return <ScanSettings scan={spec.pes_scan} atoms={atoms} update={update} />;
  if (spec.task === "irc")
    return (
      <section className="method-settings" aria-label="전이 상태 이론">
        <label className="check-field">
          <input
            type="checkbox"
            checked={spec.tst_temperatures_kelvin != null}
            onChange={(e) =>
              update({
                tst_temperatures_kelvin: e.target.checked ? [298.15] : null,
                tst_wigner: false,
                qrrho_cutoff_cm1: undefined,
              })
            }
          />
          TST 활성화 자유에너지와 속도 계산
        </label>
        {spec.tst_temperatures_kelvin && (
          <>
            <EntropyOptions spec={spec} update={update} />
            <label className="check-field">
              <input
                type="checkbox"
                checked={spec.tst_wigner ?? false}
                onChange={(e) => update({ tst_wigner: e.target.checked })}
              />
              Wigner 터널링 보정값 함께 계산
            </label>
            <NumberList
              label="TST 온도 / K"
              value={spec.tst_temperatures_kelvin}
              onChange={(v) => update({ tst_temperatures_kelvin: v })}
            />
            <NumericInput
              label="TST 표준 압력 / Pa"
              value={spec.pressure_pa ?? 101325}
              min={1}
              max={1e8}
              step={1}
              onChange={(pressure_pa) => update({ pressure_pa })}
            />
            <p className="settings-explanation">
              양쪽 끝의 극소점에서 전이 상태로 가는 단분자 반응 속도를
              계산합니다. 1~5000 K 범위에서 온도를 12개까지 지정할 수 있습니다.
            </p>
          </>
        )}
      </section>
    );
  if (spec.task === "frequencies")
    return (
      <section className="method-settings" aria-label="라만 설정">
        <EntropyOptions spec={spec} update={update} />
        <label className="check-field">
          <input
            type="checkbox"
            checked={!!spec.isotope_mass_numbers}
            onChange={(e) =>
              update({
                isotope_mass_numbers: e.target.checked
                  ? atoms.map(() => 0)
                  : undefined,
              })
            }
          />
          동위원소 질량 지정
        </label>
        {spec.isotope_mass_numbers && (
          <NumberList
            label="원자 순서대로 질량수 입력 · 평균 질량은 0"
            value={spec.isotope_mass_numbers}
            onChange={(isotope_mass_numbers) =>
              update({ isotope_mass_numbers })
            }
          />
        )}
        <label className="check-field">
          <input
            type="checkbox"
            disabled={!!spec.spin}
            checked={spec.raman_activities ?? false}
            onChange={(e) =>
              update({
                raman_activities: e.target.checked,
                raman_field_au: undefined,
                raman_step_bohr_sqrt_amu: undefined,
              })
            }
          />
          라만 활성도와 정적 분극률 계산
        </label>
        {spec.raman_activities && (
          <>
            <p className="settings-explanation">
              전기장을 가해 전자 분포의 응답을 구합니다. 진동 모드마다 변위
              구조에서 추가 SCF를 수행합니다.
            </p>
            <div className="field-row">
              <NumericInput
                label="전기장 / a.u."
                value={spec.raman_field_au ?? 0.001}
                min={0.0001}
                max={0.005}
                step={0.0001}
                onChange={(raman_field_au) => update({ raman_field_au })}
              />
              <NumericInput
                label="모드 변위 / bohr√u"
                value={spec.raman_step_bohr_sqrt_amu ?? 0.02}
                min={0.005}
                max={0.05}
                step={0.001}
                onChange={(raman_step_bohr_sqrt_amu) =>
                  update({ raman_step_bohr_sqrt_amu })
                }
              />
            </div>
          </>
        )}
      </section>
    );
  if (spec.task === "bands" && spec.crystal_engine !== "espresso")
    return (
      <section className="method-settings">
        <label className="check-field">
          <input
            type="checkbox"
            checked={!!spec.optical_dielectric}
            onChange={(e) => update({ optical_dielectric: e.target.checked })}
          />
          광학 유전함수 · 독립 입자 근사
        </label>
        {spec.optical_dielectric && (
          <p>
            각 k점에서 6개 이웃을 추가로 계산합니다. 전자 응답의 대각 성분만
            구하며 엑시톤과 국소장 효과는 제외합니다.
          </p>
        )}
      </section>
    );
  if (spec.crystal_engine !== "espresso") return null;
  if (spec.task === "phonons")
    return (
      <section className="method-settings">
        <NumericInput
          label="포논 변위 / Å"
          value={spec.phonon_displacement_angstrom ?? 0.01}
          min={0.001}
          max={0.05}
          step={0.001}
          onChange={(phonon_displacement_angstrom) =>
            update({ phonon_displacement_angstrom })
          }
        />
        <p className="settings-explanation">
          원자를 축별로 양쪽으로 이동시켜 힘 상수를 구합니다. 먼저 셀과 원자
          구조를 최적화하세요.
        </p>
        <PhononDispersionSettings spec={spec} update={update} />
      </section>
    );
  if (spec.task !== "single_point") return null;
  return (
    <section className="method-settings" aria-label="결정 자성 설정">
      <QeRelativisticSettings spec={{ ...spec, atoms }} update={update} />
      <label className="check-field">
        <input
          type="checkbox"
          disabled={spec.qe_relativistic?.kind === "soc"}
          checked={spec.qe_starting_magnetizations != null}
          onChange={(e) =>
            update({
              qe_starting_magnetizations: e.target.checked
                ? atoms.map(() => 0.5)
                : null,
              qe_smearing_ev: e.target.checked
                ? (spec.qe_smearing_ev ?? 0.1)
                : spec.qe_smearing_ev,
            })
          }
        />
        스핀 분극 계산 (nspin=2)
      </label>
      {spec.qe_starting_magnetizations && (
        <>
          <NumberList
            label="원자별 초기 스핀 분율"
            value={spec.qe_starting_magnetizations}
            onChange={(qe_starting_magnetizations) =>
              update({ qe_starting_magnetizations })
            }
          />
          <p className="settings-explanation">
            좌표 순서대로 −1보다 크고 1보다 작은 분율을 입력하세요. 부호가
            다르면 반대 정렬에서 시작합니다. 자기 상태에 따라 수렴 해가 달라질
            수 있습니다.
          </p>
        </>
      )}
    </section>
  );
}
