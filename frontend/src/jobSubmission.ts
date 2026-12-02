import type { Spec } from "./types";

export type JobSubmission = { key: string; spec: Spec };

// Keep an unfinished submission across reloads, independently for each tab.
const storageKey = "quantum-lab.pending-job.v1";

export function readJobSubmission(): JobSubmission | null {
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (!saved) return null;
    const request = JSON.parse(saved);
    const spec = request?.spec;
    if (
      typeof request?.key === "string" &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(request.key) &&
      typeof spec?.name === "string" &&
      (spec.domain === "molecule" || spec.domain === "crystal") &&
      Array.isArray(spec.atoms) &&
      spec.atoms.every(
        (atom: Spec["atoms"][number]) =>
          typeof atom?.symbol === "string" &&
          atom.position?.length === 3 &&
          atom.position.every(Number.isFinite),
      ) &&
      Array.isArray(spec.kmesh) &&
      Array.isArray(spec.mesh)
    )
      return request;
  } catch {
    // Unavailable storage or an unreadable entry must not prevent a new draft.
  }
  return null;
}

export function writeJobSubmission(request: JobSubmission | null) {
  try {
    if (request) sessionStorage.setItem(storageKey, JSON.stringify(request));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // An open tab can still retry the in-memory request if storage is full.
  }
}
