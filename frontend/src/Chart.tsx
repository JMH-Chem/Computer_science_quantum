import { useEffect, useRef, useState } from "react";
import type { Data, Layout, PlotMouseEvent } from "plotly.js";

const emptyLayout: Partial<Layout> = {};
type PlotModule = typeof import("plotly.js-dist-min");

// Keep paired series consistent across calculations and saved charts.
export const plotColors = {
  primary: "#23667a",
  area: "rgba(35,102,122,.08)",
  secondary: "#ac4926",
  grid: "#deded5",
};

export default function Chart({
  data,
  title,
  xTitle,
  yTitle,
  height = 280,
  layout = emptyLayout,
  onPoint,
}: {
  data: Data[];
  title?: string;
  xTitle?: string;
  yTitle?: string;
  height?: number;
  layout?: Partial<Layout>;
  onPoint?: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the plotting library off the path to the first molecular view.
  const [engine, setEngine] = useState<PlotModule | "loading" | "error">(
    "loading",
  );
  useEffect(() => {
    let active = true;
    import("plotly.js-dist-min").then(
      (module) => {
        if (active) setEngine(module);
      },
      () => {
        if (active) setEngine("error");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof engine === "string") return;
    const Plotly = engine.default;
    const common: Partial<Layout> = {
      autosize: true,
      height,
      paper_bgcolor: "transparent",
      plot_bgcolor: "transparent",
      font: {
        family:
          "Quantum Lab Sans, -apple-system, BlinkMacSystemFont, Segoe UI, Noto Sans KR, sans-serif",
        color: "#555b51",
        size: 12,
      },
      margin: { l: 66, r: 24, t: title ? 40 : 20, b: 48 },
      title: title
        ? { text: title, font: { size: 13, color: "#202521" } }
        : undefined,
      xaxis: {
        title: { text: xTitle },
        gridcolor: plotColors.grid,
        zerolinecolor: "#9a9e94",
        tickfont: { size: 11 },
        automargin: true,
      },
      yaxis: {
        title: { text: yTitle },
        gridcolor: plotColors.grid,
        zerolinecolor: "#9a9e94",
        tickfont: { size: 11 },
        automargin: true,
      },
      colorway: [
        plotColors.primary,
        plotColors.secondary,
        "#5a7441",
        "#765777",
        "#986916",
        "#44545f",
      ],
      showlegend: false,
      hovermode: "closest",
      hoverlabel: {
        bgcolor: "#fff",
        bordercolor: "#cfcec3",
        font: { color: "#202521" },
      },
      ...layout,
    };
    let disposed = false;
    Plotly.react(el, data, common, {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
    }).then(() => {
      if (disposed) return;
      const div = el as HTMLElement & {
        on?: (n: string, f: (e: PlotMouseEvent) => void) => void;
      };
      if (onPoint)
        div.on?.("plotly_click", (e) => {
          const point = e.points[0];
          if (point) onPoint(point.pointIndex);
        });
    });
    const observer = new ResizeObserver(() => {
      if (disposed || !el.isConnected || !el.clientWidth || !el.clientHeight)
        return;
      // Plotly defers resizing internally; navigating away can remove the
      // graph before that promise settles.
      void Promise.resolve(Plotly.Plots.resize(el)).catch(() => {});
    });
    observer.observe(el);
    return () => {
      disposed = true;
      observer.disconnect();
      Plotly.purge(el);
    };
  }, [engine, data, title, xTitle, yTitle, height, layout, onPoint]);
  if (typeof engine === "string") {
    return (
      <div
        className="chart empty-chart"
        style={{ height, minHeight: height }}
        role="status"
      >
        {engine === "loading"
          ? "그래프를 준비하고 있습니다."
          : "그래프를 불러오지 못했습니다. 연결을 확인하고 새로고침하세요."}
      </div>
    );
  }
  return (
    <div
      className="chart"
      ref={ref}
      style={{ height, minHeight: height }}
      aria-label={title ?? `${xTitle} 대 ${yTitle} 그래프`}
    />
  );
}
