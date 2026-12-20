// Creates a Razorpay order for a customer's pending order.
import { admin, cors, getUser, json, rzp, rzpKeys } from '../_shared/razorpay.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const user = await getUser(req)
    if (!user) return json({ error: 'Please log in' }, 401)
    const keys = rzpKeys()
    if (!keys) return json({ error: 'Online payment is not set up yet. Please try again later or contact the shop.' }, 503)

    const { order_id } = await req.json()
    const db = admin()
    const { data: o, error } = await db.from('orders')
      .select('id, order_number, customer_id, status, total_amount, payment_expires_at, delivery_address').eq('id', order_id).single()
    if (error || !o || o.customer_id !== user.id) return json({ error: 'Order not found' }, 404)
    if (o.status !== 'pending_payment') return json({ error: 'This order is not awaiting payment' }, 409)
    if (new Date(o.payment_expires_at) < new Date()) return json({ error: 'Payment time is over. Please checkout again.' }, 409)

    // Reuse an open Razorpay order for this order if one exists (prevents duplicates)
    const { data: existing } = await db.from('payments').select('razorpay_order_id, status').eq('order_id', o.id)
      .in('status', ['created', 'failed']).order('created_at', { ascending: false }).limit(1)
    let rzpOrderId = existing?.[0]?.razorpay_order_id
    if (!rzpOrderId) {
      const ro = await rzp('/orders', {
        method: 'POST',
        body: JSON.stringify({
          amount: Math.round(Number(o.total_amount) * 100), currency: 'INR', receipt: o.order_number,
          notes: { order_id: o.id, order_number: o.order_number }, payment_capture: 1,
        }),
      })
      rzpOrderId = ro.id
      const { error: regErr } = await db.rpc('register_razorpay_order', { p_order_id: o.id, p_razorpay_order_id: ro.id, p_amount: o.total_amount })
      if (regErr) return json({ error: regErr.hint || regErr.message }, 409)
    }

    const { data: prof } = await db.from('profiles').select('full_name, email, phone').eq('id', user.id).single()
    return json({
      key_id: keys.keyId, razorpay_order_id: rzpOrderId, amount_paise: Math.round(Number(o.total_amount) * 100),
      order_number: o.order_number,
      prefill: { name: prof?.full_name || o.delivery_address?.recipient_name || '', email: prof?.email || '', contact: prof?.phone || o.delivery_address?.phone || '' },
    })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
