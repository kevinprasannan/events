/**
 * One place for CSV cells built in the browser (the server has the same rule in Infrastructure/CsvText.cs).
 * A cell that starts like a spreadsheet formula (= + - @ tab CR) gets a leading ' so Excel / Sheets show it as text
 * instead of running it (CSV formula injection). Plain numbers such as -250 stay numbers.
 */
export function csvSafe(v: unknown): string {
  const s = v == null ? '' : String(v)
  if (s.length > 0 && '=+-@\t\r'.includes(s[0]) && !/^[+-]?\d+(\.\d+)?$/.test(s.trim())) return "'" + s
  return s
}

/** A safe cell, quoted only when it needs it. */
export function csvCell(v: unknown): string {
  const s = csvSafe(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** A safe cell, always quoted. */
export const csvQuoted = (v: unknown): string => `"${csvSafe(v).replace(/"/g, '""')}"`

/** Rows → CSV text (safe cells). */
export const csvText = (rows: unknown[][]): string => rows.map((r) => r.map(csvCell).join(',')).join('\n')
