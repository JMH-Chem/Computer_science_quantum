import { QeRelativisticResults } from "./QeRelativistic";
import { PhononDispersionResults } from "./PhononDispersion";
import type { ReactNode } from "react";
import Chart, { plotColors } from "./Chart";
import type { Result, ScanResult, TstResult, VibrationalResult } from "./types";

const number = (n: number | null | undefined, places = 4) =>
  typeof n === "number" && Number.isFinite(n) ? n.toFixed(places) : "—";
export function Artifact({
  jobId,
  file,
  children,
}: {
  jobId?: string;
  file: string;
  children: ReactNode;
}) {
  return jobId ? (
    <a
      className="text-button"
      href={`/api/jobs/${jobId}/artifacts/${file}`}
      download
    >
      {children}
    </a>
  ) : null;
}
export function ScanResults({
  scan,
  jobId,
  children,
}: {
  scan: ScanResult;
  jobId?: string;
  children: ReactNode;
}) {
  const unit = scan.unit === "angstrom" ? "Å" : "°";
  const label = { distance: "거리", angle: "결합각", dihedral: "이면각" }[
    scan.coordinate
  ];
  const coordinateLabel = `${label} / ${unit}`;
  const targets = scan.targets ?? scan.points.map((p) => p.target);
  const locations = new Map(scan.extrema.map((p) => [p.point_index, p.kind]));
  const rows = targets.map((target, i) => ({ target, point: scan.points[i] }));
  return (
    <section className="advanced-results" data-testid="pes-results">
      <div className="section-header">
        <div>
          <h2>구속 최적화 · PES 스캔</h2>
          <p>
            원자 {scan.atom_indices.join("–")}의 {label} 값을 고정한 결과입니다.
            상대 에너지의 기준은 수렴한 점 중 가장 낮은 에너지입니다.
          </p>
        </div>
        <Artifact jobId={jobId} file="pes-scan.csv">
          스캔 CSV
        </Artifact>
        <Artifact jobId={jobId} file="pes-scan.json">
          스캔 JSON
        </Artifact>
      </div>
      {rows.length > 1 && (
        <Chart
          xTitle={coordinateLabel}
          yTitle="상대 에너지 / kcal·mol⁻¹"
          data={[
            {
              type: "scatter",
              mode: "lines+markers",
              connectgaps: false,
              x: targets,
              y: rows.map(({ point }) =>
                point?.converged ? point.relative_energy_kcal_mol : null,
              ),
            },
          ]}
        />
      )}
      <div className="table-wrap">
        <table aria-label="PES 목표별 결과">
          <thead>
            <tr>
              <th>목표 {coordinateLabel}</th>
              <th>실제값 / {unit}</th>
              <th>에너지 / Eh</th>
              <th>상대 에너지 / kcal·mol⁻¹</th>
              <th>판정</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ target, point }, i) => (
              <tr key={i}>
                <th>{target}</th>
                <td>{number(point?.actual)}</td>
                <td>{number(point?.energy_hartree, 8)}</td>
                <td>{number(point?.relative_energy_kcal_mol)}</td>
                <td>
                  {!point
                    ? "미실행"
                    : !point.converged
                      ? "미수렴"
                      : locations.get(i) === "minimum"
                        ? "표본 극소"
                        : locations.get(i) === "maximum"
                          ? "표본 극대"
                          : "수렴"}
                  {point?.warning && <p>{point.warning}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {scan.points.filter((p) => p.converged).length > 1 && (
        <p>
          표본 에너지 범위 {number(scan.sampled_span_kcal_mol)} kcal/mol.
          {scan.closure_error_kcal_mol != null &&
            ` 한 회전 양 끝의 에너지 차이 ${number(scan.closure_error_kcal_mol, 6)} kcal/mol, 원자 정렬 RMSD ${number(scan.closure_rmsd_angstrom, 5)} Å. ${scan.closed_periodic ? "주기 연결 확인." : "양 끝의 주기 연결 기준 미충족."}`}
        </p>
      )}
      {scan.barriers.length > 0 && (
        <div>
          <h3>표본 극소에서 인접 극대까지의 장벽</h3>
          <p>
            지정한 목표값 사이에 극점이 있을 수 있습니다. 더 촘촘한 간격이나
            전이 상태 계산으로 장벽을 확인하세요.
          </p>
          <ul>
            {scan.barriers.map((b) => (
              <li key={`${b.minimum_index}-${b.maximum_index}`}>
                {targets[b.minimum_index]}
                {unit} → {targets[b.maximum_index]}
                {unit} · {number(b.height_kcal_mol)} kcal/mol
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </section>
  );
}
export function TstResults({ tst, jobId }: { tst: TstResult; jobId?: string }) {
  return (
    <section className="advanced-results" data-testid="tst-results">
      <div className="section-header">
        <div>
          <h3>전이 상태 이론 (TST)</h3>
          <p>
            각 IRC 끝점에서 전이 상태까지의 단분자 속도입니다. 이상기체 강체
            회전자·조화 진동 근사, Eyring 식의 투과 계수 κ = 1, 표준 압력{" "}
            {tst.pressure_pa} Pa.
            {tst.qrrho_cutoff_cm1 &&
              ` 저주파 엔트로피 보정 기준 ${tst.qrrho_cutoff_cm1} cm⁻¹.`}
            {tst.wigner && " 별도 표기한 Wigner 보정은 고온 근사입니다."}
          </p>
        </div>
        <Artifact jobId={jobId} file="tst.json">
          TST JSON
        </Artifact>
        {tst.computed && (
          <Artifact jobId={jobId} file="tst-rates.csv">
            속도 CSV
          </Artifact>
        )}
      </div>
      {!tst.computed ? (
        <p className="science-note warning">속도 계산 보류 · {tst.reason}</p>
      ) : (
        <div className="table-wrap">
          <table aria-label="온도별 단분자 속도">
            <thead>
              <tr>
                <th>출발점 → 전이 상태</th>
                <th>온도 / K</th>
                <th>ΔG‡ / kJ·mol⁻¹</th>
                <th>k / s⁻¹</th>
                <th>ln(k / s⁻¹)</th>
                {tst.wigner && (
                  <>
                    <th>κ (Wigner)</th>
                    <th>보정 속도 / s⁻¹</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {tst.rows.map((row) => (
                <tr key={row.origin + row.temperature_kelvin}>
                  <th>
                    {row.origin === "forward" ? "순방향" : "역방향"} 끝점 → TS
                  </th>
                  <td>{row.temperature_kelvin}</td>
                  <td>{number(row.activation_gibbs_kj_mol)}</td>
                  <td>{row.rate_s_inverse?.toExponential(4) ?? "—"}</td>
                  <td>{number(row.log_rate_s_inverse)}</td>
                  {tst.wigner && (
                    <>
                      <td>{number(row.wigner_factor)}</td>
                      <td>
                        {row.wigner_rate_s_inverse?.toExponential(4) ?? "—"}
                        {row.wigner_below_crossover ? " · 저온 주의" : ""}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tst.warnings?.map((note) => (
        <p key={note} className="science-note">
          {note}
        </p>
      ))}
    </section>
  );
}
export function RamanResults({
  vibrations,
  jobId,
}: {
  vibrations: VibrationalResult;
  jobId?: string;
}) {
  const raman = vibrations.raman;
  if (!raman?.requested) return null;
  const modes = vibrations.modes.filter(
    (m) => m.frequency_cm1 > 0 && m.raman_activity_a4_amu != null,
  );
  const axes = ["x", "y", "z"];
  return (
    <section className="advanced-results" data-testid="raman-results">
      <div className="section-header">
        <div>
          <h3>라만 활성도와 정적 분극률</h3>
          <p>
            진동에 따른 분극률 변화로 구한 Placzek 활성도입니다. 실험 피크
            세기는 레이저 파장과 온도에도 영향을 받습니다.
          </p>
        </div>
        <Artifact jobId={jobId} file="vibrations.csv">
          진동·라만 CSV
        </Artifact>
        {vibrations.artifacts?.includes("raman-response.json") && (
          <Artifact jobId={jobId} file="raman-response.json">
            분극률 응답 JSON
          </Artifact>
        )}
      </div>
      {raman.computed && modes.length > 0 ? (
        <Chart
          xTitle="진동수 / cm⁻¹"
          yTitle="라만 활성도 / Å⁴·u⁻¹"
          data={[
            {
              type: "bar",
              x: modes.map((m) => m.frequency_cm1),
              y: modes.map((m) => m.raman_activity_a4_amu ?? null),
              width: modes.map(
                () => Math.max(...modes.map((m) => m.frequency_cm1), 1) * 0.007,
              ),
              marker: { color: plotColors.primary },
            },
          ]}
        />
      ) : (
        <p className="science-note warning">
          {raman.computed
            ? "양의 진동수가 없어 활성도를 표시할 모드가 없습니다."
            : `라만 활성도 계산 보류 · ${raman.error ?? ""}`}
        </p>
      )}
      {raman.static_polarizability_au && (
        <div>
          <div className="section-header">
            <h3>정적 분극률 텐서 / a.u.</h3>
            {jobId && (
              <a
                className="text-button"
                href={`/api/jobs/${jobId}/data?kind=polarizability`}
                download
              >
                분극률 CSV
              </a>
            )}
          </div>
          <p>
            등방성 분극률 {number(raman.isotropic_polarizability_au, 6)} a.u. ·
            입력 구조의 직교 좌표축 기준
          </p>
          <div className="table-wrap">
            <table aria-label="정적 분극률 텐서">
              <thead>
                <tr>
                  <th>축</th>
                  {axes.map((a) => (
                    <th key={a}>{a}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {raman.static_polarizability_au.map((row, i) => (
                  <tr key={i}>
                    <th>{axes[i]}</th>
                    {row.map((v, j) => (
                      <td key={j}>{number(v, 6)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p>
        전기장 {raman.field_au} a.u. · 모드 변위{" "}
        {raman.normal_step_bohr_sqrt_amu} bohr√u · 전기장 SCF{" "}
        {raman.field_scf_count}회
      </p>
    </section>
  );
}
export function PeriodicResults({
  result,
  jobId,
}: {
  result: Result;
  jobId?: string;
}) {
  const p = result.phonons,
    mag = result.magnetism;
  return (
    <>
      {p && (
        <section className="advanced-results" data-testid="phonon-results">
          <div className="section-header">
            <div>
              <h3>Γ점 포논</h3>
              <p>
                q = ({p.q_fractional.join(", ")})에서의 격자 진동입니다.{" "}
                {!p.dispersion &&
                  "다른 파벡터의 안정성은 추가 계산이 필요합니다."}
              </p>
            </div>
            <Artifact jobId={jobId} file="phonons.csv">
              포논 CSV
            </Artifact>
            <Artifact jobId={jobId} file="phonon-forces.json">
              변위 힘 JSON
            </Artifact>
          </div>
          <p className={p.stationary ? "science-note" : "science-note warning"}>
            {p.stationary
              ? "기준 구조의 힘이 정지점 기준을 만족합니다."
              : "기준 구조에 잔류 힘이 있습니다. 구조 최적화 후 진동수를 확인하세요."}{" "}
            최대 힘 {number(p.reference_max_force_ev_angstrom, 6)} eV/Å · 변위 ±
            {p.displacement_angstrom} Å.
          </p>
          <div className="table-wrap">
            <table aria-label="Γ점 포논 진동수">
              <thead>
                <tr>
                  <th>모드</th>
                  <th>음향 합 규칙 적용 / cm⁻¹</th>
                  <th>적용 전 / cm⁻¹</th>
                </tr>
              </thead>
              <tbody>
                {p.frequencies_cm1.map((v, i) => (
                  <tr key={i}>
                    <th>{i + 1}</th>
                    <td>{number(v, 2)}</td>
                    <td>{number(p.raw_frequencies_cm1[i], 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            음수는 허수 진동수입니다. 음향 합 규칙은 병진 자유도의 힘 상수를
            보정합니다. 각 열은 진동수 순으로 정렬됩니다.
          </p>
        </section>
      )}
      {p?.dispersion && (
        <PhononDispersionResults dispersion={p.dispersion} jobId={jobId} />
      )}
      {result.qe_relativistic && (
        <QeRelativisticResults result={result.qe_relativistic} />
      )}
      {mag && (
        <section className="advanced-results" data-testid="magnetism-results">
          <div className="section-header">
            <h3>스핀 분극과 자기 모멘트</h3>
            {jobId && (
              <a
                className="text-button"
                href={`/api/jobs/${jobId}/data?kind=magnetism`}
                download
              >
                자화 CSV
              </a>
            )}
          </div>
          <div className="property-cards">
            <div>
              <span>셀 총 자기 모멘트 / μB</span>
              <strong>{number(mag.total_magnetization_mu_b)}</strong>
            </div>
            <div>
              <span>절대 자화 적분 / μB</span>
              <strong>{number(mag.absolute_magnetization_mu_b)}</strong>
            </div>
            <div>
              <span>원자당 평균 모멘트 / μB</span>
              <strong>{number(mag.magnetization_mu_b_per_atom)}</strong>
            </div>
          </div>
          <p>
            초기 분율 {mag.starting_fractions.join(", ")} · nspin = {mag.nspin}.
            총 모멘트는 셀 전체의 부호 있는 스핀 밀도 적분입니다.
          </p>
        </section>
      )}
    </>
  );
}
