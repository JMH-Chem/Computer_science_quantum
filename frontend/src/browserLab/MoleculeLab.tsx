import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  FileUp,
  LoaderCircle,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import Calculator from "./calculator.worker.ts?worker&inline";
import type { Reply } from "./calculator.worker";
import type { RHFResult } from "./rhf";
import type { Center } from "./integrals";
import { readGeometry, toXYZ, waterGeometry } from "./geometry";
import { saveText } from "./download";
import { Model } from "./Model";

const examples = [
  { title: "물 · H₂O", xyz: waterGeometry(104.5, 0.9572) },
  {
    title: "암모니아 · NH₃",
    xyz: "N 0 0 .117\nH 0 .937 -.273\nH .812 -.469 -.273\nH -.812 -.469 -.273",
  },
  {
    title: "메테인 · CH₄",
    xyz: "C 0 0 0\nH .63 .63 .63\nH -.63 -.63 .63\nH -.63 .63 -.63\nH .63 -.63 -.63",
  },
  { title: "이산화탄소 · CO₂", xyz: "C 0 0 0\nO 0 0 -1.16\nO 0 0 1.16" },
  { title: "질소 · N₂", xyz: "N 0 0 0\nN 0 0 1.1" },
  { title: "수소 · H₂", xyz: "H 0 0 0\nH 0 0 .74" },
  { title: "플루오린화 수소 · HF", xyz: "H 0 0 0\nF 0 0 .917" },
];

function Results({ run, atoms }: { run: RHFResult; atoms: Center[] }) {
  const homo = run.electrons / 2 - 1;
  const gap =
    homo + 1 < run.functions
      ? (run.orbitals[homo + 1] - run.orbitals[homo]) * 27.211386245988
      : null;
  function download() {
    saveText(
      "quantum-lab-rhf.json",
      JSON.stringify(
        {
          method: "RHF",
          basis: "STO-3G",
          charge: 0,
          spin: 0,
          atoms,
          coordinate_unit: "angstrom",
          energy_hartree: run.energy,
          dipole_debye: run.dipoleDebye,
          orbital_energies_hartree: run.orbitals,
          scf_energies_hartree: run.iterations,
          residual: run.residual,
        },
        null,
        2,
      ) + "\n",
    );
  }
  return (
    <>
      <div className="trial-line">
        <h2>전체 에너지</h2>
        <span className="trial-tag">수렴 완료 · {run.iterations.length}회</span>
      </div>
      <div className="trial-reading">
        <strong data-testid="molecule-energy">
          {run.energy.toFixed(8)} Eh
        </strong>
      </div>
      <dl className="trial-numbers">
        <div>
          <dt>쌍극자 모멘트</dt>
          <dd data-testid="molecule-dipole">{run.dipoleDebye.toFixed(4)} D</dd>
        </div>
        {gap !== null && (
          <div>
            <dt>HOMO–LUMO 간격</dt>
            <dd>{gap.toFixed(3)} eV</dd>
          </div>
        )}
      </dl>
      <p>
        {run.dipoleDebye < 0.00005
          ? "쌍극자 모멘트가 이 정밀도에서 0입니다. 대칭을 이루는 결합의 극성은 서로 상쇄될 수 있어요."
          : "쌍극자 모멘트는 양전하와 음전하가 얼마나 떨어져 있는지 나타냅니다. 원자 배치를 바꾸고 D(디바이) 값을 비교해 보세요."}
      </p>
      <details>
        <summary>오비탈과 수렴 기록 보기</summary>
        <p>
          HOMO는 전자가 채워진 가장 높은 오비탈, LUMO는 비어 있는 가장 낮은
          오비탈입니다. 이 간격을 실제 빛 흡수 에너지로 해석하면 안 됩니다.
        </p>
        <table>
          <thead>
            <tr>
              <th>오비탈</th>
              <th>에너지 (Eh)</th>
            </tr>
          </thead>
          <tbody>
            {run.orbitals.map((e, i) => (
              <tr key={i}>
                <th scope="row">
                  {i + 1}
                  {i === homo
                    ? " · HOMO"
                    : i === homo + 1
                      ? " · LUMO"
                      : i < homo
                        ? " · 점유"
                        : " · 비점유"}
                </th>
                <td>{e.toFixed(8)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table>
          <thead>
            <tr>
              <th>SCF 반복</th>
              <th>전체 에너지 (Eh)</th>
            </tr>
          </thead>
          <tbody>
            {run.iterations.map((e, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                <td>{e.toFixed(10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          마지막 잔차 ‖FDS − SDF‖ = {run.residual.toExponential(2)}. 에너지
          변화와 잔차를 함께 확인했습니다.
        </p>
      </details>
      <button type="button" onClick={download}>
        <ArrowDownToLine />
        계산 결과 JSON 저장
      </button>
    </>
  );
}

export default function MoleculeLab({
  onUse,
  onOpen,
}: {
  onOpen?: () => void;
  onUse?: (atoms: Center[]) => void;
}) {
  const id = useId();
  const [index, setIndex] = useState(0);
  const [angle, setAngle] = useState(104.5);
  const [length, setLength] = useState(0.9572);
  const [source, setSource] = useState(examples[0].xyz);
  const [result, setResult] = useState<RHFResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const worker = useRef<Worker | null>(null);
  const revision = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, ...readGeometry(source) };
    } catch (e) {
      return { ok: false as const, message: (e as Error).message };
    }
  }, [source]);
  useEffect(
    () => () => {
      worker.current?.terminate();
      revision.current++;
    },
    [],
  );
  function cancel() {
    revision.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
  }
  function change(text: string, next: number) {
    cancel();
    setSource(text);
    setIndex(next);
    setResult(null);
    setError("");
    setFileError("");
  }
  function load(next: number) {
    setAngle(104.5);
    setLength(0.9572);
    change(examples[next]?.xyz ?? "", next);
  }
  async function upload(input: File) {
    cancel();
    setError("");
    setResult(null);
    setFileError("");
    const ticket = revision.current;
    try {
      if (input.size > 16_384)
        throw new Error("16 KB 이내의 XYZ 텍스트 파일을 선택하세요.");
      const text = await input.text();
      if (ticket === revision.current) change(text, -1);
    } catch (e) {
      if (ticket === revision.current) setFileError((e as Error).message);
    }
  }
  function run() {
    if (!parsed.ok || busy) return;
    cancel();
    setBusy(true);
    setFileError("");
    setError("");
    setResult(null);
    const ticket = revision.current;
    function finish(reply: Reply) {
      if (revision.current !== ticket) return;
      cancel();
      if ("error" in reply) setError(reply.error);
      else setResult(reply.result);
      if (window.matchMedia("(max-width: 760px)").matches) {
        requestAnimationFrame(() => {
          const panel = feedback.current;
          if (!panel?.getClientRects().length) return;
          // In the tour the frame fits the entire document. The visible
          // viewport (and its scrollbar) belong to its same-origin parent.
          const frame = window.frameElement;
          const viewport = frame?.ownerDocument.defaultView ?? window;
          const top =
            panel.getBoundingClientRect().top +
            (frame?.getBoundingClientRect().top ?? 0);
          if (top > viewport.innerHeight * 0.47)
            viewport.scrollBy({ top: top - viewport.innerHeight * 0.26 });
        });
      }
    }
    const unavailable = {
      error:
        "브라우저가 계산 작업을 열 수 없습니다. 최신 브라우저에서 다시 열어 주세요.",
    };
    try {
      const current = new Calculator();
      worker.current = current;
      current.onmessage = (event: MessageEvent<Reply>) => finish(event.data);
      current.onerror = (event) => {
        event.preventDefault();
        finish(unavailable);
      };
      current.postMessage(source);
    } catch {
      finish(unavailable);
    }
  }
  return (
    <>
      <div className="trial-heading">
        <div>
          <h1 tabIndex={-1}>내 분자의 에너지는 얼마일까요?</h1>
          <p>
            예시를 바꾸거나 좌표를 직접 넣어 보세요. 분자 데이터는 이 브라우저
            안에서만 처리합니다.
          </p>
        </div>
        <button type="button" onClick={() => load(0)}>
          <RotateCcw />
          초기화
        </button>
      </div>
      <div className="trial-grid">
        <section className="trial-card">
          <label htmlFor={id + "-preset"}>분자 예시</label>
          <select
            id={id + "-preset"}
            value={index}
            onChange={(e) => load(Number(e.target.value))}
          >
            {examples.map((ex, i) => (
              <option value={i} key={i}>
                {ex.title}
              </option>
            ))}
            <option value={-1}>직접 입력</option>
          </select>
          {index === 0 && (
            <div className="trial-water">
              <label>
                H–O–H 각도 <b>{angle.toFixed(1)}°</b>
                <input
                  type="range"
                  aria-label="물 분자 결합각"
                  aria-valuetext={angle + "도"}
                  min="65"
                  max="180"
                  step=".5"
                  value={angle}
                  onChange={(e) => {
                    const a = Number(e.target.value);
                    setAngle(a);
                    change(waterGeometry(a, length), 0);
                  }}
                />
              </label>
              <label>
                O–H 길이 <b>{length.toFixed(4)} Å</b>
                <input
                  type="range"
                  aria-label="물 분자 결합 길이"
                  aria-valuetext={length + " Å"}
                  min=".7"
                  max="1.5"
                  step=".0001"
                  value={length}
                  onChange={(e) => {
                    const l = Number(e.target.value);
                    setLength(l);
                    change(waterGeometry(angle, l), 0);
                  }}
                />
              </label>
            </div>
          )}
          <div className="trial-line">
            <label htmlFor={id + "-xyz"}>원자 좌표 (Å)</label>
            <button type="button" onClick={() => file.current?.click()}>
              <FileUp />
              XYZ 열기
            </button>
            <input
              type="file"
              hidden
              ref={file}
              accept=".xyz,.txt"
              aria-label="XYZ 파일 선택"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }}
            />
          </div>
          <textarea
            id={id + "-xyz"}
            rows={5}
            spellCheck={false}
            aria-invalid={!parsed.ok}
            aria-describedby={
              id + "-syntax" + (!parsed.ok ? " " + id + "-problem" : "")
            }
            value={source}
            onChange={(e) => change(e.target.value, -1)}
            placeholder="O 0 0 0"
          />
          <p id={id + "-syntax"}>
            한 줄에 원소 기호와 x, y, z 좌표를 적으세요. H부터 Ne까지 원자 8개,
            기저 함수 16개 이내의 중성 닫힌껍질 분자를 지원합니다.
          </p>
          {!parsed.ok && (
            <p className="trial-error" aria-live="polite" id={id + "-problem"}>
              {parsed.message}
            </p>
          )}
          {fileError && (
            <p className="trial-error" role="alert">
              {fileError} 파일을 열지 못해 기존 좌표를 유지했습니다.
            </p>
          )}
          {busy ? (
            <button
              type="button"
              className="trial-wide"
              onClick={() => {
                cancel();
                setError("계산을 중지했습니다.");
              }}
            >
              <Square />
              계산 중지
            </button>
          ) : (
            <button
              type="button"
              className="trial-primary trial-wide"
              disabled={!parsed.ok}
              onClick={run}
            >
              <Play />
              분자 에너지 계산하기
            </button>
          )}
        </section>
        <section className="trial-card">
          <div className="trial-line">
            <h2>입력 구조</h2>
            <span className="trial-tag">RHF/STO-3G</span>
          </div>
          {parsed.ok ? (
            <>
              <Model atoms={parsed.atoms} />
              <p className="trial-center">
                원자 {parsed.atoms.length}개 · 전자 {parsed.electrons}개 · 기저
                함수 {parsed.count}개
              </p>
            </>
          ) : (
            <div className="trial-model trial-empty">
              입력한 좌표를 확인해 주세요.
            </div>
          )}
          <div
            className="trial-outcome"
            ref={feedback}
            aria-live="polite"
            aria-busy={busy}
          >
            {error && (
              <p className="trial-error" role="alert">
                {error}
              </p>
            )}
            {busy ? (
              <p>
                <LoaderCircle className="trial-spinner" />
                전자 분포를 계산하고 있습니다.
              </p>
            ) : result && parsed.ok ? (
              <Results run={result} atoms={parsed.atoms} />
            ) : (
              <>
                <h2>계산 전에 예상해 보세요</h2>
                <p>
                  {index === 0
                    ? "물이 일직선으로 펴지면 전하의 치우침은 어떻게 변할까요? 현재 각도에서 계산한 뒤 180°에서도 계산해 보세요."
                    : "지금 구조에서 전체 에너지와 쌍극자 모멘트를 구할 수 있습니다. 모형은 드래그하거나 방향키로 돌려 보세요."}
                </p>
              </>
            )}
          </div>
          {parsed.ok && (
            <div className="trial-actions">
              <button
                type="button"
                onClick={() => saveText("molecule.xyz", toXYZ(parsed.atoms))}
              >
                <ArrowDownToLine />
                구조 XYZ 저장
              </button>
              {onUse && (
                <button type="button" onClick={() => onUse(parsed.atoms)}>
                  계산 작업에 구조 적용
                </button>
              )}
            </div>
          )}
        </section>
      </div>
      {onOpen && index === 0 && (
        <section className="trial-footer">
          <p>
            학습 실험에서는 두 O–H 길이를 0.9572 Å로 고정한 여덟 각도를 PySCF로
            계산합니다.
          </p>
          <button type="button" className="trial-primary" onClick={onOpen}>
            물의 결합각 8개 비교하기
          </button>
        </section>
      )}
      <section className="trial-note">
        <h2>어떤 계산을 하나요?</h2>
        <p>
          원자 위치를 고정하고 전자가 두 개씩 짝을 이룬다고 가정합니다. 간단한
          기저 함수로 전자 분포를 반복해서 구하는 단일점 RHF 계산입니다. 모형의
          연결선은 거리로 추정합니다.
        </p>
        <details>
          <summary>결과를 해석할 때 주의할 점</summary>
          <p>
            전자 수가 짝수여도 산소 분자처럼 짝을 이루지 않은 전자가 있을 수
            있습니다. 결합이 끊어지는 구조나 열린껍질 상태에는 이 방법이
            적합하지 않습니다. 수렴해도 가장 낮은 상태라는 보장은 없습니다.
          </p>
          <p>
            원자 구성과 계산 조건이 같을 때 구조별 에너지를 비교하세요.
            설치판에서는 저장한 XYZ 파일을 열어 더 큰 기저, DFT, 구조 최적화
            등으로 확인할 수 있습니다.
          </p>
        </details>
      </section>
    </>
  );
}
