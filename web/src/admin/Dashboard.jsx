import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Spinner, StatusPill } from '../ui.jsx'
import { fmtDate, fmtTime, money, q, rpc, supabase } from '../lib.js'

export default function Dashboard() {
  const { shop, reloadShop, profile, notify } = useApp()
  const [s, setS] = useState(null)
  const [recent, setRecent] = useState([])
  const isAdmin = ['owner', 'manager'].includes(profile.role)

  const load = useCallback(async () => {
    setS(await rpc('admin_dashboard_stats'))
    setRecent(await q(supabase.from('orders').select('id,order_number,status,total_amount,created_at,delivery_address').neq('status', 'pending_payment').order('created_at', { ascending: false }).limit(8)))
  }, [])
  useEffect(() => {
    load().catch((e) => notify(e.message, 'error'))
    const ch = supabase.channel('dash').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => load()).subscribe()
    return () => supabase.removeChannel(ch)
  }, [load, notify])

  const toggleEmergency = async () => {
    const closing = !shop?.reason || shop.reason !== 'emergency'
    if (closing && !window.confirm('Close the shop now? Customers will not be able to order until you reopen.')) return
    await q(supabase.from('shop_settings').update({ is_emergency_closed: closing }).eq('id', 1))
    reloadShop(); notify(closing ? 'Shop closed' : 'Shop reopened')
  }

  if (!s) return <Spinner />
  const cards = [
    ["Today's sales", money(s.today_sales), `${s.today_orders} orders`, 'dark'],
    ['This month', money(s.month_sales)], ['Total sales', money(s.total_sales), `${s.total_orders} orders`],
    ['New orders', s.new_orders, 'waiting to accept'], ['Pending', s.pending_orders, 'in progress'],
    ['Completed', s.completed_orders, 'delivered'], ['Cancelled', s.cancelled_orders, `${s.refunds_pending} refunds pending`],
    ['Customers', s.total_customers], ['Products', s.total_products],
    ['Low stock', s.low_stock_products, `${s.out_of_stock_products} out of stock`],
    ['Online payments', money(s.payments.captured_amount), `${s.payments.captured_count} paid · ${money(s.payments.refunded_amount)} refunded`],
  ]

  return (
    <>
      <div className="row between wrap">
        <div><h1>Overview</h1><span className="small muted">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
        <div className="row wrap">
          <span className="card row small" style={{ padding: '8px 14px', fontWeight: 600 }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: shop?.is_open ? 'var(--green-3)' : 'var(--red)' }} />
            {shop?.is_open ? `Shop open · closes ${fmtTime(shop.today?.closes_at)}` : `Shop closed${shop?.reason ? ` (${shop.reason.replace('_', ' ')})` : ''}`}
          </span>
          {isAdmin && <button className={`btn ${shop?.reason === 'emergency' ? '' : 'danger'}`} onClick={toggleEmergency}>{shop?.reason === 'emergency' ? 'Reopen shop' : 'Emergency close'}</button>}
        </div>
      </div>
      <div className="stats">
        {cards.map(([l, v, sub, tone]) => (
          <div key={l} className={`stat ${tone || ''}`}>
            <div className="small" style={{ fontWeight: 600, opacity: 0.85 }}>{l}</div>
            <div className="v">{v}</div>
            {sub && <div className="small" style={{ opacity: 0.85 }}>{sub}</div>}
          </div>
        ))}
      </div>
      <section>
        <div className="row between" style={{ marginBottom: 8 }}><h2>Latest orders</h2><Link to="/admin/orders">All orders →</Link></div>
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Order</th><th>Customer</th><th>Village</th><th>Amount</th><th>Status</th><th>Time</th></tr></thead>
            <tbody>
              {recent.map((o) => (
                <tr key={o.id}><td><strong>{o.order_number}</strong></td><td>{o.delivery_address.recipient_name}</td><td>{o.delivery_address.village}</td>
                  <td><strong>{money(o.total_amount)}</strong></td><td><StatusPill status={o.status} /></td><td className="small muted">{fmtDate(o.created_at)}</td></tr>
              ))}
              {!recent.length && <tr><td colSpan={6} className="muted">No orders yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
