import { useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { api, apiErrorText } from "./api";
import type { Job } from "./types";

type Term = { job_id: string; coefficient: number; solution_job_id: string };
type State = {
  job_id: string;
  name: string;
  charge: number;
  composition: Record<string, number>;
  coefficient: number;
  gas_gibbs_hartree: number;
  ddcosmo_difference_kj_mol: number;
  standard_state_shift_kj_mol: number;
};
interface Balance {
  terms: State[];
  saddle?: State;
  inputs: {
    temperature_kelvin: number;
    pressure_pa: number;
    electrons_consumed: number;
  };
  solvent?: { solvent: string } | null;
  standard_shift_kj_mol: number;
  delta_g_kj_mol: number;
  gas_delta_h_kj_mol: number;
  equilibrium_constant?: number | null;
  log_equilibrium_constant?: number;
  absolute_reduction_potential_v?: number;
  reduction_potential_v?: number;
  eyring?: {
    order: number;
    rate: number | null;
    log_rate: number;
    unit: string;
    activation_gibbs_kj_mol: number;
  };
  warnings: string[];
}

function saveJSON(result: Balance) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
  );
  a.download = "reaction-balance.json";
  a.click();
  const url = a.href;
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formula(counts: Record<string, number>, charge: number) {
  const text = Object.entries(counts)
    .map(
      ([symbol, count]) =>
        (symbol.includes("-") ? "[" + symbol + "]" : symbol) +
        (count === 1 ? "" : String(count)),
    )
    .join("");
  return text + (charge ? ` (${charge > 0 ? "+" : ""}${charge})` : "");
}

function jobFormula(job: Job) {
  const counts: Record<string, number> = {};
  job.spec.atoms.forEach(({ symbol }, i) => {
    const mass = job.spec.isotope_mass_numbers?.[i];
    const key = mass ? `${symbol}-${mass}` : symbol;
    counts[key] = (counts[key] ?? 0) + 1;
  });
  return formula(counts, job.spec.charge);
}

function equation(result: Balance, sign: number) {
  const terms = result.terms
    .filter((term) => term.coefficient * sign > 0)
    .map((term) => {
      const count = Math.abs(term.coefficient);
      return (
        (count === 1 ? "" : count + " ") +
        formula(term.composition, term.charge)
      );
    });
  const electrons = -sign * result.inputs.electrons_consumed;
  if (electrons > 0)
    terms.push((electrons === 1 ? "" : electrons + " ") + "e⁻");
  return terms.join(" + ");
}

function JobChoice({
  label,
  choices,
  value,
  change,
  optional,
}: {
  label: string;
  choices: Job[];
  value: string;
  change: (value: string) => void;
  optional?: boolean;
}) {
  return (
    <label className="field">
      {label}
      <select
        required={!optional}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{optional ? "사용 안 함" : "작업 선택"}</option>
        {choices.map((job) => (
          <option key={job.id} value={job.id}>
            {jobFormula(job)} · {job.spec.name} ·{" "}
            {job.spec.method === "DFT" ? job.spec.functional : job.spec.method}/
            {typeof job.spec.basis === "string" ? job.spec.basis : "원소별"}
            {job.spec.solvent && ` · ${job.spec.solvent}`} ·{" "}
            {job.id.slice(0, 8)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Summary({ result }: { result: Balance }) {
  const ts = result.eyring;
  const states = result.saddle
    ? [...result.terms, result.saddle]
    : result.terms;
  return (
    <section
      aria-label="반응식 계산 결과"
      style={{ marginTop: 16 }}
      data-testid="reaction-balance-result"
    >
      <h3>
        {equation(result, -1)} → {equation(result, 1)}
      </h3>
      <p>
        {result.inputs.temperature_kelvin} K ·{" "}
        {result.solvent
          ? `${result.solvent.solvent} · 1 M`
          : `기체 · ${result.inputs.pressure_pa} Pa`}
      </p>
      <p>
        <strong>ΔG° {result.delta_g_kj_mol.toFixed(4)} kJ/mol</strong>
        {" · "}기체 ΔH° {result.gas_delta_h_kj_mol.toFixed(4)} kJ/mol
        {result.solvent &&
          ` · 표준 상태 변환 기여 ${result.standard_shift_kj_mol.toFixed(4)} kJ/mol`}
      </p>
      {result.log_equilibrium_constant != null && (
        <p>
          평형 상수 K{" "}
          {result.equilibrium_constant?.toExponential(5) ?? "표시 범위 초과"} ·
          ln K {result.log_equilibrium_constant.toFixed(4)}
        </p>
      )}
      {result.reduction_potential_v != null && (
        <p>
          환원 전위 {result.reduction_potential_v.toFixed(4)} V (지정 전극 기준)
          · 절대 환원 전위 {result.absolute_reduction_potential_v?.toFixed(4)} V
        </p>
      )}
      {ts && (
        <p>
          ΔG‡ {ts.activation_gibbs_kj_mol.toFixed(4)} kJ/mol · {ts.order}차
          Eyring k {ts.rate?.toExponential(5) ?? "표시 범위 초과"} {ts.unit} ·
          ln k {ts.log_rate.toFixed(4)}
        </p>
      )}
      <div className="table-wrap">
        <table aria-label="종별 자유 에너지">
          <thead>
            <tr>
              <th>계수</th>
              <th>작업</th>
              <th>기체 G / Eh</th>
              {result.solvent && (
                <>
                  <th>용액 − 기체 ΔE / kJ·mol⁻¹</th>
                  <th>1 M 변환 / kJ·mol⁻¹</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {states.map((state) => (
              <tr key={state.job_id}>
                <th>{state.coefficient || "TS"}</th>
                <td>
                  {formula(state.composition, state.charge)} · {state.name} ·{" "}
                  {state.job_id.slice(0, 8)}
                </td>
                <td>{state.gas_gibbs_hartree.toFixed(9)}</td>
                {result.solvent && (
                  <>
                    <td>{state.ddcosmo_difference_kj_mol.toFixed(4)}</td>
                    <td>{state.standard_state_shift_kj_mol.toFixed(4)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.warnings.map((warning) => (
        <p key={warning}>{warning}</p>
      ))}
      <button
        className="secondary-button"
        type="button"
        onClick={() => saveJSON(result)}
      >
        반응식·결과 JSON
      </button>
    </section>
  );
}

const initialTerm = (coefficient: number): Term => ({
  job_id: "",
  coefficient,
  solution_job_id: "",
});

export default function ReactionBalance({ jobs }: { jobs: Job[] }) {
  const [terms, setTerms] = useState([initialTerm(-1), initialTerm(1)]);
  const [solution, setSolution] = useState(false);
  const [redox, setRedox] = useState(false);
  const [saddle, setSaddle] = useState(initialTerm(0));
  const [result, setResult] = useState<Balance | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const eligible = jobs.filter(
    (job) =>
      job.status === "succeeded" &&
      job.spec.domain === "molecule" &&
      job.result?.converged,
  );
  const minima = eligible.filter(
    (job) =>
      job.spec.task === "frequencies" &&
      job.result?.vibrations?.thermochemistry,
  );
  const saddles = eligible.filter(
    (job) => job.spec.task === "transition_state" || job.spec.task === "irc",
  );
  const solutions = eligible.filter(
    (job) =>
      job.spec.task === "single_point" &&
      job.spec.solvent &&
      !job.spec.dispersion,
  );

  function reset() {
    setResult(null);
    setError("");
  }
  function change(index: number, patch: Partial<Term>) {
    setTerms(terms.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }
  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    reset();
    setBusy(true);
    const fields = new FormData(event.currentTarget);
    const state = (t: Term) => ({
      job_id: t.job_id,
      solution_job_id: solution ? t.solution_job_id : null,
    });
    const body = {
      terms: terms.map((t) => ({ ...state(t), coefficient: t.coefficient })),
      saddle: !redox && saddle.job_id ? state(saddle) : null,
      temperature_kelvin: Number(fields.get("temperature")),
      pressure_pa: Number(fields.get("pressure")),
      qrrho_cutoff_cm1: fields.get("cutoff")
        ? Number(fields.get("cutoff"))
        : null,
      electrons_consumed: redox ? Number(fields.get("electrons")) : 0,
      absolute_reference_v: redox ? Number(fields.get("reference")) : null,
    };
    try {
      setResult(
        await api<Balance>("/reaction-balance", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
    } catch (problem) {
      setError(apiErrorText(problem));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="advanced-results" aria-label="반응 열화학">
      <details className="advanced" style={{ minWidth: 0 }}>
        <summary>
          반응식으로 ΔG·평형 상수·속도·환원 전위 계산 <ChevronDown size={14} />
        </summary>
        <p>
          반응물과 생성물의 기체상 조화 진동 작업을 고르세요. 최적화한 구조의
          모든 진동수가 양수이고 열화학 값이 있어야 합니다. 같은 방법과 원소별
          기저를 사용하세요.
        </p>
        {minima.length < 2 ? (
          <p>
            현재 사용 가능한 진동 작업은 {minima.length}개입니다. 두 개 이상
            준비하세요.
          </p>
        ) : (
          <form onSubmit={calculate} onChange={reset}>
            <fieldset
              disabled={busy}
              style={{ minWidth: 0, border: 0, margin: 0, padding: 0 }}
            >
              <p>
                계수는 반응물에 음수, 생성물에 양수를 입력합니다. 예를 들어 2A →
                B의 계수는 −2와 +1입니다.
              </p>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={solution}
                  onChange={(e) => setSolution(e.target.checked)}
                />
                용액 1 M 표준 상태로 변환
              </label>
              {solution && (
                <p>
                  종마다 기체상 정지점과 좌표가 같은 ddCOSMO 단일점을
                  준비하세요. 한 가지 용매를 쓰고 분산 보정은 끄세요.
                </p>
              )}
              {terms.map((term, i) => (
                <div key={i}>
                  <div className="field-row">
                    <JobChoice
                      label={`종 ${i + 1} · 진동 작업`}
                      choices={minima}
                      value={term.job_id}
                      change={(job_id) =>
                        change(i, { job_id, solution_job_id: "" })
                      }
                    />
                    <label className="field" style={{ flex: "0 1 5rem" }}>
                      계수 {i + 1}
                      <input
                        type="number"
                        required
                        step={1}
                        min={-12}
                        max={12}
                        value={
                          Number.isFinite(term.coefficient)
                            ? term.coefficient
                            : ""
                        }
                        onChange={(e) =>
                          change(i, { coefficient: e.target.valueAsNumber })
                        }
                      />
                    </label>
                    {terms.length > 2 && (
                      <button
                        className="text-button"
                        type="button"
                        aria-label={`종 ${i + 1} 삭제`}
                        onClick={() => {
                          reset();
                          setTerms(terms.filter((_, j) => j !== i));
                        }}
                      >
                        삭제
                      </button>
                    )}
                  </div>
                  {solution && (
                    <JobChoice
                      label={`종 ${i + 1} · 용액 단일점`}
                      choices={solutions}
                      value={term.solution_job_id}
                      change={(solution_job_id) =>
                        change(i, { solution_job_id })
                      }
                    />
                  )}
                </div>
              ))}
              <button
                className="secondary-button"
                type="button"
                disabled={terms.length >= 12}
                onClick={() => {
                  reset();
                  setTerms([...terms, initialTerm(1)]);
                }}
              >
                종 추가
              </button>
              <p>
                저장한 진동수로 모든 종의 열 보정을 같은 온도와 압력에서 다시
                평가합니다.
              </p>
              <div className="field-row">
                <label className="field">
                  온도 / K
                  <input
                    name="temperature"
                    type="number"
                    min={1}
                    max={5000}
                    required
                    step="any"
                    defaultValue="298.15"
                  />
                </label>
                <label className="field">
                  기체 압력 / Pa
                  <input
                    name="pressure"
                    type="number"
                    min={1}
                    max={1e8}
                    required
                    step="any"
                    defaultValue="101325"
                  />
                </label>
              </div>
              <label className="field">
                qRRHO 전환 진동수 / cm⁻¹
                <input
                  name="cutoff"
                  type="number"
                  min={1}
                  max={500}
                  step="any"
                  placeholder="비워 두면 RRHO"
                />
              </label>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={redox}
                  onChange={(e) => setRedox(e.target.checked)}
                />
                산화·환원 반쪽 반응
              </label>
              {redox ? (
                <>
                  <p>
                    전자 1개를 받는 환원은 +1, 내놓는 산화는 −1입니다. 기준
                    전극의 절대 전위를 입력하면 환원 방향 전위를 구합니다.
                  </p>
                  <div className="field-row">
                    <label className="field">
                      이동 전자 수
                      <input
                        name="electrons"
                        type="number"
                        min={-24}
                        max={24}
                        required
                        step={1}
                        defaultValue="1"
                      />
                    </label>
                    <label className="field">
                      기준 전극 절대 전위 / V
                      <input
                        name="reference"
                        type="number"
                        min={-100}
                        max={100}
                        required
                        step="any"
                      />
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <JobChoice
                    label="속도 계산용 전이상태 또는 IRC"
                    choices={saddles}
                    value={saddle.job_id}
                    change={(job_id) =>
                      setSaddle({ ...initialTerm(0), job_id })
                    }
                    optional
                  />
                  {saddle.job_id && solution && (
                    <JobChoice
                      label="전이상태 용액 단일점"
                      choices={solutions}
                      value={saddle.solution_job_id}
                      change={(solution_job_id) =>
                        setSaddle({ ...saddle, solution_job_id })
                      }
                    />
                  )}
                </>
              )}
              <button className="secondary-button" type="submit">
                {busy ? "검산 중" : "반응식 검산 및 계산"}
              </button>
            </fieldset>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {result && <Summary result={result} />}
      </details>
    </section>
  );
}
