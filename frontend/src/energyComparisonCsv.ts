import type { Job } from "./types";
import { espressoSettings, finalEnergy, usesEspresso } from "./jobComparison";
import { saveCsv } from "./tableDownload";

export function energyReading(job: Job) {
  const energy = job.result?.energy_hartree;
  if (typeof energy !== "number" || !Number.isFinite(energy)) return null;
  if (job.spec.domain !== "crystal") return energy;
  return job.spec.atoms.length ? energy / job.spec.atoms.length : null;
}

export function molecularDipole(job: Job) {
  const v = job.result?.dipole_debye;
  return job.spec.domain === "molecule" &&
    finalEnergy(job) != null &&
    v?.length === 3 &&
    v.every(Number.isFinite)
    ? Math.hypot(...v)
    : null;
}

type EnergyRow = {
  job: Job;
  diagnosis: string;
  problem: string | null;
  delta: number | null;
};

export function downloadEnergyCsv(
  rows: EnergyRow[],
  reference: Job | undefined,
) {
  const columns = [
    "job_id",
    "name",
    "status",
    "converged",
    "domain",
    "method",
    "functional",
    "basis",
    "task",
    "charge",
    "spin",
    "restricted",
    "scf_tolerance_hartree",
    "max_cycles",
    "dft_grid_level",
    "fft_mesh",
    "k_mesh",
    "ecutwfc_ry",
    "ecutrho_ry",
    "smearing_ev",
    "solvent",
    "dispersion",
    "frozen_orbitals",
    "ecp",
    "pseudo",
    "initial_magnetizations",
    "total_magnetization_mu_b",
    "engine",
    "version",
    "energy_hartree",
    "comparison_unit",
    "comparison_energy",
    "reference_job_id",
    "reference_name",
    "reference_energy",
    "delta",
    "comparable",
    "diagnosis",
    "dipole_magnitude_debye",
    "dipole_reference",
    "elapsed_seconds",
    "peak_memory_mib",
    "job_export_path",
  ];
  const values = rows.map(({ job, diagnosis, problem, delta }) => {
    const { spec, result } = job;
    const crystal = spec.domain === "crystal";
    const pw = usesEspresso(job) ? espressoSettings(job) : null;
    const hasReference = reference && reference.spec.domain === spec.domain;
    return [
      job.id,
      spec.name,
      job.status,
      String(result?.converged === true),
      spec.domain,
      spec.method,
      spec.method === "DFT" ? spec.functional : null,
      pw
        ? "plane waves"
        : typeof spec.basis === "string"
          ? spec.basis
          : JSON.stringify(spec.basis),
      spec.task,
      spec.charge,
      spec.spin,
      String(spec.restricted),
      spec.conv_tol,
      spec.max_cycle,
      !crystal && spec.method === "DFT" ? spec.grid_level : null,
      crystal && !pw ? spec.mesh?.join("x") : null,
      crystal ? spec.kmesh?.join("x") : null,
      pw?.wavefunctionCutoff,
      pw?.densityCutoff,
      pw?.smearing,
      spec.solvent,
      spec.dispersion,
      spec.frozen_orbitals,
      spec.ecp ? JSON.stringify(spec.ecp) : null,
      crystal && !pw ? spec.pseudo : null,
      spec.qe_starting_magnetizations?.join(" "),
      result?.magnetism?.total_magnetization_mu_b,
      result?.engine?.name,
      result?.engine?.version,
      result?.energy_hartree,
      crystal ? "Eh/atom" : "Eh",
      energyReading(job),
      reference?.id,
      reference?.spec.name,
      hasReference ? energyReading(reference) : null,
      delta,
      String(problem === null),
      diagnosis,
      molecularDipole(job),
      result?.dipole_reference,
      result?.elapsed_seconds,
      result?.peak_memory_mb,
      "/api/jobs/" + job.id + "/export?format=json",
    ];
  });
  saveCsv("energy-comparison.csv", [columns, ...values]);
}
