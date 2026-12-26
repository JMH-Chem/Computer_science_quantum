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
import { MeasurementLog } from "./MeasurementLog";
import {
  describeMolecule,
  saveMeasurement,
  relativeEnergy,
  type Measurement,
} from "./moleculeRecord";
import type { Center } from "./integrals";
import { readGeometry, toXYZ, waterAngles, waterGeometry } from "./geometry";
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

function WaterIcon({ angle }: { angle: number }) {
  const dx = 21 * Math.sin((angle * Math.PI) / 360),
    dy = 21 * Math.cos((angle * Math.PI) / 360);
  return (
    <svg className="water-icon" viewBox="0 0 62 40" aria-hidden="true">
      <path
        d={`M${31 - dx} ${16 + dy}L31 16L${31 + dx} ${16 + dy}`}
        stroke="#6d7069"
        strokeWidth="4"
        fill="none"
      />
      {[-1, 1].map((sign) => (
        <circle
          key={sign}
          cx={31 + sign * dx}
          cy={16 + dy}
          r="6.5"
          fill="#fffefa"
          stroke="#6d7069"
        />
      ))}
      <circle cx="31" cy="16" r="9" fill="#c04323" />
    </svg>
  );
}

function Results({
  sample,
  reference,
  onCompare,
}: {
  sample: Measurement;
  reference?: Measurement;
  onCompare?: () => void;
}) {
  const { run, water, warning } = sample;
  const straight = water?.angle === 180 && water.first === water.second;
  const delta = reference && relativeEnergy(sample, reference);
  const homo = run.electrons / 2 - 1;
  const gap =
    homo + 1 < run.functions
      ? (run.orbitals[homo + 1] - run.orbitals[homo]) * 27.211386245988
      : null;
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
      {warning && <p className="trial-caution">{warning}</p>}
      {reference && reference.key !== sample.key && delta != null && (
        <div className="trial-observation" data-testid="measurement-change">
          <strong>
            {reference.water && water
              ? `${reference.water.angle}° → ${water.angle}°`
              : `기준 #${reference.serial} → #${sample.serial}`}
          </strong>
          <p>
            쌍극자 {reference.run.dipoleDebye.toFixed(4)} →{" "}
            {run.dipoleDebye.toFixed(4)} D
          </p>
          <p>
            에너지 차이 {delta > 0 ? "+" : ""}
            {delta.toFixed(3)} kJ/mol
          </p>
          {reference.water &&
            water &&
            (reference.water.first !== water.first ||
              reference.water.second !== water.second) && (
              <p>O–H 길이도 바뀌었습니다.</p>
            )}
        </div>
      )}
      <p>
        {straight && run.dipoleDebye < 0.00005
          ? "실제 물은 굽어 있습니다. 가상의 직선 구조에서도 각 O–H 결합에는 극성이 남지만 두 방향이 반대라서 분자 전체의 치우침은 상쇄됩니다."
          : run.dipoleDebye < 0.00005
            ? "이 정밀도에서 쌍극자가 0입니다. 여러 결합의 극성이 서로 상쇄될 수 있어요."
            : water
              ? "쌍극자는 전하가 한쪽으로 치우친 정도예요. 물이 굽어 있으면 두 결합의 치우침이 서로 완전히 상쇄되지 않아요."
              : "쌍극자 모멘트는 전하가 얼마나 한쪽으로 치우쳤는지 나타냅니다. 원자 배치를 바꾸고 D(디바이) 값을 비교해 보세요."}
      </p>
      {onCompare && (
        <button type="button" className="trial-primary" onClick={onCompare}>
          {straight ? "104.5°로 굽혀 비교 계산" : "180°로 펴서 비교 계산"}
        </button>
      )}
      {water && (
        <p className="trial-everyday">
          <b>소금이 물에 녹을 때</b> 굽은 물 분자의 산소 쪽은 양이온을, 수소
          쪽은 음이온을 둘러싸 이온을 안정시켜요. 여기서는 물 한 분자의 극성만
          계산했습니다.
        </p>
      )}
      <p>
        Eh는 에너지 단위 하트리입니다. 수렴은 반복 계산이 안정됐다는 뜻으로,
        실험값과 일치하는지는 따로 확인해야 합니다.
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
      <button type="button" onClick={() => saveMeasurement(sample)}>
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
  onOpen?: (length: number) => void;
  onUse?: (atoms: Center[]) => void;
}) {
  const id = useId();
  const [index, setIndex] = useState(0);
  const [angle, setAngle] = useState(104.5);
  const [length, setLength] = useState(0.9572);
  const [source, setSource] = useState(examples[0].xyz);
  const [result, setResult] = useState<Measurement | null>(null);
  const [history, setHistory] = useState<Measurement[]>([]);
  const [pins, setPins] = useState<Record<string, string>>({});
  const [includeLengths, setIncludeLengths] = useState(false);
  const [backup, setBackup] = useState<{
    source: string;
    index: number;
    angle: number;
    length: number;
    result: Measurement | null;
  } | null>(null);
  const serial = useRef(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const worker = useRef<Worker | null>(null);
  const revision = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => {
    try {
      const geometry = readGeometry(source);
      return {
        ok: true as const,
        ...geometry,
        description: describeMolecule(geometry.atoms),
      };
    } catch (e) {
      return { ok: false as const, message: (e as Error).message };
    }
  }, [source]);
  const description = parsed.ok ? parsed.description : null;
  const matching = history.filter(
    (row) => row.formula === description?.formula,
  );
  const water = description?.water;
  const fixedLength = !water
    ? matching
    : matching.filter(
        (row) =>
          row.water?.first === water.first && row.water.second === water.second,
      );
  const mixed = matching.length !== fixedLength.length;
  const rows = mixed && includeLengths ? matching : fixedLength;
  const group =
    water && !(mixed && includeLengths)
      ? "water/" + water.first + "/" + water.second
      : (description?.formula ?? "");
  const pinned = rows.find((row) => row.key === pins[group]) ?? rows[0];
  const seriesInputs = useMemo(
    () => waterAngles.map((a) => waterGeometry(a, length)),
    [length],
  );
  const seriesReady =
    index === 0 &&
    seriesInputs.every((text) =>
      rows.some((r) => r.key === JSON.stringify(readGeometry(text).atoms)),
    );
  const same = rows.find((row) => row.key === description?.key);
  useEffect(() => {
    const selectWater = () => {
      if (index === 0 && angle === 104.5 && length === 0.9572) return;
      setBackup({ source, index, angle, length, result });
      load(0);
    };
    window.addEventListener("quantum-lab:water", selectWater);
    return () => window.removeEventListener("quantum-lab:water", selectWater);
  }, [source, index, angle, length, result]);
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
    setProgress("");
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
    setIncludeLengths(false);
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
  function changeWater(
    nextAngle: number,
    nextLength: number,
    calculate = false,
  ) {
    setAngle(nextAngle);
    setLength(nextLength);
    const nextSource = waterGeometry(nextAngle, nextLength);
    change(nextSource, 0);
    if (calculate) run(nextSource);
  }
  function run(input: string, scan = false) {
    if (!parsed.ok || busy) return;
    const queue = (scan ? seriesInputs : [input])
      .map((text) => ({
        text,
        info: describeMolecule(readGeometry(text).atoms),
      }))
      .filter(({ info }) => !scan || !rows.some((r) => r.key === info.key));
    if (!queue.length) return;
    let cursor = 0;
    function next() {
      if (scan)
        setProgress(
          `${queue[cursor].info.water!.angle}° · ${cursor + 1}/${queue.length}`,
        );
      worker.current?.postMessage(queue[cursor].text);
    }
    cancel();
    setBusy(true);
    setFileError("");
    setError("");
    if (!scan) setResult(null);
    const ticket = revision.current;
    function finish(reply: Reply) {
      if (revision.current !== ticket) return;
      const { info } = queue[cursor];
      if ("error" in reply) {
        setError(
          scan
            ? `${info.water!.angle}°에서 계산을 멈췄습니다. ${reply.error}`
            : reply.error,
        );
      } else {
        const previous = history.find((row) => row.key === info.key);
        const sample = {
          ...info,
          run: reply.result,
          serial: previous?.serial ?? ++serial.current,
        };
        if (!scan) setResult(sample);
        setHistory((list) =>
          previous
            ? list.map((row) => (row.key === sample.key ? sample : row))
            : [...list, sample],
        );
        if (++cursor < queue.length) {
          next();
          return;
        }
      }
      cancel();
      if (scan && !("error" in reply)) {
        requestAnimationFrame(() =>
          feedback.current
            ?.closest("div[role=tabpanel]")
            ?.querySelector(".measurement-log")
            ?.scrollIntoView({ block: "start" }),
        );
        return;
      }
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
      next();
    } catch {
      finish(unavailable);
    }
  }
  const runButton = busy ? (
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
      onClick={() => run(source)}
    >
      <Play />
      분자 에너지 계산하기
    </button>
  );
  return (
    <>
      <div className="trial-heading">
        <div>
          <h1 tabIndex={-1}>내 분자의 에너지는 얼마일까요?</h1>
          <p>
            {index === 0
              ? "물을 일자로 펴면 전하의 치우침은 어떻게 바뀔까요? 두 각도를 차례로 계산해 보세요."
              : "예시를 바꾸거나 좌표를 넣어 보세요. 입력은 이 브라우저 안에서만 처리합니다."}
          </p>
        </div>
        <button type="button" onClick={() => load(0)}>
          <RotateCcw />
          초기화
        </button>
      </div>
      <div className="trial-grid trial-molecule">
        <section className="trial-card">
          <div className="trial-source">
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
          </div>
          {backup && (
            <button
              type="button"
              onClick={() => {
                change(backup.source, backup.index);
                setAngle(backup.angle);
                setLength(backup.length);
                setResult(backup.result);
                setBackup(null);
              }}
            >
              이전 분자 입력으로 돌아가기
            </button>
          )}
          {index === 0 && (
            <>
              <div className="trial-angle-presets">
                {[104.5, 180].map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={angle === a}
                    onClick={() => changeWater(a, length)}
                  >
                    <WaterIcon angle={a} />
                    <span>
                      {a}°
                      <small>{a === 180 ? "일자로 펴기" : "굽은 구조"}</small>
                    </span>
                  </button>
                ))}
              </div>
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
                      changeWater(Number(e.target.value), length);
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
                      changeWater(angle, Number(e.target.value));
                    }}
                  />
                </label>
              </div>
            </>
          )}
          {mixed && (
            <label className="trial-all-lengths">
              <input
                type="checkbox"
                checked={includeLengths}
                onChange={(e) => setIncludeLengths(e.target.checked)}
              />
              다른 O–H 길이의 물 기록도 보기 (
              {matching.length - fixedLength.length}개)
            </label>
          )}
          {pinned && (
            <p className="trial-baseline">
              기준 #{pinned.serial} · {pinned.label} ·{" "}
              {pinned.run.dipoleDebye.toFixed(4)} D
            </p>
          )}
          {description?.warning && (
            <p role="status" className="trial-caution">
              {description.warning} 브라우저는 전자가 모두 짝을 이룬다고
              가정합니다.
            </p>
          )}
          {index >= 0 && runButton}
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
          {index < 0 && runButton}
        </section>
        <section className="trial-card">
          <div className="trial-line">
            <h2>입력 구조</h2>
            <span className="trial-tag">RHF/STO-3G</span>
          </div>
          {parsed.ok ? (
            <>
              <Model
                key={index}
                atoms={parsed.atoms}
                waterAngle={index === 0 ? water?.angle : undefined}
              />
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
                전자 분포를 계산하고 있습니다. {progress}
              </p>
            ) : result && parsed.ok && !error ? (
              <Results
                sample={result}
                reference={pinned}
                onCompare={
                  index === 0
                    ? () =>
                        changeWater(angle === 180 ? 104.5 : 180, length, true)
                    : undefined
                }
              />
            ) : !parsed.ok || error ? null : (
              <>
                <h2>계산 전에 예상해 보세요</h2>
                <p>
                  {index === 0
                    ? angle === 180
                      ? "직선으로 편 물입니다. 이 각도에서 계산한 다음 104.5°로 굽혀 비교해 보세요."
                      : "현재 각도에서 계산한 뒤 O–H 길이를 유지하고 180°로 펴 보세요."
                    : "지금 구조에서 전체 에너지와 쌍극자 모멘트를 구할 수 있습니다. 모형은 드래그하거나 방향키로 돌려 보세요."}
                </p>
              </>
            )}
          </div>
          {index === 0 && result && !busy && !error && !seriesReady && (
            <div className="trial-series">
              <button type="button" onClick={() => run(source, true)}>
                각도 8개 비교 계산
              </button>
              <p>
                두 O–H 길이는 {length.toFixed(4)} Å로 유지합니다. 90°부터
                180°까지 이미 계산한 각도는 건너뜁니다.
              </p>
            </div>
          )}
          {parsed.ok && (
            <div className="trial-actions">
              <button
                type="button"
                onClick={() =>
                  saveText(
                    `quantum-lab-${parsed.description.file}-${same?.serial ?? "input"}.xyz`,
                    toXYZ(parsed.atoms),
                  )
                }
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
      {pinned && (
        <MeasurementLog
          rows={rows}
          reference={pinned}
          seriesLength={seriesReady ? length : undefined}
          onPin={(sample) =>
            setPins((prev) => ({ ...prev, [group]: sample.key }))
          }
          onClear={() => {
            cancel();
            const removed = new Set(rows.map((r) => r.key));
            setHistory((list) => list.filter((row) => !removed.has(row.key)));
            setResult(null);
            if (backup?.result && removed.has(backup.result.key))
              setBackup({ ...backup, result: null });
          }}
        />
      )}
      {onOpen && index === 0 && (
        <section className="trial-footer">
          <p>
            학습 실험에서는 두 O–H 길이를 {length.toFixed(4)} Å로 고정한 여덟
            각도를 PySCF로 계산합니다.
          </p>
          <button
            type="button"
            className="trial-primary"
            onClick={() => onOpen(length)}
          >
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
        <p>
          설치판의 ‘XYZ / CIF / JSON’에서 저장한 계산 결과 JSON을 열면 좌표와
          RHF/STO-3G 조건을 불러옵니다. ‘계산 시작’을 누르면 PySCF로 다시
          계산합니다.
        </p>
        <details>
          <summary>결과를 해석할 때 주의할 점</summary>
          <p>
            전자 수가 짝수여도 산소 분자처럼 짝을 이루지 않은 전자가 있을 수
            있습니다. 결합이 끊어지는 구조나 열린껍질 상태에는 이 방법이
            적합하지 않습니다. 수렴해도 가장 낮은 상태라는 보장은 없습니다.
          </p>
          <p>
            같은 원자 구성과 같은 방법에서 구조별 에너지를 비교하세요.
            브라우저는 PySCF 내장 STO-3G에 맞춘 기저를 쓰며, 설치판은 Basis Set
            Exchange의 기저를 씁니다. 계수 자릿수와 수렴 기준이 달라 끝자리
            차이가 생길 수 있습니다.
          </p>
        </details>
      </section>
    </>
  );
}
