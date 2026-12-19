import {
  atomicNumber,
  distance,
  type Center,
  type Vector,
} from "./integrals.ts";

export const maxAtoms = 8;
export const maxFunctions = 16;
export function readGeometry(source: string) {
  if (source.length > 4096)
    throw new Error("좌표를 4,096자 이내로 입력해 주세요.");
  const lines = source.trim().split(/\r?\n/);
  if (/^\d+$/.test(lines[0])) {
    const count = Number(lines[0]);
    lines.splice(0, 2);
    if (lines.length !== count)
      throw new Error(
        "XYZ 파일의 첫 줄에 적힌 원자 수와 주석 다음의 좌표 줄 수를 맞춰 주세요.",
      );
  }
  if (!lines[0])
    throw new Error(
      "분자 예시를 고르거나 원소와 x, y, z 좌표를 입력해 주세요.",
    );
  if (lines.length > maxAtoms)
    throw new Error(
      "브라우저에서는 원자 8개까지 계산할 수 있습니다. 큰 구조는 설치판으로 열어 주세요.",
    );
  const atoms = lines.map<Center>((line, i) => {
    const [name, ...xyz] = line.trim().split(/\s+/);
    const symbol = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    if (!atomicNumber(symbol))
      throw new Error(
        i +
          1 +
          "번째 원자의 원소 기호를 확인하세요. H부터 Ne까지 쓸 수 있습니다.",
      );
    const position = xyz.map(Number) as Vector;
    if (
      xyz.length !== 3 ||
      xyz.some((v) => !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) ||
      position.some((x) => !Number.isFinite(x) || Math.abs(x) > 100)
    )
      throw new Error(
        i +
          1 +
          "번째 원자의 x, y, z 좌표를 각각 −100에서 100 사이의 숫자로 입력하세요. 단위는 Å입니다.",
      );
    return { symbol, position };
  });
  for (let i = 0; i < atoms.length; i++)
    for (let j = 0; j < i; j++) {
      if (distance(atoms[i].position, atoms[j].position) < 0.3 - 1e-12)
        throw new Error(
          j +
            1 +
            "번과 " +
            (i + 1) +
            "번 원자가 너무 가깝습니다. 0.30 Å 이상 띄워 주세요.",
        );
    }
  const electrons = atoms.reduce(
    (total, a) => total + atomicNumber(a.symbol),
    0,
  );
  const count = atoms.reduce(
    (total, a) => total + (atomicNumber(a.symbol) > 2 ? 5 : 1),
    0,
  );
  if (count > maxFunctions)
    throw new Error(
      "이 구조에는 기저 함수 " +
        count +
        "개가 필요합니다. 브라우저에서는 16개까지 지원합니다.",
    );
  if (electrons % 2)
    throw new Error(
      "전자 수가 홀수입니다. 여기서는 전자 수가 짝수인 중성 분자만 계산합니다. 홀전자는 설치판에서 스핀을 지정하세요.",
    );
  return { atoms, count, electrons };
}

export function toXYZ(atoms: Center[]) {
  return (
    [
      atoms.length,
      "Quantum Lab | Angstrom",
      ...atoms.map(({ symbol, position }) => [symbol, ...position].join(" ")),
    ].join("\n") + "\n"
  );
}

export const waterAngles = [90, 95, 100, 104.5, 110, 120, 150, 180] as const;
export function waterGeometry(angle: number, length: number) {
  const theta = (angle * Math.PI) / 360;
  const x = (length * Math.sin(theta)).toFixed(8),
    z = (length * Math.cos(theta)).toFixed(8);
  return "O 0 0 0\nH -" + x + " 0 " + z + "\nH " + x + " 0 " + z;
}
