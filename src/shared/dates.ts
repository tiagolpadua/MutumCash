// Datas `YYYY-MM-DD` e meses `YYYY-MM` são tratados como texto; nunca via `new Date('YYYY-MM-DD')` (UTC).

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function todayISO(now: Date = new Date()): string {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function currentMonth(now: Date = new Date()): string {
  return todayISO(now).slice(0, 7);
}

export function isValidMonth(s: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return false;
  const month = Number(m[2]);
  return month >= 1 && month <= 12;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function isValidISODate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function monthBounds(month: string): { first: string; last: string } {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return {
    first: `${month}-01`,
    last: `${month}-${pad(daysInMonth(year, m))}`,
  };
}

export function addMonths(month: string, n: number): string {
  const index =
    Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + n;
  const year = Math.floor(index / 12);
  return `${pad(year, 4)}-${pad((index % 12) + 1)}`;
}

/** 'YYYY-MM-DD' → Date à meia-noite local (monta por partes, sem parse em UTC). */
export function isoToLocalDate(iso: string): Date {
  return new Date(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
  );
}

/** 'YYYY-MM' → Date do dia 1º do mês, à meia-noite local. */
export function monthToLocalDate(month: string): Date {
  return isoToLocalDate(`${month}-01`);
}
