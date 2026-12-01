import { crystalGaps } from "./jobComparison";
import type { Job } from "./types";

type CsvValue = string | number | null | undefined;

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

function csvCell(value: CsvValue): string {
  if (value == null) return "";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  const safeText = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value)
    ? `'${value}`
    : value;
  return `"${safeText.replaceAll('"', '""')}"`;
}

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
  const csv = [headers, ...data]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv, "\r\n"], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "crystal-gap-comparison.csv";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
