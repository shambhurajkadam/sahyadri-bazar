// Verifies the Razorpay Checkout signature on the server and confirms the order.
// The browser's "success" is never trusted on its own.
import { admin, cors, getUser, hmacHex, json, refundPayment, rzp, rzpKeys, safeEqual } from '../_shared/razorpay.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const user = await getUser(req)
    if (!user) return json({ error: 'Please log in' }, 401)
    const keys = rzpKeys()
    if (!keys) return json({ error: 'Online payment is not set up yet' }, 503)

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json()
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return json({ error: 'Missing payment details' }, 400)

    const expected = await hmacHex(keys.secret, `${razorpay_order_id}|${razorpay_payment_id}`)
    if (!safeEqual(expected, String(razorpay_signature))) return json({ error: 'Payment could not be verified' }, 400)

    const db = admin()
    const { data: pay } = await db.from('payments').select('order_id, orders(customer_id)').eq('razorpay_order_id', razorpay_order_id).single()
    // deno-lint-ignore no-explicit-any
    if (!pay || (pay as any).orders?.customer_id !== user.id) return json({ error: 'Payment not found' }, 404)

    // Ask Razorpay for the real status and amount
    let p = await rzp(`/payments/${razorpay_payment_id}`)
    if (p.order_id !== razorpay_order_id) return json({ error: 'Payment does not belong to this order' }, 400)
    if (p.status === 'authorized') p = await rzp(`/payments/${razorpay_payment_id}/capture`, { method: 'POST', body: JSON.stringify({ amount: p.amount, currency: 'INR' }) })
    if (p.status !== 'captured') return json({ error: `Payment is ${p.status}` }, 402)

    const { data: r, error } = await db.rpc('confirm_payment', {
      p_razorpay_order_id: razorpay_order_id, p_razorpay_payment_id: razorpay_payment_id, p_amount: p.amount / 100,
      p_method: p.method, p_vpa: p.vpa || null, p_source: 'client_verify', p_event_id: null, p_payload: p,
    })
    if (error) return json({ error: error.hint || error.message }, 500)

    if (r?.action === 'refund') {
      try { await refundPayment(razorpay_payment_id, undefined, r.result) } catch (_) { /* owner can refund from dashboard */ }
      return json({ ...r, message: 'This payment could not be used for the order and is being refunded.' })
    }
    return json(r)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
