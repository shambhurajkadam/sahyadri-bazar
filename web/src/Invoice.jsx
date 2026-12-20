import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Spinner } from './ui.jsx'
import { fmtDate, money, q, supabase } from './lib.js'

export default function Invoice() {
  const { orderId } = useParams()
  const [d, setD] = useState(null)
  useEffect(() => {
    Promise.all([
      q(supabase.from('orders').select('*, order_items(*), invoices(invoice_number, issued_at), payments(razorpay_payment_id, method, vpa, status)').eq('id', orderId).single()),
      q(supabase.from('shop_settings').select('*').eq('id', 1).single()),
    ]).then(([o, s]) => setD({ o, s })).catch(() => setD(false))
  }, [orderId])
  if (d === false) return <div className="empty">Invoice not found.</div>
  if (!d) return <Spinner />
  const { o, s } = d
  const inv = o.invoices?.[0]
  const pay = (o.payments || []).find((p) => ['captured', 'refunded', 'partially_refunded', 'refund_pending'].includes(p.status))
  const a = o.delivery_address

  return (
    <div style={{ padding: 16 }}>
      <div className="noprint row" style={{ maxWidth: 760, margin: '0 auto 12px', justifyContent: 'space-between' }}>
        <button className="btn ghost" onClick={() => history.back()}>Back</button>
        <button className="btn" onClick={() => window.print()}>Download / Print PDF</button>
      </div>
      <div className="invoice card">
        <div className="row between" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="serif" style={{ fontSize: 26, fontWeight: 700 }}>{s.shop_name}</div>
            <div className="small muted">सह्याद्री बाजार · Groceries delivered home</div>
            {s.support_phone && <div className="small">Phone: {s.support_phone}</div>}
            {s.gstin && <div className="small">GSTIN: {s.gstin}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="serif" style={{ fontSize: 20 }}>TAX INVOICE</div>
            <div className="small"><strong>{inv?.invoice_number || '—'}</strong></div>
            <div className="small">Date: {fmtDate(inv?.issued_at || o.placed_at)}</div>
            <div className="small">Order: {o.order_number}</div>
          </div>
        </div>
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '16px 0' }} />
        <div className="small"><strong>Bill to / Deliver to</strong><br />{a.recipient_name} · {a.phone}<br />{a.line1}{a.landmark ? `, ${a.landmark}` : ''}, {a.village}</div>
        <table className="t" style={{ marginTop: 16 }}>
          <thead><tr><th>#</th><th>Item</th><th>Qty</th><th>MRP</th><th>Rate</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>
            {o.order_items.map((i, n) => (
              <tr key={i.id}><td>{n + 1}</td><td>{i.product_name} — {i.variant_label}</td><td>{i.quantity}</td><td>{money(i.mrp)}</td><td>{money(i.unit_price)}</td><td style={{ textAlign: 'right' }}>{money(i.line_total)}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="col" style={{ marginLeft: 'auto', maxWidth: 300, marginTop: 12, gap: 4 }}>
          <div className="row between small"><span>Items subtotal</span><span>{money(o.items_subtotal)}</span></div>
          <div className="row between small"><span>You saved on MRP</span><span>{money(o.product_discount)}</span></div>
          {o.coupon_discount > 0 && <div className="row between small"><span>Coupon {o.coupon_code}</span><span>− {money(o.coupon_discount)}</span></div>}
          <div className="row between small"><span>Delivery charge</span><span>{money(o.delivery_charge)}</span></div>
          <div className="row between" style={{ fontWeight: 700, borderTop: '1px solid var(--line)', paddingTop: 6 }}><span>Total paid</span><span>{money(o.total_amount)}</span></div>
        </div>
        <p className="small muted" style={{ marginTop: 16 }}>
          Paid online via UPI{pay?.vpa ? ` (${pay.vpa})` : ''}{pay?.razorpay_payment_id ? ` · Payment ID ${pay.razorpay_payment_id}` : ''}. Thank you for shopping with SAHYADRI BAZAR!
        </p>
      </div>
    </div>
  )
}
