import { useState, type FormEvent } from "react";
import { api, apiErrorText } from "./api";
import { finalEnergy } from "./jobComparison";
import type { Job } from "./types";
import "./materialBalance.css";

// Same Hartree to eV conversion as ase.units.Hartree in the balance service.
const ASE_HARTREE_EV = 27.211386024367243;

const kinds = {
  surface: [
    "표면 에너지",
    "슬랩",
    "벌크",
    "같은 조성비의 벌크와 진공을 둔 슬랩을 선택하세요. 첫 두 격자 벡터가 만드는 양면의 평균을 구합니다.",
  ],
  defect: [
    "중성 결함 형성 에너지",
    "결함 셀",
    "무결함 셀",
    "격자와 k점이 같은 두 셀을 선택하세요. 추가된 원자는 양수, 빠진 원자는 음수로 셉니다.",
  ],
  adsorption: [
    "흡착 에너지",
    "흡착된 슬랩",
    "청정 슬랩",
    "두 슬랩은 같은 격자와 k점이 필요합니다. 흡착종 한 개만 담은 독립 주기 상자의 계산을 함께 선택하세요.",
  ],
};
type Kind = keyof typeof kinds;
type Balance = {
  kind: Kind;
  formula: string;
  surface_energy_j_m2?: number;
  surface_area_angstrom2?: number;
  bulk_cell_factor?: number;
  formation_energy_ev?: number;
  reservoir_energy_ev?: number;
  adsorption_energy_ev?: number;
  adsorbate_count?: number;
  warnings: string[];
};

function counts(job?: Job) {
  const totals: Record<string, number> = {};
  for (const atom of job?.spec.atoms ?? [])
    totals[atom.symbol] = (totals[atom.symbol] ?? 0) + 1;
  return totals;
}

function jobLabel(job: Job) {
  const formula = Object.entries(counts(job))
    .map(([element, n]) => element + (n === 1 ? "" : n))
    .join("");
  const method = job.spec.crystal_engine === "espresso" ? "QE" : "PySCF";
  return [job.spec.name, formula, method, job.id.slice(0, 8)].join(" · ");
}

function Summary({ answer }: { answer: Balance }) {
  return (
    <div className="material-balance-answer" role="status">
      {answer.kind === "surface" ? (
        <>
          <strong>{answer.surface_energy_j_m2?.toFixed(6)} J/m²</strong>
          <span>
            한 면의 넓이 {answer.surface_area_angstrom2?.toFixed(4)} Å² · 벌크
            기준{" "}
            {answer.bulk_cell_factor?.toLocaleString("ko-KR", {
              maximumFractionDigits: 6,
            })}
            셀
          </span>
        </>
      ) : answer.kind === "defect" ? (
        <>
          <strong>{answer.formation_energy_ev?.toFixed(6)} eV/셀</strong>
          <span>
            원자 교환 항 Σ ΔNᵢ μᵢ = {answer.reservoir_energy_ev?.toFixed(6)} eV
          </span>
        </>
      ) : (
        <>
          <strong>{answer.adsorption_energy_ev?.toFixed(6)} eV/흡착종</strong>
          <span>기준 흡착종 {answer.adsorbate_count}개</span>
        </>
      )}
      <code>{answer.formula}</code>
      {answer.warnings.map((note) => (
        <p key={note}>{note}</p>
      ))}
      <a
        className="secondary-button"
        download={`material-${answer.kind}.json`}
        href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(answer, null, 2))}`}
      >
        작업·계산식·결과 JSON 저장
      </a>
    </div>
  );
}

export default function MaterialBalance({ jobs }: { jobs: Job[] }) {
  const available = jobs.filter(
    (job) =>
      job.spec.domain === "crystal" &&
      job.spec.task === "single_point" &&
      !job.spec.qe_relativistic &&
      job.result?.scf_converged &&
      finalEnergy(job) !== null,
  );
  const [kind, setKind] = useState<Kind>("surface");
  const [ids, setIds] = useState(["", "", ""]);
  const [potentials, setPotentials] = useState<Record<string, string>>({});
  const [answer, setAnswer] = useState<Balance | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, reference] = ids.map((id) =>
    available.find((j) => j.id === id),
  );
  const a = counts(target),
    b = counts(reference);
  const changes =
    kind === "defect" && target && reference
      ? [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
          (s) => (a[s] ?? 0) !== (b[s] ?? 0),
        )
      : [];
  const labels = kinds[kind].slice(1, 3);
  if (kind === "adsorption") labels.push("독립 흡착종");
  function reset() {
    setError("");
    setAnswer(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    reset();
    setBusy(true);
    try {
      const response = await api<Balance>("/material-balance", {
        method: "POST",
        body: JSON.stringify({
          kind,
          target_job_id: ids[0],
          reference_job_id: ids[1],
          adsorbate_job_id: kind === "adsorption" ? ids[2] : undefined,
          chemical_potentials_ev: Object.fromEntries(
            changes.map((s) => [s, Number(potentials[s])]),
          ),
        }),
      });
      setAnswer(response);
    } catch (problem) {
      setError(apiErrorText(problem));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="material-balance" data-testid="material-balance">
      <summary>재료 에너지 · 표면, 결함, 흡착</summary>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label className="field">
            계산할 물성
            <select
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as Kind);
                setIds(["", "", ""]);
                setPotentials({});
                reset();
              }}
            >
              {Object.entries(kinds).map(([value, [name]]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <p>{kinds[kind][3]}</p>
          {available.length < labels.length ? (
            <p>
              같은 엔진에서 수렴한 주기계 PBE 단일점 작업(Hubbard U·SOC 제외)을{" "}
              {labels.length}개 이상 저장하면 계산할 수 있습니다.
            </p>
          ) : (
            <>
              <div className="material-balance-jobs">
                {labels.map((label, index) => (
                  <label className="field" key={label}>
                    {label}
                    <select
                      required
                      value={ids[index]}
                      onChange={(event) => {
                        setIds(
                          ids.map((value, i) =>
                            i === index ? event.target.value : value,
                          ),
                        );
                        setPotentials({});
                        reset();
                      }}
                    >
                      <option value="">작업 선택</option>
                      {available.map((job) => (
                        <option
                          key={job.id}
                          value={job.id}
                          disabled={
                            ids.includes(job.id) && job.id !== ids[index]
                          }
                        >
                          {jobLabel(job)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {changes.length > 0 && (
                <p>
                  같은 계산 조건에서 정한 원소별 화학 퍼텐셜 μ를 입력하세요.
                  단일 원소 결정에서는 벌크 총에너지를 원자 수로 나눈 값을
                  사용할 수 있습니다.
                </p>
              )}
              {reference &&
                Object.keys(b).length === 1 &&
                changes.includes(Object.keys(b)[0]) && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      const symbol = Object.keys(b)[0];
                      const energy = finalEnergy(reference);
                      if (energy !== null)
                        setPotentials({
                          ...potentials,
                          [symbol]: String(
                            (energy * ASE_HARTREE_EV) / b[symbol],
                          ),
                        });
                      reset();
                    }}
                  >
                    기준 셀의 원자당 에너지로 {Object.keys(b)[0]}의 μ 채우기
                  </button>
                )}
              {changes.map((s) => {
                const delta = (a[s] ?? 0) - (b[s] ?? 0);
                return (
                  <label className="field" key={s}>
                    {s} (ΔN = {delta > 0 ? "+" : ""}
                    {delta}) · μ (eV/원자)
                    <input
                      required
                      type="number"
                      step="any"
                      value={potentials[s] ?? ""}
                      onChange={(event) => {
                        setPotentials({
                          ...potentials,
                          [s]: event.target.value,
                        });
                        reset();
                      }}
                    />
                  </label>
                );
              })}
              <button type="submit" className="secondary-button">
                {busy ? "검사 중…" : "조건 확인 후 계산"}
              </button>
            </>
          )}
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {answer && <Summary answer={answer} />}
    </details>
  );
}
