import { measureGeometry } from "../measureGeometry";
import { spinAdvisory } from "../spinAdvisory";
import type { Center } from "./integrals";
import type { RHFResult } from "./rhf";
import { saveText } from "./download";
import { saveCsv } from "../tableDownload";

export const HARTREE_KJ_MOL = 2625.49964;
const format = "quantum-lab.browser-rhf.v1";
export function composition(atoms: Center[]) {
  const counts = new Map<string, number>();
  for (const { symbol } of atoms)
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  const symbols = [...counts.keys()].sort();
  return symbols
    .map((s) => s + (counts.get(s) === 1 ? "" : counts.get(s)))
    .join("");
}

function waterShape(atoms: Center[]) {
  const oxygen = atoms.find((a) => a.symbol === "O");
  const h = atoms.filter((a) => a.symbol === "H");
  if (!oxygen || atoms.length !== 3 || h.length !== 2) return null;
  const [a, b] = h.map((x) => x.position),
    o = oxygen.position;
  // Report the actual coordinates, including imported and asymmetric XYZ.
  const angle = measureGeometry([a, o, b]);
  const first = measureGeometry([o, a]);
  const second = measureGeometry([o, b]);
  if (angle == null || first == null || second == null) return null;
  return {
    angle: Number(angle.toFixed(5)),
    first: Number(first.toFixed(7)),
    second: Number(second.toFixed(7)),
  };
}

export function describeMolecule(atoms: Center[]) {
  const formula = composition(atoms);
  const water = waterShape(atoms);
  const label = water
    ? `물 ${water.angle}° · O–H ${lengths(water)} Å`
    : atoms.length === 2
      ? `${formula} · ${measureGeometry(atoms.map((a) => a.position))?.toFixed(5)} Å`
      : formula;
  const file = water
    ? `H2O-${water.angle}deg-${water.first}A${water.first === water.second ? "" : "-" + water.second + "A"}`
    : formula;
  return {
    key: JSON.stringify(atoms),
    formula,
    atoms,
    water,
    label,
    file,
    warning: spinAdvisory(atoms),
  };
}
export type Measurement = ReturnType<typeof describeMolecule> & {
  run: RHFResult;
  serial: number;
};
export function lengths(water: NonNullable<ReturnType<typeof waterShape>>) {
  return water.first === water.second
    ? String(water.first)
    : water.first + " / " + water.second;
}

export function relativeEnergy(row: Measurement, reference: Measurement) {
  return (row.run.energy - reference.run.energy) * HARTREE_KJ_MOL;
}
function installedSpec(atoms: Center[], name: string) {
  return {
    name: "브라우저 실험 · " + name,
    domain: "molecule",
    task: "single_point",
    method: "HF",
    restricted: true,
    basis: "sto-3g",
    charge: 0,
    spin: 0,
    atoms,
  };
}

// Preserve ordinary workbench imports. Recognize the original 0.10.0
// standalone JSON by its units and calculation-specific fields as well.
export function importedInput(record: Record<string, unknown> | null) {
  if (
    record?.format !== format &&
    !(
      record?.method === "RHF" &&
      "energy_hartree" in record &&
      "coordinate_unit" in record
    )
  )
    return record?.spec ?? record;
  if (
    record.method !== "RHF" ||
    record.basis !== "STO-3G" ||
    record.coordinate_unit !== "angstrom" ||
    record.spin !== 0 ||
    record.charge !== 0 ||
    !Array.isArray(record.atoms) ||
    !record.atoms.length ||
    record.atoms.length > 8 ||
    !record.atoms.every(
      (a) =>
        a &&
        typeof a.symbol === "string" &&
        /^[A-Z][a-z]?$/.test(a.symbol) &&
        Array.isArray(a.position) &&
        a.position.length === 3 &&
        a.position.every(Number.isFinite),
    )
  )
    throw new Error(
      "브라우저 계산의 단위·전하·스핀 또는 좌표가 올바르지 않습니다. 원래 입력은 그대로 두었습니다. 구조 XYZ 파일로도 열 수 있습니다.",
    );
  // Never trust saved energies or a nested task as executable input.
  return installedSpec(record.atoms, describeMolecule(record.atoms).label);
}

export function saveMeasurement(sample: Measurement) {
  const { atoms, water, run, warning, label, file, serial } = sample;
  const record = {
    format,
    spec: installedSpec(atoms, label),
    method: "RHF",
    basis: "STO-3G",
    basis_source: "Matches the PySCF built-in STO-3G parameters",
    charge: 0,
    spin: 0,
    atoms,
    coordinate_unit: "angstrom",
    ...(water && {
      angle_degrees: water.angle,
      oh_lengths_angstrom: [water.first, water.second],
    }),
    energy_hartree: run.energy,
    dipole_debye: run.dipoleDebye,
    orbital_energies_hartree: run.orbitals,
    scf_energies_hartree: run.iterations,
    residual: run.residual,
    model:
      "Fixed geometry, neutral closed-shell RHF. STO-3G parameters bundled with Quantum Lab browser lab.",
    convergence: {
      energy_change_hartree: 1e-10,
      commutator_norm: 1e-8,
      maximum_cycles: 80,
    },
    warnings: [
      ...(warning ? [warning] : []),
      "수렴은 실제 바닥상태나 실험값과의 일치를 보장하지 않습니다.",
    ],
  };
  saveText(
    `quantum-lab-${file}-${serial}.json`,
    JSON.stringify(record, null, 2) + "\n",
    "application/json;charset=utf-8",
  );
}

export function exportMeasurements(
  rows: Measurement[],
  reference: Measurement,
) {
  saveCsv("quantum-lab-" + reference.formula + "-comparison.csv", [
    [
      "sample",
      "formula",
      "method",
      "basis",
      "charge",
      "spin",
      "angle_degrees",
      "oh_1_angstrom",
      "oh_2_angstrom",
      "energy_hartree",
      "dipole_debye",
      "reference_sample",
      "delta_kj_mol",
      "delta_dipole_debye",
      "scf_cycles",
      "residual",
      "model_warning",
      "atoms_angstrom_json",
      "basis_source",
    ],
    ...rows.map((r) => [
      r.serial,
      r.formula,
      "RHF",
      "STO-3G",
      0,
      0,
      r.water?.angle,
      r.water?.first,
      r.water?.second,
      r.run.energy,
      r.run.dipoleDebye,
      reference.serial,
      relativeEnergy(r, reference),
      r.run.dipoleDebye - reference.run.dipoleDebye,
      r.run.iterations.length,
      r.run.residual,
      r.warning,
      JSON.stringify(r.atoms),
      "Matches the PySCF built-in STO-3G parameters",
    ]),
  ]);
}

export function measurementsText(rows: Measurement[], reference: Measurement) {
  return [
    [
      "번호",
      "구조",
      "계산 방법",
      "전하",
      "스핀",
      "전체 에너지 (Eh)",
      "쌍극자 (D)",
      `ΔE (#${reference.serial} 기준, kJ/mol)`,
      "주의",
    ],
    ...rows.map((r) => [
      r.serial,
      r.label,
      "RHF/STO-3G",
      0,
      0,
      r.run.energy.toFixed(9),
      r.run.dipoleDebye.toFixed(6),
      relativeEnergy(r, reference).toFixed(4),
      r.warning ?? "",
    ]),
  ]
    .map((row) => row.join("\t"))
    .join("\n");
}
