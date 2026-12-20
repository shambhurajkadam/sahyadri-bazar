import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Modal, Spinner } from '../ui.jsx'
import { fmtDate, money, q, rpc, supabase } from '../lib.js'

function Adjust({ row, onClose, onDone }) {
  const { notify, profile } = useApp()
  const [type, setType] = useState('purchase')
  const [qty, setQty] = useState('')
  const [cost, setCost] = useState(row.purchase_price || '')
  const [reason, setReason] = useState('')
  const [threshold, setThreshold] = useState(row.low_stock_threshold)
  const [moves, setMoves] = useState([])
  const isAdmin = ['owner', 'manager'].includes(profile.role)
  useEffect(() => {
    supabase.from('inventory_movements').select('*').eq('variant_id', row.variant_id).order('created_at', { ascending: false }).limit(20).then(({ data }) => setMoves(data || []))
  }, [row.variant_id])

  const save = async (e) => {
    e.preventDefault()
    try {
      const n = Number(qty)
      if (n) {
        const signed = ['damage'].includes(type) || (type === 'adjustment' && n < 0) ? -Math.abs(n) : type === 'adjustment' ? n : Math.abs(n)
        await rpc('adjust_stock', { p_variant_id: row.variant_id, p_quantity: signed, p_type: type, p_reason: reason || null, p_unit_cost: type === 'purchase' && cost ? Number(cost) : null })
      }
      if (isAdmin && Number(threshold) !== row.low_stock_threshold) await q(supabase.from('inventory').update({ low_stock_threshold: Number(threshold) }).eq('variant_id', row.variant_id))
      onDone()
    } catch (err) { notify(err.message, 'error') }
  }

  return (
    <Modal title={`${row.product_name} — ${row.variant_label}`} onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>On hand {row.on_hand} · reserved for unpaid orders {row.reserved} · available {row.available}</p>
      <form className="col" onSubmit={save}>
        <div className="grid2">
          <label className="f">Type<select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="purchase">Purchase (stock received)</option><option value="adjustment">Correction (+ or −)</option>
            <option value="damage">Damaged / expired</option><option value="return">Customer return</option>
          </select></label>
          <label className="f">Quantity<input className="input" type="number" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={type === 'adjustment' ? 'e.g. -2 or 5' : 'e.g. 10'} /></label>
        </div>
        {type === 'purchase' && isAdmin && <label className="f">Purchase price per unit ₹<input className="input" type="number" step="0.01" min="0" value={cost} onChange={(e) => setCost(e.target.value)} /></label>}
        <label className="f">Note<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Supplier, bill no., reason…" /></label>
        {isAdmin && <label className="f">Low-stock alert at<input className="input" type="number" min="0" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></label>}
        <button className="btn block">Save</button>
      </form>
      <h3 style={{ marginTop: 16 }}>History</h3>
      {moves.map((m) => (
        <div key={m.id} className="row between small" style={{ borderTop: '1px solid #F1EBDA', padding: '6px 0' }}>
          <span>{fmtDate(m.created_at)} · {m.movement_type}{m.reason ? ` · ${m.reason}` : ''}</span>
          <span><strong style={{ color: m.quantity > 0 ? 'var(--green-3)' : 'var(--red)' }}>{m.quantity > 0 ? '+' : ''}{m.quantity}</strong> → {m.balance_after}</span>
        </div>
      ))}
      {!moves.length && <p className="small muted">No changes yet.</p>}
    </Modal>
  )
}

export default function Inventory() {
  const { notify, profile } = useApp()
  const [rows, setRows] = useState(null)
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState(null)
  const isAdmin = ['owner', 'manager'].includes(profile.role)
  const load = useCallback(async () => setRows(await rpc('inventory_report')), [])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  const list = (rows || []).filter((r) => (filter === 'all' || r.status === filter || (filter === 'low_stock' && r.status === 'out_of_stock'))
    && (!search || r.product_name.toLowerCase().includes(search.toLowerCase())))
  const value = (rows || []).reduce((a, r) => ({ cost: a.cost + Number(r.stock_value_cost), sale: a.sale + Number(r.stock_value_sale) }), { cost: 0, sale: 0 })

  return (
    <>
      <div className="row between wrap"><h1>Inventory</h1>
        {isAdmin && rows && <span className="small muted">Stock value: {money(value.cost)} at cost · {money(value.sale)} at selling price</span>}
      </div>
      <div className="row wrap">
        <div className="tabs">{[['all', 'All'], ['low_stock', 'Low & out of stock'], ['out_of_stock', 'Out of stock']].map(([k, l]) => <button key={k} className={`tab ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}</div>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search stock" />
      </div>
      {!rows ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Product</th><th>Pack</th><th>On hand</th><th>Reserved</th><th>Available</th>{isAdmin && <th>Cost</th>}<th>Price</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.variant_id}>
                  <td><strong>{r.product_name}</strong><div className="tiny muted">{r.category}</div></td><td>{r.variant_label}</td>
                  <td>{r.on_hand}</td><td>{r.reserved}</td><td><strong>{r.available}</strong></td>
                  {isAdmin && <td>{r.purchase_price != null ? money(r.purchase_price) : '—'}</td>}<td>{money(r.selling_price)}</td>
                  <td><span className={`pill ${r.status === 'ok' ? 'tone-green' : r.status === 'low_stock' ? 'tone-gold' : 'tone-red'}`}>{r.status.replace(/_/g, ' ')}</span></td>
                  <td><button className="btn sm ghost" onClick={() => setEdit(r)}>Update stock</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <Adjust row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); notify('Stock updated') }} />}
    </>
  )
}
