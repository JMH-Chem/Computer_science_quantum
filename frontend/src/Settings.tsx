import { useRef, useState } from "react";
import {
  ChevronDown,
  FileUp,
  FlaskConical,
  Layers3,
  Play,
  Search,
  Settings2,
} from "lucide-react";
import { ExampleFinder, SettingsLinks } from "./WorkbenchGuide";
import { api, apiErrorText } from "./api";
import { spinAdvisory } from "./spinAdvisory";
import { importedInput } from "./browserLab/moleculeRecord";
import { readWaterSeries } from "./browserLab/waterSeries";
import { initialAnalysis } from "./Analysis";
import { initialEmission } from "./Emission";
import { PopulationSettings, validatePopulation } from "./Population";
import CrystalBuilder from "./CrystalBuilder";
import ResearchSettings from "./ResearchSettings";
import ScienceSettings, {
  initialScan,
  resetScience,
  validateScience,
} from "./ScienceSettings";
import StructureBuilder, {
  type StructureBuilderHandle,
} from "./StructureBuilder";
import type {
  Atom,
  Catalog,
  CatalogItem,
  Example,
  Method,
  Spec,
  Task,
} from "./types";
import { CORRELATED_METHODS, itemName, taskLabels } from "./types";
import type { DraftEdits, readStructureDraft } from "./structureDraft";

const spinResponseTasks: Task[] = ["frequencies", "transition_state", "irc"];
const closedShellTasks: Task[] = [
  "tda",
  "tddft",
  "tdhf",
  "eomccsd",
  "educational_rhf",
  "pes_scan",
  "analysis",
  "population",
  "emission",
];
const noEcpTasks: Task[] = [
  ...spinResponseTasks,
  "educational_rhf",
  "pes_scan",
  "analysis",
  "population",
  "emission",
];
const validatedFunctionals = ["PBE", "PBE0", "B3LYP"];
const limitedDftTasks: Task[] = [
  ...spinResponseTasks,
  "pes_scan",
  "emission",
  "population",
  "optimize",
  "tda",
  "tddft",
];
const resetJobOptions = {
  ...resetScience,
  ir_intensities: false,
  frozen_orbitals: 0,
  parent_job_id: null,
  volume: null,
};
const resetCorrections = { solvent: undefined, dispersion: undefined };
const resetDynamics = { qe_md_steps: undefined, qe_md_timestep_fs: undefined };
const resetCrystalEngine = {
  crystal_engine: undefined,
  qe_ecutwfc_ry: undefined,
  qe_ecutrho_ry: undefined,
  qe_smearing_ev: undefined,
  ...resetDynamics,
};

export default function Settings({
  spec,
  setSpec,
  edits,
  setEdits,
  draft,
  restoreRevision,
  onOpenJob,
  examples,
  catalog,
  expert,
  firstHydrogenRun,
  retrySubmission,
  learnerStatus,
  onShowResult,
  onDraftChange,
  onRun,
  onPrepareQeConvergence,
  onPrepareWaterSeries,
  busy,
  onError,
}: {
  spec: Spec;
  setSpec: (s: Spec) => void;
  edits: DraftEdits;
  setEdits: (edits: DraftEdits) => void;
  draft: ReturnType<typeof readStructureDraft>;
  restoreRevision: number;
  onOpenJob: (id: string) => void;
  examples: Example[];
  catalog: Catalog;
  expert: boolean;
  firstHydrogenRun: boolean;
  retrySubmission: boolean;
  learnerStatus: string;
  onShowResult?: () => void;
  onDraftChange: () => void;
  onRun: (s: Spec) => void;
  onPrepareQeConvergence: (s: Spec) => void;
  onPrepareWaterSeries: (length: number) => void;
  busy: boolean;
  onError: (s: string) => void;
}) {
  const {
    currentInput,
    coordinates,
    latticeText,
    coordinateError,
    latticeError,
    ecpText,
    basisText,
    basisError,
  } = draft;
  const { basis, atoms } = currentInput;
  const spinNote =
    !coordinateError &&
    spec.domain === "molecule" &&
    spinAdvisory(atoms, spec.charge, spec.spin);
  const [basisSearch, setBasisSearch] = useState(""),
    [bases, setBases] = useState<CatalogItem[]>([]);
  const [importing, setImporting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const structureBuilder = useRef<StructureBuilderHandle>(null);
  const coordinateInput = useRef<HTMLTextAreaElement>(null);
  const latticeInput = useRef<HTMLTextAreaElement>(null);
  const canImportSdf = expert && spec.domain === "molecule";
  const kmeshValue = spec.kmesh.join(",");
  function editText(patch: DraftEdits) {
    onDraftChange();
    setEdits({ ...edits, ...patch });
  }
  const update = (partial: Partial<Spec>) => {
    onDraftChange();
    if ("basis" in partial || "ecp" in partial)
      setEdits({
        ...edits,
        ...("basis" in partial ? { elementBasis: undefined } : {}),
        ...("ecp" in partial ? { ecp: undefined } : {}),
      });
    setSpec({ ...spec, ...partial });
  };
  const [loadedForm, setLoadedForm] = useState(0);
  const load = (s: Spec) => {
    setLoadedForm((n) => n + 1);
    onDraftChange();
    setEdits({});
    setBases([]);
    setSpec(s);
  };
  const domain = (value: "molecule" | "crystal") => {
    if (value === spec.domain) return;
    const ex = examples.find((e) => e.spec.domain === value);
    if (ex) load(ex.spec);
    else
      load({
        ...spec,
        ...resetCorrections,
        ...resetCrystalEngine,
        ...resetJobOptions,
        domain: value,
        charge: 0,
        spin: 0,
        restricted: true,
        ecp: null,
        functional: "PBE",
        kmesh: [1, 1, 1],
        task: value === "crystal" ? "bands" : "single_point",
        method: value === "crystal" ? "DFT" : "HF",
        basis: value === "crystal" ? "gth-szv" : "sto-3g",
        lattice:
          value === "crystal"
            ? [
                [0, 1.7834, 1.7834],
                [1.7834, 0, 1.7834],
                [1.7834, 1.7834, 0],
              ]
            : null,
      });
  };
  async function parseFile(file: File) {
    setImporting(true);
    try {
      if (/\.sdf?$/i.test(file.name)) {
        if (!canImportSdf || !structureBuilder.current) {
          throw new Error(
            "전문가 화면의 분자 계산에서 SDF 파일을 가져올 수 있습니다.",
          );
        }
        if (basisError) throw new Error(basisError);
        if (busy)
          throw new Error("현재 계산이 끝나면 SDF 파일을 가져올 수 있습니다.");
        await structureBuilder.current.readSdf(file);
        return;
      }
      if (file.name.toLowerCase().endsWith(".json")) {
        const record = JSON.parse(await file.text());
        const waterLength = readWaterSeries(record);
        if (waterLength !== null) {
          onPrepareWaterSeries(waterLength);
          return;
        }
        const imported = await api<Spec>("/inputs/validate", {
          method: "POST",
          body: JSON.stringify(importedInput(record)),
        });
        load(imported);
        return;
      }
      const format = file.name.toLowerCase().endsWith(".cif") ? "cif" : "xyz";
      const parsed = await api<{
        atoms: Atom[];
        lattice: number[][] | null;
        domain: "molecule" | "crystal";
      }>("/structures/parse", {
        method: "POST",
        body: JSON.stringify({ format, content: await file.text() }),
      });
      load({
        ...spec,
        ...parsed,
        ...resetCorrections,
        ...resetCrystalEngine,
        ...resetJobOptions,
        name: file.name.slice(0, 120),
        task: parsed.domain === "crystal" ? "bands" : "single_point",
        method: parsed.domain === "crystal" ? "DFT" : "HF",
        basis: parsed.domain === "crystal" ? "gth-szv" : "sto-3g",
        charge: 0,
        spin: 0,
        restricted: true,
        functional: "PBE",
        ecp: null,
        kmesh: [1, 1, 1],
      });
    } catch (e) {
      onError(
        e instanceof SyntaxError
          ? "JSON 파일을 읽을 수 없습니다. 저장한 입력이나 결과 파일을 확인해 주세요."
          : apiErrorText(e),
      );
    } finally {
      setImporting(false);
    }
  }
  function collect(continueWith = onRun) {
    if (coordinateError || latticeError) {
      onError("");
      const field = coordinateError
        ? coordinateInput.current
        : latticeInput.current;
      field?.focus({ preventScroll: true });
      field?.closest("label")?.scrollIntoView({ block: "center" });
      return;
    }
    try {
      if (basisError) throw new Error(basisError);
      validateScience(currentInput);
      validatePopulation(currentInput);
      setSpec(currentInput);
      continueWith(currentInput);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }
  async function searchBasis() {
    try {
      const answer = await api<CatalogItem[]>(
        `/catalog/bases?q=${encodeURIComponent(basisSearch)}&elements=${encodeURIComponent([...new Set(atoms.map((a) => a.symbol))].join(","))}`,
      );
      setBases(answer.slice(0, 30));
    } catch (e) {
      onError(String(e));
    }
  }
  const molecularTasks: Task[] = [
    "single_point",
    "optimize",
    "tda",
    "tddft",
    "tdhf",
    "frequencies",
    "emission",
    "analysis",
    "eomccsd",
    "educational_rhf",
  ];
  if (spec.population) molecularTasks.push("population");
  const correlated = CORRELATED_METHODS.includes(spec.method);
  const espresso = spec.crystal_engine === "espresso";
  const reaction = spec.task === "transition_state" || spec.task === "irc";
  const offeredTasks: Task[] =
    spec.domain === "molecule"
      ? expert || reaction || spec.task === "pes_scan"
        ? [...molecularTasks, "pes_scan", "transition_state", "irc"]
        : molecularTasks
      : espresso
        ? ["single_point", "cell_optimize", "molecular_dynamics", "phonons"]
        : ["single_point", "bands", "analysis"];
  const activeSpace = ["CASCI", "CASSCF", "NEVPT2"].includes(spec.method);
  const spinResponse = spinResponseTasks.includes(spec.task);
  const closedShellTask = correlated || closedShellTasks.includes(spec.task);
  const limitedDft =
    limitedDftTasks.includes(spec.task) ||
    spec.analysis?.kind === "neb" ||
    spec.analysis?.kind === "nmr" ||
    spec.analysis?.kind === "real_time";
  const methods: Method[] =
    spec.task === "eomccsd"
      ? ["CCSD"]
      : spec.domain === "crystal" ||
          spec.task === "tddft" ||
          (spec.analysis?.kind === "convergence" &&
            spec.analysis.axis === "grid_level")
        ? ["DFT"]
        : ["educational_rhf", "tdhf"].includes(spec.task) ||
            ["dmrg", "ehrenfest"].includes(spec.analysis?.kind ?? "")
          ? ["HF"]
          : spec.task === "single_point"
            ? ["HF", "DFT", ...CORRELATED_METHODS]
            : spec.analysis?.kind === "counterpoise"
              ? ["HF", "DFT", "MP2", "CCSD", "CCSD(T)"]
              : ["HF", "DFT"];
  function chooseTask(task: Task) {
    const method: Method =
      task === "eomccsd"
        ? "CCSD"
        : ["tdhf", "educational_rhf"].includes(task)
          ? "HF"
          : task === "tddft"
            ? "DFT"
            : correlated && task !== "single_point"
              ? "HF"
              : spec.method;
    // Only replace titles assigned by the example picker or a previous task switch.
    const original = spec.name.replace(/ · 최종 구조$/, "");
    const prefix = original.split(" · ")[0] + " · ";
    const autoName = examples.some(
      ({ spec: example }) =>
        example.name === original ||
        (example.name.startsWith(prefix) &&
          Object.values(taskLabels).includes(original.slice(prefix.length))),
    );
    update({
      ...resetJobOptions,
      task,
      method,
      ...(autoName ? { name: (prefix + taskLabels[task]).slice(0, 120) } : {}),
      ...(limitedDftTasks.includes(task) &&
      !validatedFunctionals.includes(spec.functional.toUpperCase())
        ? { functional: "PBE" }
        : {}),
      ...(task === "pes_scan"
        ? { pes_scan: initialScan("distance", atoms) }
        : {}),
      ...(task === "analysis"
        ? {
            analysis: initialAnalysis({ ...currentInput, task, method }),
          }
        : {}),
      ...(task === "emission"
        ? {
            emission: initialEmission(),
            grid_level: Math.max(2, spec.grid_level),
          }
        : {}),
      ...(["single_point", "optimize"].includes(task) ? {} : resetCorrections),
      ...(task === "molecular_dynamics" ? {} : resetDynamics),
      ...(closedShellTasks.includes(task) ? { spin: 0, restricted: true } : {}),
      ...(spinResponseTasks.includes(task)
        ? { restricted: spec.spin === 0 }
        : {}),
      ...(noEcpTasks.includes(task) ? { ecp: null } : {}),
    });
  }
  function chooseMethod(method: Method) {
    update({
      method,
      frozen_orbitals: 0,
      ...(CORRELATED_METHODS.includes(method)
        ? { spin: 0, restricted: true, ...resetCorrections }
        : {}),
      ...(method === "HF" ? { dispersion: undefined } : {}),
    });
  }
  const selectedFunctional = catalog.functionals.find(
    (item) => itemName(item).toLowerCase() === spec.functional.toLowerCase(),
  );
  const functionalInfo =
    typeof selectedFunctional === "object" ? selectedFunctional : null;
  const selectedBasis = catalog.bases.find(
    (item) =>
      typeof basis === "string" &&
      itemName(item).toLowerCase() === basis.toLowerCase(),
  );
  const basisInfo = typeof selectedBasis === "object" ? selectedBasis : null;
  const supportText = (item: CatalogItem | null) =>
    item?.status === "verified"
      ? "검증 기록 있음 · 해당 조건 확인"
      : item?.status === "unsupported"
        ? "현재 미지원"
        : "실행 가능 · 해당 조합 미검증";
  const selectedExample = Object.values(edits).some((text) => text != null)
    ? undefined
    : examples.find(
        (e) =>
          e.spec.name === spec.name &&
          JSON.stringify(e.spec) === JSON.stringify(spec),
      );
  const hydrogenExample = examples.find((example) => example.id === "h2");
  const runButton = (
    <>
      {retrySubmission && (
        <p role="status" id="pending-job-help">
          접수 결과를 확인하지 못했습니다. 다시 보내면 이미 접수된 계산을 열고,
          접수 전이었다면 계산을 시작합니다.
        </p>
      )}
      <button
        type="button"
        className="run-button"
        onClick={() => {
          if (!busy) collect();
        }}
        disabled={expert && busy}
        aria-disabled={!expert && busy ? true : undefined}
        aria-describedby={retrySubmission ? "pending-job-help" : undefined}
      >
        <Play size={16} fill="currentColor" />
        {retrySubmission
          ? "같은 계산 요청 다시 보내기"
          : !expert && firstHydrogenRun
            ? "H₂ 첫 계산 시작"
            : expert && busy
              ? "작업을 등록하는 중…"
              : "계산 시작"}
      </button>
      {retrySubmission && (
        <button type="button" className="text-button" onClick={onDraftChange}>
          같은 조건으로 별도 계산 준비
        </button>
      )}
    </>
  );
  return (
    <aside className="settings-panel" aria-label="계산 설정">
      <div className="settings-start" id="settings-start" tabIndex={-1}>
        <div className="panel-label">
          <Settings2 size={16} /> 계산 설정
          <a className="preview-link" href="#workbench-preview">
            구조와 결과 보기
          </a>
        </div>
        <div className="segmented domain-select">
          <button
            aria-pressed={spec.domain === "molecule"}
            className={spec.domain === "molecule" ? "active" : ""}
            onClick={() => domain("molecule")}
          >
            <FlaskConical size={16} />
            분자
          </button>
          <button
            aria-pressed={spec.domain === "crystal"}
            className={spec.domain === "crystal" ? "active" : ""}
            onClick={() => domain("crystal")}
          >
            <Layers3 size={16} />
            재료
          </button>
        </div>
        {!expert && (
          <section className="learner-start" aria-label="첫 계산 안내">
            <strong>
              {firstHydrogenRun ? "수소 분자(H₂) 첫 계산" : "현재 계산 입력"}
            </strong>
            <p>
              {firstHydrogenRun
                ? "0.74 Å 간격으로 놓인 수소 원자 두 개의 에너지를 구합니다. 그대로 시작해도 좋아요."
                : spec.name}
            </p>
            {runButton}
            <p
              className="learner-run-status"
              role="status"
              data-testid="learner-run-status"
            >
              {learnerStatus}
            </p>
            <div className="learner-actions">
              {onShowResult && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={onShowResult}
                >
                  결과 보기
                </button>
              )}
              {!firstHydrogenRun && hydrogenExample && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    load(hydrogenExample.spec);
                  }}
                >
                  H₂ 예제 불러오기
                </button>
              )}
            </div>
          </section>
        )}
        <div className="settings-jump">
          <ExampleFinder
            examples={examples}
            onChoose={(next) => {
              load(next);
              requestAnimationFrame(() => {
                const start = document.getElementById("settings-start");
                start?.scrollIntoView({ block: "start" });
                start
                  ?.querySelector<HTMLElement>(
                    ".run-button, .domain-select .active",
                  )
                  ?.focus({ preventScroll: true });
              });
            }}
          />
          <SettingsLinks expert={expert} />
        </div>
      </div>
      <div className="settings-fields">
        <div className="edit-heading">
          <strong>계산 조건 편집</strong>
          <a href="#settings-start">실행으로 이동</a>
        </div>
        <label className="field">
          예제로 시작하기
          <select
            id="example-selector"
            aria-label="예제 선택"
            value={selectedExample?.id ?? ""}
            onChange={(e) => {
              const ex = examples.find((x) => x.id === e.target.value);
              if (ex) load(ex.spec);
            }}
          >
            <option value="" disabled>
              예제 선택
            </option>
            {examples
              .filter((e) => e.spec.domain === spec.domain)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
          </select>
        </label>
        {selectedExample?.description && (
          <p className="settings-explanation">{selectedExample?.description}</p>
        )}
        <label className="field">
          계산 이름
          <input
            value={spec.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <div className="section-line" id="geometry-settings" tabIndex={-1}>
          <span>01</span> 구조{" "}
          <button
            className="text-button"
            onClick={() => input.current?.click()}
            disabled={importing}
          >
            <FileUp size={13} />
            {importing
              ? "읽는 중"
              : canImportSdf
                ? "XYZ / CIF / JSON / SDF"
                : "XYZ / CIF / JSON"}
          </button>
          <input
            ref={input}
            type="file"
            accept={
              canImportSdf ? ".xyz,.cif,.json,.sdf,.sd" : ".xyz,.cif,.json"
            }
            aria-label="구조 또는 계산 입력 파일"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void parseFile(file);
              e.target.value = "";
            }}
          />
        </div>
        {spec.domain === "molecule" && (
          <StructureBuilder
            ref={structureBuilder}
            quantumSpec={expert ? currentInput : undefined}
            onSubmitPopulation={load}
            onOpenJob={onOpenJob}
            disabled={busy || !!basisError}
            onApply={({ name, atoms, charge, spin, source }) => {
              if (source === "sdf") {
                load({
                  ...currentInput,
                  ...resetJobOptions,
                  task: "single_point",
                  name: name.slice(0, 120),
                  atoms,
                  charge,
                  spin,
                  restricted: spin === 0 && spec.restricted,
                });
                return;
              }
              load({
                ...spec,
                ...resetCorrections,
                ...resetCrystalEngine,
                ...resetJobOptions,
                name: name.slice(0, 120),
                atoms,
                lattice: null,
                task: "single_point",
                method: "HF",
                basis: "sto-3g",
                ecp: null,
                charge,
                spin,
                restricted: spin === 0,
                kmesh: [1, 1, 1],
              });
            }}
          />
        )}
        <label className="field">
          원자 좌표 <small id="coordinate-format">Å · 원소 x y z</small>
          <textarea
            aria-label="원자 좌표"
            aria-describedby={
              coordinateError
                ? "coordinate-error coordinate-format"
                : "coordinate-format"
            }
            aria-invalid={coordinateError ? true : undefined}
            className="coordinate-input"
            ref={coordinateInput}
            wrap="off"
            spellCheck={false}
            rows={5}
            value={coordinates}
            readOnly={spec.task === "population"}
            onChange={(e) => editText({ coordinates: e.target.value })}
          />
          {coordinateError && (
            <small
              id="coordinate-error"
              className="coordinate-error"
              role="alert"
            >
              {coordinateError}
            </small>
          )}
        </label>
        {spec.domain === "crystal" && (
          <label className="field">
            격자 벡터 <small>Å · JSON 3 × 3</small>
            <textarea
              aria-label="격자 벡터"
              rows={3}
              ref={latticeInput}
              value={latticeText}
              aria-invalid={!!latticeError}
              aria-describedby={latticeError ? "lattice-error" : undefined}
              onChange={(e) => editText({ lattice: e.target.value })}
            />
            {latticeError && (
              <small
                id="lattice-error"
                className="coordinate-error"
                role="alert"
              >
                {latticeError}
              </small>
            )}
          </label>
        )}
        {spec.domain === "crystal" && (
          <CrystalBuilder
            spec={currentInput}
            onLoadPrepared={({ atoms, lattice }) => {
              load({
                ...spec,
                ...resetCorrections,
                ...resetCrystalEngine,
                ...resetJobOptions,
                name: `${spec.name.slice(0, 105)} · 준비 구조`,
                atoms,
                lattice,
                crystal_engine: "espresso",
                task: "single_point",
                method: "DFT",
                functional: "PBE",
                ecp: null,
              });
            }}
          />
        )}
        {spec.domain === "molecule" && (
          <div className="field-row">
            <label className="field">
              전하
              <input
                type="number"
                aria-label="전하"
                aria-describedby={!expert ? "charge-help" : undefined}
                value={spec.charge}
                readOnly={spec.task === "population"}
                onChange={(e) => update({ charge: Number(e.target.value) })}
              />
              {!expert && (
                <small id="charge-help">
                  0은 중성입니다. +1은 전자가 하나 적고, −1은 하나 많습니다.
                </small>
              )}
            </label>
            <label className="field">
              <span>
                스핀 <small>Nα − Nβ</small>
              </span>
              <input
                type="number"
                min={0}
                aria-label="스핀"
                aria-describedby={!expert ? "spin-help" : undefined}
                disabled={closedShellTask}
                value={spec.spin}
                onChange={(e) => {
                  const spin = Number(e.target.value);
                  update({
                    spin,
                    restricted: spin === 0,
                    ...(spin === 0
                      ? {}
                      : {
                          ...resetCorrections,
                          raman_activities: false,
                          raman_field_au: undefined,
                          raman_step_bohr_sqrt_amu: undefined,
                        }),
                  });
                }}
              />
              {!expert && (
                <small id="spin-help">
                  두 스핀 방향의 전자 수 차이입니다. 다중도 값이 아닙니다. H₂·물
                  기본 예제는 0입니다.
                </small>
              )}
            </label>
          </div>
        )}
        {spinNote && (
          <div className="spin-advisory" role="status">
            <strong>전자 상태 확인</strong>
            <p>{spinNote}</p>
            {spec.task === "single_point" &&
              ["HF", "DFT"].includes(spec.method) &&
              !spec.solvent &&
              !spec.dispersion && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy}
                  onClick={() => update({ spin: 2, restricted: false })}
                >
                  삼중항 예시 적용 · 스핀 2
                </button>
              )}
          </div>
        )}
        {spinResponse && (
          <p className="settings-explanation">
            스핀 0은 제한 궤도, 양의 스핀은 비제한 궤도로 계산합니다.
            열린껍질에서는 α와 β 전자가 각각 한 개 이상 필요하고 라만 활성도는
            지원하지 않습니다.
          </p>
        )}
        <div className="section-line" id="method-settings" tabIndex={-1}>
          <span>02</span> 계산 방법
        </div>
        {spec.domain === "crystal" && (expert || espresso) && (
          <label className="field">
            결정 계산 엔진
            <select
              aria-label="결정 계산 엔진"
              value={spec.crystal_engine ?? "pyscf"}
              onChange={(event) => {
                const useEspresso = event.target.value === "espresso";
                update({
                  ...resetCrystalEngine,
                  ...resetJobOptions,
                  crystal_engine: useEspresso ? "espresso" : undefined,
                  kmesh:
                    !useEspresso &&
                    spec.kmesh.some(
                      (axis) => !Number.isInteger(axis) || axis < 1 || axis > 4,
                    )
                      ? [1, 1, 1]
                      : spec.kmesh,
                  task: "single_point",
                  method: "DFT",
                  functional: "PBE",
                  basis: "gth-dzvp",
                  ecp: null,
                });
              }}
            >
              <option value="pyscf">PySCF PBC</option>
              <option
                value="espresso"
                disabled={!catalog.research?.espresso.available && !espresso}
              >
                Quantum ESPRESSO
                {catalog.research?.espresso.available ? "" : " · 설정 필요"}
              </option>
            </select>
            {!catalog.research?.espresso.available && (
              <small>
                pw.x와 원소별 UPF를 설정한 후 서버를 다시 시작하세요.
              </small>
            )}
          </label>
        )}
        <label className="field">
          작업
          <select
            aria-label="계산 작업"
            value={spec.task}
            onChange={(e) => chooseTask(e.target.value as Task)}
          >
            {offeredTasks.map((task) => (
              <option key={task} value={task}>
                {taskLabels[task]}
              </option>
            ))}
          </select>
        </label>
        <div className="field-row">
          <label className="field">
            방법론
            <select
              aria-label="방법론"
              value={spec.method}
              disabled={methods.length === 1}
              onChange={(e) => chooseMethod(e.target.value as Method)}
            >
              {methods.map((method) => (
                <option key={method} value={method}>
                  {method === "HF" ? "Hartree–Fock" : method}
                </option>
              ))}
            </select>
          </label>
          {!espresso && (
            <label className="field">
              기저 집합
              <select
                aria-label="기저 집합"
                aria-describedby={!expert ? "basis-help" : undefined}
                value={basisText.trim() ? "" : String(basis)}
                onChange={(e) => {
                  update({ basis: e.target.value });
                }}
              >
                {basisText.trim() && (
                  <option value="" disabled>
                    원소별 기저
                  </option>
                )}
                {(spec.domain === "crystal"
                  ? ["gth-szv", "gth-dzvp"]
                  : [
                      ...new Set([
                        "sto-3g",
                        "def2-svp",
                        "def2-tzvp",
                        ...(typeof spec.basis === "string" ? [spec.basis] : []),
                        ...catalog.bases
                          .map(itemName)
                          .filter((n) => !n.toLowerCase().startsWith("gth-"))
                          .slice(0, 20),
                      ]),
                    ]
                ).map((name) => (
                  <option value={name} key={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {!expert && (
          <p className="setting-help" id="basis-help">
            기저는 전자 상태의 공간 모양을 표현하는 수학 함수들의 집합입니다. 큰
            기저는 표현을 풍부하게 하지만 계산량도 늘립니다. STO-3G는 원리를
            보는 작은 학습용 기저입니다.
          </p>
        )}
        {correlated && spec.task !== "analysis" && (
          <div className="method-settings">
            <p className="settings-explanation">
              닫힌껍질 RHF 기준의 {spec.method} 단일점 계산입니다. 전체 에너지는
              상관 방법의 결과이며, 표시하는 오비탈·전자밀도·쌍극자는 RHF 기준
              상태입니다.
            </p>
            {["MP2", "CCSD", "CCSD(T)", "CISD"].includes(spec.method) && (
              <label className="field">
                동결 점유 오비탈 수
                <input
                  type="number"
                  aria-label="동결 오비탈 수"
                  min={0}
                  step={1}
                  value={spec.frozen_orbitals ?? 0}
                  onChange={(e) =>
                    update({ frozen_orbitals: Number(e.target.value) })
                  }
                />
                <small>
                  낮은 에너지의 점유 공간 오비탈을 상관 계산에서 제외합니다. 0은
                  전체 전자 상관입니다.
                </small>
              </label>
            )}
            {activeSpace && (
              <>
                <div className="field-row">
                  <label className="field">
                    활성 전자 수
                    <input
                      type="number"
                      aria-label="활성 전자 수"
                      min={2}
                      step={2}
                      value={spec.active_electrons ?? 2}
                      onChange={(e) =>
                        update({ active_electrons: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="field">
                    활성 오비탈 수
                    <input
                      type="number"
                      aria-label="활성 오비탈 수"
                      min={1}
                      max={spec.method === "NEVPT2" ? 8 : 12}
                      step={1}
                      value={spec.active_orbitals ?? 2}
                      onChange={(e) =>
                        update({ active_orbitals: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
                <p className="settings-explanation">
                  초기 활성 공간은 닫힌껍질 코어 다음의 연속된 정준 RHF
                  오비탈입니다. CASSCF에서는 오비탈도 최적화합니다. 자동 선택이
                  화학적으로 적절한 활성 공간을 보장하지 않습니다.
                </p>
              </>
            )}
            {spec.method === "NEVPT2" && (
              <p className="settings-explanation">
                정준 RHF 오비탈의 CASCI 기준에 strongly-contracted NEVPT2 보정을
                더합니다. CASSCF 오비탈 최적화를 자동 수행하지 않습니다.
              </p>
            )}
            {spec.task === "eomccsd" && (
              <p className="settings-explanation">
                CCSD 바닥상태에서 singlet EOM 여기 에너지와 잔차를 계산합니다.
                전이 세기·흡수 스펙트럼·NTO는 제공하지 않습니다.
              </p>
            )}
            {spec.method === "FCI" && (
              <p className="settings-explanation">
                FCI는 유한한 기저 안의 정확한 전자 풀이입니다. 기저·상대론·핵
                운동의 오차는 남으며, 큰 determinant 공간은 자원 보호를 위해
                실행 전에 거부합니다.
              </p>
            )}
          </div>
        )}
        {!espresso && (
          <div className="catalog-status">
            기저: {supportText(basisInfo)}
            {basisInfo?.description && <small>{basisInfo.description}</small>}
          </div>
        )}
        {spec.method === "DFT" && (
          <label className="field">
            교환·상관 함수형
            {limitedDft ? (
              <select
                aria-label="함수형"
                value={spec.functional.toUpperCase()}
                onChange={(e) => update({ functional: e.target.value })}
              >
                {validatedFunctionals.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            ) : (
              <input
                aria-label="함수형"
                aria-describedby={!expert ? "functional-help" : undefined}
                list="functional-list"
                value={spec.functional}
                disabled={spec.domain === "crystal"}
                onChange={(e) => update({ functional: e.target.value })}
              />
            )}
            {!expert && (
              <small id="functional-help">
                DFT에서 전자 사이 상호작용의 일부를 근사하는 계산 규칙입니다.
                모든 문제에 가장 정확한 한 가지 함수형은 없습니다.
              </small>
            )}
            <datalist id="functional-list">
              {[
                ...new Set([
                  "PBE",
                  "PBE0",
                  "B3LYP",
                  ...catalog.functionals.map(itemName),
                ]),
              ].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <small>
              {functionalInfo?.family} · {supportText(functionalInfo)}
            </small>
            {functionalInfo && (
              <details className="catalog-detail">
                <summary>함수형 설명과 출처</summary>
                <p>{functionalInfo.description}</p>
                {Array.isArray(functionalInfo.supported_tasks) && (
                  <p>
                    지원 작업:{" "}
                    {functionalInfo.supported_tasks
                      .map((t) => taskLabels[String(t)] ?? String(t))
                      .join(" · ")}
                  </p>
                )}
                {Array.isArray(functionalInfo.references) && (
                  <ul>
                    {[...new Set(functionalInfo.references.map(String))].map(
                      (reference) => (
                        <li key={reference}>{reference}</li>
                      ),
                    )}
                  </ul>
                )}
                {typeof functionalInfo.reference === "string" && (
                  <a
                    href={functionalInfo.reference}
                    target="_blank"
                    rel="noreferrer"
                  >
                    공식 문서
                  </a>
                )}
              </details>
            )}
            <small>카탈로그 등재와 현재 작업의 지원 여부는 다릅니다.</small>
          </label>
        )}
        {spec.domain === "crystal" && (
          <>
            <label className="field">
              가상퍼텐셜
              <input
                value={espresso ? "서버에 지정된 원소별 UPF" : spec.pseudo}
                readOnly
              />
            </label>
            {espresso ? (
              <div className="field" role="group" aria-label="k점 격자">
                k점 격자
                <div className="field-row">
                  {["a", "b", "c"].map((axis, index) => (
                    <label key={axis} className="field">
                      {axis}축
                      <input
                        type="number"
                        aria-label={`k점 ${axis}축`}
                        aria-describedby="qe-kmesh-limit"
                        min={1}
                        max={16}
                        step={1}
                        value={spec.kmesh[index] || ""}
                        onChange={(event) =>
                          update({
                            kmesh: spec.kmesh.map((value, i) =>
                              i === index ? Number(event.target.value) : value,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <small id="qe-kmesh-limit">
                  축당 1~16, 전체 격자 최대 512개. 표면 예시 4 × 4 × 1.
                </small>
                {spec.task === "single_point" &&
                  !spec.qe_starting_magnetizations &&
                  !spec.qe_relativistic && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => collect(onPrepareQeConvergence)}
                    >
                      이 구조로 수렴 비교 준비
                    </button>
                  )}
              </div>
            ) : (
              <label className="field">
                k점 격자
                <select
                  aria-label="k점 격자"
                  value={kmeshValue}
                  onChange={(e) =>
                    update({ kmesh: e.target.value.split(",").map(Number) })
                  }
                >
                  <option value="1,1,1">Γ · 1 × 1 × 1 (빠른 예제)</option>
                  <option value="2,2,2">2 × 2 × 2</option>
                  <option value="3,3,3">3 × 3 × 3</option>
                  {(expert || kmeshValue === "4,4,4") && (
                    <option value="4,4,4">4 × 4 × 4 (64개 k점)</option>
                  )}
                  {!["1,1,1", "2,2,2", "3,3,3", "4,4,4"].includes(
                    kmeshValue,
                  ) && (
                    <option value={kmeshValue}>{spec.kmesh.join(" × ")}</option>
                  )}
                </select>
                {kmeshValue === "4,4,4" && (
                  <small>
                    촘촘한 격자는 계산 시간과 메모리 사용량을 늘립니다.
                  </small>
                )}
              </label>
            )}
          </>
        )}
        {["tda", "tddft", "tdhf", "eomccsd"].includes(spec.task) && (
          <label className="field">
            계산할 여기 상태 수
            <input
              type="number"
              min={1}
              max={20}
              value={spec.nstates}
              onChange={(e) => update({ nstates: Number(e.target.value) })}
            />
          </label>
        )}
        {spec.task === "frequencies" && (
          <div className="method-settings">
            <p className="settings-explanation">
              기체상에서 진동수를 계산합니다. ddCOSMO 용매와 D3(BJ) 분산 보정은
              제외됩니다. 두 보정 없이 같은 방법과 기저로 먼저 최적화한 뒤 ‘최종
              구조로 새 계산’을 눌러 진동 분석을 선택하세요. 음수는 허수
              진동수입니다.
            </p>
            <label className="check-field">
              <input
                type="checkbox"
                checked={spec.ir_intensities ?? false}
                onChange={(e) => update({ ir_intensities: e.target.checked })}
              />
              IR 세기 계산 (변위 구조의 추가 SCF 필요)
            </label>
            <div className="field-row">
              <label className="field">
                온도 / K
                <input
                  type="number"
                  aria-label="열화학 온도"
                  min={1}
                  value={spec.temperature_kelvin ?? 298.15}
                  onChange={(e) =>
                    update({ temperature_kelvin: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field">
                압력 / Pa
                <input
                  type="number"
                  aria-label="열화학 압력"
                  min={1}
                  value={spec.pressure_pa ?? 101325}
                  onChange={(e) =>
                    update({ pressure_pa: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <p className="settings-explanation">
              이상기체·강체 회전자·조화 진동 근사입니다. 비정상 구조 또는 비양의
              진동 모드가 있으면 열화학 값을 제공하지 않습니다.
            </p>
          </div>
        )}
        {(expert ||
          reaction ||
          espresso ||
          spec.solvent ||
          spec.dispersion) && (
          <ResearchSettings
            spec={currentInput}
            update={update}
            catalog={catalog}
          />
        )}
        {spec.task === "population" && (
          <PopulationSettings spec={spec} update={update} />
        )}
        <ScienceSettings
          key={`${restoreRevision}-${loadedForm}-${spec.task}`}
          spec={currentInput}
          atoms={atoms}
          update={update}
        />
        {expert && (
          <details className="advanced" id="advanced-settings" open>
            <summary>
              전문 설정 <ChevronDown size={14} />
            </summary>
            {spec.domain === "molecule" && (
              <>
                <label className="check-field">
                  <input
                    type="checkbox"
                    checked={spec.restricted}
                    disabled={closedShellTask || spinResponse || spec.spin > 0}
                    onChange={(e) =>
                      update({
                        restricted: e.target.checked,
                        ...(e.target.checked ? {} : resetCorrections),
                      })
                    }
                  />
                  제한 궤도 (restricted)
                </label>
                <label className="field">
                  기저 검색 (Basis Set Exchange)
                  <div className="search-input">
                    <input
                      aria-label="기저 검색"
                      value={basisSearch}
                      onChange={(e) => setBasisSearch(e.target.value)}
                      placeholder="def2, aug-cc…"
                    />
                    <button
                      className="icon-button"
                      aria-label="기저 검색 실행"
                      onClick={() => void searchBasis()}
                    >
                      <Search size={15} />
                    </button>
                  </div>
                </label>
                {bases.length > 0 && (
                  <div className="search-results">
                    {bases.map((b) => (
                      <button
                        key={itemName(b)}
                        onClick={() => {
                          update({ basis: itemName(b) });
                          setBases([]);
                        }}
                      >
                        {itemName(b)}
                        <small>{String(b.status ?? "미검증")}</small>
                      </button>
                    ))}
                  </div>
                )}
                <label className="field">
                  원소별 기저 <small>선택 · JSON</small>
                  <textarea
                    value={basisText}
                    onChange={(e) => editText({ elementBasis: e.target.value })}
                    placeholder={'{"O":"def2-svp","H":"sto-3g"}'}
                    rows={2}
                  />
                </label>
                <label className="field">
                  ECP <small>선택 · 이름 또는 JSON</small>
                  <input
                    value={ecpText}
                    disabled={noEcpTasks.includes(spec.task)}
                    onChange={(e) => editText({ ecp: e.target.value })}
                    placeholder="원소·기저와 호환 여부 확인"
                  />
                </label>
                {basisError && (
                  <p className="coordinate-error" role="alert">
                    {basisError}
                  </p>
                )}
              </>
            )}
            <div className="field-row">
              <label className="field">
                SCF 최대 반복
                <input
                  aria-label="SCF 최대 반복"
                  type="number"
                  min={1}
                  max={500}
                  value={spec.max_cycle}
                  onChange={(e) =>
                    update({ max_cycle: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field">
                에너지 허용오차
                <input
                  type="number"
                  step="any"
                  value={spec.conv_tol}
                  onChange={(e) => update({ conv_tol: Number(e.target.value) })}
                />
              </label>
            </div>
            {(spec.task === "optimize" ||
              spec.task === "pes_scan" ||
              spec.task === "emission" ||
              spec.task === "analysis" ||
              spec.task === "population" ||
              reaction ||
              spec.task === "cell_optimize") && (
              <label className="field">
                최적화 최대 단계
                <input
                  type="number"
                  min={1}
                  value={spec.max_steps}
                  onChange={(e) =>
                    update({ max_steps: Number(e.target.value) })
                  }
                />
              </label>
            )}
            {spec.domain === "crystal" ? (
              !espresso && (
                <>
                  <label className="field">
                    수치 격자 · 각 방향
                    <input
                      aria-label="수치 격자"
                      type="number"
                      min={9}
                      max={99}
                      step={2}
                      value={spec.mesh[0]}
                      onChange={(e) =>
                        update({ mesh: Array(3).fill(Number(e.target.value)) })
                      }
                    />
                  </label>
                  <label className="field">
                    밴드 경로 점 수
                    <input
                      type="number"
                      min={10}
                      max={200}
                      value={spec.band_points}
                      onChange={(e) =>
                        update({ band_points: Number(e.target.value) })
                      }
                    />
                  </label>
                </>
              )
            ) : (
              <label className="field">
                DFT 적분 격자 수준
                <input
                  type="number"
                  min={spec.task === "emission" ? 2 : 0}
                  max={5}
                  value={spec.grid_level}
                  onChange={(e) =>
                    update({ grid_level: Number(e.target.value) })
                  }
                />
              </label>
            )}
            <div className="field-row">
              <label className="field">
                CPU 스레드
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={spec.threads}
                  onChange={(e) => update({ threads: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                메모리 예산 · MB
                <input
                  type="number"
                  min={256}
                  value={spec.memory_mb}
                  step={256}
                  onChange={(e) =>
                    update({ memory_mb: Number(e.target.value) })
                  }
                />
              </label>
            </div>
          </details>
        )}
        <div className="setup-note">
          {espresso
            ? "중성 결정 · PBE 평면파와 원소별 UPF"
            : spec.domain === "crystal"
              ? "중성 3D 비금속 결정 · Gaussian 궤도 기저"
              : "작은 분자부터 조건을 비교해 보세요."}
          <br />
          빠른 예제 설정은 연구용 수렴 기준이 아닙니다.
        </div>
        {!expert && (
          <a className="back-to-run" href="#settings-start">
            계산 시작 위치로 돌아가기
          </a>
        )}
      </div>
      {expert && <div className="expert-run-panel">{runButton}</div>}
    </aside>
  );
}
