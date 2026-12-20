import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Modal, Spinner } from '../ui.jsx'
import { fmtDate, money, q, supabase } from '../lib.js'

export default function Coupons() {
  const { notify } = useApp()
  const [rows, setRows] = useState(null)
  const [form, setForm] = useState(null)
  const load = useCallback(async () => setRows(await q(supabase.from('coupons').select('*').order('created_at', { ascending: false }))), [])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  const save = async (e) => {
    e.preventDefault()
    const f = form
    try {
      await q(supabase.from('coupons').insert({
        code: f.code.trim().toUpperCase(), description: f.description || null, discount_type: f.discount_type, discount_value: Number(f.discount_value),
        max_discount: f.max_discount ? Number(f.max_discount) : null, min_order_amount: Number(f.min_order_amount || 0),
        valid_until: f.valid_until ? new Date(f.valid_until).toISOString() : null, usage_limit: f.usage_limit ? Number(f.usage_limit) : null,
        per_customer_limit: Number(f.per_customer_limit || 1), first_order_only: f.first_order_only,
      }))
      setForm(null); load(); notify('Coupon created')
    } catch (err) { notify(/duplicate/.test(err.message) ? 'This code already exists' : err.message, 'error') }
  }
  const toggle = async (c) => { await supabase.from('coupons').update({ is_active: !c.is_active }).eq('id', c.id); load() }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  return (
    <>
      <div className="row between wrap"><h1>Coupons</h1>
        <button className="btn" onClick={() => setForm({ code: '', discount_type: 'percent', discount_value: '', max_discount: '', min_order_amount: '', valid_until: '', usage_limit: '', per_customer_limit: 1, first_order_only: false, description: '' })}>+ New coupon</button>
      </div>
      {!rows ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Code</th><th>Discount</th><th>Min order</th><th>Used</th><th>Valid until</th><th>Active</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.code}</strong>{c.first_order_only && <div className="tiny muted">First order only</div>}</td>
                  <td>{c.discount_type === 'percent' ? `${Number(c.discount_value)}%` : money(c.discount_value)}{c.max_discount ? ` (max ${money(c.max_discount)})` : ''}</td>
                  <td>{money(c.min_order_amount)}</td><td>{c.times_used}{c.usage_limit ? ` / ${c.usage_limit}` : ''}</td>
                  <td className="small">{c.valid_until ? fmtDate(c.valid_until) : 'No end'}</td>
                  <td><label className="check"><input type="checkbox" checked={c.is_active} onChange={() => toggle(c)} aria-label={`${c.code} active`} /></label></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {form && (
        <Modal title="New coupon" onClose={() => setForm(null)}>
          <form className="col" onSubmit={save}>
            <label className="f">Code<input className="input" required pattern="[A-Za-z0-9_-]{3,30}" value={form.code} onChange={set('code')} /></label>
            <div className="grid3">
              <label className="f">Type<select className="input" value={form.discount_type} onChange={set('discount_type')}><option value="percent">Percent %</option><option value="flat">Flat ₹</option></select></label>
              <label className="f">Value<input className="input" type="number" step="0.01" min="0.01" required value={form.discount_value} onChange={set('discount_value')} /></label>
              <label className="f">Max discount ₹<input className="input" type="number" min="1" value={form.max_discount} onChange={set('max_discount')} /></label>
              <label className="f">Min order ₹<input className="input" type="number" min="0" value={form.min_order_amount} onChange={set('min_order_amount')} /></label>
              <label className="f">Total uses<input className="input" type="number" min="1" value={form.usage_limit} onChange={set('usage_limit')} placeholder="unlimited" /></label>
              <label className="f">Uses per customer<input className="input" type="number" min="1" value={form.per_customer_limit} onChange={set('per_customer_limit')} /></label>
            </div>
            <label className="f">Valid until<input className="input" type="datetime-local" value={form.valid_until} onChange={set('valid_until')} /></label>
            <label className="f">Description<input className="input" value={form.description} onChange={set('description')} /></label>
            <label className="check"><input type="checkbox" checked={form.first_order_only} onChange={set('first_order_only')} />First order only</label>
            <button className="btn block">Create coupon</button>
          </form>
        </Modal>
      )}
    </>
  )
}
