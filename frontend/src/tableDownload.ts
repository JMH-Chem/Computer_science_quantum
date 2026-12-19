import { saveText } from "./browserLab/download";

type CsvValue = string | number | null | undefined;

function csvCell(value: CsvValue): string {
  if (value == null) return "";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  const safeText = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value)
    ? `'${value}`
    : value;
  return `"${safeText.replaceAll('"', '""')}"`;
}

export function saveCsv(filename: string, rows: CsvValue[][]) {
  const text = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  saveText(filename, "\uFEFF" + text + "\r\n", "text/csv;charset=utf-8");
}
