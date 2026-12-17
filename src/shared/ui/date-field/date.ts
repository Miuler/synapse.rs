// Fechas `AAAA-MM-DD` escritas y mostradas como día/mes/año

export const showDate = (iso: string) => iso.split('-').reverse().join('/');

/** `d/m/aaaa` o `aaaa-mm-dd` a `aaaa-mm-dd`; `null` si no es una fecha que exista. */
export function readDate(text: string): string | null {
  const iso = text.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const local = text.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const [year, month, day] = iso ? iso.slice(1).map(Number) : local ? local.slice(1).map(Number).reverse() : [];
  if (!year) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}
