// "Book for this customer" from a CRM lead (owner, 27 Nov 2026): the lead's customer is handed to the booking forms (listing booking, flight
// booking), which fill the customer name / mobile / email and offer the travellers; the booking is noted on the lead. Kept for this tab only.
import { api } from './api'

export interface BookForTraveller { name: string; age?: number | null; gender?: string | null }
export interface BookFor { leadId: number; title: string; name?: string | null; phone?: string | null; email?: string | null; travellers: BookForTraveller[]; at: number }
const KEY = 'm4t.bookFor'

export function getBookFor(): BookFor | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as BookFor | null
    return v && Date.now() - v.at < 4 * 3600_000 ? v : null
  } catch { return null }
}
export function setBookFor(v: Omit<BookFor, 'at'>) { try { sessionStorage.setItem(KEY, JSON.stringify({ ...v, at: Date.now() })) } catch { /* private window */ } }
export function clearBookFor() { try { sessionStorage.removeItem(KEY) } catch { /* ignore */ } }

/** After a booking: a note on the lead ("Booking BK… made: …") so the CRM shows what was booked. Quiet if it fails. */
export async function noteBookedFor(reference: string, what: string) {
  const b = getBookFor()
  if (!b) return
  try { await api.post(`/crm/leads/${b.leadId}/activities`, { type: 'Note', text: `Booking ${reference} made for this customer: ${what}.`, nextFollowUpAt: null }) } catch { /* the booking is what matters */ }
  clearBookFor()
}
