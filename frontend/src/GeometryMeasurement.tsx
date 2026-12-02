import { useCallback, useEffect, useState } from "react";
import type { Atom } from "./types";
import { measureGeometry } from "./measureGeometry";
import "./geometryMeasurement.css";

export interface PickableModel {
  setClickable: (
    selection: object,
    enabled: boolean,
    callback: (atom: { index: number }) => void,
  ) => void;
}
export interface MeasurementViewer {
  addLabel: (text: string, style: object) => unknown;
  removeLabel: (label: unknown) => void;
  render: () => void;
}
export type MeasurementScene = {
  viewer: MeasurementViewer;
  model: PickableModel;
};

export default function GeometryMeasurement({
  atoms,
  scene,
}: {
  atoms: Atom[];
  scene: MeasurementScene | null;
}) {
  const [indices, setIndices] = useState<number[]>([]);
  const count = indices.length;
  const select = useCallback(
    (index: number) => {
      if (!Number.isInteger(index) || index < 0 || index >= atoms.length)
        return;
      setIndices((previous) =>
        previous.length < 4 && !previous.includes(index)
          ? [...previous, index]
          : previous,
      );
    },
    [atoms.length],
  );

  useEffect(() => {
    if (!scene) return;
    const picked = (atom: { index: number }) => select(atom.index);
    scene.model.setClickable({}, true, picked);
    scene.viewer.render();
    return () => {
      scene.model.setClickable({}, false, picked);
      scene.viewer.render();
    };
  }, [scene, select]);

  useEffect(() => {
    if (!scene) return;
    const labels = indices.map((index) => {
      const atom = atoms[index];
      const [x, y, z] = atom.position;
      return scene.viewer.addLabel(`${index + 1} ${atom.symbol}`, {
        position: { x, y, z },
        fontSize: 12,
        fontColor: "white",
        backgroundColor: "#235b78",
        alignment: "bottomLeft",
        inFront: true,
      });
    });
    return () => {
      labels.forEach((label) => scene.viewer.removeLabel(label));
    };
  }, [scene, atoms, indices]);

  const quantity = count === 2 ? "거리" : count === 3 ? "결합각" : "이면각";
  const value = measureGeometry(indices.map((index) => atoms[index].position));
  const digits = count === 2 ? 3 : 2;
  const reading =
    value === null
      ? "측정 불가"
      : `${(Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits)}${count === 2 ? " Å" : "°"}`;
  return (
    <section className="geometry-measurement" aria-label="분자 구조 측정">
      <p>
        {scene
          ? "구조에서 원자를 차례로 누르거나 번호로 고르세요."
          : "아래에서 원자 번호를 차례로 고르세요."}{" "}
        원자 2개로 거리, 3개로 결합각, 4개로 이면각을 측정합니다.
      </p>
      <div className="geometry-measurement-inputs">
        <select
          aria-label="측정할 원자 번호"
          value=""
          disabled={count === 4 || count === atoms.length}
          onChange={(event) => select(Number(event.target.value))}
        >
          <option value="" disabled>
            원자 번호 선택
          </option>
          {atoms.map((atom, index) => (
            <option
              key={index}
              value={index}
              disabled={indices.includes(index)}
            >
              {index + 1} {atom.symbol}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="text-button"
          disabled={!count}
          onClick={() => setIndices(indices.slice(0, -1))}
        >
          마지막 선택 취소
        </button>
        <button
          type="button"
          className="text-button"
          disabled={!count}
          onClick={() => setIndices([])}
        >
          선택 지우기
        </button>
      </div>
      <output className="geometry-measurement-result" aria-live="polite">
        {count > 0 && (
          <span>
            {indices
              .map((index) => `${index + 1} ${atoms[index].symbol}`)
              .join(" → ")}
          </span>
        )}
        {count >= 2 && (
          <strong>
            {quantity} {reading}
          </strong>
        )}
        {count >= 3 && value === null && (
          <span>선택한 원자 좌표로는 이 각도를 정의할 수 없습니다.</span>
        )}
      </output>
    </section>
  );
}
