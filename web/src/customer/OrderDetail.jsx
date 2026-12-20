import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Icon, Spinner, StatusPill } from '../ui.jsx'
import { callFn, fmtDate, money, q, rpc, STATUS, supabase } from '../lib.js'
import { payForOrder } from './pay.js'

const FLOW = ['placed', 'accepted', 'packed', 'out_for_delivery', 'delivered']

export default function OrderDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const { t, lang, notify, reloadCart } = useApp()
  const [o, setO] = useState(null)
  const [busy, setBusy] = useState(false)
  const [driver, setDriver] = useState(null)

  const load = useCallback(async () => {
    const d = await q(supabase.from('orders').select('*, order_items(*), delivery_status_history(to_status,created_at,note), invoices(invoice_number)').eq('id', id).single())
    setO(d)
    setDriver(d.status === 'out_for_delivery' ? await rpc('get_order_driver', { p_order_id: id }) : null)
  }, [id])

  useEffect(() => {
    load().catch(() => setO(false))
    const ch = supabase.channel(`order-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${id}` }, () => load())
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [id, load])

  if (o === false) return <div className="empty">Order not found.</div>
  if (!o) return <Spinner />

  const hist = Object.fromEntries((o.delivery_status_history || []).map((h) => [h.to_status, h.created_at]))
  const reached = FLOW.indexOf(o.status === 'preparing' ? 'accepted' : o.status)
  const closedBad = ['cancelled', 'rejected', 'expired', 'payment_failed'].includes(o.status)

  const cancel = async () => {
    const reason = o.status === 'pending_payment' ? 'Cancelled by customer' : window.prompt('Reason for cancelling?')
    if (!reason) return
    setBusy(true)
    try {
      const r = await rpc('update_order_status', { p_order_id: o.id, p_status: 'cancelled', p_note: reason })
      if (r.refund_required) { try { await callFn('refund-order', { order_id: o.id }) } catch { /* shop will refund */ } }
      notify('Order cancelled' + (r.refund_required ? '. Your refund has been started.' : ''))
      load()
    } catch (e) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  const pay = async () => {
    setBusy(true)
    try { await payForOrder(o.id); await reloadCart(); notify('Payment successful!'); load() }
    catch (e) { if (!e.dismissed) notify(e.message, 'error') } finally { setBusy(false) }
  }
  const reorder = async () => {
    try { const r = await rpc('reorder', { p_order_id: o.id }); await reloadCart(); notify(`${r.added} items added to cart`); nav('/cart') }
    catch (e) { notify(e.message, 'error') }
  }

  return (
    <div className="col" style={{ padding: 16, marginTop: 8, gap: 12 }}>
      <div className="row">
        <Link to="/orders" className="icon-btn" aria-label="Back"><Icon name="back" /></Link>
        <span className="col grow" style={{ gap: 0 }}><h1 style={{ fontSize: 21 }}>{o.order_number}</h1><span className="small muted">{fmtDate(o.created_at)}</span></span>
        <StatusPill status={o.status} />
      </div>

      {o.status === 'pending_payment' && (
        <div className="card" style={{ background: 'var(--gold-soft)', borderColor: '#E9D48A' }}>
          <strong>Payment pending</strong>
          <p className="small" style={{ margin: '4px 0 10px' }}>Complete payment by {fmtDate(o.payment_expires_at)} or the order is released.</p>
          <button className="btn block" onClick={pay} disabled={busy}>{t.payNow} · {money(o.total_amount)}</button>
        </div>
      )}

      {!closedBad && o.status !== 'pending_payment' && (
        <section className="card timeline">
          {FLOW.map((s, i) => {
            const done = i <= reached
            const now = i === reached && o.status !== 'delivered'
            return (
              <div key={s} className="step">
                <div className="col" style={{ alignItems: 'center', gap: 0 }}>
                  <span className="dot" style={{ background: done ? (now ? 'var(--gold)' : 'var(--green-3)') : '#fff', border: done ? 0 : '2px solid #C9C2AD' }}>{done && !now ? '✓' : ''}</span>
                  {i < FLOW.length - 1 && <span className="bar" style={{ background: i < reached ? 'var(--green-3)' : 'var(--line-2)' }} />}
                </div>
                <div className="col" style={{ gap: 0, paddingBottom: 12 }}>
                  <strong style={{ color: done ? 'var(--ink)' : '#6B6B6B' }}>{STATUS[s][lang] || STATUS[s].en}</strong>
                  <span className="tiny muted">{hist[s] ? fmtDate(hist[s]) : ''}</span>
                </div>
              </div>
            )
          })}
        </section>
      )}
      {closedBad && (
        <div className="card" style={{ background: 'var(--red-soft)', borderColor: '#F3C2BE' }}>
          <strong style={{ color: 'var(--red)' }}>{STATUS[o.status][lang] || STATUS[o.status].en}</strong>
          {(o.rejection_reason || o.cancellation_reason) && <p className="small" style={{ margin: '4px 0 0' }}>{o.rejection_reason || o.cancellation_reason}</p>}
          {['refund_pending', 'refunded', 'partially_refunded'].includes(o.payment_status) && (
            <p className="small" style={{ margin: '4px 0 0' }}>Refund: {o.payment_status === 'refund_pending' ? 'in progress (3–5 working days to your UPI account)' : 'completed'}</p>
          )}
        </div>
      )}

      {driver && o.status === 'out_for_delivery' && (
        <div className="card row">
          <span className="col grow" style={{ gap: 0 }}><strong>{driver.name || 'Delivery partner'} is on the way</strong><span className="small muted">{driver.vehicle}</span></span>
          {driver.phone && <a className="icon-btn" href={`tel:${driver.phone}`} aria-label="Call delivery partner"><Icon name="phone" /></a>}
        </div>
      )}

      <section className="card col" style={{ gap: 6 }}>
        {o.order_items.map((i) => (
          <div key={i.id} className="row between small"><span>{i.product_name} {i.variant_label} × {i.quantity}</span><span>{money(i.line_total)}</span></div>
        ))}
        <div className="row between small"><span>{t.deliveryCharge}</span><span>{money(o.delivery_charge)}</span></div>
        {o.coupon_discount > 0 && <div className="row between small"><span>{t.couponDiscount} ({o.coupon_code})</span><span>− {money(o.coupon_discount)}</span></div>}
        <div className="row between" style={{ fontWeight: 700, borderTop: '1px solid var(--line)', paddingTop: 6 }}><span>Total</span><span>{money(o.total_amount)}</span></div>
        <p className="small muted" style={{ margin: 0 }}>{o.delivery_address.recipient_name}, {o.delivery_address.line1}, {o.delivery_address.village}</p>
      </section>

      <div className="grid2">
        {o.invoices?.length > 0 ? <Link className="btn ghost" to={`/invoice/${o.id}`}>{t.invoice}</Link> : <span />}
        {o.stock_committed || ['delivered', 'cancelled', 'rejected', 'expired'].includes(o.status)
          ? <button className="btn gold" onClick={reorder}>{t.reorder}</button> : <span />}
      </div>
      {['pending_payment', 'placed'].includes(o.status) && <button className="btn danger" onClick={cancel} disabled={busy}>{t.cancel}</button>}
      <Link className="link center" to={`/support?order=${o.id}`}>{t.support}</Link>
    </div>
  )
}
