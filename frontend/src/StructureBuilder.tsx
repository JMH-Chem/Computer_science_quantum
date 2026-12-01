import { ChevronDown, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { api } from "./api";
import ConformerBatches from "./ConformerBatches";
import type { Atom, Spec } from "./types";
import Viewer from "./Viewer";
import "./structure-builder.css";

type Format = "name" | "smiles" | "graph";
type BondOrder = "single" | "double" | "triple" | "aromatic";
type GraphAtom = {
  symbol: string;
  formal_charge: number;
  explicit_hydrogens: number;
  no_implicit: boolean;
};
type GraphBond = { begin: number; end: number; order: BondOrder };
type Graph = { atoms: GraphAtom[]; bonds: GraphBond[] };
export type StructurePreparation = {
  conformers: number;
  seed: number;
} & (
  { format: "name" | "smiles"; content: string } | ({ format: "graph" } & Graph)
);
export type PreparedStructure = {
  name: string;
  smiles: string;
  charge: number;
  spin: number;
  rdkit_version: string;
  force_field: string;
  seed: number;
  requested_conformers: number;
  embedded_conformers: number;
  graph_editable: boolean;
  fingerprint: string;
  graph: Graph;
  conformers: {
    atoms: Atom[];
    energy_kcal_mol: number;
    relative_energy_kcal_mol: number;
  }[];
};

const carbon: GraphAtom = {
  symbol: "C",
  formal_charge: 0,
  explicit_hydrogens: 0,
  no_implicit: false,
};

function firstFreeBond({ atoms, bonds }: Graph): GraphBond | null {
  const linked = new Set(
    bonds.map(
      ({ begin, end }) => `${Math.min(begin, end)}:${Math.max(begin, end)}`,
    ),
  );
  for (let begin = 0; begin < atoms.length; begin++) {
    for (let end = begin + 1; end < atoms.length; end++) {
      if (!linked.has(`${begin}:${end}`))
        return { begin, end, order: "single" };
    }
  }
  return null;
}

function GraphEditor({
  graph,
  change,
}: {
  graph: Graph;
  change: (graph: Graph) => void;
}) {
  const updateAtom = (index: number, patch: Partial<GraphAtom>) =>
    change({
      ...graph,
      atoms: graph.atoms.map((atom, i) =>
        i === index ? { ...atom, ...patch } : atom,
      ),
    });
  const updateBond = (index: number, patch: Partial<GraphBond>) =>
    change({
      ...graph,
      bonds: graph.bonds.map((bond, i) =>
        i === index ? { ...bond, ...patch } : bond,
      ),
    });
  function removeAtom(index: number) {
    const reindex = (i: number) => (i > index ? i - 1 : i);
    change({
      atoms: graph.atoms.filter((_, i) => i !== index),
      bonds: graph.bonds
        .filter(({ begin, end }) => begin !== index && end !== index)
        .map((bond) => ({
          ...bond,
          begin: reindex(bond.begin),
          end: reindex(bond.end),
        })),
    });
  }
  const nextBond = firstFreeBond(graph);
  const atomOptions = graph.atoms.map(({ symbol }, i) => (
    <option value={i} key={i}>
      {i + 1}. {symbol}
    </option>
  ));

  return (
    <div className="structure-graph-editor">
      <p className="settings-explanation">
        원자와 결합을 입력하세요. 자동 H를 선택하면 원자가에 맞춰 수소를
        추가합니다.
      </p>
      <div className="structure-graph-scroll">
        <table aria-label="편집할 원자">
          <thead>
            <tr>
              <th>번호</th>
              <th>원소</th>
              <th>전하</th>
              <th>명시 H</th>
              <th>자동 H</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {graph.atoms.map((atom, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                <td>
                  <input
                    aria-label={`${i + 1}번 원소`}
                    value={atom.symbol}
                    required
                    maxLength={3}
                    onChange={(event) =>
                      updateAtom(i, { symbol: event.target.value })
                    }
                  />
                </td>
                <td>
                  <input
                    aria-label={`${i + 1}번 형식 전하`}
                    type="number"
                    min={-20}
                    max={20}
                    value={atom.formal_charge}
                    onChange={(event) =>
                      updateAtom(i, {
                        formal_charge: Number(event.target.value),
                      })
                    }
                  />
                </td>
                <td>
                  <input
                    aria-label={`${i + 1}번 명시 수소 수`}
                    type="number"
                    min={0}
                    max={8}
                    value={atom.explicit_hydrogens}
                    onChange={(event) =>
                      updateAtom(i, {
                        explicit_hydrogens: Number(event.target.value),
                      })
                    }
                  />
                </td>
                <td>
                  <input
                    aria-label={`${i + 1}번 자동 수소`}
                    type="checkbox"
                    checked={!atom.no_implicit}
                    onChange={(event) =>
                      updateAtom(i, { no_implicit: !event.target.checked })
                    }
                  />
                </td>
                <td>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`${i + 1}번 원자 삭제`}
                    disabled={graph.atoms.length === 1}
                    onClick={() => removeAtom(i)}
                  >
                    <Trash2 size={12} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        className="secondary-button"
        type="button"
        disabled={graph.atoms.length >= 60}
        onClick={() =>
          change({ ...graph, atoms: [...graph.atoms, { ...carbon }] })
        }
      >
        원자 추가
      </button>
      {graph.bonds.length > 0 && (
        <div className="structure-graph-scroll">
          <table aria-label="편집할 결합">
            <thead>
              <tr>
                <th>시작</th>
                <th>끝</th>
                <th>결합</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {graph.bonds.map((bond, i) => (
                <tr key={i}>
                  <td>
                    <select
                      aria-label={`${i + 1}번 결합 시작 원자`}
                      value={bond.begin}
                      onChange={(event) =>
                        updateBond(i, { begin: Number(event.target.value) })
                      }
                    >
                      {atomOptions}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`${i + 1}번 결합 끝 원자`}
                      value={bond.end}
                      onChange={(event) =>
                        updateBond(i, { end: Number(event.target.value) })
                      }
                    >
                      {atomOptions}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`${i + 1}번 결합 차수`}
                      value={bond.order}
                      onChange={(event) =>
                        updateBond(i, {
                          order: event.target.value as BondOrder,
                        })
                      }
                    >
                      <option value="single">단일</option>
                      <option value="double">이중</option>
                      <option value="triple">삼중</option>
                      <option value="aromatic">방향족</option>
                    </select>
                  </td>
                  <td>
                    <button
                      className="icon-button"
                      type="button"
                      aria-label={`${i + 1}번 결합 삭제`}
                      onClick={() =>
                        change({
                          ...graph,
                          bonds: graph.bonds.filter((_, j) => i !== j),
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button
        className="secondary-button"
        type="button"
        disabled={!nextBond || graph.bonds.length >= 180}
        onClick={() =>
          nextBond && change({ ...graph, bonds: [...graph.bonds, nextBond] })
        }
      >
        결합 추가
      </button>
    </div>
  );
}

export type StructureSelection = {
  name: string;
  atoms: Atom[];
  charge: number;
  spin: number;
};

export default function StructureBuilder({
  onApply,
  disabled = false,
  quantumSpec,
  onOpenJob,
}: {
  onApply: (selection: StructureSelection) => void;
  disabled?: boolean;
  quantumSpec?: Spec;
  onOpenJob?: (id: string) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>("name");
  const [content, setContent] = useState("");
  const [graph, setGraph] = useState<Graph>({
    atoms: [{ ...carbon }],
    bonds: [],
  });
  const [count, setCount] = useState("1");
  const [seed, setSeed] = useState("72413");
  const [names, setNames] = useState<{ name: string; label: string }[] | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [prepared, setPrepared] = useState<{
    input: StructurePreparation;
    result: PreparedStructure;
  } | null>(null);
  const [selected, setSelected] = useState(0);
  const result = prepared?.result;
  const conformer = result?.conformers[selected];

  function clearPreview() {
    setPrepared(null);
    setStatus("");
    setError("");
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || disabled) return;
    clearPreview();
    setPending(true);
    const options = { conformers: Number(count), seed: Number(seed) };
    const input: StructurePreparation =
      format === "graph"
        ? { ...options, format, ...graph }
        : { ...options, format, content };
    try {
      const result = await api<PreparedStructure>("/structures/prepare", {
        method: "POST",
        body: JSON.stringify(input),
      });
      setPrepared({ input, result });
      setSelected(0);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setPending(false);
    }
  }

  return (
    <details
      className="advanced structure-builder"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open && !names) {
          void api<{ name: string; label: string }[]>("/structures/names")
            .then(setNames)
            .catch(() => {});
        }
      }}
    >
      <summary>
        분자 구조 만들기 <ChevronDown size={14} />
      </summary>
      <form onSubmit={prepare}>
        <fieldset disabled={disabled || pending}>
          <label className="field">
            구조 입력 방식
            <select
              value={format}
              onChange={(event) => {
                setFormat(event.target.value as Format);
                setContent("");
                clearPreview();
              }}
            >
              <option value="name">내장 분자 이름</option>
              <option value="smiles">SMILES</option>
              <option value="graph">원자와 결합</option>
            </select>
          </label>
          {format === "graph" ? (
            <GraphEditor
              graph={graph}
              change={(value) => {
                setGraph(value);
                clearPreview();
              }}
            />
          ) : (
            <label className="field">
              {format === "name" ? "분자 이름" : "SMILES"}
              <input
                list={format === "name" ? listId : undefined}
                maxLength={512}
                placeholder={format === "name" ? "예: 물, ethanol" : "예: CCO"}
                spellCheck={false}
                required
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  clearPreview();
                }}
              />
              {format === "name" && (
                <datalist id={listId}>
                  {names?.map(({ name, label }) => (
                    <option key={name} value={name}>
                      {label}
                    </option>
                  ))}
                </datalist>
              )}
            </label>
          )}
          <div className="field-row">
            <label className="field">
              후보 수
              <input
                type="number"
                min={1}
                max={12}
                required
                value={count}
                onChange={(event) => {
                  setCount(event.target.value);
                  clearPreview();
                }}
              />
            </label>
            <label className="field">
              난수 시드
              <input
                type="number"
                min={0}
                max={2147483647}
                required
                value={seed}
                onChange={(event) => {
                  setSeed(event.target.value);
                  clearPreview();
                }}
              />
            </label>
          </div>
          <button className="secondary-button" type="submit">
            {pending ? "구조 생성 중" : "3D 구조 생성"}
          </button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="structure-builder-error">
          {error}
        </p>
      )}
      {result && conformer && (
        <div className="structure-builder-result">
          <label className="field">
            구조 후보
            <select
              value={selected}
              disabled={disabled}
              onChange={(event) => {
                setSelected(Number(event.target.value));
                setStatus("");
              }}
            >
              {result.conformers.map((item, index) => (
                <option value={index} key={index}>
                  {index + 1} · 상대 {item.relative_energy_kcal_mol.toFixed(3)}{" "}
                  kcal/mol
                </option>
              ))}
            </select>
          </label>
          {open && <Viewer atoms={conformer.atoms} />}
          <p className="settings-explanation">
            {conformer.atoms.length}개 원자 · 전하 {result.charge} · 스핀{" "}
            {result.spin}
            <br />
            {result.force_field} {conformer.energy_kcal_mol.toFixed(3)} kcal/mol
            <br />
            RDKit {result.rdkit_version} · ETKDGv3 · 시드 {result.seed}
            <br />
            요청 {result.requested_conformers}개 · 생성{" "}
            {result.embedded_conformers}개 · 힘장 수렴{" "}
            {result.conformers.length}개
          </p>
          <p className="settings-explanation structure-builder-smiles">
            SMILES <code>{result.smiles}</code>
          </p>
          <div className="structure-builder-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={disabled}
              onClick={() => {
                onApply({
                  name: result.name,
                  atoms: conformer.atoms,
                  charge: result.charge,
                  spin: result.spin,
                });
                setStatus("계산 입력에 적용했습니다.");
              }}
            >
              계산 입력에 적용
            </button>
            {format !== "graph" && result.graph_editable && (
              <button
                className="secondary-button"
                type="button"
                disabled={disabled}
                onClick={() => {
                  setGraph(result.graph);
                  setFormat("graph");
                  clearPreview();
                }}
              >
                원자·결합 편집
              </button>
            )}
          </div>
          {!result.graph_editable && (
            <p className="settings-explanation">
              이 분자의 입체 정보와 특수 결합은 SMILES에서 편집하세요.
            </p>
          )}
          {status && <p role="status">{status}</p>}
        </div>
      )}
      {open && quantumSpec && (
        <ConformerBatches
          prepared={prepared}
          spec={quantumSpec}
          disabled={disabled || pending}
          onOpenJob={onOpenJob}
        />
      )}
    </details>
  );
}
