import { useEffect, useRef, useState } from "react";
import {
  Maximize,
  Minimize,
  RotateCcw,
  Ruler,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { measureGeometry, molecularPlaneAngles } from "./measureGeometry";
import { xyzText } from "./types";
import type { Atom } from "./types";
import GeometryMeasurement from "./GeometryMeasurement";
import type {
  MeasurementScene,
  MeasurementViewer,
  PickableModel,
} from "./GeometryMeasurement";

interface ViewerInstance extends MeasurementViewer {
  addModel: (text: string, format: string) => PickableModel;
  addModelsAsFrames: (text: string, format: string) => unknown;
  animate: (options: unknown) => void;
  stopAnimate: () => void;
  setStyle: (sel: unknown, style: unknown) => void;
  addLine: (line: unknown) => void;
  addVolumetricData: (data: string, format: string, spec: unknown) => void;
  zoomTo: () => void;
  zoom: (factor: number) => void;
  rotate: (angle: number, axis: string) => void;
  resize: () => void;
  clear: () => void;
  getView: () => number[];
  setView: (view: number[]) => void;
}
type MolModule = {
  createViewer: (el: HTMLElement, options: unknown) => ViewerInstance;
};
export default function Viewer({
  atoms,
  lattice,
  cube,
  kind = "density",
  iso = 0.04,
  modeDisplacements,
  animateMode = false,
  modeAmplitude = 0.3,
}: {
  atoms: Atom[];
  lattice?: number[][] | null;
  cube?: string | null;
  kind?: string;
  iso?: number;
  modeDisplacements?: number[][];
  animateMode?: boolean;
  modeAmplitude?: number;
}) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<ViewerInstance | null>(null),
    lastGeometry = useRef(""),
    lastSpecies = useRef(""),
    lastReset = useRef(0);
  const [error, setError] = useState(""),
    [repeat, setRepeat] = useState(1),
    [reset, setReset] = useState(0),
    [ready, setReady] = useState(false);
  const [measureOpen, setMeasureOpen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [style, setStyle] = useState("ball");
  const [screenError, setScreenError] = useState("");
  useEffect(() => {
    function updateScreen() {
      setFull(document.fullscreenElement === shell.current);
    }
    document.addEventListener("fullscreenchange", updateScreen);
    return () => document.removeEventListener("fullscreenchange", updateScreen);
  }, []);
  async function toggleScreen() {
    try {
      setScreenError("");
      if (document.fullscreenElement === shell.current)
        await document.exitFullscreen();
      else await shell.current?.requestFullscreen();
    } catch {
      setScreenError("이 브라우저에서 전체 화면을 열 수 없습니다.");
    }
  }
  const [measurementScene, setMeasurementScene] =
    useState<MeasurementScene | null>(null);
  const canMeasure = !lattice && !animateMode && atoms.length >= 2;
  const atomDistance =
    canMeasure && atoms.length === 2
      ? measureGeometry(atoms.map((atom) => atom.position))
      : null;
  const geometryKey = JSON.stringify({ atoms, lattice, repeat, reset });
  const modeKey = JSON.stringify(modeDisplacements ?? null);
  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | undefined;
    let owned: ViewerInstance | null = null;
    async function initialize() {
      try {
        const imported = await import("3dmol");
        if (cancelled || !host.current) return;
        const mol = ((imported as unknown as { default?: MolModule }).default ??
          imported) as unknown as MolModule;
        host.current.replaceChildren();
        owned = mol.createViewer(host.current, {
          backgroundColor: "#242925",
          backgroundAlpha: 0,
          antialias: true,
        });
        view.current = owned;
        lastGeometry.current = "";
        lastSpecies.current = "";
        observer = new ResizeObserver(() => {
          owned?.resize();
          owned?.render();
        });
        observer.observe(host.current);
        setReady(true);
      } catch (e) {
        if (!cancelled)
          setError(
            `3D 표시를 시작할 수 없습니다. ${e instanceof Error ? e.message : String(e)}`,
          );
      }
    }
    void initialize();
    return () => {
      cancelled = true;
      observer?.disconnect();
      owned?.stopAnimate();
      owned?.clear();
      if (view.current === owned) view.current = null;
    };
  }, []);
  useEffect(() => {
    const viewer = view.current;
    if (!ready || !viewer) return;
    try {
      const sameGeometry = lastGeometry.current === geometryKey;
      const saved = viewer.getView();
      viewer.stopAnimate();
      viewer.clear();
      const parsed = JSON.parse(geometryKey) as {
        atoms: Atom[];
        lattice?: number[][] | null;
        repeat: number;
        reset: number;
      };
      const lattice = parsed.lattice;
      let points = parsed.atoms;
      if (lattice && parsed.repeat > 1) {
        points = [];
        for (let i = 0; i < parsed.repeat; i++)
          for (let j = 0; j < parsed.repeat; j++)
            for (let k = 0; k < parsed.repeat; k++)
              for (const atom of parsed.atoms)
                points.push({
                  symbol: atom.symbol,
                  position: atom.position.map(
                    (n, c) =>
                      n +
                      i * lattice[0][c] +
                      j * lattice[1][c] +
                      k * lattice[2][c],
                  ),
                });
      }
      const displacement = JSON.parse(modeKey) as number[][] | null;
      let pickableModel: PickableModel | null = null;
      if (
        animateMode &&
        displacement &&
        displacement.length === points.length &&
        !lattice
      ) {
        const maxNorm = Math.max(
          ...displacement.map((v) => Math.hypot(...v)),
          1e-12,
        );
        const frames = Array.from({ length: 40 }, (_, frame) => {
          const phase =
            (Math.sin((2 * Math.PI * frame) / 40) * modeAmplitude) / maxNorm;
          return xyzText(
            points.map((atom, index) => ({
              ...atom,
              position: atom.position.map(
                (value, axis) => value + phase * displacement[index][axis],
              ),
            })),
          );
        });
        viewer.addModelsAsFrames(frames.join(""), "xyz");
      } else pickableModel = viewer.addModel(xyzText(points), "xyz");
      viewer.setStyle(
        {},
        style === "space"
          ? { sphere: { scale: 1, colorscheme: "Jmol" } }
          : {
              stick: {
                radius: style === "thin" ? 0.09 : 0.15,
                colorscheme: "Jmol",
              },
              sphere: {
                scale: style === "thin" ? 0.12 : 0.28,
                colorscheme: "Jmol",
              },
            },
      );
      if (lattice) {
        const vertex = (i: number, j: number, k: number) => ({
          x:
            parsed.repeat *
            (i * lattice[0][0] + j * lattice[1][0] + k * lattice[2][0]),
          y:
            parsed.repeat *
            (i * lattice[0][1] + j * lattice[1][1] + k * lattice[2][1]),
          z:
            parsed.repeat *
            (i * lattice[0][2] + j * lattice[1][2] + k * lattice[2][2]),
        });
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            viewer.addLine({
              start: vertex(0, i, j),
              end: vertex(1, i, j),
              color: "#96b3bf",
              linewidth: 1.5,
            });
            viewer.addLine({
              start: vertex(i, 0, j),
              end: vertex(i, 1, j),
              color: "#96b3bf",
              linewidth: 1.5,
            });
            viewer.addLine({
              start: vertex(i, j, 0),
              end: vertex(i, j, 1),
              color: "#96b3bf",
              linewidth: 1.5,
            });
          }
        ["a", "b", "c"].forEach((axis, i) =>
          viewer.addLabel(axis, {
            position: vertex(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0),
            fontSize: 13,
            fontColor: "#edf6ff",
            backgroundOpacity: 0,
          }),
        );
      }
      if (cube) {
        viewer.addVolumetricData(cube, "cube", {
          isoval: iso,
          color: "#3d70a2",
          opacity: 0.68,
          smoothness: 2,
        });
        if (kind !== "density")
          viewer.addVolumetricData(cube, "cube", {
            isoval: -iso,
            color: "#c48146",
            opacity: 0.68,
            smoothness: 2,
          });
      }
      if (sameGeometry) viewer.setView(saved);
      else {
        const species =
          (lattice ? "cell:" : "molecule:") +
          parsed.atoms.map((atom) => atom.symbol).join(",");
        // A scan or trajectory retains the user's camera. Only a different
        // composition or an explicit reset needs a fresh orientation.
        const orient =
          lastSpecies.current !== species || parsed.reset !== lastReset.current;
        if (orient) viewer.setView([0, 0, 0, 0, 0, 0, 0, 1]);
        viewer.zoomTo();
        if (orient) {
          if (!lattice && points.length === 3) {
            const [x, y, z] = molecularPlaneAngles(
              points.map((atom) => atom.position),
            );
            viewer.rotate(x, "x");
            viewer.rotate(y, "y");
            viewer.rotate(z, "z");
          } else {
            viewer.rotate(60, "y");
            viewer.rotate(18, "x");
          }
          lastSpecies.current = species;
        }
        // 3Dmol enforces a minimum scene extent, leaving small diatomics
        // barely visible. Keep the normal fit for long and periodic systems.
        const pairZoom =
          atomDistance === null
            ? null
            : Math.min(4.6, Math.max(1.8, 7.5 / (atomDistance + 0.9)));
        viewer.zoom(
          pairZoom ??
            (!lattice && points.length === 3
              ? 2.1
              : parsed.atoms.length <= 3
                ? 1.8
                : 1.3),
        );
      }
      lastReset.current = parsed.reset;
      viewer.render();
      if (animateMode && displacement && !lattice)
        viewer.animate({ loop: "forward", interval: 40 });
      lastGeometry.current = geometryKey;
      setMeasurementScene(
        pickableModel && !lattice ? { viewer, model: pickableModel } : null,
      );
      setError("");
    } catch (e) {
      setMeasurementScene(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [
    ready,
    geometryKey,
    cube,
    kind,
    iso,
    modeKey,
    animateMode,
    modeAmplitude,
    atomDistance,
    style,
  ]);
  return (
    <>
      <div className="viewer-shell" ref={shell}>
        <div
          ref={host}
          className="molecule-viewer"
          role="group"
          tabIndex={0}
          aria-label="분자 및 결정 3D 구조"
          aria-description="방향키로 회전, 더하기와 빼기 키로 크기 조절, Home 키로 시점 초기화"
          onKeyDown={(e) => {
            if (!view.current || e.ctrlKey || e.altKey || e.metaKey) return;
            const viewer = view.current;
            switch (e.key) {
              case "ArrowLeft":
                viewer.rotate(-12, "y");
                break;
              case "ArrowRight":
                viewer.rotate(12, "y");
                break;
              case "ArrowUp":
                viewer.rotate(-12, "x");
                break;
              case "ArrowDown":
                viewer.rotate(12, "x");
                break;
              case "+":
              case "=":
                viewer.zoom(1.25);
                break;
              case "-":
                viewer.zoom(0.8);
                break;
              case "Home":
                setReset((n) => n + 1);
                break;
              default:
                return;
            }
            e.preventDefault();
            viewer.render();
          }}
        />
        {!ready && !error && (
          <span className="viewer-loading" role="status">
            3D 구조를 불러오고 있습니다.
          </span>
        )}
        {atomDistance !== null && (
          <div className="viewer-distance">
            <span>원자 간 거리</span>
            {atomDistance.toFixed(3)} Å
          </div>
        )}
        <div className="viewer-controls">
          {canMeasure && !full && (
            <button
              type="button"
              className="icon-button measure-toggle"
              aria-label="측정"
              aria-expanded={measureOpen}
              onClick={() => setMeasureOpen(!measureOpen)}
            >
              <Ruler size={15} aria-hidden />
              <span>측정</span>
            </button>
          )}
          {lattice && (
            <select
              aria-label="단위격자 반복"
              value={repeat}
              onChange={(e) => setRepeat(Number(e.target.value))}
            >
              <option value={1}>1 × 1 × 1</option>
              <option value={2}>2 × 2 × 2</option>
              <option value={3}>3 × 3 × 3</option>
            </select>
          )}
          <button
            className="icon-button"
            title="시점 초기화"
            aria-label="시점 초기화"
            onClick={() => setReset((n) => n + 1)}
          >
            <RotateCcw size={16} />
          </button>
          <button
            className="icon-button"
            title="구조 축소"
            aria-label="구조 축소"
            onClick={() => {
              view.current?.zoom(0.8);
              view.current?.render();
            }}
          >
            <ZoomOut size={16} />
          </button>
          <button
            className="icon-button"
            title="구조 확대"
            aria-label="구조 확대"
            onClick={() => {
              view.current?.zoom(1.25);
              view.current?.render();
            }}
          >
            <ZoomIn size={16} />
          </button>
        </div>
        <div className="viewer-bottom">
          <select
            value={style}
            aria-label="분자 모형 표시 방식"
            onChange={(e) => setStyle(e.target.value)}
          >
            <option value="ball">공과 막대</option>
            <option value="thin">가는 막대</option>
            <option value="space">공간 채움</option>
          </select>
          <span className="viewer-caption">드래그 또는 방향키로 회전</span>
          {document.fullscreenEnabled && (
            <button
              type="button"
              className="icon-button"
              title={full ? "전체 화면 종료" : "구조 전체 화면"}
              aria-label={full ? "전체 화면 종료" : "구조 전체 화면"}
              onClick={() => void toggleScreen()}
            >
              {full ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
          )}
        </div>
        {screenError && (
          <p className="screen-error" role="alert">
            {screenError}
          </p>
        )}
        {error && (
          <div className="viewer-error" role="alert">
            {error}
          </div>
        )}
      </div>
      {canMeasure && measureOpen && (
        <GeometryMeasurement
          key={atoms.map((atom) => atom.symbol).join(",")}
          atoms={atoms}
          scene={measurementScene}
        />
      )}
    </>
  );
}
