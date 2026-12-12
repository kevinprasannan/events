// One date and time format everywhere (owner, 28 Nov 2026: "date time format dd MMM yyyy and time need to be 24 hours").
// Every screen formats dates through the browser's toLocaleDateString / toLocaleString / toLocaleTimeString; this file (loaded first in main.tsx)
// makes all of them follow one rule, so older screens and new ones stay the same:
//   - a date with a day and a month is "28 Nov 2026" (the year is always added, months are 3 letters: no "Sept"); with a weekday "Sat 28 Nov 2026";
//   - times are 24-hour, "14:30";
//   - no options = the full "28 Nov 2026" / "14:30" / "28 Nov 2026, 14:30";
//   - month-only ("November 2026"), weekday-only and hour-only labels stay as asked; the time zone a caller asks for is kept.
// Chart axis ticks may stay short ("28 Nov") by adding AXIS to their options. Numbers (Number.toLocaleString) are not touched.

/** Add to a chart tick's options to keep it short ("28 Nov", no year). */
export const AXIS = { m4tAxis: true } as unknown as Intl.DateTimeFormatOptions

type Kind = 'date' | 'time' | 'both'
const has = (o: Intl.DateTimeFormatOptions | undefined) => !!o && !!(o.day || o.month || o.year || o.hour || o.minute || o.second || o.weekday || o.dateStyle || o.timeStyle)

function normalise(o: Intl.DateTimeFormatOptions | undefined, kind: Kind): Intl.DateTimeFormatOptions {
  const axis = !!(o as { m4tAxis?: boolean } | undefined)?.m4tAxis
  let x: Intl.DateTimeFormatOptions & { m4tAxis?: boolean } = { ...(o ?? {}) }
  delete x.m4tAxis
  if (!has(x)) {
    const date: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
    const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
    x = { ...(x.timeZone ? { timeZone: x.timeZone } : {}), ...(kind === 'date' ? date : kind === 'time' ? time : { ...date, ...time }) }
  } else if (x.dateStyle || x.timeStyle) {
    const ds = x.dateStyle, ts = x.timeStyle
    delete x.dateStyle; delete x.timeStyle
    if (ds) Object.assign(x, { weekday: ds === 'full' ? 'short' : undefined, day: '2-digit', month: 'short', year: 'numeric' })
    if (ts) Object.assign(x, { hour: '2-digit', minute: '2-digit' })
  }
  if (x.day && x.month) {
    x.day = '2-digit'
    if (x.month === 'long' || x.month === 'numeric' || x.month === '2-digit') x.month = 'short'
    if (!x.year && !axis) x.year = 'numeric'
    if (x.year === '2-digit' && !axis) x.year = 'numeric'
  }
  if (x.weekday === 'long' && x.day) x.weekday = 'short'
  if (x.hour || x.minute) { delete x.hour12; x.hourCycle = 'h23'; if (x.hour) x.hour = '2-digit' }
  return x
}

const D = Date.prototype
const origDate = D.toLocaleDateString, origAll = D.toLocaleString, origTime = D.toLocaleTimeString
// en-GB gives "28 Nov 2026" and "28 Nov 2026, 14:30"; the caller's locale is replaced so every screen reads the same.
// Newer browsers write September as "Sept" even in en-GB: always three letters.
const three = (s: string) => s.replace(/\bSept\b/g, 'Sep')
D.toLocaleDateString = function (this: Date, _l?: string | string[], o?: Intl.DateTimeFormatOptions) { return three(origDate.call(this, 'en-GB', normalise(o, 'date'))) }
D.toLocaleTimeString = function (this: Date, _l?: string | string[], o?: Intl.DateTimeFormatOptions) { return origTime.call(this, 'en-GB', normalise(o, 'time')) }
D.toLocaleString = function (this: Date, _l?: string | string[], o?: Intl.DateTimeFormatOptions) { return three(origAll.call(this, 'en-GB', normalise(o, 'both'))) }
