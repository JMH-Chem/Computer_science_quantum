import type { Job } from "./types";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validVector(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

export function finalEnergy(job: Job): number | null {
  const energy = job.result?.energy_hartree;
  return job.status === "succeeded" &&
    job.result?.converged === true &&
    typeof energy === "number" &&
    Number.isFinite(energy)
    ? energy
    : null;
}

function energyTaskProblem(job: Job): string | null {
  return [
    "transition_state",
    "irc",
    "molecular_dynamics",
    "pes_scan",
    "analysis",
    "emission",
    "population",
    "phonons",
  ].includes(job.spec.task)
    ? "경로·동역학·진동 표본은 전용 결과에서 확인"
    : null;
}

export function hasMolecularCorrections(job: Job): boolean {
  return Boolean(
    job.spec.solvent ||
    job.spec.dispersion ||
    job.result?.solvation ||
    job.result?.dispersion,
  );
}

function correctionResultProblem(job: Job): string | null {
  const solvent = job.spec.solvent ?? null;
  const dispersion = job.spec.dispersion ?? null;
  const solvation = record(job.result?.solvation);
  const d3 = record(job.result?.dispersion);
  if (
    solvent === null
      ? job.result?.solvation != null
      : solvation?.model !== "ddCOSMO" ||
        solvation.solvent !== solvent ||
        !finite(solvation.dielectric_constant) ||
        solvation.dielectric_constant <= 1 ||
        !finite(solvation.polarization_energy_hartree)
  )
    return "입력과 일치하는 용매 계산 기록 없음";
  if (dispersion === null) {
    return job.result?.dispersion == null
      ? null
      : "입력과 일치하는 분산 보정 기록 없음";
  }
  const energy = finalEnergy(job);
  if (
    d3?.model !== "D3(BJ)" ||
    d3.functional !== job.spec.functional.toUpperCase() ||
    typeof d3.library_version !== "string" ||
    !d3.library_version ||
    d3.atm !== false ||
    !finite(d3.energy_before_dispersion_hartree) ||
    !finite(d3.energy_hartree) ||
    energy === null ||
    Math.abs(d3.energy_before_dispersion_hartree + d3.energy_hartree - energy) >
      1e-9
  )
    return "입력과 일치하는 분산 보정 기록 없음";
  return null;
}

export function isEnergyComparisonReference(job: Job): boolean {
  return (
    finalEnergy(job) !== null &&
    job.spec.task !== "volume" &&
    energyTaskProblem(job) === null &&
    correctionResultProblem(job) === null
  );
}

export function isMolecularCorrectionComparison(job: Job): boolean {
  const spec = job.spec;
  return (
    spec.domain === "molecule" &&
    spec.task === "single_point" &&
    spec.restricted &&
    spec.spin === 0 &&
    !spec.ecp &&
    (spec.method === "HF" ||
      (spec.method === "DFT" &&
        ["PBE", "PBE0", "B3LYP"].includes(spec.functional.toUpperCase()))) &&
    job.result?.scf_converged === true &&
    isEnergyComparisonReference(job)
  );
}

function matchingBasis(
  left: Job["spec"]["basis"],
  right: Job["spec"]["basis"],
): boolean {
  if (typeof left === "string" || typeof right === "string")
    return (
      typeof left === "string" &&
      typeof right === "string" &&
      left.trim() !== "" &&
      left.toLowerCase() === right.toLowerCase()
    );
  const a = record(left),
    b = record(right);
  if (!a || !b) return false;
  const entries = Object.entries(a);
  return (
    entries.length > 0 &&
    entries.length === Object.keys(b).length &&
    entries.every(
      ([symbol, basis]) =>
        typeof basis === "string" &&
        basis.trim() !== "" &&
        typeof b[symbol] === "string" &&
        basis.toLowerCase() === b[symbol].toLowerCase(),
    )
  );
}

function correctionComparisonProblem(
  reference: Job,
  candidate: Job,
  compareCorrections: boolean,
): string | null {
  const left = reference.spec;
  const right = candidate.spec;
  const resultProblem =
    correctionResultProblem(reference) ?? correctionResultProblem(candidate);
  if (resultProblem) return resultProblem;
  const solventChanged = (left.solvent ?? null) !== (right.solvent ?? null);
  const dispersionChanged =
    (left.dispersion ?? null) !== (right.dispersion ?? null);
  if (!compareCorrections && (solventChanged || dispersionChanged))
    return "용매·분산 조건이 다름";
  if (
    left.solvent &&
    !solventChanged &&
    record(reference.result?.solvation)?.dielectric_constant !==
      record(candidate.result?.solvation)?.dielectric_constant
  )
    return "용매의 유전율 기록이 다름";
  if (
    left.dispersion &&
    !dispersionChanged &&
    record(reference.result?.dispersion)?.library_version !==
      record(candidate.result?.dispersion)?.library_version
  )
    return "분산 보정 라이브러리 버전이 다름";
  if (!compareCorrections) return null;
  if (
    !isMolecularCorrectionComparison(reference) ||
    !isMolecularCorrectionComparison(candidate)
  )
    return "용매·분산 비교에는 수렴한 닫힌껍질 분자 단일점이 필요함";
  if (!matchingBasis(left.basis, right.basis)) return "분자 궤도 기저가 다름";
  if (
    !finite(left.conv_tol) ||
    left.conv_tol <= 0 ||
    left.conv_tol !== right.conv_tol ||
    !Number.isInteger(left.max_cycle) ||
    left.max_cycle <= 0 ||
    left.max_cycle !== right.max_cycle ||
    (left.method === "DFT" &&
      (!Number.isInteger(left.grid_level) ||
        left.grid_level !== right.grid_level))
  )
    return "SCF 기준 또는 DFT 격자가 다름";
  return null;
}

function espressoResult(job: Job): boolean {
  const name = job.result?.engine?.name;
  return typeof name === "string" && name.startsWith("Quantum ESPRESSO");
}

export function usesEspresso(job: Job): boolean {
  return job.spec.crystal_engine === "espresso" || espressoResult(job);
}

export function espressoSettings(job: Job) {
  const provenance = record(job.result?.provenance);
  const { ecutwfc_ry, ecutrho_ry, smearing_ev } = provenance ?? {};
  return {
    wavefunctionCutoff: finite(ecutwfc_ry)
      ? ecutwfc_ry
      : (job.spec.qe_ecutwfc_ry ?? 40),
    densityCutoff: finite(ecutrho_ry)
      ? ecutrho_ry
      : (job.spec.qe_ecutrho_ry ?? 320),
    smearing:
      smearing_ev === null || finite(smearing_ev)
        ? smearing_ev
        : (job.spec.qe_smearing_ev ?? null),
  };
}

function espressoComparisonProblem(
  reference: Job,
  candidate: Job,
  compareMagnetism: boolean,
): string | null {
  if (
    JSON.stringify(reference.spec.qe_relativistic ?? null) !==
    JSON.stringify(candidate.spec.qe_relativistic ?? null)
  )
    return "DFT+U 또는 스핀·궤도 조건이 다름";
  for (const job of [reference, candidate]) {
    const options = job.spec.qe_relativistic,
      result = job.result?.qe_relativistic;
    if (
      options?.kind !== result?.kind ||
      (options?.kind === "hubbard" &&
        (result?.kind !== "hubbard" ||
          result.element !== options.element ||
          options.u_ev !== result.u_ev ||
          options.syntax !== result.syntax))
    )
      return "입력과 일치하는 Hubbard U 또는 스핀·궤도 기록 없음";
  }
  if (
    reference.spec.qe_starting_magnetizations ||
    candidate.spec.qe_starting_magnetizations
  ) {
    for (const job of [reference, candidate]) {
      const seeds = job.spec.qe_starting_magnetizations;
      const mag = job.result?.magnetism;
      if (
        seeds
          ? mag?.nspin !== 2 ||
            !finite(mag.total_magnetization_mu_b) ||
            !finite(mag.absolute_magnetization_mu_b) ||
            JSON.stringify(mag.starting_fractions) !== JSON.stringify(seeds)
          : !!mag
      )
        return "입력과 일치하는 자성 계산 기록 없음";
    }
    if (
      !compareMagnetism &&
      JSON.stringify(reference.spec.qe_starting_magnetizations ?? null) !==
        JSON.stringify(candidate.spec.qe_starting_magnetizations ?? null)
    )
      return "초기 스핀 조건이 다름";
    if (
      compareMagnetism &&
      (reference.spec.task !== "single_point" ||
        candidate.spec.task !== "single_point" ||
        JSON.stringify(reference.spec.kmesh) !==
          JSON.stringify(candidate.spec.kmesh) ||
        reference.spec.conv_tol !== candidate.spec.conv_tol)
    )
      return "자기 상태 비교에는 동일한 k점과 SCF 기준의 단일점이 필요함";
  }
  const a = record(reference.result?.provenance);
  const b = record(candidate.result?.provenance);
  if (
    !a ||
    !b ||
    !finite(a.ecutwfc_ry) ||
    !finite(b.ecutwfc_ry) ||
    !finite(a.ecutrho_ry) ||
    !finite(b.ecutrho_ry) ||
    a.ecutwfc_ry <= 0 ||
    b.ecutwfc_ry <= 0 ||
    a.ecutrho_ry <= 0 ||
    b.ecutrho_ry <= 0 ||
    !(a.smearing_ev === null || finite(a.smearing_ev)) ||
    !(b.smearing_ev === null || finite(b.smearing_ev))
  )
    return "평면파 컷오프·점유 방식 기록 없음";
  if (a.ecutwfc_ry !== b.ecutwfc_ry || a.ecutrho_ry !== b.ecutrho_ry)
    return "평면파 컷오프가 다름";
  if (a.occupations !== b.occupations || a.smearing_ev !== b.smearing_ev)
    return "점유 방식 또는 스미어링 폭이 다름";
  const validOccupation =
    a.smearing_ev === null
      ? a.occupations === "fixed"
      : a.occupations === "gaussian smearing" && a.smearing_ev > 0;
  if (!validOccupation) return "유효한 점유 방식 기록 없음";
  const leftPseudo = record(a.pseudopotentials);
  const rightPseudo = record(b.pseudopotentials);
  const sha256 = /^[0-9a-f]{64}$/i;
  const elements = new Set(reference.spec.atoms.map((atom) => atom.symbol));
  for (const symbol of elements) {
    const leftHash = record(leftPseudo?.[symbol])?.sha256;
    const rightHash = record(rightPseudo?.[symbol])?.sha256;
    if (
      typeof leftHash !== "string" ||
      typeof rightHash !== "string" ||
      !sha256.test(leftHash) ||
      !sha256.test(rightHash)
    )
      return "가상퍼텐셜 체크섬 기록 없음";
    if (leftHash !== rightHash) return "가상퍼텐셜 정의가 다름";
  }
  if (
    typeof a.executable_sha256 !== "string" ||
    typeof b.executable_sha256 !== "string" ||
    !sha256.test(a.executable_sha256) ||
    !sha256.test(b.executable_sha256)
  )
    return "실행 파일 체크섬 기록 없음";
  if (a.executable_sha256 !== b.executable_sha256)
    return "Quantum ESPRESSO 실행 파일이 다름";
  return null;
}

// Conservative comparison of identical systems and electronic models. Numerical
// choices (basis, grid, k mesh, convergence thresholds) remain visible in the table.
export function comparisonProblem(
  reference: Job,
  candidate: Job,
  compareCorrections = false,
  compareMagnetism = false,
): string | null {
  const taskProblem =
    energyTaskProblem(reference) ?? energyTaskProblem(candidate);
  if (taskProblem) return taskProblem;
  if (finalEnergy(reference) === null || finalEnergy(candidate) === null)
    return "최종 수렴 에너지 없음";
  if (reference.spec.domain !== candidate.spec.domain)
    return "계산 대상 종류가 다름";
  const espresso = usesEspresso(reference);
  if (espresso !== usesEspresso(candidate)) return "계산 엔진이 다름";
  if (
    espresso &&
    (reference.spec.domain !== "crystal" ||
      [reference, candidate].some(
        (job) => job.spec.crystal_engine !== "espresso" || !espressoResult(job),
      ))
  )
    return "입력과 일치하는 계산 엔진 기록 없음";
  if (
    reference.spec.charge !== candidate.spec.charge ||
    reference.spec.spin !== candidate.spec.spin ||
    reference.spec.restricted !== candidate.spec.restricted
  )
    return "전하·스핀·제한 조건이 다름";
  if (
    reference.spec.method !== candidate.spec.method ||
    (reference.spec.method === "DFT" &&
      reference.spec.functional.toUpperCase() !==
        candidate.spec.functional.toUpperCase())
  )
    return "방법·함수형이 다름: 같은 모델의 수렴 비교에서 제외";
  const correctionProblem = correctionComparisonProblem(
    reference,
    candidate,
    compareCorrections,
  );
  if (correctionProblem) return correctionProblem;
  if (
    JSON.stringify(reference.spec.ecp ?? null) !==
      JSON.stringify(candidate.spec.ecp ?? null) ||
    (!espresso &&
      reference.spec.domain === "crystal" &&
      reference.spec.pseudo.toLowerCase() !==
        candidate.spec.pseudo.toLowerCase())
  )
    return "핵심 전자 처리(ECP·가상퍼텐셜)가 다름";
  if (
    (reference.spec.frozen_orbitals ?? 0) !==
    (candidate.spec.frozen_orbitals ?? 0)
  )
    return "동결 오비탈 조건이 다름";
  if (
    ["CASCI", "CASSCF", "NEVPT2"].includes(reference.spec.method) &&
    ((reference.spec.active_electrons ?? 2) !==
      (candidate.spec.active_electrons ?? 2) ||
      (reference.spec.active_orbitals ?? 2) !==
        (candidate.spec.active_orbitals ?? 2))
  )
    return "활성 공간이 다름";
  const validAtoms = (value: unknown) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (atom) =>
        atom && typeof atom.symbol === "string" && validVector(atom.position),
    );
  const left = reference.result?.atoms;
  const right = candidate.result?.atoms;
  if (!left || !right || !validAtoms(left) || !validAtoms(right))
    return "유효한 최종 구조 기록 없음";
  if (
    left.length !== right.length ||
    left.some(
      (atom, i) =>
        atom.symbol !== right[i]?.symbol ||
        atom.position.some(
          (value, axis) => Math.abs(value - right[i].position[axis]) > 1e-6,
        ),
    )
  )
    return "최종 구조·원자 순서가 다름 (좌표 허용오차 10⁻⁶ Å)";
  const a = reference.result?.lattice ?? reference.spec.lattice;
  const b = candidate.result?.lattice ?? candidate.spec.lattice;
  const validLattice = (value: unknown) =>
    Array.isArray(value) && value.length === 3 && value.every(validVector);
  if (
    reference.spec.domain === "crystal" &&
    (!validLattice(a) || !validLattice(b))
  )
    return "유효한 격자 기록 없음";
  if (
    !!a !== !!b ||
    a?.some((vector, i) =>
      vector.some(
        (value, axis) => Math.abs(value - (b?.[i]?.[axis] ?? NaN)) > 1e-6,
      ),
    )
  )
    return "격자가 다름";
  if (
    !reference.result?.engine?.version ||
    !candidate.result?.engine?.version ||
    reference.result.engine.name !== candidate.result.engine.name ||
    reference.result.engine.version !== candidate.result.engine.version
  )
    return "엔진·버전이 다르거나 기록 없음";
  if (espresso)
    return espressoComparisonProblem(reference, candidate, compareMagnetism);
  const provenance = (job: Job) =>
    job.result?.provenance as Record<string, unknown> | undefined;
  const keys =
    reference.spec.task === "educational_rhf"
      ? ["pyscf", "numpy", "integral_provider"]
      : [
          "basis_provider",
          "basis_provider_version",
          "numpy_version",
          ...(reference.spec.method === "DFT" ? ["libxc_version"] : []),
        ];
  for (const key of keys) {
    const a = provenance(reference)?.[key],
      b = provenance(candidate)?.[key];
    if (typeof a !== "string" || !a || typeof b !== "string" || !b)
      return "필요한 라이브러리 버전 기록 없음";
    if (a !== b) return "계산 라이브러리 버전이 다름";
  }
  return null;
}

export function crystalGaps(job: Job) {
  const result = job.result;
  if (!result || finalEnergy(job) === null || result.scf_converged === false)
    return { scf: null, combined: null };
  const { sampled_scf_gap_ev, bands } = result;
  const gap = (value: number | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? value
      : null;
  return { scf: gap(sampled_scf_gap_ev), combined: gap(bands?.gap_ev) };
}

function bandPath(job: Job) {
  const { path, kpoints_scaled: points } = job.result?.bands ?? {};
  return typeof path === "string" &&
    path.trim() &&
    Array.isArray(points) &&
    points.length >= 2 &&
    points.every(validVector)
    ? { path, points }
    : null;
}

function crystalGapDataProblem(job: Job): string | null {
  if (finalEnergy(job) === null || job.result?.scf_converged !== true)
    return "최종 SCF 수렴 기록 없음";
  const { scf, combined } = crystalGaps(job);
  if (scf === null || combined === null) return "표본 밴드갭 기록 없음";
  if (!bandPath(job)) return "실제 밴드 경로 기록 없음";
  const { basis, kmesh, mesh, conv_tol, max_cycle } = job.spec;
  if (typeof basis !== "string" || !basis.trim())
    return "주기계 기저 기록 없음";
  if (!validVector(kmesh) || !validVector(mesh))
    return "k점 또는 FFT 격자 기록 없음";
  if (!Number.isFinite(conv_tol) || !Number.isFinite(max_cycle))
    return "SCF 기준 기록 없음";
  return null;
}

export function crystalGapRecordProblem(job: Job): string | null {
  return crystalGapDataProblem(job) ?? comparisonProblem(job, job);
}

export function crystalGapComparisonProblem(
  reference: Job,
  candidate: Job,
): string | null {
  const problem =
    crystalGapDataProblem(reference) ??
    crystalGapDataProblem(candidate) ??
    comparisonProblem(reference, candidate);
  if (problem) return problem;

  const left = reference.spec;
  const right = candidate.spec;
  if (
    typeof left.basis !== "string" ||
    typeof right.basis !== "string" ||
    left.basis.toLowerCase() !== right.basis.toLowerCase()
  )
    return "주기계 기저가 다름";
  if (left.mesh.some((point, axis) => point !== right.mesh[axis]))
    return "FFT 격자가 다름";
  if (left.conv_tol !== right.conv_tol || left.max_cycle !== right.max_cycle)
    return "SCF 기준이 다름";

  const a = bandPath(reference);
  const b = bandPath(candidate);
  if (!a || !b) return "실제 밴드 경로 기록 없음";
  if (
    a.path !== b.path ||
    a.points.length !== b.points.length ||
    a.points.some((point, index) =>
      point.some(
        (coord, axis) => Math.abs(coord - b.points[index][axis]) > 1e-9,
      ),
    )
  )
    return "실제 밴드 경로 표본이 다름";
  return null;
}
