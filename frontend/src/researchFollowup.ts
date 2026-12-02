import type { Atom, Job, Spec } from "./types";

export type StoredStructure = {
  atoms: Atom[];
  lattice?: number[][] | null;
};

type ReusableStructure = {
  geometry: StoredStructure;
  label: string;
  name: string;
};

function isVector(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((coordinate) => Number.isFinite(coordinate))
  );
}

export function isStoredStructure(value: unknown): value is StoredStructure {
  if (typeof value !== "object" || value === null || !("atoms" in value))
    return false;
  const atoms = value.atoms;
  const lattice = "lattice" in value ? value.lattice : undefined;
  return (
    Array.isArray(atoms) &&
    atoms.length > 0 &&
    atoms.every(
      (atom) =>
        atom !== null &&
        typeof atom === "object" &&
        typeof atom.symbol === "string" &&
        isVector(atom.position),
    ) &&
    (lattice == null ||
      (Array.isArray(lattice) &&
        lattice.length === 3 &&
        lattice.every(isVector)))
  );
}

export function isTerminalMotionFrame(
  frame: unknown,
  motion: unknown,
): boolean {
  if (
    typeof frame !== "object" ||
    frame === null ||
    !("step" in frame) ||
    typeof motion !== "object" ||
    motion === null ||
    !("requested_steps" in motion) ||
    !("completed_steps" in motion)
  ) {
    return false;
  }
  const steps = motion.requested_steps;
  return (
    typeof steps === "number" &&
    Number.isInteger(steps) &&
    steps > 0 &&
    motion.completed_steps === steps &&
    frame.step === steps
  );
}

export function finalStructureForReuse(job: Job): ReusableStructure | null {
  const result = job.result;
  if (job.status !== "succeeded" || !result) return null;
  if (job.spec.task === "molecular_dynamics") {
    const motion = result.dynamics;
    if (
      typeof motion === "object" &&
      motion !== null &&
      "frames" in motion &&
      Array.isArray(motion.frames)
    ) {
      const finalFrame = motion.frames.at(-1);
      if (isStoredStructure(finalFrame)) {
        const geometry = {
          atoms: finalFrame.atoms,
          lattice:
            finalFrame.lattice ??
            (isStoredStructure(result) ? result.lattice : null) ??
            job.spec.lattice,
        };
        const terminal = isTerminalMotionFrame(finalFrame, motion);
        return terminal
          ? {
              geometry,
              label: "마지막 적분 구조로 새 계산",
              name: "MD 마지막 적분 구조",
            }
          : {
              geometry,
              label: "마지막 저장 구조로 새 계산",
              name: "MD 마지막 저장 구조",
            };
      }
    }
    return isStoredStructure(result)
      ? {
          geometry: result,
          label: "저장 구조로 새 계산",
          name: "MD 저장 구조",
        }
      : null;
  }
  if (!isStoredStructure(result)) return null;
  return job.spec.task === "irc"
    ? {
        geometry: result,
        label: "시작 전이 상태로 새 계산",
        name: "IRC 시작 전이 상태",
      }
    : { geometry: result, label: "최종 구조로 새 계산", name: "최종 구조" };
}

export function singlePointFromStructure(
  spec: Spec,
  geometry: StoredStructure,
  name: string,
): Spec {
  const suffix = " · " + name;
  return {
    ...spec,
    name: spec.name.slice(0, 120 - suffix.length) + suffix,
    atoms: geometry.atoms,
    lattice:
      spec.domain === "crystal" ? (geometry.lattice ?? spec.lattice) : null,
    task: "single_point",
    pes_scan: undefined,
    tst_temperatures_kelvin: undefined,
    phonon_displacement_angstrom: undefined,
    raman_activities: false,
    raman_field_au: undefined,
    raman_step_bohr_sqrt_amu: undefined,
    parent_job_id: null,
    volume: null,
    ir_intensities: false,
    qe_md_steps: undefined,
    qe_md_timestep_fs: undefined,
  };
}

export function storedStructureXyz(structure: StoredStructure): string {
  const comment = structure.lattice
    ? 'Lattice="' +
      structure.lattice.flat().join(" ") +
      '" Properties=species:S:1:pos:R:3 pbc="T T T"'
    : "Quantum Lab · Angstrom";
  const rows = structure.atoms.map((atom) =>
    [atom.symbol, ...atom.position].join(" "),
  );
  return [structure.atoms.length, comment, ...rows].join("\n") + "\n";
}
