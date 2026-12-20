import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Modal, Spinner, StatusPill } from '../ui.jsx'
import { callFn, fmtDate, money, q, rpc, supabase } from '../lib.js'

const TABS = {
  New: ['placed'], Active: ['accepted', 'preparing', 'packed', 'out_for_delivery'], Delivered: ['delivered'],
  Cancelled: ['cancelled', 'rejected'], 'Awaiting payment': ['pending_payment'], Expired: ['expired', 'payment_failed'],
}

function OrderModal({ id, onClose, onChanged }) {
  const { notify } = useApp()
  const [o, setO] = useState(null)
  const [boys, setBoys] = useState([])
  const [boy, setBoy] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const d = await q(supabase.from('orders').select('*, order_items(*), payments(*), invoices(invoice_number), delivery_status_history(*), delivery_assignments(*, delivery_boys(vehicle_number, profiles!delivery_boys_id_fkey(full_name, phone)))').eq('id', id).single())
    setO(d)
    const active = d.delivery_assignments.find((a) => a.is_active)
    setBoy(active?.delivery_boy_id || '')
  }, [id])
  useEffect(() => {
    load().catch((e) => notify(e.message, 'error'))
    supabase.from('delivery_boys').select('id, is_available, vehicle_number, profiles!delivery_boys_id_fkey(full_name, phone, role, is_active)').then(({ data }) =>
      setBoys((data || []).filter((b) => b.profiles?.role === 'delivery' && b.profiles?.is_active)))
  }, [load, notify])

  const act = async (status, needReason) => {
    let note = null
    if (needReason) { note = window.prompt(status === 'rejected' ? 'Reason for rejecting (customer will see this)' : 'Reason for cancelling'); if (!note) return }
    setBusy(true)
    try {
      const r = await rpc('update_order_status', { p_order_id: id, p_status: status, p_note: note })
      if (r.refund_required) {
        try { await callFn('refund-order', { order_id: id }); notify('Refund started') }
        catch (e) { notify(`Order ${status}. Refund not sent automatically: ${e.message}. Refund from the Razorpay dashboard.`, 'error') }
      }
      await load(); onChanged()
    } catch (e) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  const assign = async () => {
    if (!boy) return
    setBusy(true)
    try { await rpc('assign_delivery_boy', { p_order_id: id, p_delivery_boy_id: boy }); notify('Delivery boy assigned'); await load(); onChanged() }
    catch (e) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  const retryRefund = async () => {
    setBusy(true)
    try { await callFn('refund-order', { order_id: id }); notify('Refund started'); await load() }
    catch (e) { notify(e.message, 'error') } finally { setBusy(false) }
  }

  if (!o) return <Modal title="Order" onClose={onClose}><Spinner /></Modal>
  const a = o.delivery_address
  const pay = o.payments.find((p) => p.status !== 'created' && p.status !== 'failed') || o.payments[0]
  const active = o.delivery_assignments.find((x) => x.is_active)
  const s = o.status

  return (
    <Modal title={o.order_number} onClose={onClose}>
      <div className="col" style={{ gap: 12 }}>
        <div className="row between wrap"><StatusPill status={s} /><span className="small muted">Placed {fmtDate(o.placed_at || o.created_at)}</span></div>
        <div className="card col" style={{ gap: 2 }}>
          <strong>{a.recipient_name}</strong>
          <a href={`tel:${a.phone}`}>{a.phone}</a>
          <span className="small">{a.line1}{a.landmark ? `, ${a.landmark}` : ''}, <strong>{a.village}</strong></span>
          {a.instructions && <span className="small" style={{ background: 'var(--gold-soft)', padding: '4px 8px', borderRadius: 8 }}>Note: {a.instructions}</span>}
          {o.customer_notes && <span className="small" style={{ background: 'var(--gold-soft)', padding: '4px 8px', borderRadius: 8 }}>Order note: {o.customer_notes}</span>}
          {o.scheduled_for && <span className="small"><strong>Scheduled for {fmtDate(o.scheduled_for)}</strong></span>}
        </div>
        <div className="card col" style={{ gap: 4 }}>
          {o.order_items.map((i) => <div key={i.id} className="row between small"><span><strong>{i.quantity} ×</strong> {i.product_name} {i.variant_label}</span><span>{money(i.line_total)}</span></div>)}
          <div className="row between small"><span>Delivery</span><span>{money(o.delivery_charge)}</span></div>
          {o.coupon_discount > 0 && <div className="row between small"><span>Coupon {o.coupon_code}</span><span>− {money(o.coupon_discount)}</span></div>}
          <div className="row between" style={{ fontWeight: 700 }}><span>Total</span><span>{money(o.total_amount)}</span></div>
          <span className="small muted">Payment: {o.payment_status}{pay?.vpa ? ` · ${pay.vpa}` : ''}{pay?.razorpay_payment_id ? ` · ${pay.razorpay_payment_id}` : ''}</span>
        </div>

        {['placed', 'accepted', 'preparing', 'packed'].includes(s) && (
          <div className="card col">
            <strong>Delivery boy</strong>
            <div className="row">
              <select className="input grow" value={boy} onChange={(e) => setBoy(e.target.value)} aria-label="Delivery boy">
                <option value="">Choose…</option>
                {boys.map((b) => <option key={b.id} value={b.id}>{b.profiles.full_name || b.profiles.phone} {b.vehicle_number ? `· ${b.vehicle_number}` : ''}{b.is_available ? '' : ' (off duty)'}</option>)}
              </select>
              <button className="btn" onClick={assign} disabled={busy || !boy || boy === active?.delivery_boy_id}>Assign</button>
            </div>
            {!boys.length && <span className="small muted">No delivery boys yet — add them in Staff & roles.</span>}
            {active && <span className="small">Assigned: {active.delivery_boys?.profiles?.full_name}</span>}
          </div>
        )}

        <div className="row wrap">
          {s === 'placed' && <><button className="btn" disabled={busy} onClick={() => act('accepted')}>Accept</button><button className="btn danger" disabled={busy} onClick={() => act('rejected', true)}>Reject</button></>}
          {s === 'accepted' && <button className="btn" disabled={busy} onClick={() => act('preparing')}>Start preparing</button>}
          {['accepted', 'preparing'].includes(s) && <button className="btn" disabled={busy} onClick={() => act('packed')}>Mark packed</button>}
          {s === 'packed' && <button className="btn" disabled={busy || !active} onClick={() => act('out_for_delivery')}>Out for delivery</button>}
          {s === 'out_for_delivery' && <button className="btn" disabled={busy} onClick={() => act('delivered')}>Mark delivered</button>}
          {['accepted', 'preparing', 'packed'].includes(s) && <button className="btn danger" disabled={busy} onClick={() => act('cancelled', true)}>Cancel order</button>}
          {o.payment_status === 'refund_pending' && <button className="btn gold" disabled={busy} onClick={retryRefund}>Send refund</button>}
          {o.invoices?.length > 0 && <Link className="btn ghost" to={`/invoice/${o.id}`}>Invoice</Link>}
        </div>

        <details>
          <summary className="small" style={{ cursor: 'pointer' }}>History</summary>
          {o.delivery_status_history.sort((x, y) => x.created_at.localeCompare(y.created_at)).map((h) => (
            <div key={h.id} className="small">{fmtDate(h.created_at)} — {h.to_status}{h.note ? ` (${h.note})` : ''}</div>
          ))}
        </details>
      </div>
    </Modal>
  )
}

export default function AdminOrders() {
  const [tab, setTab] = useState('New')
  const [orders, setOrders] = useState(null)
  const [open, setOpen] = useState(null)
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    let qy = supabase.from('orders').select('id,order_number,status,payment_status,total_amount,created_at,placed_at,delivery_address,scheduled_for,order_items(quantity)')
      .in('status', TABS[tab]).order('created_at', { ascending: tab === 'New' || tab === 'Active' }).limit(200)
    if (search.trim()) qy = qy.ilike('order_number', `%${search.trim()}%`)
    setOrders(await q(qy))
  }, [tab, search])

  useEffect(() => {
    load().catch(() => setOrders([]))
    const ch = supabase.channel(`orders-${tab}`).on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => load()).subscribe()
    return () => supabase.removeChannel(ch)
  }, [load, tab])

  return (
    <>
      <div className="row between wrap"><h1>Orders</h1>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Search order number" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search orders" />
      </div>
      <div className="tabs">{Object.keys(TABS).map((t) => <button key={t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{t}</button>)}</div>
      {!orders ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Order</th><th>Customer</th><th>Village</th><th>Items</th><th>Amount</th><th>Payment</th><th>Status</th><th>Time</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="click" onClick={() => setOpen(o.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(o.id)}>
                  <td><strong>{o.order_number}</strong>{o.scheduled_for && <div className="tiny muted">Scheduled {fmtDate(o.scheduled_for)}</div>}</td>
                  <td>{o.delivery_address.recipient_name}<div className="tiny muted">{o.delivery_address.phone}</div></td>
                  <td>{o.delivery_address.village}</td>
                  <td>{o.order_items.reduce((s, i) => s + i.quantity, 0)}</td>
                  <td><strong>{money(o.total_amount)}</strong></td>
                  <td className="small">{o.payment_status === 'captured' ? <span style={{ color: 'var(--green-3)', fontWeight: 700 }}>UPI ✓</span> : o.payment_status}</td>
                  <td><StatusPill status={o.status} /></td>
                  <td className="small muted">{fmtDate(o.placed_at || o.created_at)}</td>
                </tr>
              ))}
              {!orders.length && <tr><td colSpan={8} className="muted">No orders here.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {open && <OrderModal id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  )
}
