import { saveText } from "./download";
import { readGeometry, waterAngles, waterGeometry } from "./geometry";

const format = "quantum-lab.water-angle.v1";

// Only a bounded eight-point teaching experiment can cross this boundary.
// Rebuild all inputs locally. Neither results nor executable tasks are imported.
function experiment(length: number) {
  return {
    format,
    method: "RHF",
    basis: "STO-3G",
    charge: 0,
    spin: 0,
    coordinate_unit: "angstrom",
    oh_length_angstrom: length,
    samples: waterAngles.map((angle) => ({
      angle_degrees: angle,
      atoms: readGeometry(waterGeometry(angle, length)).atoms,
    })),
  };
}

export function saveWaterSeries(length: number) {
  saveText(
    `quantum-lab-H2O-${length}A-8-angles.json`,
    JSON.stringify(experiment(length), null, 2) + "\n",
    "application/json;charset=utf-8",
  );
}

export function readWaterSeries(input: unknown): number | null {
  if (
    !input ||
    typeof input !== "object" ||
    !("format" in input) ||
    input.format !== format
  )
    return null;
  const invalid = new Error(
    "물 실험의 8개 각도, 좌표, O–H 길이 또는 계산 조건이 올바르지 않습니다. 원래 입력은 그대로 두었습니다.",
  );
  const data = input as ReturnType<typeof experiment>;
  const length = data.oh_length_angstrom;
  if (
    typeof length !== "number" ||
    !Number.isFinite(length) ||
    length < 0.7 ||
    length > 1.5 ||
    Number(length.toFixed(4)) !== length
  )
    throw invalid;
  const expected = experiment(length);
  if (
    data.method !== expected.method ||
    data.basis !== expected.basis ||
    data.coordinate_unit !== expected.coordinate_unit ||
    data.charge !== 0 ||
    data.spin !== 0 ||
    !Array.isArray(data.samples) ||
    data.samples.length !== expected.samples.length ||
    !expected.samples.every(({ angle_degrees, atoms }, i) => {
      const sample = data.samples[i];
      return (
        sample?.angle_degrees === angle_degrees &&
        Array.isArray(sample.atoms) &&
        sample.atoms.length === atoms.length &&
        atoms.every(({ symbol, position }, j) => {
          const atom = sample.atoms[j];
          return (
            atom?.symbol === symbol &&
            Array.isArray(atom.position) &&
            atom.position.length === 3 &&
            position.every((v, k) => v === atom.position[k])
          );
        })
      );
    })
  )
    throw invalid;
  return length;
}
