// Razorpay webhook: the source of truth when the customer's phone loses
// connection before verify-payment runs. Signature-checked and idempotent.
import { admin, hmacHex, json, refundPayment, safeEqual } from '../_shared/razorpay.ts'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true })
  const secret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET')
  if (!secret) return json({ error: 'Webhook secret not set' }, 503)

  const raw = await req.text()
  const sig = req.headers.get('x-razorpay-signature') || ''
  const expected = await hmacHex(secret, raw)
  if (!safeEqual(expected, sig)) return json({ error: 'Invalid signature' }, 401)

  const eventId = req.headers.get('x-razorpay-event-id') || null
  const evt = JSON.parse(raw)
  const db = admin()
  const p = evt.payload?.payment?.entity

  try {
    if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
      if (!p?.order_id) return json({ ok: true })
      const { data: r, error } = await db.rpc('confirm_payment', {
        p_razorpay_order_id: p.order_id, p_razorpay_payment_id: p.id, p_amount: p.amount / 100,
        p_method: p.method, p_vpa: p.vpa || null, p_source: 'webhook', p_event_id: eventId ? `${eventId}:${evt.event}` : null, p_payload: evt,
      })
      if (error) {
        // Unknown Razorpay order (not created by this app): acknowledge so Razorpay stops retrying
        if (error.message === 'PAYMENT_NOT_FOUND') return json({ ok: true, ignored: true })
        throw new Error(error.message)
      }
      if (r?.action === 'refund') await refundPayment(p.id, undefined, r.result)
      return json({ ok: true, result: r?.result })
    }
    if (evt.event === 'payment.failed') {
      await db.rpc('record_payment_failure', {
        p_razorpay_order_id: p.order_id, p_razorpay_payment_id: p.id,
        p_reason: p.error_description || p.error_reason || 'failed', p_event_id: eventId, p_payload: evt,
      })
      return json({ ok: true })
    }
    if (evt.event === 'refund.processed') {
      const rf = evt.payload?.refund?.entity
      await db.rpc('record_refund', {
        p_razorpay_payment_id: rf.payment_id, p_razorpay_refund_id: rf.id, p_amount: rf.amount / 100, p_event_id: eventId, p_payload: evt,
      })
      return json({ ok: true })
    }
    return json({ ok: true, ignored: evt.event })
  } catch (e) {
    // 500 makes Razorpay retry later
    return json({ error: (e as Error).message }, 500)
  }
})
