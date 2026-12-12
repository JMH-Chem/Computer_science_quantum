import { atomText, type Atom, type Spec } from "./types";

// Keep the text, including partially edited lines, while navigating between views.
export type DraftEdits = {
  coordinates?: string;
  lattice?: string;
  elementBasis?: string;
  ecp?: string;
};

export function readStructureDraft(spec: Spec, edits: DraftEdits) {
  const original = atomText(spec.atoms);
  const coordinates = edits.coordinates ?? original;
  const latticeText = edits.lattice ?? JSON.stringify(spec.lattice);
  let coordinateError = "";
  let latticeError = "";
  // Untouched XYZ text is rounded for display. Use the full precision coordinates
  // for the viewer, measurements, structure builder and numerical calculation.
  let atoms = spec.atoms;
  if (coordinates !== original) {
    const entered: Atom[] = [];
    for (const [index, line] of coordinates.split("\n").entries()) {
      if (!line.trim()) continue;
      const [symbol, ...parts] = line.trim().split(/\s+/);
      const position = parts.map(Number);
      if (parts.length !== 3 || !position.every(Number.isFinite)) {
        coordinateError = `${index + 1}번째 줄의 좌표는 원소 x y z 형식으로 입력하세요. 예: H 0 0 0`;
        break;
      }
      entered.push({ symbol, position });
    }
    if (!coordinateError && !entered.length)
      coordinateError = "원자 좌표를 한 줄 이상 입력하세요. 예: H 0 0 0";
    atoms = coordinateError ? [] : entered;
  }

  let lattice: number[][] | null = null;
  if (spec.domain === "crystal") {
    try {
      const matrix = JSON.parse(latticeText);
      if (
        Array.isArray(matrix) &&
        matrix.length === 3 &&
        matrix.every(
          (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
        )
      )
        lattice = matrix;
    } catch {
      // Incomplete JSON is retained and can be corrected in place.
    }
    if (!lattice)
      latticeError =
        "격자 벡터는 숫자 세 개씩 담은 3 × 3 JSON 배열로 입력하세요.";
  }
  const {
    basis,
    ecp,
    basisText,
    ecpText,
    error: basisError,
  } = readBasisDraft(spec, edits);
  const currentInput: Spec = { ...spec, atoms, lattice, basis, ecp };
  if (
    currentInput.analysis?.kind === "ehrenfest" &&
    currentInput.analysis.velocities &&
    (spec.atoms.length !== atoms.length ||
      spec.atoms.some((a, i) => a.symbol !== atoms[i].symbol))
  ) {
    currentInput.analysis = { ...currentInput.analysis, velocities: null };
  }
  if (currentInput.analysis?.kind === "nmr") {
    const available = new Set(atoms.map((atom) => atom.symbol));
    currentInput.analysis = {
      ...currentInput.analysis,
      reference_ppm: Object.fromEntries(
        Object.entries(currentInput.analysis.reference_ppm).filter(([symbol]) =>
          available.has(symbol),
        ),
      ),
    };
  }
  return {
    currentInput,
    coordinates,
    latticeText,
    coordinateError,
    latticeError,
    basisText,
    ecpText,
    basisError,
  };
}

function elementMap(text: string): Record<string, string> {
  const map = JSON.parse(text);
  if (
    !map ||
    typeof map !== "object" ||
    Array.isArray(map) ||
    !Object.keys(map).length ||
    !Object.values(map).every(
      (value) => typeof value === "string" && value.trim(),
    )
  )
    throw new Error();
  return map;
}

// The form, SDF batch and population preparation must all use the same basis.
function readBasisDraft(spec: Spec, edits: DraftEdits) {
  const ecpText =
    edits.ecp ??
    (typeof spec.ecp === "string"
      ? spec.ecp
      : spec.ecp
        ? JSON.stringify(spec.ecp)
        : "");
  const basisText =
    edits.elementBasis ??
    (typeof spec.basis === "object" ? JSON.stringify(spec.basis) : "");
  let basis: Spec["basis"] =
    typeof spec.basis === "string" ? spec.basis : "sto-3g";
  let ecp: Spec["ecp"] = null;
  let error = "";
  try {
    if (basisText.trim()) basis = elementMap(basisText);
    const name = ecpText.trim();
    if (name)
      ecp = name.startsWith("{")
        ? elementMap(name)
        : name.replace(/^"|"$/g, "");
  } catch {
    error =
      '원소별 기저와 ECP는 원소와 이름을 JSON으로 입력하세요. 예: {"H":"sto-3g"}';
  }
  return { ecpText, basisText, basis, ecp, error };
}
