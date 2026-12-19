import type { Atom } from "./types";

// Examples only. Spin and multiplicity cannot be inferred from electron parity.
export function spinAdvisory(atoms: Atom[], charge = 0, spin = 0) {
  if (charge !== 0 || spin !== 0 || atoms.length > 2) return null;
  const species: Record<string, string> = {
    "O O": "O₂",
    "B B": "B₂",
    C: "탄소 원자",
    O: "산소 원자",
  };
  const key = atoms.map((a) => a.symbol).join(" ");
  if (!Object.hasOwn(species, key)) return null;
  return `중성 ${species[key]}의 바닥상태는 삼중항입니다. 현재 스핀 0 계산만으로 바닥상태를 확인할 수 없습니다. 비제한 HF/DFT 단일점에서 스핀 Nα−Nβ = 2로 검토하세요.`;
}
