import { AnalysisResults } from "./Analysis";
import { SpinDiagnostic, type SpinCheck } from "./PropertiesResults";
import { EmissionResults } from "./Emission";
import { PopulationResults } from "./Population";
import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import Chart, { plotColors } from "./Chart";
import { PeriodicResults, ScanResults, TstResults } from "./ScienceResults";
import Viewer from "./Viewer";
import {
  isStoredStructure,
  isTerminalMotionFrame,
  storedStructureXyz,
  type StoredStructure,
} from "./researchFollowup";
import type { Atom, Result, Spec, TstResult } from "./types";
import "./properties.css";

type SaddleAnalysis = SpinCheck & {
  stationary: boolean;
  first_order_saddle: boolean;
  frequencies_cm1: number[];
  imaginary_mode_count: number;
  gradient_max_hartree_per_bohr: number;
  stationarity_threshold_hartree_per_bohr: number;
  minimum?: boolean;
};
type StructureFrame = StoredStructure & {
  step: number;
  energy_hartree: number | null;
};
type ReactionPath = {
  direction: "forward" | "backward";
  converged: boolean;
  points: (StructureFrame & SpinCheck & { relative_energy_hartree: number })[];
  endpoint?:
    | (SaddleAnalysis &
        Partial<StoredStructure> & {
          energy_hartree?: number | null;
        })
    | null;
  warning?: string | null;
};
type ResearchResult = Result & {
  solvation?: {
    model: string;
    solvent: string;
    dielectric_constant: number;
    polarization_energy_hartree: number;
  } | null;
  dispersion?: {
    model: string;
    functional: string;
    energy_hartree: number;
    energy_before_dispersion_hartree: number;
    total_energy_hartree?: number;
  } | null;
  reaction?:
    | (SaddleAnalysis & {
        kind: "transition_state" | "irc";
        optimizer_converged?: boolean;
        paths?: ReactionPath[];
        tst?: TstResult;
      })
    | null;
  forces_ev_angstrom?: number[][];
  stress_ev_angstrom3?: number[];
  fermi_energy_ev?: number;
  electron_count?: number;
  cell_optimization_converged?: boolean;
  dynamics?: {
    timestep_fs: number;
    requested_steps: number;
    completed_steps: number;
    frames: (StructureFrame & { time_fs: number })[];
  } | null;
  optimization?: StructureFrame[];
};

const solventNames: Record<string, string> = {
  water: "물",
  methanol: "메탄올",
  acetonitrile: "아세토니트릴",
  toluene: "톨루엔",
};
const directionNames = { forward: "순방향", backward: "역방향" };
const ircLayout = { showlegend: true };
const number = (value: unknown, digits = 6) =>
  typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";

type PrepareSinglePoint = (geometry: StoredStructure, name: string) => void;
type StructureChoice = {
  title: string;
  filename: string;
  geometry: StoredStructure;
  energy: number | null | undefined;
};

function StructureChoices({
  choices,
  onPrepareSinglePoint,
}: {
  choices: StructureChoice[];
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const [selected, setSelected] = useState(0);
  const [showViewer, setShowViewer] = useState(false);
  const index = Math.min(selected, choices.length - 1);
  const choice = choices[index];
  if (!choice) return null;
  const xyz = encodeURIComponent(storedStructureXyz(choice.geometry));
  return (
    <div className="mode-controls">
      <label className="field">
        저장 구조
        <select
          aria-label="저장 구조"
          value={index}
          onChange={(event) => setSelected(Number(event.target.value))}
        >
          {choices.map((item, index) => (
            <option key={item.filename} value={index}>
              {item.title}
              {Number.isFinite(item.energy)
                ? " · " + number(item.energy, 8) + " Eh"
                : item.energy === null
                  ? " · 에너지 미계산"
                  : " · 에너지 기록 없음"}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="text-button"
        aria-expanded={showViewer}
        onClick={() => setShowViewer(!showViewer)}
      >
        {showViewer ? "3D 구조 닫기" : "3D 구조 보기"}
      </button>
      <a
        className="text-button"
        href={"data:chemical/x-xyz;charset=utf-8," + xyz}
        download={choice.filename}
      >
        선택한 구조 XYZ
      </a>
      {onPrepareSinglePoint && (
        <button
          type="button"
          className="text-button"
          onClick={() => onPrepareSinglePoint(choice.geometry, choice.title)}
        >
          선택한 구조로 새 계산
        </button>
      )}
      {showViewer && (
        <Viewer
          atoms={choice.geometry.atoms}
          lattice={choice.geometry.lattice}
        />
      )}
    </div>
  );
}

function IrcPaths({
  paths,
  onPrepareSinglePoint,
}: {
  paths: ReactionPath[];
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const available = paths.filter(
    (path) =>
      path.points.some(isStoredStructure) || isStoredStructure(path.endpoint),
  );
  const [direction, setDirection] = useState<ReactionPath["direction"]>(
    available[0]?.direction ?? "forward",
  );
  const selected =
    available.find((path) => path.direction === direction) ?? available[0];
  const choices: StructureChoice[] =
    selected?.points.filter(isStoredStructure).map((point) => ({
      title:
        "IRC " + directionNames[selected.direction] + " 단계 " + point.step,
      filename: "irc-" + selected.direction + "-step-" + point.step + ".xyz",
      geometry: point,
      energy: point.energy_hartree,
    })) ?? [];
  if (selected && isStoredStructure(selected.endpoint)) {
    choices.push({
      title: "IRC " + directionNames[selected.direction] + " 끝점",
      filename: "irc-" + selected.direction + "-endpoint.xyz",
      geometry: selected.endpoint,
      energy: selected.endpoint.energy_hartree,
    });
  }
  const chart = useMemo<Data[]>(
    () =>
      paths
        .filter((path) => path.points.length > 0)
        .map((path) => ({
          type: "scatter",
          mode: "lines+markers",
          name: directionNames[path.direction],
          x: path.points.map((point) => point.step),
          y: path.points.map((point) => point.relative_energy_hartree),
          line: {
            color:
              path.direction === "forward"
                ? plotColors.primary
                : plotColors.secondary,
          },
        })),
    [paths],
  );
  return (
    <>
      {chart.length > 0 && (
        <Chart
          data={chart}
          xTitle="각 방향의 IRC 단계"
          yTitle="시작 전이 상태 대비 에너지 / Eh"
          layout={ircLayout}
        />
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">방향</th>
              <th scope="col">경로 수렴</th>
              <th scope="col">저장한 지점</th>
              <th scope="col">끝점 최소점 검증</th>
            </tr>
          </thead>
          <tbody>
            {paths.map((path) => (
              <tr key={path.direction}>
                <th scope="row">{directionNames[path.direction]}</th>
                <td>{path.converged ? "수렴" : "미수렴"}</td>
                <td>{path.points.length}</td>
                <td>
                  {path.endpoint == null
                    ? "검증 기록 없음"
                    : path.endpoint.minimum
                      ? "최소점"
                      : "최소점 미확인"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {paths.map(
        (path) =>
          path.warning && (
            <p className="science-note warning" key={path.direction}>
              {directionNames[path.direction]} · {path.warning}
            </p>
          ),
      )}
      {selected && (
        <>
          <label className="field">
            구조를 볼 방향
            <select
              aria-label="구조를 볼 방향"
              value={selected.direction}
              onChange={(event) =>
                setDirection(event.target.value as ReactionPath["direction"])
              }
            >
              {available.map((path) => (
                <option key={path.direction} value={path.direction}>
                  {directionNames[path.direction]}
                </option>
              ))}
            </select>
          </label>
          <StructureChoices
            key={selected.direction}
            choices={choices}
            onPrepareSinglePoint={onPrepareSinglePoint}
          />
        </>
      )}
    </>
  );
}

function PathSpinChecks({ paths }: { paths: ReactionPath[] }) {
  const rows = paths
    .flatMap((path) => {
      const side = directionNames[path.direction];
      return [
        ...path.points.map((value) => ({
          label: side + " 단계 " + value.step,
          value,
        })),
        ...(path.endpoint
          ? [{ label: side + " 끝점", value: path.endpoint }]
          : []),
      ];
    })
    .filter(
      ({ value }) => value.expected_spin_square || value.spin_contaminated,
    );
  if (!rows.length) return null;
  const flagged = rows.filter(({ value }) => value.spin_contaminated);
  return (
    <details className="scientific-details" open={flagged.length > 0}>
      <summary>IRC 경로별 스핀 진단 · 기준 초과 {flagged.length}곳</summary>
      <div className="table-wrap">
        <table aria-label="IRC 경로별 스핀 진단">
          <thead>
            <tr>
              <th>구조</th>
              <th>⟨S²⟩</th>
              <th>목표값</th>
              <th>차이</th>
              <th>스핀 오염</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, value }) => (
              <tr key={label}>
                <th>{label}</th>
                <td>{number(value.spin_square)}</td>
                <td>{number(value.expected_spin_square)}</td>
                <td>{number(value.spin_contamination)}</td>
                <td>
                  {value.spin_contaminated == null
                    ? "—"
                    : value.spin_contaminated
                      ? "기준 초과"
                      : "기준 이내"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ReactionResults({
  result,
  jobId,
  onPrepareIRC,
  onPrepareSinglePoint,
}: {
  result: ResearchResult;
  jobId?: string;
  onPrepareIRC?: (atoms: Atom[]) => void;
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const reaction = result.reaction;
  if (!reaction) return null;
  return (
    <section className="advanced-results" data-testid="reaction-results">
      <div className="section-header">
        <div>
          <h2>
            {reaction.kind === "transition_state"
              ? "전이 상태 최적화"
              : "고유 반응 좌표 (IRC)"}
          </h2>
          <p>
            {reaction.kind === "irc"
              ? "아래 진단은 순방향과 역방향 경로의 공통 시작 구조에 해당합니다."
              : "아래 진단은 최적화 후 저장한 구조에 해당합니다."}
          </p>
        </div>
        {jobId && reaction.paths && (
          <a
            className="text-button"
            href={"/api/jobs/" + jobId + "/artifacts/reaction-path.csv"}
            download
          >
            IRC 경로 CSV
          </a>
        )}
      </div>
      <div className="property-cards">
        <div>
          <span>정지점</span>
          <strong>{reaction.stationary ? "확인" : "미확인"}</strong>
        </div>
        <div>
          <span>일차 안장점</span>
          <strong>{reaction.first_order_saddle ? "확인" : "미확인"}</strong>
        </div>
        <div>
          <span>허수 진동 모드</span>
          <strong>{reaction.imaginary_mode_count}개</strong>
        </div>
        <div>
          <span>최대 기울기 / Eh·bohr⁻¹</span>
          <strong>{number(reaction.gradient_max_hartree_per_bohr, 8)}</strong>
        </div>
      </div>
      <p>
        정지점 기울기 기준{" "}
        {number(reaction.stationarity_threshold_hartree_per_bohr, 8)} Eh·bohr⁻¹
        {reaction.optimizer_converged != null &&
          (reaction.optimizer_converged
            ? " · 최적화 수렴"
            : " · 최적화 미수렴")}
      </p>
      <SpinDiagnostic value={reaction} />
      {reaction.paths && <PathSpinChecks paths={reaction.paths} />}
      {reaction.frequencies_cm1?.length > 0 && (
        <details className="scientific-details">
          <summary>진동수 / cm⁻¹</summary>
          <p>
            {reaction.frequencies_cm1
              .map((value) => number(value, 2))
              .join(", ")}
          </p>
        </details>
      )}
      {reaction.kind === "transition_state" &&
        result.converged &&
        reaction.first_order_saddle &&
        !!result.atoms?.length &&
        onPrepareIRC && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              if (result.atoms) onPrepareIRC(result.atoms);
            }}
          >
            이 구조로 IRC 준비
          </button>
        )}
      {reaction.tst && <TstResults tst={reaction.tst} jobId={jobId} />}
      {reaction.paths?.length ? (
        <IrcPaths
          paths={reaction.paths}
          onPrepareSinglePoint={onPrepareSinglePoint}
        />
      ) : null}
    </section>
  );
}

function DynamicsResults({
  dynamics,
  lattice,
  onPrepareSinglePoint,
}: {
  dynamics: NonNullable<ResearchResult["dynamics"]>;
  lattice?: number[][] | null;
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const frames = useMemo(
    () => dynamics.frames.filter(isStoredStructure),
    [dynamics.frames],
  );
  const lastEvaluated = [...frames]
    .reverse()
    .find((frame) => Number.isFinite(frame.energy_hartree));
  const choices: StructureChoice[] = frames.map((frame) => {
    const title = isTerminalMotionFrame(frame, dynamics)
      ? "MD 마지막 적분 구조"
      : frame === lastEvaluated
        ? "MD 마지막 에너지 계산 구조"
        : "MD 단계 " + frame.step;
    return {
      title: title + " · " + number(frame.time_fs, 2) + " fs",
      filename: "step-" + frame.step + ".xyz",
      geometry: { ...frame, lattice: frame.lattice ?? lattice },
      energy: frame.energy_hartree,
    };
  });
  const chart = useMemo<Data[]>(
    () => [
      {
        type: "scatter",
        mode: "lines+markers",
        x: frames.map((frame) => frame.time_fs),
        y: frames.map((frame) => frame.energy_hartree),
        line: { color: plotColors.primary },
      },
    ],
    [frames],
  );
  return (
    <section className="advanced-results" data-testid="espresso-dynamics">
      <h3>Born–Oppenheimer 동역학</h3>
      <p>
        고정 셀 NVE · 초기 속도 0 · 시간 간격 {number(dynamics.timestep_fs, 2)}{" "}
        fs · 완료 단계 {dynamics.completed_steps}/{dynamics.requested_steps}
      </p>
      {frames.length > 0 && (
        <>
          <Chart
            data={chart}
            xTitle="시뮬레이션 시간 / fs"
            yTitle="전자 구조 에너지 / Eh"
          />
          <StructureChoices
            choices={choices}
            onPrepareSinglePoint={onPrepareSinglePoint}
          />
        </>
      )}
    </section>
  );
}

function EspressoResults({
  result,
  inputLattice,
  onPrepareSinglePoint,
}: {
  result: ResearchResult;
  inputLattice?: number[][] | null;
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const voigt = ["xx", "yy", "zz", "yz", "xz", "xy"];
  const lattice = result.lattice ?? [];
  const forces = result.forces_ev_angstrom ?? [];
  const stress = result.stress_ev_angstrom3 ?? [];
  return (
    <section className="advanced-results" data-testid="espresso-results">
      <h2>Quantum ESPRESSO 결과</h2>
      {(result.electron_count != null ||
        result.fermi_energy_ev != null ||
        result.cell_optimization_converged != null) && (
        <div className="property-cards">
          {result.electron_count != null && (
            <div>
              <span>가전자 수</span>
              <strong>{number(result.electron_count, 2)}</strong>
            </div>
          )}
          {result.fermi_energy_ev != null && (
            <div>
              <span>페르미 에너지 / eV</span>
              <strong>{number(result.fermi_energy_ev)}</strong>
            </div>
          )}
          {result.cell_optimization_converged != null && (
            <div>
              <span>격자 최적화</span>
              <strong>
                {result.cell_optimization_converged ? "수렴" : "미수렴"}
              </strong>
            </div>
          )}
        </div>
      )}
      {lattice.length > 0 && (
        <div>
          <h3>최종 격자 벡터 / Å</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">벡터</th>
                  <th scope="col">x</th>
                  <th scope="col">y</th>
                  <th scope="col">z</th>
                </tr>
              </thead>
              <tbody>
                {lattice.map((vector, index) => (
                  <tr key={index}>
                    <th scope="row">{["a", "b", "c"][index] ?? index + 1}</th>
                    {vector.map((value, component) => (
                      <td key={component}>{number(value)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {stress.length === voigt.length && (
        <div>
          <h3>응력 / eV·Å⁻³</h3>
          <p>양수는 인장 응력입니다.</p>
          <div className="property-cards">
            {voigt.map((label, index) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{number(stress[index])}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
      {forces.length > 0 && (
        <details className="scientific-details">
          <summary>원자에 작용하는 힘 / eV·Å⁻¹</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">원자</th>
                  <th scope="col">Fx</th>
                  <th scope="col">Fy</th>
                  <th scope="col">Fz</th>
                </tr>
              </thead>
              <tbody>
                {forces.map((force, index) => (
                  <tr key={index}>
                    <th scope="row">
                      {index + 1} {result.atoms?.[index]?.symbol}
                    </th>
                    {force.map((value, component) => (
                      <td key={component}>{number(value)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {result.optimization?.length ? (
        <StructureChoices
          choices={result.optimization
            .filter(isStoredStructure)
            .map((frame) => ({
              title: "격자 최적화 단계 " + frame.step,
              filename: "step-" + frame.step + ".xyz",
              geometry: frame,
              energy: frame.energy_hartree,
            }))}
          onPrepareSinglePoint={onPrepareSinglePoint}
        />
      ) : null}
      {result.dynamics && Array.isArray(result.dynamics.frames) && (
        <DynamicsResults
          dynamics={result.dynamics}
          lattice={result.lattice ?? inputLattice}
          onPrepareSinglePoint={onPrepareSinglePoint}
        />
      )}
    </section>
  );
}

export default function ResearchResults({
  result,
  spec,
  status,
  error,
  jobId,
  onPrepareIRC,
  onPrepareSinglePoint,
}: {
  result?: ResearchResult | null;
  spec?: Spec;
  status?: string;
  error?: string | null;
  jobId?: string;
  onPrepareIRC?: (atoms: Atom[]) => void;
  onPrepareSinglePoint?: PrepareSinglePoint;
}) {
  const espresso =
    spec?.crystal_engine === "espresso" ||
    result?.engine?.name.startsWith("Quantum ESPRESSO");
  const expected =
    espresso ||
    spec?.task === "transition_state" ||
    spec?.task === "irc" ||
    spec?.task === "pes_scan" ||
    spec?.analysis ||
    spec?.emission ||
    spec?.population ||
    spec?.solvent ||
    spec?.dispersion;
  const available =
    result &&
    (espresso ||
      result.pes_scan ||
      result.analysis ||
      result.emission ||
      result.population ||
      result.reaction ||
      result.solvation ||
      result.dispersion);
  if (!available) {
    if (!expected) return null;
    return (
      <div className="advanced-results">
        <h2>연구 계산 결과</h2>
        <p className={error ? "science-note warning" : "science-note"}>
          {error ??
            (status === "unconverged"
              ? "미수렴으로 저장된 연구 결과가 없습니다."
              : status === "failed"
                ? "계산에 실패했습니다. 엔진 로그를 확인하세요."
                : status === "cancelled" || status === "interrupted"
                  ? "중단되기 전까지 저장된 연구 결과가 없습니다."
                  : "계산 결과가 저장되면 이 탭에서 확인할 수 있습니다.")}
        </p>
      </div>
    );
  }
  const { solvation, dispersion } = result;
  return (
    <div className="advanced-results" data-testid="research-results">
      {(!result.converged || error) && (
        <p className="science-note warning">
          {error ?? "미수렴 계산에서 보관된 중간 결과입니다."}
        </p>
      )}
      {result.analysis && (
        <AnalysisResults result={result.analysis} jobId={jobId} />
      )}
      {result.emission && (
        <EmissionResults result={result.emission} jobId={jobId} />
      )}
      {result.population && (
        <PopulationResults result={result.population} jobId={jobId} />
      )}
      {result.pes_scan && (
        <ScanResults scan={result.pes_scan} jobId={jobId}>
          <StructureChoices
            choices={result.pes_scan.points.flatMap((point, index) =>
              point.converged && isStoredStructure(point)
                ? [
                    {
                      title: `PES ${point.target}${result.pes_scan!.unit === "degree" ? "°" : " Å"}`,
                      filename: `pes-point-${index + 1}.xyz`,
                      geometry: point,
                      energy: point.energy_hartree,
                    },
                  ]
                : [],
            )}
            onPrepareSinglePoint={onPrepareSinglePoint}
          />
        </ScanResults>
      )}
      {(solvation || dispersion) && spec?.task === "optimize" && (
        <section className="advanced-results">
          <h2>보정 에너지로 구조 최적화</h2>
          <p>
            각 단계에서 선택한 보정이 에너지와 기울기에 반영됩니다. 분극 성분은
            자체 일관 용매 에너지에 이미 포함되어 있습니다.
          </p>
          {!!result.optimization?.length && (
            <details className="scientific-details">
              <summary>단계별 에너지와 기울기</summary>
              <div className="table-wrap">
                <table aria-label="보정 최적화 단계">
                  <thead>
                    <tr>
                      <th>단계</th>
                      <th>총에너지 / Eh</th>
                      {solvation && <th>용매 분극 성분 / Eh</th>}
                      {dispersion && <th>D3(BJ) / Eh</th>}
                      <th>기울기 노름 / Eh·bohr⁻¹</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.optimization.map((step, i) => (
                      <tr key={i}>
                        <th>{step.step}</th>
                        <td>{number(step.energy_hartree, 9)}</td>
                        {solvation && (
                          <td>{number(step.polarization_energy_hartree, 9)}</td>
                        )}
                        {dispersion && (
                          <td>{number(step.dispersion_energy_hartree, 9)}</td>
                        )}
                        <td>{number(step.gradient_norm, 7)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
      )}
      {solvation && (
        <section className="advanced-results" data-testid="solvation-results">
          <h2>암시적 용매 · {solvation.model}</h2>
          <div className="property-cards">
            <div>
              <span>용매</span>
              <strong>
                {solventNames[solvation.solvent] ?? solvation.solvent}
              </strong>
            </div>
            <div>
              <span>상대 유전율</span>
              <strong>{number(solvation.dielectric_constant, 2)}</strong>
            </div>
            <div>
              <span>용매 분극 에너지 / Eh</span>
              <strong>
                {number(solvation.polarization_energy_hartree, 9)}
              </strong>
            </div>
          </div>
        </section>
      )}
      {dispersion && (
        <section className="advanced-results" data-testid="dispersion-results">
          <h2>분산 보정 · {dispersion.model}</h2>
          <div className="property-cards">
            <div>
              <span>함수형</span>
              <strong>{dispersion.functional}</strong>
            </div>
            <div>
              <span>보정 전 에너지 / Eh</span>
              <strong>
                {number(dispersion.energy_before_dispersion_hartree, 9)}
              </strong>
            </div>
            <div>
              <span>분산 보정 에너지 / Eh</span>
              <strong>{number(dispersion.energy_hartree, 9)}</strong>
            </div>
            <div>
              <span>보정 후 에너지 / Eh</span>
              <strong>
                {number(
                  dispersion.total_energy_hartree ?? result.energy_hartree,
                  9,
                )}
              </strong>
            </div>
          </div>
        </section>
      )}
      {result.reaction && (
        <ReactionResults
          result={result}
          jobId={jobId}
          onPrepareIRC={onPrepareIRC}
          onPrepareSinglePoint={onPrepareSinglePoint}
        />
      )}
      {espresso && <PeriodicResults result={result} jobId={jobId} />}
      {espresso && (
        <EspressoResults
          result={result}
          inputLattice={spec?.lattice}
          onPrepareSinglePoint={onPrepareSinglePoint}
        />
      )}
    </div>
  );
}
