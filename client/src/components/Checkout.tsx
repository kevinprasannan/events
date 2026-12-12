import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api } from '../lib/api'
import { money } from '../lib/format'
import type { Checkout, Payment } from '../lib/types'
import { Button, Modal, Notice } from './ui'
import { brand as currentBrand, brandName } from '../lib/brand'

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window { Razorpay?: any; Paytm?: any }
}

function loadScript(src: string, test: () => boolean): Promise<void> {
  if (test()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.crossOrigin = 'anonymous'
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Could not load the payment window. Check your internet connection.'))
    document.body.appendChild(s)
  })
}

/**
 * Opens the right payment window for a checkout: Razorpay Checkout, Paytm JS Checkout, or (test mode) nothing.
 * Resolves with what the server needs to verify the payment. Rejects when the buyer closes the window.
 */
export async function openGateway(c: Checkout, brand: { name: string; color: string } = { name: brandName(), color: currentBrand().primary }): Promise<{ paymentId: string; signature: string } | 'simulated'> {
  if (c.provider === 'Simulated') return 'simulated'
  const title = c.payeeName ?? brand.name
  if (c.provider === 'Paytm') {
    await loadScript(`${c.gatewayHost}/merchantpgpui/checkoutjs/merchants/${c.mid}.js`, () => !!window.Paytm?.CheckoutJS)
    return new Promise((resolve, reject) => {
      const config = {
        root: '', flow: 'DEFAULT',
        data: { orderId: c.orderId, token: c.token, tokenType: 'TXN_TOKEN', amount: (c.amountMinor / 100).toFixed(2) },
        merchant: { redirect: false, name: title },
        handler: {
          notifyMerchant: (eventName: string) => { if (eventName === 'APP_CLOSED') reject(new Error('Payment window closed')) },
          // The server asks Paytm for the real status; this only tells us the window finished.
          transactionStatus: (data: { TXNID?: string }) => { try { window.Paytm.CheckoutJS.close() } catch { /* ignore */ } resolve({ paymentId: data?.TXNID ?? '', signature: '' }) },
        },
      }
      window.Paytm.CheckoutJS.onLoad(() => window.Paytm.CheckoutJS.init(config).then(() => window.Paytm.CheckoutJS.invoke()).catch((e: unknown) => reject(e instanceof Error ? e : new Error('Paytm could not open.'))))
    })
  }
  await loadScript('https://checkout.razorpay.com/v1/checkout.js', () => !!window.Razorpay)
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: c.keyId, order_id: c.orderId, amount: c.amountMinor, currency: c.currency, name: title, description: c.description,
      prefill: { name: c.customerName, email: c.customerEmail, contact: c.customerPhone }, theme: { color: brand.color },
      handler: (r: { razorpay_payment_id: string; razorpay_signature: string }) => resolve({ paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => reject(new Error('Payment window closed')) },
    })
    rzp.on('payment.failed', (r: { error?: { description?: string } }) => reject(new Error(r.error?.description ?? 'Payment failed')))
    rzp.open()
  })
}

type Result = { status: 'paid'; payment: Payment } | { status: 'failed'; message: string } | null

/**
 * Starts an online payment: asks the API for an order, opens Razorpay Checkout (or the simulated window
 * in development), then has the API verify the result. Render `element` somewhere in the page.
 */
export function useCheckout(onPaid?: (p: Payment) => void) {
  const qc = useQueryClient()
  const { refresh } = useAuth()
  const [busy, setBusy] = useState(false)
  const [simulated, setSimulated] = useState<Checkout | null>(null)
  const [result, setResult] = useState<Result>(null)

  const verify = useCallback(async (c: Checkout, gatewayPaymentId: string, signature: string) => {
    try {
      const payment = await api.post<Payment>('/payments/verify', { paymentId: c.paymentId, orderId: c.orderId, gatewayPaymentId, signature })
      setResult({ status: 'paid', payment })
      await refresh()
      void qc.invalidateQueries()
    } catch (e) {
      setResult({ status: 'failed', message: e instanceof Error ? e.message : 'Payment could not be verified.' })
    }
  }, [qc, refresh])

  const fail = useCallback(async (c: Checkout, message: string) => {
    try { await api.post(`/payments/${c.paymentId}/failed`, { note: message }) } catch { /* ignore */ }
    setResult({ status: 'failed', message })
  }, [])

  const start = useCallback(async (endpoint: string, body: unknown) => {
    setBusy(true)
    setResult(null)
    try {
      const c = await api.post<Checkout>(endpoint, body)
      if (c.provider === 'Simulated') { setSimulated(c); return }
      let r: { paymentId: string; signature: string } | 'simulated'
      try { r = await openGateway(c) } catch (e) { void fail(c, e instanceof Error ? e.message : 'Payment failed'); return }
      if (r !== 'simulated') await verify(c, r.paymentId, r.signature)
    } catch (e) {
      setResult({ status: 'failed', message: e instanceof Error ? e.message : 'Could not start the payment.' })
    } finally {
      setBusy(false)
    }
  }, [verify, fail])

  // onPaid runs when the success message is closed, so a parent dialog can close itself without hiding the message.
  const close = () => {
    if (result?.status === 'paid') onPaid?.(result.payment)
    setResult(null)
  }

  const element = (
    <>
      {simulated && (
        <Modal open onClose={() => { void fail(simulated, 'Cancelled'); setSimulated(null) }} title="Test payment" size="sm">
          <div className="space-y-4 text-center">
            <FlaskConical className="mx-auto size-10 text-accent" />
            <Notice tone="amber">Simulated payment for development. No money moves. Add Razorpay or Paytm keys to take real payments.</Notice>
            <div>
              <p className="text-sm text-muted">{simulated.description}</p>
              <p className="text-3xl font-bold text-brand">{money(simulated.amountMinor / 100, simulated.currency)}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => { void fail(simulated, 'Simulated failure'); setSimulated(null) }}>Fail</Button>
              <Button variant="success" onClick={() => { const c = simulated; setSimulated(null); void verify(c, `pay_sim_${Date.now()}`, 'simulated-success') }}>Pay successfully</Button>
            </div>
          </div>
        </Modal>
      )}
      {result && (
        <Modal open onClose={close} title={result.status === 'paid' ? 'Payment successful' : 'Payment not completed'} size="sm">
          <div className="space-y-3 text-center">
            {result.status === 'paid' ? (
              <>
                <CheckCircle2 className="mx-auto size-12 text-emerald-600" />
                <p className="text-2xl font-bold">{money(result.payment.amount, result.payment.currency)}</p>
                <p className="text-sm text-muted">Payment ID <span className="font-mono">{result.payment.gatewayPaymentId}</span></p>
                <p className="text-sm">{result.payment.purpose === 'PlanUpgrade' ? 'Your new plan is active now.' : result.payment.purpose === 'WalletTopUp' ? 'Your wallet has been topped up.' : result.payment.purpose === 'ServiceBill' ? 'Your price-service bill is paid.' : result.payment.purpose === 'BookingPayment' ? 'Paid. The seller has been told.' : 'Your credit with the seller has been freed.'}</p>
              </>
            ) : (
              <>
                <XCircle className="mx-auto size-12 text-red-500" />
                <p className="text-sm">{result.message}</p>
              </>
            )}
            <Button className="w-full" onClick={close}>Close</Button>
          </div>
        </Modal>
      )}
    </>
  )

  return { start, busy, element }
}

export interface PaymentConfig { enabled: boolean; provider: string; keyId?: string | null; plansOnlineOnly?: boolean; feesOnlineOnly?: boolean; autoRenew?: boolean }

/** Auto-renew set-up from the API (Razorpay subscription with a card / UPI mandate). */
export interface AutoRenewStart { id: number; provider: string; subscriptionId: string; keyId?: string | null; shortUrl?: string | null; amount: number; startsAt: string; description: string; name: string; email: string; phone: string }

/** Opens Razorpay Checkout for a subscription (the mandate). Simulated: nothing to open. */
export async function openMandate(s: AutoRenewStart): Promise<{ paymentId: string; signature: string } | 'simulated'> {
  if (s.provider === 'Simulated') return 'simulated'
  await loadScript('https://checkout.razorpay.com/v1/checkout.js', () => !!window.Razorpay)
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: s.keyId, subscription_id: s.subscriptionId, name: `${brandName()}`, description: s.description,
      prefill: { name: s.name, email: s.email, contact: s.phone }, theme: { color: '#124e78' },
      handler: (r: { razorpay_payment_id: string; razorpay_signature: string }) => resolve({ paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => reject(new Error('Window closed')) },
    })
    rzp.on('payment.failed', (r: { error?: { description?: string } }) => reject(new Error(r.error?.description ?? 'The mandate could not be set up')))
    rzp.open()
  })
}
