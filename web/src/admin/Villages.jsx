import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Modal, Spinner } from '../ui.jsx'
import { money, q, rpc, supabase } from '../lib.js'

function VillageForm({ v, onClose, onSaved }) {
  const { notify } = useApp()
  const cur = v?.delivery_charges?.find((d) => !d.effective_to)
  const [f, setF] = useState({ name_en: v?.name_en || '', name_mr: v?.name_mr || '', name_hi: v?.name_hi || '', pincode: v?.pincode || '',
    est_delivery_minutes: v?.est_delivery_minutes || 60, is_active: v?.is_active ?? true, sort_order: v?.sort_order || 0,
    charge: cur?.charge ?? '', free: cur?.free_delivery_above ?? '' })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async (e) => {
    e.preventDefault()
    try {
      const row = { name_en: f.name_en.trim(), name_mr: f.name_mr || null, name_hi: f.name_hi || null, pincode: f.pincode || null,
        est_delivery_minutes: Number(f.est_delivery_minutes), is_active: f.is_active, sort_order: Number(f.sort_order) }
      const saved = v?.id ? await q(supabase.from('villages').update(row).eq('id', v.id).select().single()) : await q(supabase.from('villages').insert(row).select().single())
      const freeVal = f.free === '' ? null : Number(f.free)
      if (f.charge !== '' && (Number(f.charge) !== Number(cur?.charge) || freeVal !== (cur?.free_delivery_above != null ? Number(cur.free_delivery_above) : null))) {
        await rpc('set_delivery_charge', { p_village_id: saved.id, p_charge: Number(f.charge), p_free_above: freeVal })
      }
      onSaved()
    } catch (err) { notify(/duplicate/.test(err.message) ? 'A village with this name already exists' : err.message, 'error') }
  }
  return (
    <Modal title={v?.id ? 'Edit village' : 'Add village'} onClose={onClose}>
      <form className="col" onSubmit={save}>
        <label className="f">Village name (English)<input className="input" required value={f.name_en} onChange={set('name_en')} /></label>
        <div className="grid2">
          <label className="f">नाव (मराठी)<input className="input" value={f.name_mr} onChange={set('name_mr')} /></label>
          <label className="f">नाम (हिंदी)<input className="input" value={f.name_hi} onChange={set('name_hi')} /></label>
        </div>
        <div className="grid3">
          <label className="f">Delivery charge ₹<input className="input" type="number" min="0" step="1" required value={f.charge} onChange={set('charge')} /></label>
          <label className="f">Free delivery above ₹<input className="input" type="number" min="1" value={f.free} onChange={set('free')} placeholder="optional" /></label>
          <label className="f">Delivery time (min)<input className="input" type="number" min="5" max="2880" value={f.est_delivery_minutes} onChange={set('est_delivery_minutes')} /></label>
          <label className="f">PIN code<input className="input" value={f.pincode} onChange={set('pincode')} pattern="[1-9][0-9]{5}" /></label>
          <label className="f">Display order<input className="input" type="number" value={f.sort_order} onChange={set('sort_order')} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={set('is_active')} />Accepting orders for this village</label>
        <button className="btn block">Save</button>
      </form>
    </Modal>
  )
}

export default function Villages() {
  const { notify, reloadVillages } = useApp()
  const [rows, setRows] = useState(null)
  const [edit, setEdit] = useState(null)
  const load = useCallback(async () => {
    setRows(await q(supabase.from('villages').select('*, delivery_charges(*)').is('deleted_at', null).order('sort_order')))
    reloadVillages()
  }, [reloadVillages])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  const toggle = async (v) => { await supabase.from('villages').update({ is_active: !v.is_active }).eq('id', v.id); load() }
  const remove = async (v) => {
    if (!window.confirm(`Remove ${v.name_en}? Customers will no longer see it. Old orders are kept.`)) return
    await supabase.from('villages').update({ deleted_at: new Date().toISOString(), is_active: false }).eq('id', v.id); load()
  }

  return (
    <>
      <div className="row between wrap"><h1>Villages & delivery charges</h1><button className="btn" onClick={() => setEdit({})}>+ Add village</button></div>
      {!rows ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Village</th><th>Delivery charge</th><th>Free above</th><th>Delivery time</th><th>Active</th><th /></tr></thead>
            <tbody>
              {rows.map((v) => {
                const c = v.delivery_charges.find((d) => !d.effective_to)
                return (
                  <tr key={v.id}>
                    <td><strong>{v.name_en}</strong>{v.name_mr && <span className="muted"> · {v.name_mr}</span>}</td>
                    <td><strong>{c ? money(c.charge) : 'Not set'}</strong></td><td>{c?.free_delivery_above ? money(c.free_delivery_above) : '—'}</td>
                    <td>{v.est_delivery_minutes} min</td>
                    <td><label className="check"><input type="checkbox" checked={v.is_active} onChange={() => toggle(v)} aria-label={`${v.name_en} active`} /></label></td>
                    <td className="row"><button className="btn sm ghost" onClick={() => setEdit(v)}>Edit</button><button className="link" style={{ color: 'var(--red)' }} onClick={() => remove(v)}>Remove</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit && <VillageForm v={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); notify('Saved') }} />}
    </>
  )
}
