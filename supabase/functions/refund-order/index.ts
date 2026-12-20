// Refunds a rejected/cancelled paid order. Callable by staff, or by the customer who owns the order.
import { admin, cors, getUser, json, refundPayment } from '../_shared/razorpay.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const user = await getUser(req)
    if (!user) return json({ error: 'Please log in' }, 401)
    const { order_id } = await req.json()
    const db = admin()
    const { data: o } = await db.from('orders').select('id, customer_id, payment_status, order_number').eq('id', order_id).single()
    if (!o) return json({ error: 'Order not found' }, 404)
    const { data: prof } = await db.from('profiles').select('role, is_active').eq('id', user.id).single()
    const isStaff = prof?.is_active && ['owner', 'manager', 'staff'].includes(prof.role)
    if (!isStaff && o.customer_id !== user.id) return json({ error: 'Not allowed' }, 403)
    if (o.payment_status !== 'refund_pending') return json({ error: 'No refund is due for this order' }, 409)

    const { data: pays } = await db.from('payments').select('razorpay_payment_id, amount, refunded_amount, status')
      .eq('order_id', o.id).in('status', ['captured', 'refund_pending', 'partially_refunded']).not('razorpay_payment_id', 'is', null)
    if (!pays?.length) return json({ error: 'No captured payment found' }, 409)
    const results = []
    for (const p of pays) {
      const due = Number(p.amount) - Number(p.refunded_amount)
      if (due > 0) results.push(await refundPayment(p.razorpay_payment_id, due, `Order ${o.order_number} cancelled`))
    }
    return json({ ok: true, refunds: results.map((r) => ({ id: r.id, amount: r.amount / 100, status: r.status })) })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
