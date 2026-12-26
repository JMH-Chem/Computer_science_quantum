import WorkflowChart, { workflowMetric } from "./WorkflowChart";
import { basisSummary, convergenceLabel } from "./convergence";
import { spinAdvisory } from "./spinAdvisory";
import MaterialBalance from "./MaterialBalance";
import ReactionBalance from "./ReactionBalance";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  Atom as AtomIcon,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Cpu,
  History,
  Layers3,
  LoaderCircle,
  Maximize2,
  Copy,
  Radio,
  Square,
  X,
} from "lucide-react";
import Settings from "./Settings";
import {
  GuidePanel,
  Glossary,
  hydrogenDistance,
  StarterExamples,
  Steps,
} from "./WorkbenchGuide";
import { readStructureDraft, type DraftEdits } from "./structureDraft";
import ResearchResults from "./ResearchResults";
import QeConvergence from "./QeConvergence";
import {
  finalStructureForReuse,
  resultStructureLabel,
  singlePointFromStructure,
  type StoredStructure,
} from "./researchFollowup";
import ExperimentLab from "./ExperimentLab";
import HydrogenGuide, { HYDROGEN_EXPERIMENT_ID } from "./HydrogenGuide";
import Viewer from "./Viewer";
import {
  Bands,
  Compare,
  Convergence,
  Excitations,
  Learn,
  Orbitals,
} from "./Results";
import Chart, { plotColors } from "./Chart";
import {
  CorrelationResults,
  EOMResults,
  DataDownload,
  MaterialResults,
  MolecularPropertyResults,
  VibrationalResults,
} from "./PropertiesResults";
import { api, ApiError, apiErrorText } from "./api";
import { readJobSubmission, writeJobSubmission } from "./jobSubmission";
import type {
  Catalog,
  Example,
  Job,
  JobEvent,
  OptimizationStep,
  Spec,
  VolumeRequest,
} from "./types";
import "./learner.css";
import {
  CORRELATED_METHODS,
  defaultSpec,
  statusLabels,
  taskLabels,
  TERMINAL,
} from "./types";

type Tab =
  | "convergence"
  | "orbitals"
  | "excitations"
  | "bands"
  | "properties"
  | "vibrations"
  | "correlation"
  | "materials"
  | "compare"
  | "research"
  | "qe-convergence"
  | "learn";
const emptyCatalog: Catalog = {
  functionals: [],
  bases: [],
  methods: [],
  lessons: [],
};
const tabs: { id: Tab; label: string }[] = [
  { id: "convergence", label: "수렴 과정" },
  { id: "orbitals", label: "전자 구조" },
  { id: "excitations", label: "여기 상태" },
  { id: "bands", label: "밴드 구조" },
  { id: "properties", label: "물성·전하" },
  { id: "correlation", label: "전자 상관" },
  { id: "vibrations", label: "진동·IR·열화학" },
  { id: "materials", label: "DOS·결정 물성" },
  { id: "research", label: "연구 계산 결과" },
  { id: "qe-convergence", label: "평면파 수렴 비교" },
  { id: "compare", label: "계산 비교" },
  { id: "learn", label: "함께 배우기" },
];
function jobStatusLabel(job: Job) {
  if (job.status === "succeeded" && job.spec.task === "analysis") {
    const data = job.result?.analysis;
    if (data?.kind === "convergence") return convergenceLabel(data);
    return "분석 완료";
  }
  return statusLabels[job.status] ?? job.status;
}
const isResearchSpec = (spec: Spec) =>
  spec.crystal_engine === "espresso" ||
  spec.task === "transition_state" ||
  spec.task === "irc" ||
  ["population", "analysis", "emission", "pes_scan"].includes(spec.task) ||
  Boolean(spec.solvent || spec.dispersion);

function initialResultTab(spec?: Spec): Tab {
  if (spec && isResearchSpec(spec)) return "research";
  return spec?.raman_activities ? "vibrations" : "convergence";
}

export default function App() {
  const [view, setView] = useState<"workbench" | "lab" | "guide">(() => {
    const saved = localStorage.getItem("quantum-lab.view");
    return saved === "lab" || saved === "guide" ? saved : "workbench";
  });
  const [guidedExperiment, setGuidedExperiment] = useState<{
    id: string;
    name: string;
    waterLength?: number;
  }>();
  const [pristineDraft, setPristineDraft] = useState(true);
  const moveViewFocus = useRef<"top" | "result" | null>(null);
  const workbenchTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    localStorage.setItem("quantum-lab.view", view);
    const destination = moveViewFocus.current;
    moveViewFocus.current = null;
    if (destination === "result") {
      workbenchTitle.current?.focus({ preventScroll: true });
      workbenchTitle.current?.scrollIntoView({ block: "start" });
    } else if (destination === "top") {
      window.scrollTo(0, 0);
      document
        .querySelector<HTMLElement>(
          view === "workbench"
            ? '.workspace-navigation [aria-current="page"]'
            : "main h1",
        )
        ?.focus({ preventScroll: true });
    }
  }, [view]);
  function openView(next: typeof view, destination: "top" | "result" = "top") {
    if (next === view) return;
    moveViewFocus.current = destination;
    setView(next);
  }
  function prepareWaterSeries(waterLength: number) {
    setError("");
    setGuidedExperiment({
      id: "water_angle_v1",
      name: `물의 결합각과 쌍극자 · O–H ${waterLength.toFixed(4)} Å`,
      waterLength,
    });
    openView("lab");
  }
  const [pendingJob, setPendingJob] = useState(readJobSubmission);
  const submissionInFlight = useRef(false);
  const [spec, setSpec] = useState<Spec>(pendingJob?.spec ?? defaultSpec),
    [examples, setExamples] = useState<Example[]>([]),
    [catalog, setCatalog] = useState<Catalog>(emptyCatalog),
    [jobs, setJobs] = useState<Job[]>([]);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const [edits, setEdits] = useState<DraftEdits>({});
  const draft = useMemo(() => readStructureDraft(spec, edits), [spec, edits]);
  function restoreSpec(next: Spec) {
    setEdits({});
    setSpec(next);
    setRestoreRevision((n) => n + 1);
  }
  const [job, setJob] = useState<Job | null>(null),
    [selectedId, setSelectedId] = useState<string | null>(() =>
      pendingJob ? null : localStorage.getItem("quantum-lab.job"),
    );
  const [events, setEvents] = useState<JobEvent[]>([]),
    [tabOverride, setTab] = useState<Tab | null>(null),
    [expert, setExpert] = useState(
      () => localStorage.getItem("quantum-lab.mode") === "expert",
    ),
    [error, setError] = useState(""),
    [connectionError, setConnectionError] = useState(""),
    [jobReadError, setJobReadError] = useState(""),
    [online, setOnline] = useState(false),
    [submitting, setSubmitting] = useState(false),
    [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    localStorage.setItem("quantum-lab.mode", expert ? "expert" : "learner");
  }, [expert]);
  // Resolve defaults after loading stored jobs without overwriting manual tab changes on refresh.
  const tab = tabOverride ?? initialResultTab(job?.spec);
  const [qeSeriesDraft, setQeSeriesDraft] = useState<Spec | null>(null);
  const qeSeriesHeading = useRef<HTMLHeadingElement>(null);
  const focusQeSeriesHeading = useRef(false);
  useEffect(() => {
    if (tab === "qe-convergence" && focusQeSeriesHeading.current) {
      focusQeSeriesHeading.current = false;
      qeSeriesHeading.current?.focus({ preventScroll: true });
      qeSeriesHeading.current?.scrollIntoView({ block: "start" });
    }
  }, [tab, qeSeriesDraft]);
  const historyTrigger = useRef<HTMLButtonElement>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = historyDialog.current;
    if (historyOpen && dialog && !dialog.open) dialog.showModal();
  }, [historyOpen]);
  function closeHistory() {
    historyDialog.current?.close();
    setHistoryOpen(false);
    historyTrigger.current?.focus();
  }
  const [selectedEvent, setSelectedEvent] = useState<number | null>(null),
    [geometryStep, setGeometryStep] = useState(-1),
    [logsOpen, setLogsOpen] = useState(false);
  const [volumeRequest, setVolumeRequest] = useState<VolumeRequest>({
      kind: "density",
      index: 0,
      spin: 0,
      grid: 40,
    }),
    [volumeJob, setVolumeJob] = useState<Job | null>(null),
    [cube, setCube] = useState<string | null>(null),
    [cubeKind, setCubeKind] = useState("density"),
    [iso, setIso] = useState(0.04),
    [volumeBusy, setVolumeBusy] = useState(false);
  const refreshJobs = useCallback(async () => {
    try {
      setJobs(await api<Job[]>("/jobs"));
    } catch {
      /* selected job fetch reports connection errors */
    }
  }, []);
  useEffect(() => {
    let alive = true;
    let loadedCatalog = false;
    let checking = false;
    async function refreshConnection() {
      if (checking) return;
      checking = true;
      void refreshJobs();
      try {
        if (!loadedCatalog) {
          const [e, c] = await Promise.all([
            api<Example[]>("/examples"),
            api<Catalog>("/catalog"),
            api("/health"),
          ]);
          if (!alive) return;
          setExamples(e);
          setCatalog(c);
          loadedCatalog = true;
        } else {
          await api("/health");
          if (!alive) return;
        }
        setOnline(true);
        setConnectionError("");
      } catch (reason) {
        if (!alive) return;
        loadedCatalog = false;
        setOnline(false);
        setConnectionError(
          `계산 서버 연결을 다시 확인하고 있습니다. ${apiErrorText(reason)}`,
        );
      } finally {
        checking = false;
      }
    }
    void refreshConnection();
    const interval = setInterval(refreshConnection, 4000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [refreshJobs]);
  useEffect(() => {
    setJob(null);
    setEvents([]);
    setSelectedEvent(null);
    setGeometryStep(-1);
    setCube(null);
    setVolumeJob(null);
    setVolumeBusy(false);
    setVolumeRequest({ kind: "density", index: 0, spin: 0, grid: 40 });
    setJobReadError("");
    if (!selectedId) {
      setJob(null);
      localStorage.removeItem("quantum-lab.job");
      return;
    }
    localStorage.setItem("quantum-lab.job", selectedId);
    let alive = true;
    let source: EventSource | null = null;
    let initialized = false;
    let refreshing = false;
    function watchEvents(jobId: string) {
      source = new EventSource(`/api/jobs/${jobId}/events`);
      const receive = (message: MessageEvent) => {
        if (!alive) return;
        try {
          const event: JobEvent = JSON.parse(message.data);
          setEvents((old) =>
            old.some((e) => e.seq === event.seq)
              ? old
              : [...old, event].sort((a, b) => a.seq - b.seq),
          );
          if (event.type === "status") {
            if (TERMINAL.has(String(event.data.status))) source?.close();
            void update();
            void refreshJobs();
          }
        } catch {
          /* SSE heartbeat */
        }
      };
      source.onmessage = receive;
      [
        "status",
        "scf_iteration",
        "optimization_step",
        "correlation_iteration",
        "ir_displacement",
        "stage",
        "warning",
      ].forEach((t) => source?.addEventListener(t, receive as EventListener));
    }
    async function update() {
      if (refreshing) return;
      refreshing = true;
      try {
        const j = await api<Job>(`/jobs/${selectedId}`);
        if (!alive) return;
        if (!initialized) {
          const history = await api<JobEvent[]>(`/jobs/${selectedId}/history`);
          if (!alive) return;
          setEvents(history);
          restoreSpec({ ...j.spec });
          initialized = true;
          if (!TERMINAL.has(j.status)) watchEvents(j.id);
        }
        setJob((previous) =>
          previous?.id === j.id &&
          previous.updated_at === j.updated_at &&
          previous.status === j.status &&
          JSON.stringify(previous.result) === JSON.stringify(j.result)
            ? previous
            : j,
        );
        setJobReadError("");
      } catch (reason) {
        if (!alive) return;
        if (reason instanceof ApiError && reason.status === 404) {
          setSelectedId(null);
          setError(
            "이 저장소에서 이전 작업을 찾을 수 없습니다. 계산 기록을 열거나 새 계산을 시작하세요.",
          );
        } else {
          setJobReadError(
            `계산 기록을 다시 불러오고 있습니다. ${apiErrorText(reason)}`,
          );
        }
      } finally {
        refreshing = false;
      }
    }
    void update();
    const poll = setInterval(update, 2500);
    return () => {
      alive = false;
      source?.close();
      clearInterval(poll);
    };
  }, [selectedId, refreshJobs]);
  useEffect(() => {
    if (!volumeJob || volumeJob.spec.parent_job_id !== selectedId) return;
    let alive = true;
    let interval: ReturnType<typeof setInterval> | undefined;
    const handle = async (j: Job) => {
      if (!alive) return;
      if (TERMINAL.has(j.status)) {
        if (interval) clearInterval(interval);
        setVolumeBusy(false);
        if (j.status === "succeeded" && j.result?.artifact) {
          const response = await fetch(
            `/api/jobs/${j.id}/artifacts/${encodeURIComponent(j.result.artifact)}`,
          );
          if (!response.ok) throw new Error("격자 파일을 불러오지 못했습니다.");
          const text = await response.text();
          if (alive) {
            setCube(text);
            setCubeKind(j.spec.volume?.kind ?? "density");
            setVolumeJob(j);
          }
        } else setError(j.error ?? "3D 격자 생성이 완료되지 않았습니다.");
      } else setVolumeJob(j);
    };
    const fail = (e: unknown) => {
      if (alive) {
        setVolumeBusy(false);
        setError(String(e));
      }
    };
    if (TERMINAL.has(volumeJob.status)) void handle(volumeJob).catch(fail);
    else
      interval = setInterval(() => {
        void api<Job>(`/jobs/${volumeJob.id}`).then(handle).catch(fail);
      }, 1000);
    return () => {
      alive = false;
      if (interval) clearInterval(interval);
    };
  }, [volumeJob?.id, selectedId]);
  const draftRevision = useRef(0);
  function forgetPendingJob() {
    writeJobSubmission(null);
    setPendingJob(null);
  }
  function detachSelectedJob() {
    draftRevision.current++;
    if (pendingJob) forgetPendingJob();
    setSelectedId(null);
    setJob(null);
    setQeSeriesDraft(null);
    setTab(null);
    setError("");
  }
  function openSavedJob(id: string) {
    draftRevision.current++;
    if (pendingJob) forgetPendingJob();
    if (id !== selectedId) setJob(null);
    setSelectedId(id);
    setTab(null);
    setHistoryOpen(false);
    openView("workbench", "result");
  }
  async function run(s: Spec) {
    if (submissionInFlight.current) return;
    const request = pendingJob ?? { key: crypto.randomUUID(), spec: s };
    const revision = draftRevision.current;
    submissionInFlight.current = true;
    writeJobSubmission(request);
    setPendingJob(request);
    setSubmitting(true);
    setError("");
    try {
      const created = await api<Job>("/jobs", {
        method: "POST",
        headers: { "Idempotency-Key": request.key },
        body: JSON.stringify(request.spec),
      });
      if (!created?.id || !created.spec)
        throw new Error("서버에서 계산 번호를 받지 못했습니다.");
      void refreshJobs();
      if (draftRevision.current !== revision) return;
      localStorage.setItem("quantum-lab.job", created.id);
      forgetPendingJob();
      setJob(created);
      setSelectedId(created.id);
      setTab(null);
    } catch (e) {
      if (draftRevision.current !== revision) return;
      if (
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        e.status !== 408
      )
        forgetPendingJob();
      setError(apiErrorText(e));
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  }
  const reusableStructure = job ? finalStructureForReuse(job) : null;
  function prepareStoredStructure(geometry: StoredStructure, name: string) {
    if (!job) return;
    detachSelectedJob();
    restoreSpec(singlePointFromStructure(job.spec, geometry, name));
  }
  async function cancel() {
    if (!job) return;
    try {
      const cancelled = await api<Job>(`/jobs/${job.id}/cancel`, {
        method: "POST",
      });
      setJob((previous) =>
        previous?.id === cancelled.id ? cancelled : previous,
      );
      void refreshJobs();
    } catch (e) {
      setError(String(e));
    }
  }
  async function volume() {
    if (!job) return;
    setGeometryStep(-1);
    setVolumeJob(null);
    setVolumeBusy(true);
    setCube(null);
    setError("");
    try {
      const created = await api<Job>(`/jobs/${job.id}/volumes`, {
        method: "POST",
        body: JSON.stringify(volumeRequest),
      });
      setVolumeJob(created);
    } catch (e) {
      setVolumeBusy(false);
      setError(String(e));
    }
  }
  const activeSpec = job?.spec ?? draft.currentInput,
    result = job?.result;
  const trialDistance =
    activeSpec.charge === 0 && activeSpec.spin === 0
      ? hydrogenDistance(activeSpec)
      : undefined;
  const espresso = activeSpec.crystal_engine === "espresso";
  const canCompareQe =
    espresso &&
    activeSpec.task === "single_point" &&
    !activeSpec.qe_starting_magnetizations &&
    !activeSpec.qe_relativistic;
  const running = !!job && !TERMINAL.has(job.status);
  const learnerPreview =
    !expert && !selectedId && !job && !pendingJob && !submitting;
  const firstHydrogenRun = pristineDraft && spec === defaultSpec && !selectedId;
  function prepareInput(next: Spec) {
    setPristineDraft(false);
    detachSelectedJob();
    restoreSpec(next);
    if (view !== "workbench") openView("workbench");
    requestAnimationFrame(() => {
      document
        .getElementById("settings-start")
        ?.scrollIntoView({ block: "start" });
      document
        .querySelector<HTMLElement>(".settings-panel .run-button")
        ?.focus({ preventScroll: true });
    });
  }
  function moveHydrogen(length: number) {
    const [a, b] = spec.atoms;
    const delta = b.position.map((x, i) => x - a.position[i]);
    const norm = Math.hypot(...delta);
    if (norm < 1e-8) return;
    setPristineDraft(false);
    detachSelectedJob();
    setSpec({
      ...spec,
      atoms: [
        a,
        {
          ...b,
          position: a.position.map((x, i) => x + (delta[i] * length) / norm),
        },
      ],
    });
  }
  const loadingJob = !!selectedId && !job && !error;
  const learnerStatus = submitting
    ? "계산 요청을 보내는 중"
    : job
      ? `${job.spec.name} · ${jobStatusLabel(job)}`
      : loadingJob
        ? "계산 상태를 불러오는 중"
        : "";
  const waterDipole =
    !expert &&
    job?.status === "succeeded" &&
    job.spec.domain === "molecule" &&
    job.spec.charge === 0 &&
    job.spec.atoms.length === 3 &&
    job.spec.atoms.filter(({ symbol }) => symbol === "H").length === 2 &&
    job.spec.atoms.some(({ symbol }) => symbol === "O")
      ? result?.properties?.dipole_magnitude_debye
      : undefined;
  const iterations = useMemo(
    () => events.filter((e) => e.type === "scf_iteration"),
    [events],
  );
  const optimization = useMemo<OptimizationStep[]>(
    () =>
      result?.optimization ??
      events
        .filter((e) => e.type === "optimization_step")
        .map((e) => e.data as unknown as OptimizationStep),
    [events, result],
  );
  const geometry = geometryStep >= 0 ? optimization[geometryStep] : undefined;
  const atoms = geometry?.atoms ?? result?.atoms ?? activeSpec.atoms,
    lattice = geometry?.lattice ?? result?.lattice ?? activeSpec.lattice;
  const spinNote =
    job?.spec.domain === "molecule" &&
    spinAdvisory(job.spec.atoms, job.spec.charge, job.spec.spin);
  const headline = workflowMetric(result);
  const checkConditions =
    result?.analysis?.kind === "convergence" &&
    (!result.analysis.passed ||
      (result.analysis.axis === "basis" &&
        result.analysis.distinct_settings == null));
  const energy =
    result?.energy_hartree ??
    (["population", "analysis", "emission", "pes_scan"].includes(
      activeSpec.task,
    ) || activeSpec.dispersion
      ? undefined
      : (iterations.at(-1)?.data.energy_hartree as number | undefined));
  const selectedIteration = useCallback(
    (e: JobEvent) => {
      setSelectedEvent(e.seq);
      if (typeof e.data.optimization_step === "number") {
        const index = optimization.findIndex(
          (s) => s.step === e.data.optimization_step,
        );
        if (index >= 0) {
          setGeometryStep(index);
          setCube(null);
        }
      }
    },
    [optimization],
  );
  const stage = events.filter((e) => e.type === "stage").at(-1)?.data;
  const visibleJobs = jobs.filter((j) => j.spec?.task !== "volume");
  return (
    <div className={"app-shell " + (expert ? "expert-mode" : "learner-mode")}>
      <a
        className="skip-link"
        href={view === "workbench" ? "#workbench-preview" : "#work-area"}
      >
        본문으로 이동
      </a>
      <header className="topbar">
        <div className="brand">
          <img src="./favicon.svg" width={34} height={34} alt="" />
          Quantum Lab
        </div>
        <nav className="workspace-navigation" aria-label="작업 공간">
          <button
            className={view === "workbench" ? "active" : ""}
            aria-current={view === "workbench" ? "page" : undefined}
            onClick={() => openView("workbench")}
          >
            계산 작업
          </button>
          <button
            className={view === "lab" ? "active" : ""}
            aria-current={view === "lab" ? "page" : undefined}
            onClick={() => {
              setGuidedExperiment(undefined);
              openView("lab");
            }}
          >
            학습 실험
          </button>
          <button
            className={view === "guide" ? "active" : ""}
            aria-current={view === "guide" ? "page" : undefined}
            onClick={() => openView("guide")}
          >
            빠른 체험
          </button>
        </nav>
        <div className="header-right">
          <span className={`connection ${online ? "connected" : ""}`}>
            <i />
            {online ? "로컬 엔진 연결됨" : "연결 확인 중"}
          </span>
          <div className="mode-switch">
            <button
              className={!expert ? "selected" : ""}
              aria-pressed={!expert}
              onClick={() => setExpert(false)}
            >
              학습
            </button>
            <button
              className={expert ? "selected" : ""}
              aria-pressed={expert}
              onClick={() => setExpert(true)}
            >
              전문가
            </button>
          </div>
          <button
            className={`icon-button history-toggle ${historyOpen ? "selected" : ""}`}
            aria-label="계산 기록 열기"
            aria-haspopup="dialog"
            aria-expanded={historyOpen}
            ref={historyTrigger}
            onClick={() => setHistoryOpen(true)}
          >
            <History size={19} />
            <span>기록</span>
          </button>
        </div>
      </header>
      {(error || connectionError || jobReadError) && (
        <div className="error-banner" role="alert">
          <CircleHelp size={18} />
          <span>{error || connectionError || jobReadError}</span>
          <button
            className="icon-button"
            aria-label="알림 닫기"
            onClick={() => {
              if (error) setError("");
              else if (connectionError) setConnectionError("");
              else setJobReadError("");
            }}
          >
            <X size={17} />
          </button>
        </div>
      )}
      {view !== "workbench" && <div id="work-area" tabIndex={-1} />}
      {view === "guide" ? (
        <HydrogenGuide
          initialHydrogen={
            trialDistance === undefined
              ? undefined
              : {
                  distance: trialDistance,
                  method: activeSpec.method === "FCI" ? "fci" : "rhf",
                }
          }
          onUseMolecule={
            !running && !pendingJob && !submitting && !loadingJob
              ? (atoms, method) =>
                  prepareInput({
                    ...defaultSpec,
                    name: method
                      ? `빠른 체험 · H₂ · ${method.toUpperCase()}`
                      : "빠른 체험 · 분자 에너지",
                    method: method === "fci" ? "FCI" : "HF",
                    atoms,
                  })
              : undefined
          }
          onOpenLiveExperiment={() => {
            setGuidedExperiment({
              id: HYDROGEN_EXPERIMENT_ID,
              name: "수소 분자의 결합 거리 비교",
            });
            openView("lab");
          }}
          onOpenWaterExperiment={prepareWaterSeries}
        />
      ) : view === "lab" ? (
        <ExperimentLab
          initialTemplate={guidedExperiment}
          onOpenJob={openSavedJob}
        />
      ) : (
        <div className={"workspace" + (learnerPreview ? " is-preview" : "")}>
          <Settings
            spec={spec}
            restoreRevision={restoreRevision}
            setSpec={setSpec}
            edits={edits}
            setEdits={setEdits}
            draft={draft}
            onOpenJob={openSavedJob}
            examples={examples}
            catalog={catalog}
            expert={expert}
            firstHydrogenRun={firstHydrogenRun}
            learnerStatus={learnerStatus}
            retrySubmission={!!pendingJob && !submitting}
            onShowResult={
              job && TERMINAL.has(job.status)
                ? () => {
                    workbenchTitle.current?.focus({ preventScroll: true });
                    workbenchTitle.current?.scrollIntoView({ block: "start" });
                  }
                : undefined
            }
            onDraftChange={() => {
              setPristineDraft(false);
              detachSelectedJob();
            }}
            onRun={(s) => void run(s)}
            onPrepareWaterSeries={prepareWaterSeries}
            onPrepareQeConvergence={(s) => {
              detachSelectedJob();
              setQeSeriesDraft(s);
              focusQeSeriesHeading.current = true;
              setTab("qe-convergence");
            }}
            busy={submitting || (!expert && (running || loadingJob))}
            onError={setError}
          />
          <main className="main-workspace" id="workbench-preview" tabIndex={-1}>
            <div className="workspace-heading">
              <div>
                <div className="breadcrumb">
                  {activeSpec.domain === "crystal" ? "결정 계산" : "분자 계산"}
                  <span> / {job ? "저장된 작업" : "새 입력"}</span>
                  {learnerPreview && (
                    <span className="preview-status" data-testid="job-status">
                      계산 준비
                    </span>
                  )}
                </div>
                <h1 ref={workbenchTitle} tabIndex={-1}>
                  {learnerPreview && firstHydrogenRun
                    ? "수소 분자의 에너지 구하기"
                    : (job?.spec.name ?? spec.name)}
                </h1>
              </div>
              <div className="heading-actions">
                {job ? (
                  <>
                    <div
                      className="job-tools"
                      role="group"
                      aria-label="계산 도구"
                    >
                      {!expert && <Glossary />}
                      <button
                        className="secondary-button"
                        onClick={() => {
                          restoreSpec({ ...job.spec });
                          detachSelectedJob();
                        }}
                      >
                        <Copy size={14} />
                        조건 복사
                      </button>
                      {reusableStructure && (
                        <button
                          className="secondary-button"
                          onClick={() =>
                            prepareStoredStructure(
                              reusableStructure.geometry,
                              reusableStructure.name,
                            )
                          }
                        >
                          {reusableStructure.label}
                        </button>
                      )}
                    </div>
                    <div
                      className="job-tools job-files"
                      role="group"
                      aria-label="결과 파일"
                    >
                      <a
                        className="secondary-button"
                        href={`/api/jobs/${job.id}/export?format=json`}
                        title={`${job.spec.name} · ${job.id} 결과 저장`}
                        download
                      >
                        <ArrowDownToLine size={14} />
                        결과 저장 · JSON
                      </a>
                      <a
                        className="secondary-button"
                        href={`/api/jobs/${job.id}/report`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        계산 보고서
                      </a>
                      {TERMINAL.has(job.status) && (
                        <a
                          className="secondary-button"
                          href={`/api/jobs/${job.id}/bundle`}
                          download
                        >
                          재현 자료 ZIP
                        </a>
                      )}
                    </div>
                  </>
                ) : (
                  !expert && <Glossary />
                )}
              </div>
            </div>
            {!expert && (
              <Steps
                completed={!!job && TERMINAL.has(job.status)}
                active={!!selectedId || submitting}
              />
            )}
            {!learnerPreview && (
              <div className="metrics-row">
                <div className="metric">
                  <span className="metric-label">
                    <Activity size={14} /> {headline?.label ?? "전체 에너지"}
                  </span>
                  <div
                    className="metric-value"
                    data-testid={headline ? "workflow-value" : "energy"}
                  >
                    {headline?.value ??
                      (typeof energy === "number" ? energy.toFixed(8) : "—")}
                    <small>{headline?.unit ?? "Eh"}</small>
                  </div>
                  <span className="metric-detail">
                    {headline?.detail ??
                      (result?.energy_hartree != null
                        ? activeSpec.task === "irc"
                          ? "IRC 시작 구조의 전자 에너지"
                          : activeSpec.task === "molecular_dynamics"
                            ? "에너지를 마지막으로 계산한 구조"
                            : "엔진의 최종 결과"
                        : [
                              "population",
                              "analysis",
                              "emission",
                              "pes_scan",
                            ].includes(activeSpec.task)
                          ? "세부 값은 연구 계산 결과에서 확인"
                          : !selectedId
                            ? "계산 후 에너지가 표시됩니다."
                            : activeSpec.dispersion
                              ? "분산 보정 후 총에너지"
                              : "SCF 중간값 · 수렴 후 최종값 확정")}
                  </span>
                  {!expert && !headline && (
                    <span className="metric-detail">
                      Eh는 에너지 단위 하트리입니다.
                    </span>
                  )}
                </div>
                <div className="metric">
                  <span className="metric-label">
                    <AtomIcon size={14} /> 계산 조건
                  </span>
                  <div className="metric-value compact">
                    {activeSpec.analysis?.kind === "ehrenfest"
                      ? "FCI · 에렌페스트"
                      : activeSpec.analysis?.kind === "dmrg"
                        ? "DMRG-CASCI"
                        : activeSpec.method === "DFT"
                          ? activeSpec.functional
                          : activeSpec.task === "educational_rhf"
                            ? "자체 RHF"
                            : activeSpec.method === "HF"
                              ? "Hartree–Fock"
                              : activeSpec.method}
                  </div>
                  <span className="metric-detail">
                    {espresso
                      ? `평면파 · ${activeSpec.qe_ecutwfc_ry ?? 40} / ${activeSpec.qe_ecutrho_ry ?? 320} Ry`
                      : basisSummary(activeSpec)}{" "}
                    · {taskLabels[activeSpec.task]}
                  </span>
                </div>
                <div className="metric">
                  <span className="metric-label">
                    <Radio size={14} /> 실행 상태
                  </span>
                  <div
                    className={`status-value ${checkConditions ? "review" : (job?.status ?? "idle")}`}
                    data-testid="job-status"
                  >
                    {running ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : job?.status === "succeeded" && !checkConditions ? (
                      <Check size={17} />
                    ) : (
                      <span className="status-dot" />
                    )}
                    {job ? jobStatusLabel(job) : "계산 준비"}
                  </div>
                  <span className="metric-detail">
                    {running
                      ? String(stage?.message ?? "계산을 수행하고 있습니다")
                      : job?.status === "succeeded"
                        ? job.spec.task === "analysis"
                          ? result?.analysis?.kind === "convergence"
                            ? "SCF 계산 완료 · 물성 변화량 판정"
                            : "연구 계산 결과에서 세부 판정 확인"
                          : "수렴 기준 충족 · 결과 확인 가능"
                        : job
                          ? "중간 결과와 진단을 확인하세요"
                          : "CPU 계산 · 클라우드 전송 없음"}
                  </span>
                </div>
              </div>
            )}
            {!expert && job?.status === "succeeded" && (
              <section className="learner-result-note" aria-label="결과 읽기">
                <p data-testid="learner-convergence-note">
                  {job.spec.task === "analysis"
                    ? "연구 계산 결과에서 계산 조건과 물성별 판정을 확인하세요."
                    : "수렴은 반복 계산의 변화가 설정한 기준 안으로 작아졌다는 뜻입니다. 실험값과 얼마나 맞는지는 계산 방법·기저·격자를 따로 확인해야 합니다."}
                </p>
                {job.spec.atoms.length === 2 &&
                  job.spec.atoms.every((atom) => atom.symbol === "H") && (
                    <button
                      type="button"
                      className="text-button hydrogen-guide-after-run"
                      onClick={() => openView("guide")}
                    >
                      수소 분자의 결합 거리 체험 열기
                    </button>
                  )}
                {typeof waterDipole === "number" &&
                  Number.isFinite(waterDipole) && (
                    <details className="learner-result-question">
                      <summary>물 분자에서 전하는 얼마나 치우칠까요?</summary>
                      <p>
                        이 계산에서 물의 쌍극자 크기는 {waterDipole.toFixed(3)}{" "}
                        D입니다. 쌍극자는 양전하와 음전하의 중심이 어긋난 정도를
                        나타냅니다. D는 쌍극자의 단위인 데바이입니다.
                      </p>
                    </details>
                  )}
              </section>
            )}
            {job?.error && (
              <div className="job-error" role="alert">
                <strong>계산 진단</strong>
                {job.error}
              </div>
            )}
            {spinNote && (
              <aside className="spin-advisory" aria-label="전자 상태 확인">
                {spinNote}
              </aside>
            )}
            {!!result?.warnings?.length && (
              <details className="result-notes">
                <summary>
                  계산 조건과 해석 · {new Set(result.warnings).size}개 확인 사항
                </summary>
                <ul>
                  {[...new Set(result.warnings)].map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </details>
            )}
            <div className="visual-grid">
              <section className="panel structure-panel">
                <div className="panel-heading">
                  <div>
                    <h2>
                      {activeSpec.domain === "crystal"
                        ? "결정 구조"
                        : "분자 구조"}{" "}
                      <span className="count-pill">원자 {atoms.length}개</span>
                    </h2>
                  </div>
                  <span className="small-tag">
                    {geometry
                      ? `최적화 ${geometry.step}단계`
                      : result?.atoms
                        ? resultStructureLabel(activeSpec.task)
                        : "입력 구조"}
                  </span>
                </div>
                {!job && (draft.coordinateError || draft.latticeError) ? (
                  <p className="science-note">
                    구조 입력을 완성하면 여기에 표시됩니다.
                  </p>
                ) : (
                  <Viewer
                    atoms={atoms}
                    lattice={lattice}
                    cube={cube}
                    kind={cubeKind}
                    iso={iso}
                  />
                )}
                {optimization.length > 0 && (
                  <div className="geometry-control">
                    <label>
                      최적화 단계 <strong>{geometry?.step ?? "최종"}</strong>
                      <input
                        aria-label="최적화 단계 선택"
                        type="range"
                        min={-1}
                        max={optimization.length - 1}
                        value={geometryStep}
                        onChange={(e) => {
                          setGeometryStep(Number(e.target.value));
                          setCube(null);
                        }}
                      />
                    </label>
                    <small>구조 최적화 단계는 실제 시간과 다릅니다.</small>
                  </div>
                )}
                {!learnerPreview &&
                  !espresso &&
                  !["population", "analysis", "emission", "pes_scan"].includes(
                    activeSpec.task,
                  ) && (
                    <div className="volume-tools">
                      {result?.density_reference &&
                        CORRELATED_METHODS.includes(activeSpec.method) && (
                          <p className="science-note">
                            표시하는 밀도와 오비탈: {result.density_reference}.
                            전체 상관 에너지와 계산 수준이 다릅니다.
                          </p>
                        )}
                      <div className="volume-title">
                        <Maximize2 size={13} />
                        전자밀도와 오비탈<small>수렴 후 격자 생성</small>
                      </div>
                      <div className="volume-row">
                        <select
                          aria-label="3D 표시 종류"
                          value={volumeRequest.kind}
                          onChange={(e) =>
                            setVolumeRequest({
                              ...volumeRequest,
                              kind: e.target.value as VolumeRequest["kind"],
                              index: 0,
                            })
                          }
                        >
                          <option value="density">전자밀도</option>
                          {activeSpec.domain === "molecule" && (
                            <>
                              <option value="orbital">분자 오비탈</option>
                              {!!result?.excitations?.length && (
                                <>
                                  <option value="nto_hole">NTO · hole</option>
                                  <option value="nto_particle">
                                    NTO · particle
                                  </option>
                                </>
                              )}
                            </>
                          )}
                        </select>
                        {volumeRequest.kind !== "density" && (
                          <input
                            type="number"
                            aria-label={
                              volumeRequest.kind === "orbital"
                                ? "오비탈 번호"
                                : "NTO 상태 번호"
                            }
                            title={
                              volumeRequest.kind === "orbital"
                                ? "오비탈 번호 (1부터)"
                                : "여기 상태 번호 (1부터)"
                            }
                            min={1}
                            value={volumeRequest.index + 1}
                            onChange={(e) =>
                              setVolumeRequest({
                                ...volumeRequest,
                                index: Math.max(0, Number(e.target.value) - 1),
                              })
                            }
                          />
                        )}
                        <button
                          className="secondary-button"
                          disabled={job?.status !== "succeeded" || volumeBusy}
                          onClick={() => void volume()}
                        >
                          {volumeBusy ? (
                            <LoaderCircle className="spin" size={13} />
                          ) : (
                            <Layers3 size={13} />
                          )}
                          격자 생성
                        </button>
                      </div>
                      {expert && (
                        <div className="field-row">
                          <label className="field">
                            격자 해상도
                            <input
                              type="number"
                              min={20}
                              max={80}
                              step={10}
                              value={volumeRequest.grid}
                              onChange={(e) =>
                                setVolumeRequest({
                                  ...volumeRequest,
                                  grid: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                          {activeSpec.domain === "molecule" &&
                            !activeSpec.restricted && (
                              <label className="field">
                                스핀 채널
                                <select
                                  value={volumeRequest.spin}
                                  onChange={(e) =>
                                    setVolumeRequest({
                                      ...volumeRequest,
                                      spin: Number(e.target.value),
                                    })
                                  }
                                >
                                  <option value={0}>α</option>
                                  <option value={1}>β</option>
                                </select>
                              </label>
                            )}
                        </div>
                      )}
                      {volumeBusy && (
                        <small className="volume-progress">
                          {volumeJob
                            ? statusLabels[volumeJob.status]
                            : "등록 중"}{" "}
                          · 계산 대기열에서 격자를 생성합니다.
                        </small>
                      )}
                      {cube && (
                        <>
                          <label className="iso-control">
                            등가면 값
                            <input
                              aria-label="등가면 값"
                              type="range"
                              min={0.005}
                              max={0.15}
                              step={0.005}
                              value={iso}
                              onChange={(e) => setIso(Number(e.target.value))}
                            />
                            <span>{iso.toFixed(3)}</span>
                            <button
                              className="text-button"
                              onClick={() => setCube(null)}
                            >
                              숨기기
                            </button>
                          </label>
                          <p className="volume-legend">
                            <i className="positive" />{" "}
                            {cubeKind === "density" ? "양의 밀도" : "양의 위상"}{" "}
                            {cubeKind !== "density" && (
                              <>
                                <i className="negative" /> 음의 위상
                              </>
                            )}
                            <a
                              href={`/api/jobs/${volumeJob?.id}/artifacts/${volumeJob?.result?.artifact}`}
                              download
                            >
                              CUBE 저장
                            </a>
                          </p>
                          {activeSpec.domain === "crystal" && (
                            <small>
                              가상퍼텐셜의 원자가 전자밀도이며 코어 전자를
                              포함하지 않습니다.
                            </small>
                          )}
                        </>
                      )}
                    </div>
                  )}
              </section>
              {learnerPreview ? (
                <GuidePanel
                  spec={activeSpec}
                  editable={edits.coordinates == null && !draft.coordinateError}
                  distanceChange={moveHydrogen}
                  onLearn={() => openView("guide")}
                />
              ) : (
                <section className="panel convergence-panel">
                  {result?.analysis ||
                  result?.population ||
                  result?.emission ? (
                    <WorkflowChart result={result} />
                  ) : (
                    <Convergence
                      draft={!selectedId ? spec : undefined}
                      events={events}
                      selected={selectedEvent}
                      onSelect={selectedIteration}
                    />
                  )}
                  {activeSpec.dispersion && (
                    <p className="science-note">
                      SCF 반복 에너지는 D3(BJ) 성분을 제외합니다. 구조 최적화
                      단계와 최종 총에너지에는 분산 보정이 포함됩니다.
                    </p>
                  )}
                  {activeSpec.task !== "analysis" &&
                    CORRELATED_METHODS.includes(activeSpec.method) && (
                      <p className="science-note">
                        이 그래프는 RHF 기준 상태의 SCF입니다. 상관 풀이기의
                        에너지와 수렴은 아래 전자 상관 탭에서 확인하세요.
                      </p>
                    )}
                  {running && (
                    <div className="live-footer">
                      <span>
                        <i className="live-dot" />
                        실제 계산 이벤트를 수신합니다
                      </span>
                      <button
                        className="stop-button"
                        onClick={() => void cancel()}
                      >
                        <Square size={11} fill="currentColor" />
                        계산 취소
                      </button>
                    </div>
                  )}
                  {!running && (
                    <div className="live-footer">
                      <span>
                        <Cpu size={13} />
                        {result?.engine
                          ? `${result.engine.name} ${result.engine.version ?? ""}`
                          : espresso
                            ? "Quantum ESPRESSO"
                            : activeSpec.task === "educational_rhf"
                              ? "Quantum Lab · RHF"
                              : "PySCF · CPU"}
                      </span>
                      {job && (
                        <button
                          className="text-button"
                          aria-expanded={logsOpen}
                          onClick={() => setLogsOpen((v) => !v)}
                        >
                          계산 기록 <ChevronDown size={12} />
                        </button>
                      )}
                    </div>
                  )}
                  {job && logsOpen && (
                    <div className="event-log">
                      {events.slice(-60).map((e) => (
                        <div key={e.seq}>
                          <span>
                            #{e.seq} {e.type}
                          </span>
                          <code>{JSON.stringify(e.data)}</code>
                        </div>
                      ))}
                      {job && (
                        <a
                          href={`/api/jobs/${job.id}/artifacts/engine.log`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          전체 엔진 로그 열기
                        </a>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
            {learnerPreview && (
              <StarterExamples examples={examples} choose={prepareInput} />
            )}
            <section className="panel result-panel">
              <nav className="result-tabs" aria-label="결과 탐색">
                {tabs
                  .filter((t) => {
                    if (t.id === "research") return isResearchSpec(activeSpec);
                    if (t.id === "qe-convergence") return canCompareQe;
                    if (espresso && ["bands", "materials"].includes(t.id))
                      return false;
                    if (activeSpec.domain === "crystal")
                      return ![
                        "orbitals",
                        "excitations",
                        "properties",
                        "vibrations",
                        "correlation",
                      ].includes(t.id);
                    if (["bands", "materials"].includes(t.id)) return false;
                    if (t.id === "correlation")
                      return (
                        CORRELATED_METHODS.includes(activeSpec.method) ||
                        !!result?.correlation
                      );
                    if (t.id === "vibrations")
                      return (
                        activeSpec.task === "frequencies" ||
                        !!result?.vibrations
                      );
                    return true;
                  })
                  .map((t) => (
                    <button
                      key={t.id}
                      aria-current={tab === t.id ? "true" : undefined}
                      className={tab === t.id ? "active" : ""}
                      onClick={() => setTab(t.id)}
                    >
                      {t.id === "learn" && <BookOpen size={14} />} {t.label}
                    </button>
                  ))}
              </nav>
              <div className="result-content">
                {tab === "convergence" ? (
                  <div className="overview">
                    <div>
                      <h2>최근 SCF 반복</h2>
                      <p>
                        {iterations.length
                          ? "최근 기록 5개입니다. 반복 번호를 선택하면 그래프에서 해당 지점을 확인할 수 있습니다."
                          : "계산을 시작하면 반복별 에너지와 수렴 지표가 이곳에 기록됩니다."}
                      </p>
                      <button
                        className="text-button"
                        onClick={() => setTab("learn")}
                      >
                        SCF와 수렴 기준 설명 <BookOpen size={14} />
                      </button>
                    </div>
                    {iterations.length > 0 && (
                      <div className="table-wrap recent-iterations">
                        <table>
                          <thead>
                            <tr>
                              <th>반복</th>
                              <th>에너지 / Eh</th>
                              <th>ΔE / Eh</th>
                              <th>밀도 변화</th>
                            </tr>
                          </thead>
                          <tbody>
                            {iterations.slice(-5).map((event) => (
                              <tr
                                key={event.seq}
                                className={
                                  selectedEvent === event.seq
                                    ? "selected-row"
                                    : ""
                                }
                              >
                                <td>
                                  <button
                                    className="text-button"
                                    onClick={() => selectedIteration(event)}
                                  >
                                    {String(event.data.iteration)}
                                  </button>
                                </td>
                                <td>
                                  {typeof event.data.energy_hartree === "number"
                                    ? event.data.energy_hartree.toFixed(9)
                                    : "—"}
                                </td>
                                <td>
                                  {typeof event.data.delta_energy === "number"
                                    ? event.data.delta_energy.toExponential(3)
                                    : "—"}
                                </td>
                                <td>
                                  {typeof event.data.density_change === "number"
                                    ? event.data.density_change.toExponential(3)
                                    : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {optimization.length > 0 && (
                      <div className="optimization-chart">
                        <Chart
                          data={[
                            {
                              x: optimization.map((s) => s.step),
                              y: optimization.map((s) => s.energy_hartree),
                              type: "scatter",
                              mode: "lines+markers",
                              line: { color: plotColors.primary },
                            },
                          ]}
                          xTitle="구조 최적화 단계 (시간 아님)"
                          yTitle="Energy / Eh"
                          onPoint={(i) => {
                            setGeometryStep(i);
                            setCube(null);
                          }}
                        />
                      </div>
                    )}
                  </div>
                ) : tab === "orbitals" ? (
                  <>
                    {result?.orbital_reference &&
                      CORRELATED_METHODS.includes(activeSpec.method) && (
                        <p className="science-note">
                          오비탈 기준: {result.orbital_reference}. 오비탈
                          에너지를 상관 계산의 전자 제거·부착 에너지로 해석하지
                          않습니다.
                        </p>
                      )}
                    <Orbitals result={result} />
                  </>
                ) : tab === "excitations" ? (
                  <>
                    {result?.eom ? (
                      <EOMResults result={result} jobId={job?.id} />
                    ) : (
                      <Excitations result={result} />
                    )}
                    {!!result?.excitations?.length && (
                      <DataDownload jobId={job?.id} kind="excitations" />
                    )}
                  </>
                ) : tab === "bands" ? (
                  <>
                    <Bands result={result} />
                    {result?.bands && (
                      <DataDownload jobId={job?.id} kind="bands" />
                    )}
                  </>
                ) : tab === "properties" ? (
                  <MolecularPropertyResults
                    key={job?.id}
                    result={result}
                    atoms={atoms}
                    jobId={job?.id}
                  />
                ) : tab === "correlation" ? (
                  <CorrelationResults
                    result={result}
                    events={events}
                    jobId={job?.id}
                  />
                ) : tab === "vibrations" ? (
                  <VibrationalResults
                    key={job?.id}
                    result={result}
                    atoms={atoms}
                    jobId={job?.id}
                  />
                ) : tab === "materials" ? (
                  <MaterialResults
                    result={result}
                    jobId={job?.id}
                    kmesh={activeSpec.kmesh}
                    onPrepareBands={
                      job?.status === "succeeded" &&
                      result?.converged &&
                      !espresso &&
                      activeSpec.task === "single_point" &&
                      !submitting &&
                      !pendingJob &&
                      !loadingJob
                        ? () =>
                            prepareInput({
                              ...activeSpec,
                              task: "bands",
                              name:
                                activeSpec.name.slice(0, 82) + " · 밴드 경로",
                              volume: null,
                              parent_job_id: null,
                            })
                        : undefined
                    }
                  />
                ) : tab === "research" && isResearchSpec(activeSpec) ? (
                  <ResearchResults
                    key={job?.id}
                    result={result}
                    spec={activeSpec}
                    jobId={job?.id}
                    status={job?.status}
                    error={job?.error ?? undefined}
                    onPrepareSinglePoint={
                      job ? prepareStoredStructure : undefined
                    }
                    onPrepareIRC={(atoms) => {
                      if (!job) return;
                      detachSelectedJob();
                      restoreSpec({
                        ...job.spec,
                        atoms,
                        task: "irc",
                        name: `${job.spec.name.slice(0, 110)} · IRC`,
                      });
                      setTab("research");
                    }}
                  />
                ) : tab === "qe-convergence" && canCompareQe ? (
                  <QeConvergence
                    baseSpec={
                      job?.spec ??
                      (spec === qeSeriesDraft ? qeSeriesDraft : null)
                    }
                    available={Boolean(catalog.research?.espresso.available)}
                    headingRef={qeSeriesHeading}
                    onQueueChange={() => void refreshJobs()}
                    onSelectJob={(id) => {
                      setSelectedId(id);
                      setTab("research");
                    }}
                  />
                ) : tab === "compare" ? (
                  <>
                    <Compare jobs={jobs} current={job} />
                    <ReactionBalance jobs={jobs} />
                    <MaterialBalance jobs={jobs} />
                  </>
                ) : (
                  <Learn catalog={catalog} result={result} jobId={job?.id} />
                )}
              </div>
            </section>
            {job && (
              <footer className="results-footer">
                <span>
                  JOB {job.id.slice(0, 8)} · 모든 위치 단위 Å · 에너지 Eh / eV
                </span>
                <div>
                  <a href={`/api/jobs/${job.id}/export?format=csv`} download>
                    반복 CSV
                  </a>
                  <a
                    href={`/api/jobs/${job.id}/export?format=${activeSpec.domain === "crystal" ? "cif" : "xyz"}`}
                    download
                  >
                    {activeSpec.domain === "crystal" ? "CIF" : "XYZ"} 구조
                  </a>
                  <a
                    href={`/api/jobs/${job.id}/artifacts`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    전체 산출물
                  </a>
                </div>
              </footer>
            )}
          </main>
        </div>
      )}
      {historyOpen && (
        <dialog
          ref={historyDialog}
          className="history-drawer"
          aria-labelledby="history-title"
          onCancel={(event) => {
            event.preventDefault();
            closeHistory();
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const panel = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < panel.left ||
              event.clientX > panel.right ||
              event.clientY < panel.top ||
              event.clientY > panel.bottom
            )
              closeHistory();
          }}
        >
          <div className="panel-heading">
            <div>
              <h2 id="history-title">계산 기록</h2>
            </div>
            <button
              className="icon-button"
              aria-label="계산 기록 닫기"
              onClick={closeHistory}
            >
              <X size={18} />
            </button>
          </div>
          <p className="drawer-intro">
            브라우저를 닫아도 계산 기록은 로컬 서버에 보관됩니다.
          </p>
          {visibleJobs.length ? (
            visibleJobs.map((j) => (
              <button
                className={`history-job ${j.id === selectedId ? "selected" : ""}`}
                key={j.id}
                onClick={() => {
                  draftRevision.current++;
                  if (pendingJob) forgetPendingJob();
                  setSelectedId(j.id);
                  setJob(j);
                  closeHistory();
                  setTab(null);
                  setView("workbench");
                }}
              >
                <span className="history-icon">
                  {j.spec.domain === "crystal" ? (
                    <Layers3 size={18} />
                  ) : (
                    <AtomIcon size={18} />
                  )}
                </span>
                <span>
                  <strong>{j.spec.name}</strong>
                  <small className="history-conditions" title={j.id}>
                    {j.id.slice(0, 8)} · {j.spec.method}
                    {j.spec.method === "DFT" && `/${j.spec.functional}`}
                    {" · "}
                    {j.spec.crystal_engine === "espresso"
                      ? "평면파"
                      : basisSummary(j.spec)}
                    {j.spec.conv_tol != null &&
                      ` · SCF ${j.spec.conv_tol.toExponential()} Eh`}
                  </small>
                  <small>
                    {j.created_at
                      ? new Date(j.created_at).toLocaleString("ko-KR")
                      : "로컬 계산"}
                  </small>
                  <em className={j.status}>{jobStatusLabel(j)}</em>
                </span>
              </button>
            ))
          ) : (
            <div className="empty-result">
              <Clock3 size={28} />
              <p>아직 저장된 계산이 없습니다.</p>
            </div>
          )}
        </dialog>
      )}
    </div>
  );
}
