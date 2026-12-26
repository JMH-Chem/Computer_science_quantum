import { basisSummary } from "./convergence";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Atom,
  Check,
  ChevronRight,
  CircleHelp,
  Layers3,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type Example, type Spec, taskLabels } from "./types";
import { fmtDistance, minDistance, maxDistance } from "./browserLab/hydrogen";

const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s·\-_]/g, "");
function matches(query: string, terms: string) {
  const text = normalize(terms);
  return query
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(normalize(word)));
}
function SearchDialog({
  title,
  placeholder,
  query,
  onChange,
  onClose,
  children,
}: {
  title: string;
  placeholder: string;
  query: string;
  onChange: (q: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => {
      node.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="resource-dialog"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="resource-surface">
        <div className="resource-title">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={title + " 닫기"}
            onClick={onClose}
          >
            <X size={21} />
          </button>
        </div>
        <label className="resource-search">
          <Search size={18} />
          <input
            type="search"
            aria-label={title + " 검색"}
            placeholder={placeholder}
            value={query}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        {children}
      </div>
    </dialog>
  );
}

const categories = [
  "전체",
  "첫 계산",
  "분자",
  "재료",
  "빛과 진동",
  "반응·동역학",
  "전자 상관",
];
function topics(ex: Example) {
  const { spec, id } = ex;
  const result = [spec.domain === "molecule" ? "분자" : "재료"];
  if (["h2", "water", "rhf", "diamond"].includes(id)) result.push("첫 계산");
  if (
    [
      "frequencies",
      "emission",
      "phonons",
      "tda",
      "tddft",
      "tdhf",
      "eomccsd",
    ].includes(spec.task) ||
    ["silicon_dispersion", "h2_realtime", "water_gw"].includes(id)
  )
    result.push("빛과 진동");
  if (
    [
      "irc",
      "transition_state",
      "pes_scan",
      "molecular_dynamics",
      "optimize",
    ].includes(spec.task) ||
    ["ammonia_neb", "ammonia_tst", "h3plus_motion", "lih_wavepacket"].includes(
      id,
    )
  )
    result.push("반응·동역학");
  if (
    !["HF", "DFT"].includes(spec.method) ||
    ["water_gw", "water_dmrg"].includes(id)
  )
    result.push("전자 상관");
  return result;
}
const keywords: Record<string, string> = {
  h2: "수소 분자 hydrogen hartree fock",
  water: "물 water 쌍극자 극성",
  rhf: "수소 직접 계산 행렬",
  diamond: "다이아몬드 탄소 결정 carbon",
  formaldehyde: "포름알데히드 HCHO 자외선 가시광선 UV",
};
function searchable(ex: Example) {
  const { spec, id } = ex;
  return [
    ex.title,
    ex.description,
    id,
    keywords[id],
    taskLabels[spec.task],
    spec.method,
    spec.task,
    spec.analysis?.kind,
    spec.method === "DFT" ? spec.functional : "",
    typeof spec.basis === "string" && spec.crystal_engine !== "espresso"
      ? spec.basis
      : "",
    spec.crystal_engine === "espresso" ? "QE Quantum ESPRESSO 평면파" : "PySCF",
    ...topics(ex),
    id.startsWith("water_")
      ? "물 H2O"
      : id.startsWith("hydrogen_")
        ? "수소 H2"
        : id.startsWith("ammonia_")
          ? "암모니아 NH3"
          : "",
  ].join(" ");
}

export function ExampleFinder({
  examples,
  onChoose,
}: {
  examples: Example[];
  onChoose: (spec: Spec) => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(categories[0]);
  const [query, setQuery] = useState("");
  const found = examples.filter(
    (ex) =>
      (category === categories[0] || topics(ex).includes(category)) &&
      matches(query, searchable(ex)),
  );
  return (
    <>
      <button
        type="button"
        className="text-button find-examples"
        aria-haspopup="dialog"
        disabled={!examples.length}
        onClick={() => {
          setOpen(true);
          setQuery("");
          setCategory(categories[0]);
        }}
      >
        <Search size={15} />
        예제 찾기
      </button>
      {open && (
        <SearchDialog
          title="예제 찾기"
          placeholder="물, H2O, Raman, DFT, 밴드 등"
          query={query}
          onChange={setQuery}
          onClose={() => setOpen(false)}
        >
          <div className="resource-filter" role="group" aria-label="예제 분류">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <p className="resource-hint" aria-live="polite">
            {found.length}개 · 선택하면 현재 입력을 바꿉니다. 계산은 직접
            시작하세요.
          </p>
          <div className="resource-list" key={category + ":" + query}>
            {found.map((ex) => (
              <button
                type="button"
                className="resource-example"
                key={ex.id}
                onClick={() => {
                  setOpen(false);
                  onChoose(ex.spec);
                }}
              >
                {ex.spec.domain === "molecule" ? <Atom /> : <Layers3 />}
                <span>
                  <b>{ex.title}</b>
                  <small>{ex.description}</small>
                  <em>
                    {taskLabels[ex.spec.task]} ·{" "}
                    {ex.spec.crystal_engine === "espresso"
                      ? "Quantum ESPRESSO"
                      : ex.spec.method === "DFT"
                        ? "DFT / " + ex.spec.functional
                        : ex.spec.method}
                  </em>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
            {!found.length && (
              <div className="resource-empty">
                <p>조건에 맞는 예제가 없습니다.</p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setQuery("");
                    setCategory(categories[0]);
                  }}
                >
                  전체 예제 보기
                </button>
              </div>
            )}
          </div>
        </SearchDialog>
      )}
    </>
  );
}

const glossary = [
  [
    "결합 거리 · Å",
    "두 원자핵 사이의 거리입니다. Å(옹스트롬)은 0.1 nm입니다. 분자 모형의 측정 도구로 직접 잴 수 있습니다.",
  ],
  [
    "전체 에너지 · Eh",
    "핵을 고정한 전자 에너지와 핵 사이 반발 에너지를 합한 값입니다. 하트리(Eh)로 표시합니다. 같은 구성과 계산 조건에서 구조에 따른 차이를 비교하세요.",
  ],
  [
    "단일점 계산",
    "원자 위치를 그대로 두고 에너지를 구합니다. 원자가 안정한 위치로 이동하는 모습을 보려면 구조 최적화를 선택하세요.",
  ],
  [
    "SCF · 자기 일관 장",
    "전자 분포를 가정하고 그 분포가 만드는 장에서 전자 상태를 다시 구하는 과정을 반복합니다. 변화가 정해진 허용 범위에 들어오면 수렴했다고 합니다.",
  ],
  [
    "HF · Hartree–Fock",
    "다른 전자들이 만드는 평균적인 영향을 사용해 전자 상태를 계산합니다. 두 전자가 한 공간 오비탈을 공유하는 방법을 RHF라고 부릅니다.",
  ],
  [
    "DFT · 밀도 범함수 이론",
    "전자 밀도를 중심으로 에너지를 구합니다. 전자 사이의 교환과 상관을 묘사할 근사식으로 PBE나 B3LYP 같은 범함수를 선택합니다.",
  ],
  [
    "기저 집합 · STO-3G",
    "분자의 오비탈을 표현하는 함수들의 모음입니다. STO-3G는 작은 예제에 편리합니다. 큰 기저로 바꾸면 표현력이 늘지만 계산량도 증가합니다.",
  ],
  [
    "전하와 스핀",
    "전하 +1은 중성보다 전자가 하나 적다는 뜻입니다. 여기서 스핀 입력은 두 방향 전자 수의 차이 Nα − Nβ입니다. 닫힌껍질이면 0입니다.",
  ],
  [
    "오비탈 · HOMO와 LUMO",
    "전자 상태를 나타내는 함수입니다. HOMO는 점유된 오비탈 중 가장 높고 LUMO는 비어 있는 오비탈 중 가장 낮습니다. 두 값의 차이가 곧 광학 들뜸 에너지는 아닙니다.",
  ],
  [
    "쌍극자 모멘트 · D",
    "양전하와 음전하의 분포가 얼마나 어긋나는지 나타냅니다. 데바이(D)로 표시합니다. 대칭인 구조에서는 결합별 극성이 서로 상쇄되기도 합니다.",
  ],
  [
    "수렴과 정확도",
    "반복 계산의 수렴은 같은 조건에서 값이 안정됐다는 뜻입니다. 기저나 격자를 바꿨을 때 관심 있는 물성도 안정적인지 별도로 확인하세요.",
  ],
  [
    "밴드와 k점",
    "결정에서는 전자 에너지 준위가 띠(밴드)를 이룹니다. k점은 주기적인 구조에서 전자 상태를 계산하는 파수 공간의 표본입니다. 더 촘촘한 그물로 바꿔 수렴을 점검합니다.",
  ],
  [
    "포논과 진동수",
    "포논은 결정의 집단 진동을 양자화한 것입니다. 허수 진동수가 나타나면 구조나 수치 조건에 문제가 있는지 확인하세요.",
  ],
  [
    "평면파와 가상퍼텐셜 · UPF",
    "주기적 구조의 전자 상태를 평면파로 표현할 수 있습니다. Quantum ESPRESSO에서는 내부 전자의 영향을 단순화한 가상퍼텐셜 파일과 절단 에너지를 지정합니다.",
  ],
];

export function Glossary() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const entries = glossary.filter((pair) => matches(query, pair.join(" ")));
  return (
    <>
      <button
        type="button"
        className="secondary-button glossary-button"
        aria-haspopup="dialog"
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
      >
        <CircleHelp size={16} />
        용어 사전
      </button>
      {open && (
        <SearchDialog
          title="계산화학 용어 사전"
          placeholder="SCF, 에너지, 기저, 밴드 등"
          query={query}
          onChange={setQuery}
          onClose={() => setOpen(false)}
        >
          <p className="resource-hint" aria-live="polite">
            {entries.length}개 용어
          </p>
          <dl className="resource-list term-list" tabIndex={0} key={query}>
            {entries.map(([word, definition]) => (
              <div key={word}>
                <dt>{word}</dt>
                <dd>{definition}</dd>
              </div>
            ))}
            {!entries.length && (
              <div>
                <dt>검색 결과가 없습니다.</dt>
                <dd>짧은 단어나 기호로 다시 찾아보세요.</dd>
              </div>
            )}
          </dl>
        </SearchDialog>
      )}
    </>
  );
}

function instruction(spec: Spec) {
  if (spec.task === "analysis")
    return "연구 계산 탭에서 선택한 분석의 값과 적용 조건을 함께 확인하세요.";
  if (spec.task === "bands")
    return "밴드 그림에서 채워진 띠와 빈 띠 사이에 에너지 간격이 있는지 확인하세요.";
  if (spec.task === "frequencies" || spec.task === "phonons")
    return "진동수를 선택해 어느 원자가 어떤 방향으로 움직이는지 확인하세요.";
  if (spec.task === "optimize" || spec.task === "cell_optimize")
    return "최적화 단계에 따라 구조와 에너지가 어떻게 달라지는지 확인하세요.";
  if (["tda", "tddft", "tdhf", "eomccsd", "emission"].includes(spec.task))
    return "어떤 에너지의 빛을 흡수할 때 전자가 들뜨는지 확인하세요.";
  if (["irc", "transition_state", "pes_scan"].includes(spec.task))
    return "반응 경로의 구조와 에너지 변화가 일치하는지 살펴보세요.";
  if (spec.task === "single_point" && spec.domain === "molecule")
    return "원자 위치를 고정한 채 전체 에너지를 구합니다. 거리를 바꾸고 같은 방법으로 계산한 값과 비교해 보세요.";
  return "계산이 끝나면 결과에서 수렴 여부와 계산 조건을 함께 확인하세요.";
}

export function hydrogenDistance(spec: Spec) {
  const [a, b] = spec.atoms;
  if (
    spec.domain !== "molecule" ||
    spec.atoms.length !== 2 ||
    a.symbol !== "H" ||
    b.symbol !== "H"
  )
    return;
  const distance = Math.hypot(...a.position.map((x, i) => x - b.position[i]));
  if (distance >= minDistance && distance <= maxDistance) return distance;
}

export function GuidePanel({
  spec,
  editable,
  distanceChange,
  onLearn,
}: {
  spec: Spec;
  editable: boolean;
  distanceChange: (value: number) => void;
  onLearn: () => void;
}) {
  const separation = hydrogenDistance(spec);
  const pair =
    editable && spec.task === "single_point" && separation !== undefined;
  return (
    <section className="panel start-guide" aria-label="계산 길잡이">
      <div className="start-guide-body">
        <div className="start-eyebrow">계산 길잡이</div>
        <h2>{pair ? "원자 사이 거리를 바꿔 보세요" : taskLabels[spec.task]}</h2>
        <p>{instruction(spec)}</p>
        {pair && (
          <div className="bond-control">
            <label>
              H–H 거리 <b>{fmtDistance(separation)} Å</b>
              <input
                type="range"
                aria-label="수소 원자 사이 거리"
                aria-valuetext={fmtDistance(separation) + " Å"}
                min={minDistance}
                max={maxDistance}
                step=".01"
                value={separation}
                onChange={(e) => distanceChange(Number(e.target.value))}
              />
            </label>
            <div>
              <span>0.30 Å</span>
              <button
                type="button"
                className="text-button"
                onClick={() => distanceChange(0.74)}
              >
                0.74 Å로 복원
              </button>
              <span>3.00 Å</span>
            </div>
          </div>
        )}
        <dl className="start-spec">
          <div>
            <dt>계산 방법</dt>
            <dd>
              {spec.method === "DFT"
                ? "DFT · " + spec.functional
                : spec.method === "HF"
                  ? "Hartree–Fock"
                  : spec.method}
            </dd>
          </div>
          <div>
            <dt>
              {spec.crystal_engine === "espresso" ? "절단 에너지" : "기저 집합"}
            </dt>
            <dd>
              {spec.crystal_engine === "espresso"
                ? (spec.qe_ecutwfc_ry ?? 40) + " Ry"
                : basisSummary(spec).toUpperCase()}
            </dd>
          </div>
        </dl>
      </div>
      <button type="button" className="guide-jump" onClick={onLearn}>
        브라우저에서 빠르게 실험하기
        <ArrowRight size={17} />
      </button>
    </section>
  );
}

// A small projection of each example, decorative next to the text label.
function ExampleFigure({ id }: { id: string }) {
  const water = id === "water";
  const diamond = id === "diamond";
  return (
    <svg
      width="60"
      height="46"
      viewBox="0 0 60 46"
      aria-hidden="true"
      fill="#fffefa"
      stroke="#30352f"
      strokeWidth="1.35"
    >
      {diamond ? (
        <>
          <path
            d="M11 11L30 23 49 7M30 23L48 36M30 23L18 39"
            fill="none"
            strokeWidth="2.5"
          />
          <g fill="#454b44">
            <circle cx="11" cy="11" r="6" />
            <circle cx="49" cy="7" r="5" />
            <circle cx="18" cy="39" r="5" />
            <circle cx="48" cy="36" r="7" />
          </g>
          <circle cx="30" cy="23" r="7" fill="#787e76" />
        </>
      ) : water ? (
        <>
          <path d="M10 34L30 18 50 34" strokeWidth="3" fill="none" />
          <circle cx="10" cy="34" r="7.5" />
          <circle cx="50" cy="34" r="7.5" />
          <circle cx="30" cy="18" r="12.5" fill="#cd4824" stroke="#913418" />
          <path
            d="M22 16q1 -5 6 -6"
            stroke="#ffc4a1"
            strokeWidth="2"
            fill="none"
          />
        </>
      ) : (
        <>
          <path d="M14 29L46 17" strokeWidth="3.5" />
          <circle cx="14" cy="29" r="11.5" />
          <circle cx="46" cy="17" r="11.5" />
          <path
            d="M14 37q7 -1 8 -8M46 25q7 -1 8 -8"
            strokeWidth="2"
            stroke="#b5b5ab"
            fill="none"
          />
        </>
      )}
    </svg>
  );
}

export function StarterExamples({
  examples,
  choose,
}: {
  examples: Example[];
  choose: (spec: Spec) => void;
}) {
  const choices = [
    {
      id: "h2",
      title: "수소의 결합 거리",
      detail: "H₂ · 단일점 에너지",
    },
    {
      id: "water",
      title: "물 분자의 전하 분포",
      detail: "H₂O · 전자밀도",
    },
    {
      id: "diamond",
      title: "다이아몬드의 전자 상태",
      detail: "결정 · 밴드 구조",
    },
  ]
    .map((item) => ({ ...item, ex: examples.find((ex) => ex.id === item.id) }))
    .filter((item) => item.ex);
  if (!choices.length) return null;
  return (
    <section className="starter-examples" aria-label="추천 예제">
      <div className="starter-title">
        <h2>추천 예제</h2>
        <span>예제를 선택하면 입력 조건이 바뀝니다.</span>
      </div>
      <div className="starter-row">
        {choices.map(({ id, ex, title, detail }) => (
          <button key={id} type="button" onClick={() => choose(ex!.spec)}>
            <span className="starter-icon">
              <ExampleFigure id={id} />
            </span>
            <span>
              <b>{title}</b>
              <small>{detail}</small>
            </span>
            <ChevronRight size={17} />
          </button>
        ))}
      </div>
    </section>
  );
}

export function Steps({
  completed,
  active,
}: {
  completed: boolean;
  active: boolean;
}) {
  return (
    <ol className="workbench-steps" aria-label="계산 진행 단계">
      {["구조와 조건", "계산 실행", "결과 확인"].map((item, i) => {
        const current = completed ? 2 : active ? 1 : 0;
        return (
          <li
            key={item}
            aria-current={i === current ? "step" : undefined}
            className={i < current ? "done" : ""}
          >
            <span>{i < current ? <Check size={13} /> : "0" + (i + 1)}</span>
            {item}
          </li>
        );
      })}
    </ol>
  );
}

export function SettingsLinks({ expert }: { expert: boolean }) {
  return (
    <nav className="settings-links" aria-label="설정 바로가기">
      <a href="#geometry-settings">
        <SlidersHorizontal size={14} />
        구조
      </a>
      <a href="#method-settings">계산 방법</a>
      {expert && <a href="#advanced-settings">세부 옵션</a>}
      <a href="#workbench-preview">결과</a>
    </nav>
  );
}
