import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Empty, Icon, Spinner } from '../ui.jsx'
import { ERRORS, money, q, rpc, supabase, variantLabel } from '../lib.js'
import { nameIn } from '../i18n.js'
import AddressForm from './AddressForm.jsx'
import { payForOrder } from './pay.js'

function Stepper({ vid, qty }) {
  const { setQty } = useApp()
  return (
    <span className="stepper" style={{ height: 36 }}>
      <button onClick={() => setQty(vid, qty - 1)} aria-label="Remove one" style={{ height: 36 }}>−</button>
      <span>{qty}</span>
      <button onClick={() => setQty(vid, qty + 1)} aria-label="Add one" style={{ height: 36 }}>+</button>
    </span>
  )
}

function GuestCart() {
  const { cart, t, lang } = useApp()
  const [rows, setRows] = useState(null)
  const ids = Object.keys(cart)
  useEffect(() => {
    if (!ids.length) { setRows([]); return }
    q(supabase.from('product_variants').select('id,unit,unit_size,label,mrp,selling_price,products(name_en,name_mr,name_hi)').in('id', ids))
      .then(setRows).catch(() => setRows([]))
  }, [ids.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) return <Spinner />
  if (!rows.length) return <Empty><p>{t.empty}</p><Link className="btn" to="/shop">{t.startShopping}</Link></Empty>
  const total = rows.reduce((s, r) => s + r.selling_price * (cart[r.id] || 0), 0)
  return (
    <div className="col" style={{ padding: '0 16px' }}>
      <div className="card">
        {rows.map((r) => (
          <div key={r.id} className="row between" style={{ padding: '8px 0' }}>
            <span className="col grow" style={{ gap: 0 }}><strong>{nameIn(r.products, lang)}</strong><span className="small muted">{variantLabel(r)} · {money(r.selling_price)}</span></span>
            <Stepper vid={r.id} qty={cart[r.id]} />
          </div>
        ))}
        <div className="row between" style={{ borderTop: '1px solid var(--line)', paddingTop: 8, fontWeight: 700 }}><span>Items total</span><span>{money(total)}</span></div>
      </div>
      <Link className="btn block" to="/login?next=/cart">{t.login} to {t.checkout.toLowerCase()}</Link>
    </div>
  )
}

export default function Cart() {
  const app = useApp()
  const { user, profile, t, lang, cart, shop, reloadCart, notify } = app
  const nav = useNavigate()
  const [addresses, setAddresses] = useState([])
  const [addressId, setAddressId] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [coupon, setCoupon] = useState('')
  const [applied, setApplied] = useState('')
  const [preview, setPreview] = useState(null)
  const [notes, setNotes] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)

  const loadAddresses = useCallback(async () => {
    const a = await q(supabase.from('addresses').select('*, villages(name_en,name_mr,name_hi)').eq('is_deleted', false).order('created_at', { ascending: false }))
    setAddresses(a)
    setAddressId((cur) => cur && a.some((x) => x.id === cur) ? cur : a[0]?.id || null)
  }, [])

  useEffect(() => { if (user && profile?.role === 'customer') loadAddresses().catch(() => {}) }, [user, profile, loadAddresses])

  useEffect(() => {
    if (!user || profile?.role !== 'customer') return
    rpc('preview_checkout', { p_address_id: addressId, p_coupon_code: applied || null }).then(setPreview).catch((e) => notify(e.message, 'error'))
  }, [user, profile, addressId, applied, cart, notify])

  if (!user) return (<><div className="pagehead" style={{ marginTop: 8 }}><h1>{t.cart}</h1></div><GuestCart /></>)
  if (profile && profile.role !== 'customer') return <Empty>Staff accounts can't place orders. Use a customer account.</Empty>
  if (!preview) return <Spinner />
  if (!preview.items.length) return <Empty><p>{t.empty}</p><Link className="btn" to="/shop">{t.startShopping}</Link></Empty>

  const issues = preview.issues || []
  const couponIssue = issues.find((i) => i.problem?.startsWith('COUPON'))
  const blocking = issues.filter((i) => !i.problem?.startsWith('COUPON'))
  const closed = shop && !shop.is_open
  const canSchedule = closed && shop.allow_scheduled_orders

  const checkout = async () => {
    setBusy(true)
    try {
      const order = await rpc('place_order', {
        p_address_id: addressId, p_coupon_code: couponIssue ? null : applied || null,
        p_notes: notes || null, p_scheduled_for: when ? new Date(when).toISOString() : null,
      })
      try {
        await payForOrder(order.order_id)
        await reloadCart()
        notify('Payment successful! Order placed.')
      } catch (e) {
        if (e.dismissed) notify('Payment not completed. You can pay from your orders within 15 minutes.')
        else notify(e.message, 'error')
      }
      nav(`/orders/${order.order_id}`)
    } catch (e) {
      const d = Array.isArray(e.details) ? e.details.map((x) => ERRORS[x.problem] || x.problem).join(', ') : ''
      notify(ERRORS[e.code] || d || e.message, 'error')
    } finally { setBusy(false) }
  }

  return (
    <>
      <div className="pagehead" style={{ marginTop: 8 }}>
        <Link to="/shop" className="icon-btn" aria-label="Back"><Icon name="back" /></Link>
        <h1>{t.checkout}</h1>
      </div>
      <div className="col" style={{ padding: '0 16px', gap: 12 }}>
        <section className="card">
          <div className="row between"><h3>{t.address}</h3><button className="link" onClick={() => setShowForm(true)}>+ {t.addAddress}</button></div>
          {addresses.length === 0 && <p className="muted small">Add your delivery address to continue.</p>}
          <div className="col" style={{ marginTop: 8, gap: 8 }}>
            {addresses.map((a) => (
              <label key={a.id} className="row" style={{ alignItems: 'flex-start', cursor: 'pointer', padding: 8, borderRadius: 12, border: `1.5px solid ${a.id === addressId ? 'var(--green)' : 'var(--line)'}` }}>
                <input type="radio" name="addr" checked={a.id === addressId} onChange={() => setAddressId(a.id)} style={{ marginTop: 5, accentColor: 'var(--green)' }} />
                <span className="col grow" style={{ gap: 0 }}>
                  <strong>{a.label} · {nameIn(a.villages, lang)}</strong>
                  <span className="small">{a.recipient_name}, {a.line1}{a.landmark ? `, ${a.landmark}` : ''}</span>
                  <span className="small muted">{a.phone}</span>
                </span>
              </label>
            ))}
          </div>
          {preview.village_name && <p className="small muted" style={{ margin: '8px 0 0' }}>Estimated delivery ~{preview.est_delivery_minutes} {t.min}{preview.free_delivery_above ? ` · free delivery above ${money(preview.free_delivery_above)}` : ''}</p>}
        </section>

        <section className="card">
          {preview.items.map((i) => (
            <div key={i.variant_id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid #F1EBDA' }}>
              <span className="col grow" style={{ gap: 0 }}>
                <strong>{nameIn(i, lang)}</strong>
                <span className="small muted">{i.variant_label} · {money(i.unit_price)}</span>
                {i.problem && <span className="small" style={{ color: 'var(--red)' }}>{ERRORS[i.problem]}{i.problem === 'INSUFFICIENT_STOCK' ? ` — only ${i.available_qty} left` : ''}</span>}
              </span>
              <span className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                <Stepper vid={i.variant_id} qty={i.quantity} />
                <strong>{money(i.line_total)}</strong>
              </span>
            </div>
          ))}
        </section>

        <section className="card">
          <form className="row" onSubmit={(e) => { e.preventDefault(); setApplied(coupon.trim()) }}>
            <label htmlFor="cp" style={{ position: 'absolute', left: -9999 }}>{t.coupon}</label>
            <input id="cp" className="input grow" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder={t.coupon} />
            {applied && !couponIssue
              ? <button type="button" className="btn ghost" onClick={() => { setApplied(''); setCoupon('') }}>Remove</button>
              : <button className="btn ghost">{t.apply}</button>}
          </form>
          {applied && !couponIssue && <p className="small" style={{ color: 'var(--green-3)', margin: '6px 0 0' }}>✓ {preview.coupon_code} applied — you save {money(preview.coupon_discount)}</p>}
          {couponIssue && <p className="small" style={{ color: 'var(--red)', margin: '6px 0 0' }}>{ERRORS[couponIssue.problem]}</p>}
        </section>

        <section className="card col" style={{ gap: 6 }}>
          <h3>{t.bill}</h3>
          <div className="row between"><span>{t.itemTotal}</span><span>{money(preview.items_mrp_total)}</span></div>
          {preview.product_discount > 0 && <div className="row between" style={{ color: 'var(--green-3)' }}><span>{t.productDiscount}</span><span>− {money(preview.product_discount)}</span></div>}
          {preview.coupon_discount > 0 && <div className="row between" style={{ color: 'var(--green-3)' }}><span>{t.couponDiscount}</span><span>− {money(preview.coupon_discount)}</span></div>}
          <div className="row between"><span>{t.deliveryCharge}{preview.village_name ? ` (${preview.village_name})` : ''}</span><span>{preview.village_id ? (preview.delivery_charge > 0 ? money(preview.delivery_charge) : 'FREE') : '—'}</span></div>
          <div className="row between" style={{ borderTop: '1px solid var(--line)', paddingTop: 8, fontWeight: 700, fontSize: 18 }}><span>{t.toPay}</span><span>{money(preview.total_amount)}</span></div>
        </section>

        <label className="f">Note for the shop (optional)<textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></label>

        {canSchedule && (
          <label className="f">The shop is closed now — choose a delivery time
            <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
        )}

        {blocking.map((i, n) => (
          <p key={n} className="small" style={{ color: 'var(--red)', margin: 0 }}>
            {ERRORS[i.problem] || i.problem}{i.problem === 'MIN_ORDER_NOT_MET' ? ` — add ${money(i.short_by)} more (minimum ${money(i.min_order_amount)})` : ''}
          </p>
        ))}
        {closed && !canSchedule && <p className="small" style={{ color: 'var(--red)', margin: 0, fontWeight: 700 }}>{shop.message?.en}</p>}

        <button className="btn block" style={{ minHeight: 56, fontSize: 17 }} onClick={checkout}
          disabled={busy || blocking.length > 0 || !addressId || (closed && !(canSchedule && when))}>
          {busy ? 'Please wait…' : `${t.payNow} · ${money(preview.total_amount)}`}
        </button>
        <p className="small muted row" style={{ justifyContent: 'center', margin: 0 }}><Icon name="shield" size={16} color="#2F7A56" />{t.onlineOnly}</p>
      </div>
      {showForm && <AddressForm onClose={() => setShowForm(false)} onSaved={(a) => { setShowForm(false); loadAddresses().then(() => setAddressId(a.id)) }} />}
    </>
  )
}
