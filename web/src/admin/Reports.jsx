import { useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Spinner } from '../ui.jsx'
import { fmtDate, money, q, rpc, supabase } from '../lib.js'

const iso = (d) => d.toISOString().slice(0, 10)

export default function Reports() {
  const { notify } = useApp()
  const [from, setFrom] = useState(iso(new Date(Date.now() - 29 * 864e5)))
  const [to, setTo] = useState(iso(new Date()))
  const [rows, setRows] = useState(null)
  const [pays, setPays] = useState([])

  useEffect(() => {
    setRows(null)
    rpc('sales_report', { p_from: from, p_to: to }).then(setRows).catch((e) => { notify(e.message, 'error'); setRows([]) })
    q(supabase.from('payments').select('id,amount,status,method,vpa,razorpay_payment_id,refunded_amount,verified_at,created_at,orders(order_number)')
      .gte('created_at', from).lte('created_at', `${to}T23:59:59`).order('created_at', { ascending: false }).limit(200)).then(setPays).catch(() => {})
  }, [from, to, notify])

  const sum = (k) => (rows || []).reduce((a, r) => a + Number(r[k]), 0)
  const csv = () => {
    const lines = [['Date', 'Orders', 'Revenue', 'Delivery income', 'Coupon discounts', 'Cost', 'Gross profit'].join(',')]
      .concat((rows || []).map((r) => [r.day, r.orders, r.revenue, r.delivery_income, r.coupon_discounts, r.cost, r.gross_profit].join(',')))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
    a.download = `sahyadri-sales-${from}-to-${to}.csv`; a.click()
  }

  return (
    <>
      <div className="row between wrap"><h1>Reports</h1>
        <div className="row wrap">
          <label className="f">From<input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="f">To<input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <button className="btn ghost" onClick={csv} style={{ alignSelf: 'flex-end' }}>Download CSV</button>
        </div>
      </div>
      {!rows ? <Spinner /> : (
        <>
          <div className="stats">
            {[['Orders', sum('orders')], ['Revenue', money(sum('revenue'))], ['Delivery income', money(sum('delivery_income'))], ['Coupon discounts', money(sum('coupon_discounts'))], ['Product cost', money(sum('cost'))], ['Gross profit', money(sum('gross_profit'))]]
              .map(([l, v]) => <div key={l} className="stat"><div className="small" style={{ fontWeight: 600 }}>{l}</div><div className="v">{v}</div></div>)}
          </div>
          <div className="tablebox">
            <table className="t">
              <thead><tr><th>Date</th><th>Orders</th><th>Revenue</th><th>Delivery</th><th>Coupons</th><th>Cost</th><th>Gross profit</th></tr></thead>
              <tbody>
                {rows.map((r) => <tr key={r.day}><td>{r.day}</td><td>{r.orders}</td><td>{money(r.revenue)}</td><td>{money(r.delivery_income)}</td><td>{money(r.coupon_discounts)}</td><td>{money(r.cost)}</td><td><strong>{money(r.gross_profit)}</strong></td></tr>)}
                {!rows.length && <tr><td colSpan={7} className="muted">No sales in this period.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h2>Online payments</h2>
      <div className="tablebox">
        <table className="t">
          <thead><tr><th>Time</th><th>Order</th><th>Amount</th><th>Status</th><th>UPI</th><th>Payment ID</th><th>Refunded</th></tr></thead>
          <tbody>
            {pays.map((p) => <tr key={p.id}><td className="small">{fmtDate(p.verified_at || p.created_at)}</td><td>{p.orders?.order_number}</td><td>{money(p.amount)}</td><td>{p.status}</td><td className="small">{p.vpa || p.method || '—'}</td><td className="small">{p.razorpay_payment_id || '—'}</td><td>{p.refunded_amount > 0 ? money(p.refunded_amount) : '—'}</td></tr>)}
            {!pays.length && <tr><td colSpan={7} className="muted">No payments in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}
