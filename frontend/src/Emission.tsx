import Chart, { plotColors } from "./Chart";
import { Wavepacket, type WavepacketResult } from "./Wavepacket";
import type { Spec } from "./types";

export interface EmissionOptions {
  state: number;
  vibronic: boolean;
  internal_conversion_width_ev?: number | null;
  nonradiative_rate_s?: number | null;
  wavepacket?: boolean;
}
export function initialEmission(): EmissionOptions {
  return { state: 1, vibronic: true };
}
interface Transition {
  step: number;
  state: number;
  overlap: number | null;
  energy_ev: number;
  wavelength_nm: number;
  oscillator_strength: number;
  ground_energy_hartree: number;
  excited_energy_hartree: number;
  gradient_max: number;
}

interface Vibronic {
  lines: {
    weight: number;
    absorption_ev: number;
    emission_ev: number | null;
  }[];
  retained_weight: number;
  wavenumbers_cm1: number[];
  huang_rhys: number[];
  reorganization_ev: number;
}

export interface EmissionResult {
  excited_steps: Transition[];
  adiabatic_electronic_ev: number;
  stokes_shift_ev: number;
  stokes_shift_cm1: number;
  numerical_gradient_max: number;
  radiative: { rate_per_second: number; lifetime_ns: number } | null;
  vibronic: Vibronic | null;
  internal_conversion?: {
    assumed_width_ev: number;
    rate_per_second: number;
    sensitivity: {
      width_ev: number;
      rate_per_second: number;
      quantum_yield?: number;
    }[];
  } | null;
  kinetics: {
    estimated_internal_conversion_per_second?: number;
    supplied_nonradiative_rate_per_second?: number;
    lifetime_ns: number;
    quantum_yield: number;
  } | null;
  wavepacket: WavepacketResult | null;
}

export function EmissionSettings({
  spec,
  update,
}: {
  spec: Spec;
  update: (patch: Partial<Spec>) => void;
}) {
  const options = spec.emission ?? initialEmission();
  const estimate = options.internal_conversion_width_ev != null;
  const isPacket =
    options.state === 1 &&
    spec.method === "HF" &&
    spec.basis.toString().toLowerCase() === "sto-3g" &&
    spec.charge === 0 &&
    spec.atoms
      .map((atom) => atom.symbol)
      .sort()
      .join(",") === "H,Li";
  return (
    <section className="method-settings" aria-label="흡수와 방출 설정">
      <label className="field">
        흡수 직후의 상태 번호
        <input
          type="number"
          min={1}
          max={20}
          step={1}
          value={options.state}
          onChange={(e) =>
            update({
              emission: {
                ...options,
                state: Number(e.target.value),
                ...(Number(e.target.value) !== 1
                  ? { internal_conversion_width_ev: null, wavepacket: false }
                  : {}),
              },
            })
          }
        />
      </label>
      <p className="settings-explanation">
        1은 첫 번째 단일항 들뜬상태 S₁입니다. 바닥상태를 먼저 최적화하고
        전이밀도 겹침으로 선택한 상태를 추적해 구조를 이완합니다. 두 구조에서
        흡수와 방출에 해당하는 빛의 에너지를 구합니다.
      </p>
      <label className="check-field">
        <input
          type="checkbox"
          checked={options.vibronic}
          onChange={(e) =>
            update({
              emission: {
                ...options,
                vibronic: e.target.checked,
                ...(!e.target.checked
                  ? { internal_conversion_width_ev: null }
                  : {}),
              },
            })
          }
        />
        진동에 따른 흡수·방출선 추정
      </label>
      <label className="check-field">
        <input
          type="checkbox"
          checked={estimate}
          disabled={!options.vibronic || options.state !== 1}
          onChange={(e) =>
            update({
              emission: {
                ...options,
                internal_conversion_width_ev: e.target.checked ? 0.08 : null,
                nonradiative_rate_s: null,
              },
            })
          }
        />
        S₁ 내부전환 속도와 형광 수율 추정
      </label>
      {estimate ? (
        <>
          <label className="field">
            가정한 가우스 표준편차 / eV
            <input
              type="number"
              min={0.02}
              max={0.3}
              step="any"
              value={options.internal_conversion_width_ev ?? ""}
              onChange={(e) =>
                update({
                  emission: {
                    ...options,
                    internal_conversion_width_ev: e.target.valueAsNumber,
                  },
                })
              }
            />
          </label>
          <p className="settings-explanation">
            0 K에서 복사와 S₁→S₀ 내부전환만 고려합니다. 선폭을 절반과 두 배로
            바꾼 결과도 비교합니다. 계간 전이와 용매·충돌 소광은 제외합니다.
          </p>
        </>
      ) : (
        <>
          <label className="field">
            비복사 속도 / s⁻¹ (선택)
            <input
              type="number"
              min={0}
              max={1e18}
              step="any"
              placeholder="값을 아는 경우에만 입력"
              value={options.nonradiative_rate_s ?? ""}
              onChange={(e) =>
                update({
                  emission: {
                    ...options,
                    nonradiative_rate_s:
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value),
                  },
                })
              }
            />
          </label>
          <p className="settings-explanation">
            직접 입력한 속도와 계산한 복사 속도로 단일 지수 감쇠 모형의 수명과
            형광 양자수율을 구합니다.
          </p>
        </>
      )}
      <label className="check-field">
        <input
          type="checkbox"
          checked={!!options.wavepacket}
          disabled={!options.wavepacket && !isPacket}
          onChange={(e) =>
            update({ emission: { ...options, wavepacket: e.target.checked } })
          }
        />
        LiH의 두 상태 핵 파동묶음 계산
      </label>
      <p className="settings-explanation">
        중성 LiH, HF/STO-3G, 상태 번호 1에서 선택하세요. 별도 FCI 계산으로 결합
        길이 분포와 두 상태 확률을 30 fs 동안 추적합니다.
      </p>
      <p className="settings-explanation">
        기체상 2~10원자와 점유·가상 궤도 쌍 384개 이하의 닫힌껍질 분자용입니다.
        HF 또는 DFT(PBE, PBE0, B3LYP, 격자 2 이상)를 사용하세요. ECP·용매·분산
        보정은 지원하지 않습니다. 각 상태의 최적화와 수치 미분에 여러 차례
        계산이 필요합니다.
      </p>
    </section>
  );
}

function VibronicLines({ spectrum }: { spectrum: Vibronic }) {
  const emitted = spectrum.lines.filter((line) => line.emission_ev != null);
  return (
    <section>
      <h3>진동에 따른 전이선</h3>
      <p>
        위쪽은 흡수, 아래쪽은 방출입니다. 막대 길이는 각 진동 전이의
        Franck–Condon 인자로 실제 빛의 세기와는 차이가 있습니다.
      </p>
      <Chart
        xTitle="빛의 에너지 / eV"
        yTitle="방출 ← 진동 전이 가중치 → 흡수"
        layout={{
          barmode: "relative",
          showlegend: true,
          legend: { orientation: "h", y: 1.14 },
        }}
        data={[
          {
            type: "bar",
            name: "흡수",
            x: spectrum.lines.map((p) => p.absorption_ev),
            y: spectrum.lines.map((p) => p.weight),
            marker: { color: plotColors.primary },
            hovertemplate: "흡수 %{x:.4f} eV · %{y:.5f}<extra></extra>",
          },
          {
            type: "bar",
            name: "방출",
            x: emitted.map((p) => p.emission_ev),
            y: emitted.map((p) => -p.weight),
            customdata: emitted.map((p) => p.weight),
            marker: { color: plotColors.secondary },
            hovertemplate:
              "방출 %{x:.4f} eV · %{customdata:.5f}<extra></extra>",
          },
        ]}
      />
      <p>
        0 K에서 두 상태가 동일한 조화 진동 모드를 갖는다고 가정합니다. 가장 큰
        가중치부터 최대 100개 조합을 보존합니다. 보존한 가중치의 합은{" "}
        {(100 * spectrum.retained_weight).toFixed(2)}%입니다. 방출 에너지가 0
        이하인 선은 생략합니다.
      </p>
      <details>
        <summary>진동 모드별 Huang–Rhys 인자</summary>
        <p>
          이 값이 클수록 해당 진동 모드 방향의 구조 변화가 진동 전이에 크게
          기여합니다. 조화 근사 재배열 에너지는{" "}
          {spectrum.reorganization_ev.toFixed(4)} eV입니다.
        </p>
        <div className="table-wrap">
          <table aria-label="진동 모드별 구조 변화">
            <thead>
              <tr>
                <th>모드</th>
                <th>파수 / cm⁻¹</th>
                <th>Huang–Rhys 인자</th>
              </tr>
            </thead>
            <tbody>
              {spectrum.wavenumbers_cm1.map((frequency, i) => (
                <tr key={i}>
                  <th>{i + 1}</th>
                  <td>{frequency.toFixed(2)}</td>
                  <td>{spectrum.huang_rhys[i].toFixed(5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export function EmissionResults({
  result,
  jobId,
}: {
  result: EmissionResult;
  jobId?: string;
}) {
  const { excited_steps: steps, radiative, vibronic } = result;
  const first = steps[0],
    last = steps[steps.length - 1];
  return (
    <section className="advanced-results" data-testid="emission-results">
      <div className="section-header">
        <h2>흡수와 방출 · 단일항 TDA</h2>
        {jobId && (
          <a
            className="text-button"
            href={`/api/jobs/${jobId}/artifacts/emission.json`}
            download
          >
            구조와 전이 JSON
          </a>
        )}
      </div>
      <p>
        바닥상태 구조에서 빛을 흡수한 뒤 들뜬상태 구조로 이완하면 방출하는 빛의
        에너지가 달라집니다. 아래는 두 구조에서 원자 위치를 고정해 구한
        값입니다.
      </p>
      <div className="table-wrap">
        <table aria-label="수직 흡수와 방출">
          <thead>
            <tr>
              <th>전이</th>
              <th>에너지 / eV</th>
              <th>파장 / nm</th>
              <th>진동자 세기 f</th>
            </tr>
          </thead>
          <tbody>
            {[first, last].map((p, i) => (
              <tr key={i}>
                <th>
                  {i === 0 ? (
                    <>
                      흡수 S₀ → S<sub>{p.state}</sub>
                    </>
                  ) : (
                    <>
                      방출 S<sub>{p.state}</sub> → S₀
                    </>
                  )}
                </th>
                <td>{p.energy_ev.toFixed(4)}</td>
                <td>{p.wavelength_nm.toFixed(2)}</td>
                <td>{p.oscillator_strength.toPrecision(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <strong>Stokes 이동 {result.stokes_shift_ev.toFixed(4)} eV</strong> (
        {result.stokes_shift_cm1.toFixed(1)} cm⁻¹) · 두 최적화 구조 간 단열 전자
        에너지 차이 {result.adiabatic_electronic_ev.toFixed(4)} eV
      </p>
      {radiative ? (
        <p>
          진공에서 이 전이만 고려한 복사 수명은{" "}
          <strong>{radiative.lifetime_ns.toPrecision(5)} ns</strong>입니다. 자발
          방출률은 {radiative.rate_per_second.toExponential(4)} s⁻¹입니다. 복사
          수명에는 비복사 경로와 다른 전이의 기여가 빠져 있습니다.
        </p>
      ) : (
        <p>방출 구조의 전이 세기가 너무 작아 복사 수명을 추정할 수 없습니다.</p>
      )}
      {result.kinetics && (
        <p>
          {result.internal_conversion
            ? "0 K 모형으로 추정한 내부전환 속도"
            : "입력한 비복사 속도"}{" "}
          {(
            result.kinetics.supplied_nonradiative_rate_per_second ??
            result.kinetics.estimated_internal_conversion_per_second
          )?.toExponential(4)}{" "}
          s⁻¹와 계산한 복사 속도를 합한 단일 지수 감쇠 모형에서 수명은{" "}
          <strong>{result.kinetics.lifetime_ns.toPrecision(5)} ns</strong>, 형광
          양자수율은 <strong>{yieldText(result.kinetics.quantum_yield)}</strong>
          입니다.
        </p>
      )}
      {result.internal_conversion && (
        <>
          <h3>내부전환 속도의 선폭 의존성</h3>
          <p>
            가정한 표준편차 {result.internal_conversion.assumed_width_ev} eV · 0
            K 조화 모형입니다. 계간 전이, 용매와 충돌에 의한 소광이 빠져 있어
            실제 시료와 다를 수 있습니다.
          </p>
          <div className="table-wrap">
            <table aria-label="선폭별 내부전환 추정">
              <thead>
                <tr>
                  <th>표준편차 / eV</th>
                  <th>내부전환 / s⁻¹</th>
                  <th>형광 양자수율</th>
                </tr>
              </thead>
              <tbody>
                {result.internal_conversion.sensitivity.map((row) => (
                  <tr key={row.width_ev}>
                    <td>{row.width_ev.toPrecision(4)}</td>
                    <td>{row.rate_per_second.toExponential(4)}</td>
                    <td>
                      {row.quantum_yield == null
                        ? "판정 보류"
                        : yieldText(row.quantum_yield)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {vibronic && <VibronicLines spectrum={vibronic} />}
      {result.wavepacket && <Wavepacket packet={result.wavepacket} />}
      <details>
        <summary>들뜬상태 추적 기록 · {steps.length}개 구조</summary>
        <p>
          겹침이 1에 가까울수록 앞 구조와 전이밀도가 비슷합니다. 단계는 구조
          최적화 순서입니다. 마지막 구조에서 에너지 수치 미분으로 확인한 원자별
          최대 기울기는 {result.numerical_gradient_max.toExponential(3)}{" "}
          Eh/bohr입니다.
        </p>
        <div className="table-wrap">
          <table aria-label="전이밀도 상태 추적">
            <thead>
              <tr>
                <th>단계</th>
                <th>상태</th>
                <th>겹침</th>
                <th>바닥 / Eh</th>
                <th>들뜸 / Eh</th>
                <th>기울기 / Eh·bohr⁻¹</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((p) => (
                <tr key={p.step}>
                  <th>{p.step}</th>
                  <td>
                    S<sub>{p.state}</sub>
                  </td>
                  <td>{p.overlap?.toFixed(5) ?? "시작"}</td>
                  <td>{p.ground_energy_hartree.toFixed(8)}</td>
                  <td>{p.excited_energy_hartree.toFixed(8)}</td>
                  <td>{p.gradient_max.toExponential(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function yieldText(y: number) {
  return y > 0.99999 ? ">99.999%" : (y * 100).toPrecision(5) + "%";
}
