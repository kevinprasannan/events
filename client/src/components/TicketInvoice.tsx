import { dateTime, money } from '../lib/format'
import type { TicketSale } from '../lib/types'
import { brandName } from '../lib/brand'

export const TICKET_STATUS: Record<TicketSale['status'], { label: string; tone: 'green' | 'amber' | 'red' | 'gray' | 'blue' }> = {
  AwaitingPayment: { label: 'Awaiting payment', tone: 'gray' },
  Paid: { label: 'Paid · payment held', tone: 'blue' },
  Completed: { label: 'Completed', tone: 'green' },
  Disputed: { label: 'Problem reported', tone: 'amber' },
  Refunded: { label: 'Refunded', tone: 'red' },
  Cancelled: { label: 'Cancelled', tone: 'gray' },
}

/** Resale invoice: original ticket price, resale price, platform fee. Printable. */
export function TicketInvoice({ sale }: { sale: TicketSale }) {
  const saved = sale.facePrice - sale.total
  return (
    <div className="rounded-xl border border-line bg-white p-6 text-sm print:border-0 print:p-0">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div>
          <p className="text-lg font-bold">Resale ticket invoice</p>
          <p className="text-xs text-muted">{brandName()} ticket resale</p>
        </div>
        <div className="text-right text-xs">
          <p>Invoice no. <b className="font-mono">{sale.reference}</b></p>
          <p>Date {dateTime(sale.paidAt ?? sale.createdAt)}</p>
        </div>
      </div>
      <div className="grid gap-4 border-b border-line py-4 sm:grid-cols-2">
        <div>
          <p className="text-xs text-muted uppercase">Sold by</p>
          <p className="font-semibold">{sale.sellerName}</p>
          {sale.sellerAddress && <p className="text-xs">{sale.sellerAddress}</p>}
          {sale.sellerGst && <p className="text-xs">GSTIN {sale.sellerGst}</p>}
        </div>
        <div>
          <p className="text-xs text-muted uppercase">Bought by</p>
          <p className="font-semibold">{sale.buyerName}</p>
          {sale.buyerEmail && <p className="text-xs">{sale.buyerEmail}</p>}
          {sale.buyerPhone && <p className="text-xs">{sale.buyerPhone}</p>}
        </div>
      </div>
      <div className="border-b border-line py-4">
        <p className="font-semibold">{sale.title}</p>
        <p className="text-xs text-muted">{sale.kind} · {sale.venue}, {sale.city} · {dateTime(sale.showAt)}{sale.seatInfo ? ` · ${sale.seatInfo}` : ''} · {sale.quantity} ticket{sale.quantity > 1 ? 's' : ''}</p>
      </div>
      <table className="mt-3 w-full tabular-nums">
        <tbody>
          <tr><td className="py-1 text-muted">Printed ticket price (original)</td><td className="text-right">{money(sale.facePrice, sale.currency)}</td></tr>
          <tr><td className="py-1">Resale price</td><td className="text-right">{money(sale.price, sale.currency)}</td></tr>
          {sale.buyerFee > 0 && <tr><td className="py-1">Platform fee</td><td className="text-right">{money(sale.buyerFee, sale.currency)}</td></tr>}
          <tr className="border-t border-line font-bold"><td className="py-2">Total paid</td><td className="text-right">{money(sale.total, sale.currency)}</td></tr>
          {saved > 0 && <tr><td className="text-xs text-emerald-700">Below the printed price by</td><td className="text-right text-xs text-emerald-700">{money(saved, sale.currency)}</td></tr>}
          {sale.isSeller && <>
            {sale.sellerFee > 0 && <tr><td className="py-1 text-muted">Platform fee (seller)</td><td className="text-right text-muted">− {money(sale.sellerFee, sale.currency)}</td></tr>}
            <tr><td className="py-1 font-semibold">Payable to seller</td><td className="text-right font-semibold">{money(sale.sellerPayout, sale.currency)}</td></tr>
          </>}
        </tbody>
      </table>
      <p className="mt-4 text-[11px] text-muted">Resale is allowed only at or below the printed ticket price. The original ticket/invoice is kept on file. Payment is held by {brandName()} until the buyer confirms or the show starts.</p>
    </div>
  )
}
