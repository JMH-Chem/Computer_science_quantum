import type { AnalysisResult } from "./Analysis";
import type { Spec } from "./types";

type Scan = Extract<AnalysisResult, { kind: "convergence" }>;

export function convergenceLabel(scan: Scan) {
  if (scan.axis === "basis" && scan.distinct_settings == null)
    return "기저 중복 확인 필요";
  if (scan.passed == null) return "판정 보류";
  return scan.passed ? "허용 차이 이내" : "추가 세분 필요";
}

export function basisSummary(spec: Spec) {
  const scan = spec.analysis;
  if (scan?.kind === "convergence" && scan.axis === "basis")
    return scan.values.join(" → ");
  return typeof spec.basis === "string" ? spec.basis : "원소별 기저";
}
