import { useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import type { Atom, Spec } from "./types";

type CrystalGeometry = { atoms: Atom[]; lattice: number[][] };
type Operation = "surface" | "supercell";
type Triplet = [string, string, string];
const maxAtoms = 200;

function TripletFields({
  labels,
  values,
  min,
  max,
  onChange,
}: {
  labels: Triplet;
  values: Triplet;
  min: number;
  max: number;
  onChange: (values: Triplet) => void;
}) {
  return (
    <div
      className="field-row"
      style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}
    >
      {labels.map((label, index) => (
        <label key={label} className="field">
          {label}
          <input
            type="number"
            required
            step={1}
            min={min}
            max={max}
            value={values[index]}
            onChange={(event) => {
              const next: Triplet = [...values];
              next[index] = event.target.value;
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}

export default function CrystalBuilder({
  spec,
  disabled = false,
  onLoadPrepared,
}: {
  spec: Pick<Spec, "atoms" | "lattice">;
  disabled?: boolean;
  onLoadPrepared: (geometry: CrystalGeometry) => void;
}) {
  const [operation, setOperation] = useState<Operation>("surface");
  const [indices, setIndices] = useState<Triplet>(["1", "0", "0"]);
  const [layers, setLayers] = useState("3");
  const [vacuum, setVacuum] = useState("10");
  const [repeats, setRepeats] = useState<Triplet>(["2", "2", "1"]);
  const [vacancy, setVacancy] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const source = JSON.stringify([spec.atoms, spec.lattice]);
  const currentSource = useRef(source);
  currentSource.current = source;
  const atomsPerCell = spec.atoms.length;
  const repeatCount = repeats.reduce(
    (count, repeat) => count * Number(repeat),
    1,
  );
  const supercellAtoms = atomsPerCell * repeatCount;
  const targetAtoms =
    operation === "surface" ? atomsPerCell * Number(layers) : supercellAtoms;
  const validSource = spec.lattice && atomsPerCell > 0;

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validSource || preparing || disabled || targetAtoms > maxAtoms) return;
    setPreparing(true);
    setError("");
    setStatus("");
    try {
      const response = await api<CrystalGeometry>(
        "/structures/crystal-prepare",
        {
          method: "POST",
          body: JSON.stringify({
            operation,
            atoms: spec.atoms,
            lattice: spec.lattice,
            ...(operation === "surface"
              ? {
                  miller_indices: indices.map(Number),
                  layers: Number(layers),
                  vacuum_angstrom: Number(vacuum),
                }
              : {
                  repeats: repeats.map(Number),
                  vacancy_index: vacancy === "" ? null : Number(vacancy),
                }),
          }),
        },
      );
      if (source !== currentSource.current) {
        setError(
          "준비 중에 원래 구조가 바뀌었습니다. 새 구조에서 다시 시도하세요.",
        );
        return;
      }
      onLoadPrepared(response);
      setVacancy("");
      setStatus(
        `원자 ${response.atoms.length}개와 격자를 계산 입력에 불러왔습니다.`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPreparing(false);
    }
  }

  return (
    <details className="scientific-details">
      <summary>결정 구조에서 표면·초격자 준비</summary>
      <form onSubmit={(event) => void prepare(event)}>
        <label className="field">
          구조 준비 작업
          <select
            value={operation}
            onChange={(event) => {
              setOperation(event.target.value as Operation);
              setError("");
              setStatus("");
            }}
            disabled={preparing}
          >
            <option value="surface">밀러 지수로 표면 만들기</option>
            <option value="supercell">초격자·빈자리 만들기</option>
          </select>
        </label>
        {operation === "surface" ? (
          <>
            <p>
              밀러 지수는 불러온 관용 단위격자의 축을 기준으로 지정하세요.
              표면의 위와 아래에 각각 진공을 둡니다.
            </p>
            <TripletFields
              labels={["밀러 h", "밀러 k", "밀러 l"]}
              values={indices}
              min={-8}
              max={8}
              onChange={setIndices}
            />
            <div className="field-row">
              <label className="field">
                격자면 반복 층수
                <input
                  type="number"
                  required
                  min={1}
                  max={20}
                  value={layers}
                  onChange={(event) => setLayers(event.target.value)}
                />
              </label>
              <label className="field">
                한쪽 진공 (Å)
                <input
                  type="number"
                  required
                  min={2}
                  max={40}
                  step="any"
                  value={vacuum}
                  onChange={(event) => setVacuum(event.target.value)}
                />
              </label>
            </div>
          </>
        ) : (
          <>
            <TripletFields
              labels={["a축 반복", "b축 반복", "c축 반복"]}
              values={repeats}
              min={1}
              max={8}
              onChange={(next) => {
                setRepeats(next);
                setVacancy("");
              }}
            />
            <label className="field">
              제거할 원자 번호
              <select
                value={vacancy}
                disabled={
                  !Number.isInteger(supercellAtoms) ||
                  supercellAtoms <= 1 ||
                  supercellAtoms > maxAtoms
                }
                onChange={(event) => setVacancy(event.target.value)}
              >
                <option value="">없음</option>
                {Number.isInteger(supercellAtoms) &&
                  supercellAtoms > 1 &&
                  supercellAtoms <= maxAtoms &&
                  Array.from({ length: supercellAtoms }, (_, index) => (
                    <option value={index} key={index}>
                      {index} · {spec.atoms[index % atomsPerCell].symbol}
                    </option>
                  ))}
              </select>
              <small>원자 번호는 초격자 순서에서 0부터 시작합니다.</small>
            </label>
          </>
        )}
        <p>현재 구조로 좌표와 격자를 만든 뒤 별도로 계산을 시작합니다.</p>
        {targetAtoms > maxAtoms && (
          <p role="alert">구조 준비는 한 셀에 원자 200개까지 지원합니다.</p>
        )}
        <button
          type="submit"
          className="secondary-button"
          disabled={
            !validSource || disabled || preparing || targetAtoms > maxAtoms
          }
        >
          {preparing ? "결정 구조 준비 중…" : "결정 구조를 만들어 불러오기"}
        </button>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </form>
    </details>
  );
}
