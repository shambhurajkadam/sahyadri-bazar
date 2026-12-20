import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Empty, Spinner, StatusPill } from '../ui.jsx'
import { fmtDate, money, q, supabase } from '../lib.js'

export default function Orders() {
  const { t } = useApp()
  const [orders, setOrders] = useState(null)
  useEffect(() => {
    q(supabase.from('orders').select('id,order_number,status,total_amount,created_at,order_items(quantity)').order('created_at', { ascending: false }).limit(50))
      .then(setOrders).catch(() => setOrders([]))
  }, [])
  return (
    <div style={{ padding: 16, marginTop: 8 }}>
      <h1 style={{ marginBottom: 12 }}>{t.orders}</h1>
      {!orders ? <Spinner /> : !orders.length ? <Empty><p>{t.noOrders}</p><Link className="btn" to="/shop">{t.startShopping}</Link></Empty> : (
        <div className="col">
          {orders.map((o) => (
            <Link key={o.id} to={`/orders/${o.id}`} className="card row between" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className="col" style={{ gap: 0 }}>
                <strong>{o.order_number}</strong>
                <span className="small muted">{fmtDate(o.created_at)} · {o.order_items.reduce((s, i) => s + i.quantity, 0)} {t.items}</span>
              </span>
              <span className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                <strong>{money(o.total_amount)}</strong>
                <StatusPill status={o.status} />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
