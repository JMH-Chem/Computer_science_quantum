import { crystalGaps } from "./jobComparison";
import type { Job } from "./types";

import { saveCsv } from "./tableDownload";

type CrystalGapRow = {
  job: Job;
  diagnosis: string;
  gaps: {
    scf: number | null;
    combined: number | null;
    scfDelta: number | null;
    combinedDelta: number | null;
  } | null;
};

const headers = [
  "job_id",
  "job_name",
  "status",
  "basis",
  "fft_mesh",
  "k_mesh",
  "scf_gap_ev",
  "scf_gap_delta_ev",
  "combined_gap_ev",
  "combined_gap_delta_ev",
  "elapsed_seconds",
  "peak_rss_mib",
  "comparison_diagnosis",
  "job_export_path",
  "reference_job_id",
  "reference_job_name",
  "reference_basis",
  "reference_fft_mesh",
  "reference_k_mesh",
  "reference_scf_gap_ev",
  "reference_combined_gap_ev",
  "reference_job_export_path",
];

function basis(job: Job | undefined) {
  const value = job?.spec.basis;
  return typeof value === "string" ? value : value && JSON.stringify(value);
}

function mesh(value: number[] | undefined) {
  return Array.isArray(value) && value.length === 3
    ? value.join("×")
    : undefined;
}

function exportPath(job: Job | undefined) {
  return job ? `/api/jobs/${job.id}/export?format=json` : undefined;
}

export function downloadCrystalGapCsv(
  rows: CrystalGapRow[],
  reference: Job | undefined,
) {
  const referenceGaps = reference ? crystalGaps(reference) : null;
  const referenceFields = [
    reference?.id,
    reference?.spec.name,
    basis(reference),
    mesh(reference?.spec.mesh),
    mesh(reference?.spec.kmesh),
    referenceGaps?.scf,
    referenceGaps?.combined,
    exportPath(reference),
  ];
  const data = rows.map(({ job, diagnosis, gaps }) => [
    job.id,
    job.spec.name,
    job.status,
    basis(job),
    mesh(job.spec.mesh),
    mesh(job.spec.kmesh),
    gaps?.scf,
    gaps?.scfDelta,
    gaps?.combined,
    gaps?.combinedDelta,
    job.result?.elapsed_seconds,
    job.result?.peak_memory_mb,
    diagnosis,
    exportPath(job),
    ...referenceFields,
  ]);
  saveCsv("crystal-gap-comparison.csv", [headers, ...data]);
}
