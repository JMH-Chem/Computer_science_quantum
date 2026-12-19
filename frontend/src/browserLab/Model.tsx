import { useId, useState, useRef } from "react";
import { RotateCcw } from "lucide-react";
import { atomicNumber, axes, distance, type Center } from "./integrals.ts";

// Covalent radii (Å) for drawing plausible connections only.
const radii = [0, 0.31, 0.28, 1.28, 0.96, 0.84, 0.76, 0.71, 0.66, 0.57, 0.58];
const colors = [
  "",
  "#6794ef",
  "#a1d8ef",
  "#8861eb",
  "#75c324",
  "#cc835f",
  "#475779",
  "#2754e9",
  "#e64253",
  "#3ab88b",
  "#48bdd5",
];
const highlights = [
  "",
  "#f6fcff",
  "#edffff",
  "#f5edff",
  "#eeffce",
  "#fff2cf",
  "#c4d4ed",
  "#8ab5ff",
  "#ffac95",
  "#a2ffdf",
  "#d6feff",
];

export function Model({
  atoms,
  bondLength,
  onDistance,
}: {
  onDistance?: (distance: number) => void;
  atoms: Center[];
  bondLength?: number;
}) {
  const id = useId();
  const [angle, setAngle] = useState([0.54, -0.32]);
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
  const points = atoms.map(({ position, symbol }, i) => {
    const [x, y, z] = position.map((v, k) => v - center[k]);
    const [a, b] = angle;
    const px = x * Math.cos(a) + y * Math.sin(a);
    const py = y * Math.cos(a) - x * Math.sin(a);
    const depth = py * Math.cos(b) - z * Math.sin(b);
    const scale = 70 / radius;
    return {
      i,
      symbol,
      key: atomicNumber(symbol),
      x: fixed
        ? 220 + (i === 0 ? -1 : 1) * (12 + bondLength * 52)
        : 220 + px * scale,
      y: fixed ? 91 : 105 - (z * Math.cos(b) + py * Math.sin(b)) * scale,
      depth: fixed ? 0 : depth,
      r: fixed
        ? 30
        : (symbol === "H" ? 17 : 25) * (1 + (depth / radius) * 0.11),
    };
  });
  const turn = (x: number, y: number) => setAngle(([a, b]) => [a + x, b + y]);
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
              "개의 모형. 드래그하거나 방향키로 회전합니다."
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
          if (e.key === "Home") setAngle([0.54, -0.32]);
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
              <stop stopColor="white" />
              <stop offset=".21" stopColor={highlights[k]} />
              <stop offset=".66" stopColor={colors[k]} />
              <stop offset="1" stopColor={fixed ? "#214bdc" : "#162551"} />
            </radialGradient>
          ))}
          <linearGradient
            id={id + "bond"}
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="84"
            x2="0"
            y2="98"
          >
            <stop stopColor="#829bd7" />
            <stop offset=".42" stopColor="#effaff" />
            <stop offset="1" stopColor="#6184d3" />
          </linearGradient>
        </defs>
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
                  stroke={fixed ? "url(#" + id + "bond)" : "#849bcb"}
                  strokeWidth={fixed ? 14 : 9}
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
              />
              <text
                x={p.x}
                y={p.y + 6}
                textAnchor="middle"
                fontSize={fixed ? 22 : 16}
                fontWeight="750"
                fill={p.symbol === "H" ? "#102866" : "white"}
              >
                {p.symbol}
              </text>
            </g>
          ))}
        {fixed && (
          <g stroke="#4262ab" strokeWidth={1.3}>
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
              fill="#1f4199"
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
          onClick={() => setAngle([0.54, -0.32])}
        >
          <RotateCcw size={17} />
        </button>
      )}
    </div>
  );
}
