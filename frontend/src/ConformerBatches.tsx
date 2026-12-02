import { useEffect, useState } from "react";
import { api, ApiError, apiErrorText } from "./api";
import type {
  PreparedStructure,
  StructurePreparation,
} from "./StructureBuilder";
import { statusLabels, type Spec } from "./types";

type Prepared = { input: StructurePreparation; result: PreparedStructure };
type BatchRow = {
  ordinal: number;
  candidate_name?: string | null;
  job_id: string | null;
  status: string;
  rank: number | null;
  force_field_energy_kcal_mol: number | null;
  energy_hartree: number | null;
  relative_energy_kcal_mol: number | null;
  comparison_note: string | null;
  error: string | null;
};
type BatchSummary = {
  source?: "sdf" | "rdkit";
  id: string;
  name: string;
  request_id: string;
  retry_of: string | null;
  basis: Spec["basis"];
  method: Spec["method"];
  functional: string;
  active: boolean;
  candidate_count: number;
  ranked_count: number;
};
type Batch = BatchSummary & {
  definition: {
    expected_specs: Spec[];
    preview: {
      source?: "sdf" | "rdkit";
      filename?: string;
      force_field: string | null;
      seed: number | null;
      rdkit_version?: string;
    };
  };
  rows: BatchRow[];
};

type CreateBatch = {
  request_id: string;
  name: string;
  preparation: StructurePreparation;
  preview_fingerprint: string;
  base_spec: Spec;
};
type Intent =
  | { type: "create"; body: CreateBatch }
  | { type: "retry"; batchId: string; body: { request_id: string } };

const PENDING_KEY = "quantum-lab.conformer-batch.pending";
const SELECTED_KEY = "quantum-lab.conformer-batch.selected";

function saveLocally(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // An oversized SDF stays retryable in memory. Saved batches live on the server.
  }
}

function readIntent(): Intent | null {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null");
    if (!value?.body?.request_id) return null;
    if (value.type === "create" && value.body.preview_fingerprint) return value;
    if (value.type === "retry" && value.batchId) return value;
  } catch {
    return null;
  }
  return null;
}

function modelLabel(method: string, functional: string, basis: Spec["basis"]) {
  const basisLabel =
    typeof basis === "string"
      ? basis
      : Object.entries(basis)
          .map(([symbol, name]) => `${symbol} ${name}`)
          .join(", ");
  return [method === "DFT" ? functional : method, basisLabel].join(" / ");
}

function valueOrDash(value: number | null, digits: number) {
  return value === null ? "—" : value.toFixed(digits);
}

function candidateLabel(row: BatchRow) {
  return row.candidate_name
    ? `후보 ${row.ordinal} · ${row.candidate_name}`
    : `후보 ${row.ordinal}`;
}

export default function ConformerBatches({
  prepared,
  spec,
  disabled,
  onOpenJob,
}: {
  prepared: Prepared | null;
  spec: Spec;
  disabled: boolean;
  onOpenJob?: (id: string) => void;
}) {
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [selected, setSelected] = useState(
    () => localStorage.getItem(SELECTED_KEY) ?? "",
  );
  const [batch, setBatch] = useState<Batch | null>(null);
  const [pending, setPending] = useState<Intent | null>(readIntent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = batch?.id === selected ? batch : null;
  const compatible =
    spec.domain === "molecule" &&
    spec.task === "single_point" &&
    (spec.method === "HF" || spec.method === "DFT");

  function choose(id: string) {
    saveLocally(SELECTED_KEY, id);
    setSelected(id);
    setError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    void api<BatchSummary[]>("/conformer-batches", {
      signal: controller.signal,
    })
      .then((history) => {
        if (controller.signal.aborted) return;
        setBatches(history);
        setSelected((id) =>
          history.some((item) => item.id === id) ? id : (history[0]?.id ?? ""),
        );
        const intent = readIntent();
        const recovered = history.find(
          (item) => item.request_id === intent?.body.request_id,
        );
        if (recovered) {
          saveLocally(PENDING_KEY, null);
          saveLocally(SELECTED_KEY, recovered.id);
          setPending(null);
          setSelected(recovered.id);
        }
      })
      .catch((problem) => {
        if (!controller.signal.aborted) setError(apiErrorText(problem));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const latest = await api<Batch>(`/conformer-batches/${selected}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setBatch(latest);
        if (latest.active)
          timer = window.setTimeout(() => void refresh(), 1100);
      } catch (problem) {
        if (controller.signal.aborted) return;
        setError(apiErrorText(problem));
        timer = window.setTimeout(() => void refresh(), 3000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [selected]);

  async function send(intent: Intent) {
    setBusy(true);
    setError("");
    setPending(intent);
    try {
      saveLocally(PENDING_KEY, JSON.stringify(intent));
      const path =
        intent.type === "create"
          ? "/conformer-batches"
          : `/conformer-batches/${intent.batchId}/retry`;
      const created = await api<Batch>(path, {
        method: "POST",
        body: JSON.stringify(intent.body),
      });
      saveLocally(PENDING_KEY, null);
      setPending(null);
      setBatches((history) => [
        created,
        ...history.filter((item) => item.id !== created.id),
      ]);
      setBatch(created);
      choose(created.id);
    } catch (problem) {
      if (
        problem instanceof ApiError &&
        [400, 409, 413, 422].includes(problem.status)
      ) {
        saveLocally(PENDING_KEY, null);
        setPending(null);
      }
      setError(apiErrorText(problem));
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (!prepared || !compatible || pending || busy || disabled) return;
    const { input, result } = prepared;
    const name = `${result.name} · 컨포머 비교`.slice(0, 80);
    void send({
      type: "create",
      body: {
        name,
        preparation: input,
        preview_fingerprint: result.fingerprint,
        request_id: crypto.randomUUID(),
        base_spec: {
          ...spec,
          name,
          atoms: result.conformers[0].atoms,
          charge: result.charge,
          spin: result.spin,
          parent_job_id: null,
          volume: null,
        },
      },
    });
  }

  async function cancel() {
    if (!current?.active || busy) return;
    setBusy(true);
    setError("");
    try {
      setBatch(
        await api<Batch>(`/conformer-batches/${current.id}/cancel`, {
          method: "POST",
        }),
      );
    } catch (problem) {
      setError(apiErrorText(problem));
    } finally {
      setBusy(false);
    }
  }

  const previewCount = prepared?.result.conformers.length ?? 0;
  const sdfPreview = prepared?.result.source === "sdf";
  const spinMismatch = Boolean(prepared?.result.spin && spec.restricted);
  const model = current?.definition.expected_specs[0];
  const source = current?.source ?? current?.definition.preview.source;
  const rows = [...(current?.rows ?? [])].sort(
    (a, b) =>
      (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.ordinal - b.ordinal,
  );

  return (
    <section className="conformer-batches" aria-label="컨포머 에너지 비교">
      <h3>컨포머 에너지 비교</h3>
      <p className="settings-explanation">
        {sdfPreview
          ? "SDF에 저장된 모든 후보의 좌표를 파일 순서대로 같은 HF 또는 DFT 단일점 모델로 계산합니다."
          : "힘장으로 준비한 후보의 좌표를 고정한 채 같은 HF 또는 DFT 단일점 모델로 계산합니다."}{" "}
        평형 점유율을 구하려면 각 구조의 자유 에너지가 필요합니다.
      </p>
      {!compatible && (
        <p className="settings-explanation">
          계산 설정에서 분자 HF 또는 DFT 단일점을 선택하세요.
        </p>
      )}
      {compatible && (
        <p className="settings-explanation">
          {modelLabel(spec.method, spec.functional, spec.basis)}
          {spec.ecp && " · ECP 적용"}
          {spec.solvent && ` · ddCOSMO ${spec.solvent}`}
          {spec.dispersion && " · D3(BJ)"}
          {" · "}
          {spec.restricted ? "제한 스핀" : "비제한 스핀"}
        </p>
      )}
      {spinMismatch && (
        <p className="settings-explanation">
          홀전자가 있는 후보에는 비제한 스핀 설정을 선택하세요.
        </p>
      )}
      {previewCount < 2 && (
        <p className="settings-explanation">
          {sdfPreview
            ? "배치 계산에는 SDF에 두 구조 이상이 필요합니다. 한 구조는 계산 입력에 적용해 실행할 수 있습니다."
            : "힘장이 수렴한 구조를 두 개 이상 준비하세요."}
        </p>
      )}
      <button
        className="secondary-button"
        type="button"
        disabled={
          disabled ||
          busy ||
          !!pending ||
          !compatible ||
          spinMismatch ||
          previewCount < 2
        }
        onClick={submit}
      >
        {previewCount >= 2
          ? `컨포머 ${previewCount}개 계산`
          : "컨포머 배치 계산"}
      </button>
      {pending && !busy && (
        <div className="structure-builder-actions conformer-batch-actions">
          <button
            className="secondary-button"
            type="button"
            onClick={() => void send(pending)}
          >
            동일 요청 다시 보내기
          </button>
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              saveLocally(PENDING_KEY, null);
              setPending(null);
              setError("");
            }}
          >
            재전송 요청 지우기
          </button>
        </div>
      )}
      {error && (
        <p className="structure-builder-error" role="alert">
          {error}
        </p>
      )}
      {batches.length > 0 && (
        <label className="field conformer-batch-actions">
          저장된 컨포머 배치
          <select
            value={selected}
            onChange={(event) => choose(event.target.value)}
          >
            {batches.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.source === "sdf" && " · SDF"} · {item.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && model && (
        <>
          <p className="settings-explanation" aria-live="polite">
            {modelLabel(current.method, current.functional, current.basis)}
            {model.ecp && " · ECP 적용"}
            {model.solvent && ` · ddCOSMO ${model.solvent}`}
            {model.dispersion && " · D3(BJ)"}
            {" · "}
            {current.ranked_count}/{current.candidate_count}개 비교 가능
            {current.active && " · 계산 진행 중"}
            <br />
            {source === "sdf" ? (
              <>
                SDF 원본 좌표 ·{" "}
                <span className="sdf-source-name">
                  {current.definition.preview.filename}
                </span>
              </>
            ) : (
              <>
                {current.definition.preview.force_field} · RDKit{" "}
                {current.definition.preview.rdkit_version} · 시드{" "}
                {current.definition.preview.seed}
              </>
            )}
          </p>
          {(current.active ||
            current.ranked_count < current.candidate_count) && (
            <p className="settings-explanation">
              상대 에너지의 0점은 현재 비교 가능한 후보 중 전자 에너지가 가장
              낮은 구조입니다.
            </p>
          )}
          {current.retry_of && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => choose(current.retry_of!)}
            >
              이전 배치 보기
            </button>
          )}
          <div className="conformer-batch-table">
            <table aria-label="컨포머 전자 에너지 순위">
              <thead>
                <tr>
                  <th scope="col">순위</th>
                  <th scope="col">{source === "sdf" ? "파일 후보" : "후보"}</th>
                  <th scope="col">상태</th>
                  <th scope="col">전자 에너지 (Eh)</th>
                  <th scope="col">상대값 (kcal/mol)</th>
                  {source !== "sdf" && <th scope="col">힘장 (kcal/mol)</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.ordinal}>
                    <td>{row.rank ?? "—"}</td>
                    <td>
                      {row.job_id && onOpenJob ? (
                        <button
                          className={
                            source === "sdf"
                              ? "secondary-button sdf-batch-candidate"
                              : "secondary-button"
                          }
                          type="button"
                          onClick={() => onOpenJob(row.job_id!)}
                        >
                          {candidateLabel(row)} 결과
                        </button>
                      ) : (
                        candidateLabel(row)
                      )}
                    </td>
                    <td>
                      {statusLabels[row.status] ?? row.status}
                      {row.comparison_note && (
                        <small>{row.comparison_note}</small>
                      )}
                      {row.error && <small>{row.error}</small>}
                    </td>
                    <td>{valueOrDash(row.energy_hartree, 9)}</td>
                    <td>{valueOrDash(row.relative_energy_kcal_mol, 3)}</td>
                    {source !== "sdf" && (
                      <td>{valueOrDash(row.force_field_energy_kcal_mol, 3)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="structure-builder-actions conformer-batch-actions">
            <a
              className="secondary-button"
              href={`/api/conformer-batches/${current.id}/export?format=json`}
            >
              입력·결과 JSON
            </a>
            <a
              className="secondary-button"
              href={`/api/conformer-batches/${current.id}/export?format=csv`}
            >
              에너지 CSV
            </a>
            <a
              className="secondary-button"
              href={`/api/conformer-batches/${current.id}/export?format=sdf`}
              download
            >
              SDF 저장
            </a>
            {current.active ? (
              <button
                className="secondary-button"
                type="button"
                disabled={busy}
                onClick={() => void cancel()}
              >
                남은 후보 취소
              </button>
            ) : (
              current.ranked_count < current.candidate_count && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy || !!pending}
                  onClick={() =>
                    void send({
                      type: "retry",
                      batchId: current.id,
                      body: { request_id: crypto.randomUUID() },
                    })
                  }
                >
                  동일 입력으로 전체 배치 재계산
                </button>
              )
            )}
          </div>
        </>
      )}
    </section>
  );
}
