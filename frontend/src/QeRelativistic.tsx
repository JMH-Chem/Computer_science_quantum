import type { Spec } from "./types";

type Hubbard = {
  kind: "hubbard";
  element: string;
  u_ev: number;
  syntax: "legacy" | "modern";
};
export type QeRelativisticOptions = { kind: "soc" } | Hubbard;
export type QeRelativisticResult =
  | { kind: "soc"; spinor_bands: number; gamma_relative_fermi_ev?: number[] }
  | (Hubbard & { verified_u_ev: Record<string, number> });

export function QeRelativisticSettings({
  spec,
  update,
}: {
  spec: Spec;
  update: (patch: Partial<Spec>) => void;
}) {
  const data = spec.qe_relativistic;
  const metals = [...new Set(spec.atoms.map((a) => a.symbol))].filter((el) =>
    ["Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu"].includes(el),
  );
  return (
    <section className="method-settings" aria-label="평면파 전자구조 보정">
      <label className="field">
        평면파 전자구조 보정
        <select
          value={data?.kind ?? "off"}
          onChange={(event) => {
            const kind = event.target.value;
            if (kind === "soc")
              update({
                qe_relativistic: { kind },
                qe_starting_magnetizations: undefined,
              });
            else if (kind === "hubbard")
              update({
                qe_relativistic: {
                  kind,
                  element: metals[0],
                  u_ev: 0,
                  syntax: "modern",
                },
              });
            else update({ qe_relativistic: undefined });
          }}
        >
          <option value="off">적용 안 함</option>
          <option value="hubbard" disabled={!metals.length}>
            DFT+U · 3d 궤도
          </option>
          <option value="soc">스핀·궤도 결합 (SOC)</option>
        </select>
      </label>
      {data?.kind === "hubbard" ? (
        <>
          <div className="field-row">
            <label className="field">
              3d 원소
              <select
                value={data.element}
                onChange={(event) =>
                  update({
                    qe_relativistic: {
                      ...data,
                      element: event.target.value,
                      u_ev: 0,
                    },
                  })
                }
              >
                {!metals.includes(data.element) && (
                  <option value={data.element} disabled>
                    구조에서 원소 확인
                  </option>
                )}
                {metals.map((el) => (
                  <option key={el}>{el}</option>
                ))}
              </select>
            </label>
            <label className="field">
              유효 U / eV
              <input
                type="number"
                min={0.000001}
                max={30}
                step="any"
                required
                value={data.u_ev || ""}
                onChange={(event) =>
                  update({
                    qe_relativistic: {
                      ...data,
                      u_ev: Number(event.target.value),
                    },
                  })
                }
              />
            </label>
          </div>
          <label className="field">
            설치한 QE 버전
            <select
              value={data.syntax}
              onChange={(event) =>
                update({
                  qe_relativistic: {
                    ...data,
                    syntax:
                      event.target.value === "legacy" ? "legacy" : "modern",
                  },
                })
              }
            >
              <option value="modern">7.1 이상 · HUBBARD 카드</option>
              <option value="legacy">6.7~7.0 · SYSTEM</option>
            </select>
          </label>
          <p className="settings-explanation">
            이 원소의 모든 3d 궤도에 같은 U를 적용합니다. 원자 파동함수가 있는
            UPF가 필요합니다. 같은 화학 환경과 atomic 투영자에서 검증한 유효 U를
            입력하세요.
          </p>
        </>
      ) : data?.kind === "soc" ? (
        <p className="settings-explanation">
          비자성 비공선 스피너 계산입니다. 모든 원소에 완전 상대론적 PBE UPF 2와
          각운동량 j로 분리된 투영자가 필요합니다.
        </p>
      ) : (
        <p className="settings-explanation">
          DFT+U는 Ti부터 Cu까지의 3d 원소를 포함한 결정에서 선택할 수 있습니다.
          SOC는 공선 초기 자화와 함께 쓸 수 없습니다.
        </p>
      )}
    </section>
  );
}

export function QeRelativisticResults({
  result,
}: {
  result: QeRelativisticResult;
}) {
  return (
    <section data-testid="qe-relativistic-results" className="advanced-results">
      {result.kind === "soc" ? (
        <>
          <h3>스핀·궤도 결합 · PBE</h3>
          <p>
            QE 출력에서 비공선 스피너 계산과 스핀·궤도 결합을 확인했습니다.
            스피너 밴드는 {result.spinor_bands}개입니다. 밴드 분열을 검토하려면
            같은 결정과 가상퍼텐셜로 SOC를 끈 대조 계산의 고유값을 함께
            확인하세요.
          </p>
          {result.gamma_relative_fermi_ev && (
            <details>
              <summary>Γ점의 스피너 준위</summary>
              <p>
                페르미 에너지가 0 eV입니다. 인접 준위 차이에는 결정장의 영향도
                포함됩니다.
              </p>
              <div className="table-wrap">
                <table aria-label="Γ점의 스피너 준위">
                  <thead>
                    <tr>
                      <th>밴드</th>
                      <th>E − E_F / eV</th>
                      <th>앞 준위와 차이 / eV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.gamma_relative_fermi_ev.map((value, i, all) => (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        <td>{value.toFixed(6)}</td>
                        <td>{i ? (value - all[i - 1]).toFixed(6) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      ) : (
        <>
          <h3>DFT+U · {result.element} 3d</h3>
          <p>
            원자 파동함수 투영자(atomic)에 적용한 유효 U입니다. 원소와 투영자,
            U가 같은 조건에서 에너지를 비교하세요.
          </p>
          <div className="table-wrap">
            <table aria-label="Hubbard U 검증">
              <thead>
                <tr>
                  <th>QE 원자 종류</th>
                  <th>입력 / eV</th>
                  <th>출력 / eV</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(result.verified_u_ev).map(([label, u]) => (
                  <tr key={label}>
                    <th>{label}</th>
                    <td>{result.u_ev}</td>
                    <td>{u.toPrecision(7)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
