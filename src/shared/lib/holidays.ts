// Feriados generales de la app: fechas AAAA-MM-DD, ordenadas y sin repetir
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Una fecha `AAAA-MM-DD` que existe de verdad (no 2026-02-30). */
export function isIsoDay(value: unknown): value is string {
  return typeof value === 'string' && ISO_DAY.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

/** Lo que llegue de un ajuste guardado o de la caja de fechas, limpio. */
export function cleanHolidays(list: unknown): string[] {
  return Array.isArray(list) ? [...new Set(list.filter(isIsoDay))].sort() : [];
}
