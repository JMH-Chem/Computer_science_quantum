import type { Catalog, Spec } from "./types";

const solvents = [
  ["water", "물"],
  ["methanol", "메탄올"],
  ["acetonitrile", "아세토니트릴"],
  ["toluene", "톨루엔"],
] as const;

type UpdateSpec = (patch: Partial<Spec>) => void;

function NumberSetting({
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
  onChange: (value: number) => void;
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
        value={value}
        onChange={(event) => {
          if (Number.isFinite(event.target.valueAsNumber))
            onChange(event.target.valueAsNumber);
        }}
      />
    </label>
  );
}

function EspressoSettings({
  spec,
  update,
  available,
}: {
  spec: Spec;
  update: UpdateSpec;
  available?: boolean;
}) {
  const wavefunctionCutoff = spec.qe_ecutwfc_ry ?? 40;
  const densityCutoff = spec.qe_ecutrho_ry ?? 320;
  return (
    <section className="method-settings" aria-label="Quantum ESPRESSO 설정">
      {available === false && (
        <p className="settings-explanation">
          Quantum ESPRESSO를 실행하려면 서버에{" "}
          <code>QUANTUM_LAB_QE_EXECUTABLE</code>과{" "}
          <code>QUANTUM_LAB_QE_PSEUDO_DIR</code>를 설정하세요. 지정 폴더에 각
          원소의 <code>원소.UPF</code> 파일이 필요합니다.
        </p>
      )}
      <div className="field-row">
        <NumberSetting
          label="파동함수 컷오프 / Ry"
          value={wavefunctionCutoff}
          min={10}
          max={200}
          step={1}
          onChange={(qe_ecutwfc_ry) => update({ qe_ecutwfc_ry })}
        />
        <NumberSetting
          label="밀도 컷오프 / Ry"
          value={densityCutoff}
          min={Math.max(40, 4 * wavefunctionCutoff)}
          max={1600}
          step={1}
          onChange={(qe_ecutrho_ry) => update({ qe_ecutrho_ry })}
        />
      </div>
      <p className="settings-explanation">
        밀도 컷오프는 파동함수 컷오프의 네 배 이상으로 설정하세요. 사용할 UPF
        파일의 권장값도 확인하세요.
      </p>
      <label className="field">
        전자 점유 방식
        <select
          aria-label="전자 점유 방식"
          value={spec.qe_smearing_ev == null ? "fixed" : "gaussian"}
          onChange={(event) =>
            update({
              qe_smearing_ev: event.target.value === "fixed" ? null : 0.1,
              ...(event.target.value === "fixed"
                ? { qe_starting_magnetizations: null }
                : {}),
            })
          }
        >
          <option value="fixed">고정 점유</option>
          <option value="gaussian">Gaussian 스미어링</option>
        </select>
      </label>
      {spec.qe_smearing_ev != null && (
        <NumberSetting
          label="스미어링 폭 / eV"
          value={spec.qe_smearing_ev}
          min={0.01}
          max={1}
          step={0.01}
          onChange={(qe_smearing_ev) => update({ qe_smearing_ev })}
        />
      )}
      {spec.task === "molecular_dynamics" && (
        <>
          <div className="field-row">
            <NumberSetting
              label="동역학 단계 수"
              value={spec.qe_md_steps ?? 10}
              min={1}
              max={50}
              step={1}
              onChange={(qe_md_steps) => update({ qe_md_steps })}
            />
            <NumberSetting
              label="시간 간격 / fs"
              value={spec.qe_md_timestep_fs ?? 0.5}
              min={0.1}
              max={2}
              step={0.1}
              onChange={(qe_md_timestep_fs) => update({ qe_md_timestep_fs })}
            />
          </div>
          <p className="settings-explanation">
            고정 셀에서 초기 속도를 0으로 두고 NVE 궤적을 계산합니다.
          </p>
        </>
      )}
    </section>
  );
}

export default function ResearchSettings({
  spec,
  update,
  catalog,
}: {
  spec: Spec;
  update: UpdateSpec;
  catalog?: Catalog;
}) {
  if (spec.domain === "crystal")
    return spec.crystal_engine === "espresso" ? (
      <EspressoSettings
        spec={spec}
        update={update}
        available={catalog?.research?.espresso?.available}
      />
    ) : null;

  const reaction = spec.task === "transition_state" || spec.task === "irc";
  const correctionTask = ["single_point", "optimize"].includes(spec.task);
  const allowedDft =
    spec.method === "DFT" &&
    ["PBE", "PBE0", "B3LYP"].includes(spec.functional.toUpperCase());
  const solventSupported =
    correctionTask &&
    spec.restricted &&
    spec.spin === 0 &&
    spec.ecp == null &&
    (spec.method === "HF" || allowedDft);
  const dispersionSupported = solventSupported && allowedDft;

  return (
    <>
      {reaction && (
        <p className="settings-explanation" data-testid="reaction-start-hint">
          {spec.task === "transition_state"
            ? "예상 전이 상태에 가까운 구조를 입력하세요. 최적화한 구조의 진동수로 일차 안장점을 확인합니다."
            : "검증된 전이 상태 구조를 입력하세요. 같은 방법과 기저에서 IRC의 순방향과 역방향을 추적합니다."}
        </p>
      )}
      {(correctionTask || spec.solvent || spec.dispersion) && (
        <section className="method-settings" aria-label="용매와 분산 설정">
          <div className="field-row">
            <label className="field">
              암시적 용매
              <select
                aria-label="암시적 용매"
                value={spec.solvent ?? ""}
                disabled={!solventSupported && !spec.solvent}
                onChange={(event) =>
                  update({
                    solvent: (event.target.value || null) as Spec["solvent"],
                  })
                }
              >
                <option value="">기체상</option>
                {solvents.map(([value, label]) => (
                  <option
                    key={value}
                    value={value}
                    disabled={!solventSupported}
                  >
                    {label} · ddCOSMO
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              분산 보정
              <select
                aria-label="분산 보정"
                value={spec.dispersion ?? ""}
                disabled={!dispersionSupported && !spec.dispersion}
                onChange={(event) =>
                  update({ dispersion: event.target.value ? "d3bj" : null })
                }
              >
                <option value="">보정 없음</option>
                <option value="d3bj" disabled={!dispersionSupported}>
                  D3(BJ)
                </option>
              </select>
            </label>
          </div>
          {(spec.solvent && !solventSupported) ||
          (spec.dispersion && !dispersionSupported) ? (
            <p className="settings-explanation">
              현재 조건에 맞지 않는 용매 또는 분산 보정을 해제하세요.
            </p>
          ) : (
            <p className="settings-explanation">
              ECP 없는 닫힌껍질 단일점과 구조 최적화에 적용합니다. ddCOSMO는
              HF와 지원 DFT, D3(BJ)는 PBE·PBE0·B3LYP에 적용합니다.
            </p>
          )}
        </section>
      )}
    </>
  );
}
