import { useEffect, useId, useState } from "react";
import { ArrowLeft } from "lucide-react";
import samples from "./hydrogen-guide-samples.json";
import EnergyLab from "./browserLab/EnergyLab";
import MoleculeLab from "./browserLab/MoleculeLab";
import SpectrumLab from "./browserLab/SpectrumLab";
import type { Center } from "./browserLab/integrals";
import type { HydrogenInput, Method } from "./browserLab/hydrogen";
import "./hydrogen-guide.css";

export const HYDROGEN_EXPERIMENT_ID = samples.template_id;
const tabs = [
  { slug: "hydrogen", label: "H₂ 에너지" },
  { slug: "molecule", label: "분자 계산" },
  { slug: "spectrum", label: "빛과 파장" },
];
function fromHash() {
  return Math.max(
    0,
    tabs.findIndex((t) => "#" + t.slug === location.hash),
  );
}
export default function HydrogenGuide({
  initialHydrogen,
  onOpenLiveExperiment,
  onOpenWaterExperiment,
  onUseMolecule,
}: {
  initialHydrogen?: HydrogenInput;
  onOpenLiveExperiment?: () => void;
  onOpenWaterExperiment?: (length: number) => void;
  onUseMolecule?: (atoms: Center[], method?: Method) => void;
}) {
  const id = useId();
  const standalone = !onOpenLiveExperiment;
  const embedded =
    standalone &&
    window.parent !== window &&
    new URLSearchParams(location.search).get("embed") === "1";
  const [tab, setTab] = useState(standalone ? fromHash : 0);
  const publicSite =
    location.pathname.endsWith("/") ||
    location.pathname.endsWith("/index.html");
  const intro =
    publicSite && /^https?:$/.test(location.protocol)
      ? "./intro/"
      : "https://jmh-chem.github.io/Computer_science_quantum/intro/";
  useEffect(() => {
    if (!standalone) return;
    const restore = () => setTab(fromHash());
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, [standalone]);
  function select(index: number) {
    setTab(index);
    if (standalone && index !== tab) location.hash = tabs[index].slug;
    document.getElementById(id + "tab" + index)?.focus({ preventScroll: true });
  }
  return (
    <>
      {standalone && !embedded && (
        <header className="trial-bar">
          <div>
            <a href={intro} className="trial-brand">
              <img
                width={34}
                height={34}
                alt=""
                src={
                  document.querySelector<HTMLLinkElement>('link[rel="icon"]')
                    ?.href ?? "./favicon.svg"
                }
              />
              Quantum Lab
            </a>
            <span>브라우저 실험실</span>
            <a href={intro}>
              <ArrowLeft size={17} />
              제품 소개
            </a>
          </div>
        </header>
      )}
      <main className="hydrogen-guide" aria-label="브라우저 실험실">
        <div
          className="trial-tabs"
          role="tablist"
          aria-label="브라우저 계산 선택"
        >
          {tabs.map(({ slug, label }, i) => (
            <button
              key={slug}
              type="button"
              id={id + "tab" + i}
              role="tab"
              tabIndex={i === tab ? 0 : -1}
              aria-selected={tab === i}
              aria-controls={id + "panel" + i}
              onClick={() => select(i)}
              onKeyDown={(e) => {
                const next = {
                  ArrowRight: (i + 1) % tabs.length,
                  ArrowLeft: (i + tabs.length - 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }[e.key];
                if (next !== undefined) {
                  e.preventDefault();
                  select(next);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {[
          <EnergyLab
            initial={initialHydrogen}
            onUse={onUseMolecule}
            onOpen={onOpenLiveExperiment}
          />,
          <MoleculeLab onUse={onUseMolecule} onOpen={onOpenWaterExperiment} />,
          <SpectrumLab />,
        ].map((panel, i) => (
          <div
            key={i}
            id={id + "panel" + i}
            role="tabpanel"
            aria-labelledby={id + "tab" + i}
            hidden={tab !== i}
          >
            {panel}
          </div>
        ))}
        {standalone && !embedded && (
          <div className="trial-footer">
            <p>
              더 큰 분자, 구조 최적화, 결정 계산은 설치판에서 이어갈 수
              있습니다.
            </p>
            <a href={intro + "#start"}>설치 방법 보기</a>
          </div>
        )}
      </main>
    </>
  );
}
