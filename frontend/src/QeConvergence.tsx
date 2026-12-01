import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { api } from "./api";
import { statusLabels, type Job, type Spec } from "./types";
import "./qeConvergence.css";

type Variable = "kmesh" | "ecutwfc" | "ecutrho";
type SeriesValue = number[] | number;
type SeriesLink = { id: string; name: string; created_at: string };
type Series = SeriesLink & {
  variable: Variable;
  atom_count: number;
  active: boolean;
  base_spec: Spec;
  criterion_mev_atom: number;
  last_step_within_criterion: boolean | null;
  rows: {
    job_id: string;
    value: SeriesValue;
    ordinal: number;
    status: Job["status"];
    energy_hartree: number | null;
    delta_previous_mev_atom: number | null;
    within_criterion: boolean | null;
    comparison_note: string | null;
    error: string | null;
  }[];
};

const labels: Record<Variable, string> = {
  kmesh: "k점 격자",
  ecutwfc: "파동함수 컷오프 (Ry)",
  ecutrho: "밀도 컷오프 (Ry)",
};

function suggestedValues(variable: Variable, spec: Spec) {
  if (variable === "kmesh") {
    if (spec.kmesh.every((axis) => axis === 1))
      return "1 × 1 × 1\n2 × 2 × 2\n3 × 3 × 3";
    return [
      spec.kmesh.map((axis) => Math.max(1, Math.floor(axis / 2))),
      spec.kmesh,
    ]
      .map((mesh) => mesh.join(" × "))
      .join("\n");
  }
  if (variable === "ecutwfc") {
    const limit = Math.min(200, (spec.qe_ecutrho_ry ?? 320) / 4);
    const top = Math.min(limit, spec.qe_ecutwfc_ry ?? 40);
    if (limit <= 10) return "";
    return [Math.max(10, top - 10), top > 10 ? top : Math.min(20, limit)].join(
      "\n",
    );
  }
  const lower = 4 * (spec.qe_ecutwfc_ry ?? 40);
  const current = spec.qe_ecutrho_ry ?? 320;
  return current > lower
    ? [lower, current].join("\n")
    : [current, current + 80].join("\n");
}

function parseValues(text: string, variable: Variable): SeriesValue[] {
  const rows = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (rows.length < 2 || rows.length > 5)
    throw new Error("계산 조건을 2~5줄로 입력하세요.");
  if (variable === "kmesh") {
    return rows.map((row) => {
      const parts = row.split(/\s*[×xX,]\s*|\s+/);
      if (parts.length !== 3 || !parts.every((part) => /^\d+$/.test(part))) {
        throw new Error("각 줄에 세 축의 정수를 입력하세요. 예시 4 × 4 × 1");
      }
      return parts.map(Number);
    });
  }
  return rows.map((row) => {
    const value = Number(row);
    if (!Number.isFinite(value))
      throw new Error("컷오프를 Ry 단위 숫자로 입력하세요.");
    return value;
  });
}

function displayNumber(value: number | null, digits: number) {
  return value === null ? "—" : value.toFixed(digits);
}

async function payloadFingerprint(payload: object) {
  const json = JSON.stringify(payload, (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(json),
  );
  return (
    "quantum-lab.qe-convergence." +
    Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
  );
}

function pendingRequestId(fingerprint: string, fallback?: string) {
  let id = fallback;
  try {
    id = sessionStorage.getItem(fingerprint) ?? id ?? crypto.randomUUID();
    sessionStorage.setItem(fingerprint, id);
  } catch {
    // The workbench can still retry until the component unmounts if browser storage is disabled.
  }
  return id ?? crypto.randomUUID();
}

function clearPendingRequest(fingerprint: string, id: string) {
  try {
    if (sessionStorage.getItem(fingerprint) === id)
      sessionStorage.removeItem(fingerprint);
  } catch {
    // The form does not depend on optional browser storage.
  }
}

export default function QeConvergence({
  baseSpec,
  available,
  onSelectJob,
  onQueueChange,
  headingRef,
}: {
  baseSpec: Spec | null;
  available: boolean;
  onSelectJob: (jobId: string) => void;
  onQueueChange: () => void;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const [history, setHistory] = useState<SeriesLink[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [stored, setStored] = useState<Series | null>(null);
  const [variable, setVariable] = useState<Variable>("kmesh");
  const [editedValues, setEditedValues] = useState<string | null>(null);
  const [criterion, setCriterion] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef<{ payload: string; id: string } | null>(null);
  const series = stored?.id === selectedId ? stored : null;
  const valuesText =
    editedValues ?? (baseSpec ? suggestedValues(variable, baseSpec) : "");

  useEffect(() => {
    let alive = true;
    void api<SeriesLink[]>("/qe-convergence")
      .then((links) => {
        if (!alive) return;
        setHistory((current) => [
          ...current,
          ...links.filter((link) => !current.some((old) => old.id === link.id)),
        ]);
        setSelectedId((current) => current || links[0]?.id || "");
      })
      .catch((e: unknown) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedId || (series && !series.active)) return;
    let alive = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const next = await api<Series>(`/qe-convergence/${selectedId}`);
        if (alive)
          setStored((current) =>
            current?.id === next.id && !current.active && next.active
              ? current
              : next,
          );
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [selectedId, series?.active]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!baseSpec || !available || busy) return;
    setError("");
    setBusy(true);
    try {
      const values = parseValues(valuesText, variable);
      const payload = {
        base_spec: baseSpec,
        variable,
        values,
        criterion_mev_atom: Number(criterion),
      };
      const fingerprint = await payloadFingerprint(payload);
      const id = pendingRequestId(
        fingerprint,
        requestKey.current?.payload === fingerprint
          ? requestKey.current.id
          : undefined,
      );
      requestKey.current = { payload: fingerprint, id };
      const next = await api<Series>("/qe-convergence", {
        method: "POST",
        body: JSON.stringify({ ...payload, request_id: id }),
      });
      clearPendingRequest(fingerprint, id);
      requestKey.current = null;
      setHistory((current) => [
        next,
        ...current.filter((old) => old.id !== next.id),
      ]);
      setStored(next);
      setSelectedId(next.id);
      onQueueChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!series || busy) return;
    setBusy(true);
    setError("");
    try {
      setStored(
        await api<Series>(`/qe-convergence/${series.id}/cancel`, {
          method: "POST",
        }),
      );
      onQueueChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="qe-series" aria-labelledby="qe-series-heading">
      <h3 id="qe-series-heading" tabIndex={-1} ref={headingRef}>
        평면파 수렴 비교
      </h3>
      <p>
        구조와 다른 계산 조건을 고정하고 k점 또는 컷오프 한 가지를 바꿉니다.
      </p>
      {baseSpec ? (
        <form onSubmit={(event) => void submit(event)}>
          <p className="qe-series-input">
            기준 입력 {baseSpec.name} · 원자 {baseSpec.atoms.length}개 ·{" "}
            {baseSpec.kmesh.join(" × ")} · {baseSpec.qe_ecutwfc_ry ?? 40} /{" "}
            {baseSpec.qe_ecutrho_ry ?? 320} Ry
          </p>
          {baseSpec.qe_smearing_ev != null && (
            <p>
              고정 Gaussian 스미어링 {baseSpec.qe_smearing_ev} eV. PWscf
              총에너지에는 스미어링 항이 들어갑니다.
            </p>
          )}
          <div className="field-row">
            <label className="field">
              변경할 값
              <select
                value={variable}
                onChange={(event) => {
                  setVariable(event.target.value as Variable);
                  setEditedValues(null);
                }}
              >
                {Object.entries(labels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              인접 차이 허용값 (meV/원자)
              <input
                type="number"
                required
                min={0.001}
                max={100}
                step="any"
                value={criterion}
                onChange={(event) => setCriterion(event.target.value)}
              />
            </label>
          </div>
          <label className="field">
            비교할 값
            <textarea
              rows={4}
              value={valuesText}
              onChange={(event) => setEditedValues(event.target.value)}
              aria-label="비교할 값"
              aria-describedby="qe-series-values-help"
              required
            />
            <small id="qe-series-values-help">
              {variable === "kmesh"
                ? "한 줄에 하나씩 입력하고 축별로 유지하거나 늘리세요. 표면 예시 2 × 2 × 1 다음 4 × 4 × 1."
                : variable === "ecutwfc"
                  ? `한 줄에 Ry 값 하나씩 오름차순으로 입력하세요. 밀도 컷오프는 ${baseSpec.qe_ecutrho_ry ?? 320} Ry로 고정합니다.`
                  : `한 줄에 Ry 값 하나씩 오름차순으로 입력하세요. 파동함수 컷오프는 ${baseSpec.qe_ecutwfc_ry ?? 40} Ry로 고정합니다.`}
            </small>
          </label>
          <button
            className="run-button"
            type="submit"
            disabled={busy || !available}
          >
            비교 계산 시작
          </button>
          {!available && (
            <p>
              새 비교를 시작하려면 로컬 Quantum ESPRESSO와 UPF 파일을
              설정하세요.
            </p>
          )}
        </form>
      ) : (
        <p>
          계산 설정에서 「이 구조로 수렴 비교 준비」를 누르면 입력한 구조로
          비교를 시작할 수 있습니다.
        </p>
      )}
      {error && (
        <p role="alert" className="qe-series-error">
          {error}
        </p>
      )}
      {history.length > 0 && (
        <label className="field qe-series-history">
          저장된 평면파 비교
          <select
            value={selectedId}
            disabled={busy}
            onChange={(event) => {
              setError("");
              setSelectedId(event.target.value);
            }}
          >
            {history.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} ·{" "}
                {new Date(entry.created_at).toLocaleString("ko-KR")} ·{" "}
                {entry.id.slice(0, 6)}
              </option>
            ))}
          </select>
        </label>
      )}
      {series && (
        <div
          className="qe-series-results"
          aria-labelledby="qe-series-results-heading"
        >
          <h4 id="qe-series-results-heading">
            {series.name} · {labels[series.variable]}
          </h4>
          <p role="status" data-testid="qe-series-criterion">
            {series.active
              ? "계산 대기 또는 실행 중"
              : series.last_step_within_criterion == null
                ? "비교를 완료하지 못했습니다."
                : series.last_step_within_criterion
                  ? "마지막 인접 차이가 허용값 이내입니다."
                  : "마지막 인접 차이가 허용값을 초과했습니다."}
          </p>
          <p>
            허용값 {series.criterion_mev_atom} meV/원자 · 원자{" "}
            {series.atom_count}개. 마지막 차이를 다른 물성의 수렴 기준으로
            사용하기 전에 해당 물성을 확인하세요.
          </p>
          <div className="qe-series-table">
            <table aria-label="평면파 수렴 비교 결과">
              <thead>
                <tr>
                  <th scope="col">{labels[series.variable]}</th>
                  <th scope="col">총에너지 (Eh)</th>
                  <th scope="col">이전 대비 Δ (meV/원자)</th>
                  <th scope="col">허용값</th>
                  <th scope="col">계산</th>
                </tr>
              </thead>
              <tbody>
                {series.rows.map((row) => (
                  <tr key={row.job_id}>
                    <th scope="row">
                      {Array.isArray(row.value)
                        ? row.value.join(" × ")
                        : row.value}
                    </th>
                    <td>{displayNumber(row.energy_hartree, 10)}</td>
                    <td>{displayNumber(row.delta_previous_mev_atom, 5)}</td>
                    <td>
                      {row.within_criterion === null
                        ? "—"
                        : row.within_criterion
                          ? "이내"
                          : "초과"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onSelectJob(row.job_id)}
                      >
                        {statusLabels[row.status]} · {row.job_id.slice(0, 8)}
                      </button>
                      {(row.comparison_note || row.error) && (
                        <small className="qe-series-diagnostic">
                          {row.comparison_note} {row.error}
                        </small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="qe-series-actions">
            <a
              className="secondary-button"
              href={`/api/qe-convergence/${series.id}/export`}
              download
            >
              비교·재현 정보 CSV
            </a>
            {series.active && (
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void cancel()}
              >
                남은 계산 취소
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
