import { useState } from 'react'
import { AdBanner } from '../../components/Ads'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { CATEGORY_MAP } from '../../lib/categories'
import { date, money } from '../../lib/format'
import type { BookingDocument, Party } from '../../lib/types'
import { ErrorNote, Spinner } from '../../components/ui'
import { FlightJourney, parseLegs, withoutJourney } from '../../components/FlightJourney'

/** Indian-system amount in words, e.g. 1,25,000 → "One Lakh Twenty Five Thousand". */
function inWords(amount: number) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]} ${ones[n % 10]}`.trim())
  const three = (n: number) => (n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred ${two(n % 100)}`.trim() : two(n))
  let n = Math.floor(amount)
  const paise = Math.round((amount - n) * 100)
  if (n === 0) return 'Zero'
  const parts: string[] = []
  const crore = Math.floor(n / 1e7); n %= 1e7
  const lakh = Math.floor(n / 1e5); n %= 1e5
  const thousand = Math.floor(n / 1e3); n %= 1e3
  if (crore) parts.push(`${three(crore)} Crore`)
  if (lakh) parts.push(`${two(lakh)} Lakh`)
  if (thousand) parts.push(`${two(thousand)} Thousand`)
  if (n) parts.push(three(n))
  return parts.join(' ') + (paise ? ` and ${two(paise)} Paise` : '')
}

function PartyBlock({ title, p }: { title: string; p: Party }) {
  return (
    <div>
      <p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">{title}</p>
      <p className="mt-1 font-bold">{p.agencyName}</p>
      {p.address && <p className="text-sm whitespace-pre-line">{p.address}</p>}
      <p className="text-sm">{[p.city, p.country].filter(Boolean).join(', ')}</p>
      <p className="text-sm">{p.phone} · {p.email}</p>
      {p.gstNumber && <p className="text-sm">GSTIN: <b>{p.gstNumber}</b></p>}
    </div>
  )
}

export default function PrintDocument() {
  const { kind, id } = useParams<{ kind: 'voucher' | 'invoice'; id: string }>()
  const { user, loading, openLogin } = useAuth()
  const [showPrice, setShowPrice] = useState(false)
  const { data, error, isLoading } = useQuery({
    queryKey: ['document', id],
    queryFn: () => api.get<BookingDocument>(`/bookings/${id}/document`),
    enabled: !!user,
  })

  if (loading) return <Spinner />
  if (!user) return <div className="p-10 text-center"><button className="font-semibold text-brand underline" onClick={openLogin}>Log in</button> to view this document.</div>
  if (isLoading) return <Spinner />
  if (error || !data) return <div className="p-6"><ErrorNote error={error ?? new Error('Not found')} /></div>

  const b = data.booking
  const def = CATEGORY_MAP[b.category]
  const attrs = def.fields.filter((f) => data.attributes?.[f.key] && f.type !== 'textarea')
  const isInvoice = kind === 'invoice'
  const outLegs = b.category === 'Airline' ? parseLegs(data.attributes?.legs) : null, backLegs = b.category === 'Airline' ? parseLegs(data.attributes?.returnLegs) : null
  const svc = outLegs || backLegs ? withoutJourney(b.serviceDetails) : b.serviceDetails
  const qtyLabel = `${b.quantity} ${data.unit}${b.quantity > 1 ? 's' : ''}${svc ? ` · ${svc}` : ''}${data.isPerNight && !b.serviceDetails ? ` × ${b.nights} ${b.category === 'Car' ? 'day' : 'night'}${b.nights > 1 ? 's' : ''}` : ''}`

  if (isInvoice && !b.invoiceNumber) {
    return <div className="p-10 text-center text-sm text-gray-600">The invoice is generated once the seller confirms the booking.</div>
  }

  const gst = b.gstPercent
  const fee = b.platformFee ?? 0
  const product = b.totalAmount - fee // the platform fee line is MP4's, not part of the product's taxable value
  const taxable = gst > 0 ? product / (1 + gst / 100) : product
  const tax = product - taxable

  return (
    <div className="min-h-screen bg-gray-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-4 print:hidden">
        <p className="text-sm text-gray-600">Use <b>Print → Save as PDF</b> to download.</p>
        <div className="flex items-center gap-3">
          {!isInvoice && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-brand" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Show price on voucher
            </label>
          )}
          <button onClick={() => window.print()} className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"><Printer className="size-4" /> Print / Save PDF</button>
        </div>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white p-8 text-[13px] leading-relaxed text-gray-900 shadow print:max-w-none print:p-0 print:shadow-none">
        {/* Header */}
        <header className="flex items-start justify-between gap-6 border-b-2 border-brand pb-4">
          <div>
            {isInvoice ? (
              <>
                <p className="text-xl font-bold text-brand">{data.seller.agencyName}</p>
                <p className="text-xs text-gray-600">via Marketplace4Travel</p>
              </>
            ) : (
              <>
                <p className="text-xl font-bold text-brand">{data.buyer.agencyName}</p>
                <p className="text-xs text-gray-600">{data.buyer.phone} · {data.buyer.email}</p>
              </>
            )}
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold tracking-wide">{isInvoice ? 'TAX INVOICE' : `${def.label.toUpperCase()} VOUCHER`}</p>
            {isInvoice ? (
              <>
                <p>Invoice no: <b>{b.invoiceNumber}</b></p>
                <p>Date: {date(b.invoiceDate)}</p>
              </>
            ) : (
              <p className="text-gray-600">Booking ref: <b className="font-mono text-gray-900">{b.reference}</b></p>
            )}
            <p className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-bold ${b.status === 'Confirmed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{b.status.toUpperCase()}</p>
          </div>
        </header>

        {isInvoice ? (
          <>
            <section className="mt-5 grid grid-cols-2 gap-6">
              <PartyBlock title="Supplier (from)" p={data.seller} />
              <PartyBlock title="Bill to" p={data.buyer} />
            </section>

            <table className="mt-6 w-full border-collapse text-left">
              <thead>
                <tr className="bg-gray-100 text-xs uppercase">
                  <th className="border border-gray-300 px-3 py-2">Description</th>
                  <th className="border border-gray-300 px-3 py-2">Qty</th>
                  <th className="border border-gray-300 px-3 py-2 text-right">Rate</th>
                  <th className="border border-gray-300 px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-gray-300 px-3 py-2">
                    <b>{b.inventoryTitle}</b>
                    <div className="text-xs text-gray-600">{def.label} · Booking {b.reference}{b.travelDate && ` · Travel ${date(b.travelDate)}`}{b.supplierReference && ` · Ref ${b.supplierReference}`}</div>
                    {b.customerName && <div className="text-xs text-gray-600">Guest: {b.customerName}</div>}
                  </td>
                  <td className="border border-gray-300 px-3 py-2 whitespace-nowrap">{qtyLabel}</td>
                  <td className="border border-gray-300 px-3 py-2 text-right whitespace-nowrap">{money(b.unitPrice, b.currency)}</td>
                  <td className="border border-gray-300 px-3 py-2 text-right whitespace-nowrap">{money(product, b.currency)}</td>
                </tr>
                {fee > 0 && (
                  <tr>
                    <td className="border border-gray-300 px-3 py-2">Platform fee<div className="text-xs text-gray-600">Collected on behalf of Marketplace4Travel</div></td>
                    <td className="border border-gray-300 px-3 py-2" />
                    <td className="border border-gray-300 px-3 py-2" />
                    <td className="border border-gray-300 px-3 py-2 text-right whitespace-nowrap">{money(fee, b.currency)}</td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="mt-4 ml-auto w-72 space-y-1">
              {gst > 0 && <>
                <div className="flex justify-between"><span>Taxable value</span><span>{money(taxable, b.currency)}</span></div>
                <div className="flex justify-between"><span>GST @ {gst}% (included)</span><span>{money(tax, b.currency)}</span></div>
              </>}
              {fee > 0 && <div className="flex justify-between"><span>Platform fee</span><span>{money(fee, b.currency)}</span></div>}
              <div className="flex justify-between border-t-2 border-gray-900 pt-1 text-base font-bold"><span>Total</span><span>{money(b.totalAmount, b.currency)}</span></div>
            </div>
            {b.currency === 'INR' && <p className="mt-3 text-xs">Amount in words: <b>Rupees {inWords(b.totalAmount)} Only</b></p>}
            {b.status === 'Cancelled' && <p className="mt-4 rounded bg-red-50 p-2 text-sm font-semibold text-red-700">This booking was cancelled on {date(b.cancelledAt)}. A credit note applies for the full amount.</p>}

            <footer className="mt-10 grid grid-cols-2 gap-6 text-xs text-gray-600">
              <p>
                Payment: {b.paymentMethod === 'Credit' ? "settled against the buyer's credit account with the supplier on Marketplace4Travel."
                  : b.paymentStatus === 'Paid' ? `received ${b.paidVia === 'Online' ? 'online via Marketplace4Travel' : 'by the supplier'}${b.paymentReference ? ` (ref ${b.paymentReference})` : ''} on ${date(b.paidAt)}.`
                  : 'due. Please pay as agreed with the supplier.'}
                {gst > 0 && ' GST shown is included in the price; split into CGST/SGST or IGST as applicable by place of supply.'}
              </p>
              <div className="text-right">
                <p className="mt-8 border-t border-gray-400 pt-1">For {data.seller.agencyName}<br />Authorised signatory</p>
              </div>
            </footer>
          </>
        ) : (
          <>
            <section className="mt-5 grid grid-cols-2 gap-6 sm:grid-cols-4">
              <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Lead guest</p><p className="font-semibold">{b.customerName || b.travellers[0]?.name || '—'}</p>{b.customerPhone && <p>{b.customerPhone}</p>}</div>
              <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">{def.startLabel}</p><p className="font-semibold">{date(b.travelDate)}</p></div>
              <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Quantity</p><p className="font-semibold">{qtyLabel}</p></div>
              <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Confirmation no.</p><p className="font-mono font-bold">{b.supplierReference || b.reference}</p></div>
            </section>

            <section className="mt-5 rounded-lg border border-gray-300 p-4">
              <p className="text-base font-bold">{b.inventoryTitle}</p>
              {(b.origin || b.destination) && <p className="text-gray-700">{[b.origin, b.destination].filter(Boolean).join(' → ')}</p>}
              {attrs.length > 0 && (
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
                  {attrs.map((f) => <div key={f.key}><dt className="text-[11px] text-gray-500 uppercase">{f.label}</dt><dd className="font-medium">{data.attributes[f.key]}</dd></div>)}
                </dl>
              )}
              {(outLegs || backLegs) && (
                <div className="mt-3 space-y-2" data-voucher-journey>
                  <p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Flights &amp; connections (local times)</p>
                  {outLegs && <FlightJourney legs={outLegs} title={backLegs ? 'Onward' : undefined} />}
                  {backLegs && <FlightJourney legs={backLegs} title="Return" />}
                </div>
              )}
            </section>

            {b.ticketDetails && (
              <section className="mt-4">
                <p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Ticket / service details</p>
                <p className="whitespace-pre-line">{b.ticketDetails}</p>
              </section>
            )}

            {b.travellers.length > 0 && (
              <table className="mt-4 w-full border-collapse text-left">
                <thead><tr className="bg-gray-100 text-xs uppercase"><th className="border border-gray-300 px-3 py-1.5">#</th><th className="border border-gray-300 px-3 py-1.5">Traveller</th><th className="border border-gray-300 px-3 py-1.5">Age / gender</th><th className="border border-gray-300 px-3 py-1.5">ID / passport</th></tr></thead>
                <tbody>
                  {b.travellers.map((t, i) => (
                    <tr key={i}><td className="border border-gray-300 px-3 py-1.5">{i + 1}</td><td className="border border-gray-300 px-3 py-1.5 font-medium">{t.name}</td><td className="border border-gray-300 px-3 py-1.5">{[t.age, t.gender].filter(Boolean).join(' / ') || '—'}</td><td className="border border-gray-300 px-3 py-1.5 font-mono">{t.documentNumber || '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            )}

            {showPrice && <p className="mt-4 text-right text-base">Total paid: <b>{money(b.totalAmount, b.currency)}</b></p>}

            <section className="mt-5 grid gap-4 sm:grid-cols-2">
              {data.inclusions && <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Inclusions</p><ul className="list-disc pl-5">{data.inclusions.split('\n').filter(Boolean).map((l) => <li key={l}>{l}</li>)}</ul></div>}
              {data.cancellationPolicy && <div><p className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">Cancellation policy</p><p className="whitespace-pre-line">{data.cancellationPolicy}</p></div>}
            </section>

            {b.status === 'Cancelled' && <p className="mt-4 rounded bg-red-50 p-2 text-sm font-semibold text-red-700">CANCELLED on {date(b.cancelledAt)}. This voucher is no longer valid.</p>}

            <AdBanner placement="Ticket" booking={b.id} className="mt-6" />
            <footer className="mt-8 border-t border-gray-300 pt-3 text-xs text-gray-600">
              Please carry a valid photo ID. For assistance contact {data.buyer.agencyName} at {data.buyer.phone}.
            </footer>
          </>
        )}
      </article>
    </div>
  )
}
