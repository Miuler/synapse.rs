export interface CsvColumn<T> {
  label: string;
  value: (row: T) => string | number | undefined;
}

/**
 * Celda CSV: se entrecomilla si hace falta, y un texto que empieza como fórmula se neutraliza
 * con una comilla simple para que una hoja de cálculo no lo ejecute.
 */
export function csvCell(value: string | number | undefined, separator: string): string {
  let text = value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  const quote = text.includes('"') || text.includes('\n') || text.includes('\r') || text.includes(separator);
  return quote ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Tabla CSV con cabecera; `;` por defecto, que es el separador que Excel usa en español. */
export function toCsv<T>(rows: T[], columns: CsvColumn<T>[], separator = ';'): string {
  const lines = [
    columns.map((column) => csvCell(column.label, separator)),
    ...rows.map((row) => columns.map((column) => csvCell(column.value(row), separator))),
  ];
  return lines.map((line) => line.join(separator)).join('\r\n');
}

/** Descarga el texto como archivo; con BOM para que Excel lea bien los acentos. */
export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
