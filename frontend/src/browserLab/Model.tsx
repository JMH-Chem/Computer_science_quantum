import { useId, useState, useRef } from "react";
import { RotateCcw } from "lucide-react";
import { atomicNumber, axes, distance, type Center } from "./integrals.ts";

// Covalent radii (Å) for drawing plausible connections only.
const radii = [0, 0.31, 0.28, 1.28, 0.96, 0.84, 0.76, 0.71, 0.66, 0.57, 0.58];
const colors = [
  "",
  "#f7f6ee",
  "#a1d8ef",
  "#8861eb",
  "#75c324",
  "#cc835f",
  "#40433f",
  "#317188",
  "#c94021",
  "#3ab88b",
  "#48bdd5",
];
const highlights = [
  "",
  "#fffefa",
  "#edffff",
  "#f5edff",
  "#eeffce",
  "#fff2cf",
  "#8d9288",
  "#6da4b5",
  "#ff8c64",
  "#a2ffdf",
  "#d6feff",
];

export function Model({
  atoms,
  bondLength,
  waterAngle,
  onDistance,
}: {
  onDistance?: (distance: number) => void;
  atoms: Center[];
  bondLength?: number;
  waterAngle?: number;
}) {
  const id = useId();
  // The water preset lies in XZ. Face its plane to keep the displayed
  // H–O–H angle true until the user rotates the model.
  const home = waterAngle !== undefined ? [0, Math.PI] : [0.54, -0.32];
  const [angle, setAngle] = useState(home);
  const showAngle =
    waterAngle !== undefined && angle[0] === 0 && angle[1] === Math.PI;
  const drag = useRef<{
    x: number;
    y: number;
    distance?: number;
    direction?: number;
  } | null>(null);
  const center = axes.map(
    (k) => atoms.reduce((s, a) => s + a.position[k], 0) / atoms.length,
  );
  const radius = Math.max(
    0.7,
    ...atoms.map((a) => Math.hypot(...a.position.map((v, i) => v - center[i]))),
  );
  const fixed = bondLength !== undefined;
  const projection = atoms.map(({ position, symbol }, i) => {
    const [x, y, z] = position.map((v, k) => v - center[k]);
    const [a, b] = angle;
    const px = x * Math.cos(a) + y * Math.sin(a);
    const py = y * Math.cos(a) - x * Math.sin(a);
    const depth = py * Math.cos(b) - z * Math.sin(b);
    return {
      symbol,
      i,
      px,
      depth,
      vertical: z * Math.cos(b) + py * Math.sin(b),
    };
  });
  const scale =
    waterAngle === undefined
      ? 70 / radius
      : Math.min(
          86,
          76 / Math.max(...projection.map((p) => Math.abs(p.vertical)), 0.1),
        );
  const points = projection.map(({ i, symbol, px, depth, vertical }) => {
    return {
      i,
      symbol,
      key: atomicNumber(symbol),
      x: fixed
        ? 220 + (i === 0 ? -1 : 1) * (12 + bondLength * 52)
        : 220 + px * scale,
      y: fixed ? 91 : 105 - vertical * scale,
      depth: fixed ? 0 : depth,
      r: fixed
        ? 30
        : (symbol === "H" ? 17 : 25) * (1 + (depth / radius) * 0.11),
    };
  });
  const turn = (x: number, y: number) => setAngle(([a, b]) => [a + x, b + y]);
  const half = ((waterAngle ?? 0) * Math.PI) / 360;
  const dx = 40 * Math.sin(half),
    dy = 40 * Math.cos(half);
  const elements = Array.from(new Set(points.map((p) => p.key)));
  return (
    <div className={"trial-model" + (fixed ? " trial-fixed" : "")}>
      <svg
        viewBox="0 0 440 210"
        role="img"
        aria-label={
          fixed
            ? "두 수소 원자의 간격을 나타낸 모식도. 원자를 옆으로 끌거나 아래 거리 조절기를 사용하세요."
            : "입력한 원자 " +
              atoms.length +
              "개의 모형. " +
              (showAngle ? "H–O–H 결합각 " + waterAngle + "°. " : "") +
              "드래그하거나 방향키로 회전합니다."
        }
        tabIndex={fixed ? undefined : 0}
        onPointerDown={(e) => {
          if (fixed) {
            const atom = (e.target as Element).closest("[data-atom]");
            if (!atom || !onDistance) return;
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              distance: bondLength,
              direction: atom.getAttribute("data-atom") === "0" ? -1 : 1,
            };
          } else drag.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          if (drag.current.distance !== undefined) {
            const scale = e.currentTarget.getScreenCTM()?.a;
            if (scale)
              onDistance?.(
                drag.current.distance +
                  ((e.clientX - drag.current.x) * drag.current.direction!) /
                    (52 * scale),
              );
            return;
          }
          turn(
            (e.clientX - drag.current.x) * 0.014,
            (e.clientY - drag.current.y) * 0.014,
          );
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (
            fixed ||
            ![
              "Home",
              "ArrowLeft",
              "ArrowRight",
              "ArrowUp",
              "ArrowDown",
            ].includes(e.key)
          )
            return;
          e.preventDefault();
          if (e.key === "Home") setAngle(home);
          else
            turn(
              e.key === "ArrowLeft" ? -0.23 : e.key === "ArrowRight" ? 0.23 : 0,
              e.key === "ArrowUp" ? -0.23 : e.key === "ArrowDown" ? 0.23 : 0,
            );
        }}
      >
        <defs>
          {elements.map((k) => (
            <radialGradient key={k} id={id + k} cx=".33" cy=".24" r=".8">
              <stop stopColor={highlights[k]} />
              <stop offset=".59" stopColor={colors[k]} />
              <stop offset="1" stopColor={k === 1 ? "#c9c6bb" : "#202521"} />
            </radialGradient>
          ))}
          <pattern
            id={id + "grain"}
            patternUnits="userSpaceOnUse"
            width="3"
            height="3"
            patternTransform="rotate(-30)"
          >
            <circle cx="1.5" cy="1.5" r=".43" fill="#292a26" opacity=".26" />
          </pattern>
        </defs>
        {showAngle && (
          <g fill="#922d15">
            <path
              d={`M${220 - dx} ${points[0].y + dy}a40 40 0 0 0 ${dx * 2} 0`}
              fill="none"
              stroke="#ae391b"
              strokeWidth="1.4"
              strokeDasharray="4 3"
            />
            <text
              x="220"
              y="190"
              textAnchor="middle"
              fontSize="18"
              fontWeight="660"
            >
              {waterAngle}°
            </text>
          </g>
        )}
        {points.map((p) =>
          points
            .slice(0, p.i)
            .map((q) =>
              !fixed &&
              distance(atoms[p.i].position, atoms[q.i].position) >
                1.24 * (radii[p.key] + radii[q.key]) ? null : (
                <line
                  key={q.i}
                  x1={p.x}
                  y1={p.y}
                  x2={q.x}
                  y2={q.y + (fixed ? 0.01 : 0)}
                  stroke="#74786f"
                  strokeWidth={fixed ? 8 : 6}
                  strokeLinecap="round"
                  strokeDasharray={
                    fixed && bondLength > 1.4 ? "7 17" : undefined
                  }
                />
              ),
            ),
        )}
        {points
          .slice()
          .sort((a, b) => a.depth - b.depth)
          .map((p) => (
            <g key={p.i} data-atom={p.i}>
              <circle
                cx={p.x}
                cy={p.y}
                r={p.r}
                fill={"url(#" + id + p.key + ")"}
                stroke="#4a4d47"
                strokeWidth=".9"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={p.r}
                fill={"url(#" + id + "grain)"}
                pointerEvents="none"
              />
              <text
                x={p.x}
                y={p.y + 6}
                textAnchor="middle"
                fontSize={fixed ? 22 : 16}
                fontWeight="750"
                fill={
                  ["H", "He", "Be", "B", "F", "Ne"].includes(p.symbol)
                    ? "#202521"
                    : "white"
                }
              >
                {p.symbol}
              </text>
            </g>
          ))}
        {fixed && (
          <g stroke="#ae391b" strokeWidth={1.3}>
            {points.map((p) => (
              <path key={p.i} d={"M" + p.x + " 130v32"} strokeDasharray="3 3" />
            ))}
            <path
              d={
                "M" +
                points[0].x +
                " 152H" +
                points[1].x +
                " M" +
                points[0].x +
                " 145v14M" +
                points[1].x +
                " 145v14"
              }
            />
            <text
              x="220"
              y="187"
              textAnchor="middle"
              fill="#922d15"
              stroke="none"
              fontSize={19}
              fontWeight="700"
            >
              {bondLength} Å
            </text>
          </g>
        )}
      </svg>
      {!fixed && (
        <button
          className="trial-icon"
          type="button"
          aria-label="모형 회전 초기화"
          onClick={() => setAngle(home)}
        >
          <RotateCcw size={17} />
        </button>
      )}
    </div>
  );
}
