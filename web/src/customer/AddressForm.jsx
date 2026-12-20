import { useState } from 'react'
import { useApp } from '../store.jsx'
import { Modal } from '../ui.jsx'
import { q, supabase, toE164 } from '../lib.js'
import { nameIn } from '../i18n.js'

export default function AddressForm({ onClose, onSaved, initial }) {
  const { user, profile, villages, villageId, lang, notify } = useApp()
  const [f, setF] = useState(initial || {
    label: 'Home', recipient_name: profile?.full_name || '', phone: profile?.phone || '',
    village_id: villageId || villages[0]?.id || '', line1: '', landmark: '', delivery_instructions: '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const row = { ...f, phone: toE164(f.phone), customer_id: user.id }
      const saved = initial?.id
        ? await q(supabase.from('addresses').update(row).eq('id', initial.id).select().single())
        : await q(supabase.from('addresses').insert(row).select().single())
      onSaved(saved)
    } catch (err) {
      notify(/phone/.test(err.message) ? 'Please enter a valid 10-digit mobile number' : err.message, 'error')
    } finally { setBusy(false) }
  }

  return (
    <Modal title="Delivery address" onClose={onClose}>
      <form className="col" onSubmit={save}>
        <div className="grid2">
          <label className="f">Name<input className="input" required value={f.recipient_name} onChange={set('recipient_name')} autoComplete="name" /></label>
          <label className="f">Mobile<input className="input" required value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="98XXXXXXXX" /></label>
        </div>
        <label className="f">Village
          <select className="input" required value={f.village_id} onChange={set('village_id')}>
            {villages.map((v) => <option key={v.id} value={v.id}>{nameIn(v, lang)}</option>)}
          </select>
        </label>
        <label className="f">House / street / area<input className="input" required minLength={3} value={f.line1} onChange={set('line1')} autoComplete="street-address" /></label>
        <label className="f">Landmark<input className="input" value={f.landmark || ''} onChange={set('landmark')} placeholder="Near temple, school…" /></label>
        <label className="f">Delivery instructions<input className="input" value={f.delivery_instructions || ''} onChange={set('delivery_instructions')} placeholder="Call before arriving" /></label>
        <div className="row">
          {['Home', 'Work', 'Other'].map((l) => (
            <button type="button" key={l} className={`tab ${f.label === l ? 'on' : ''}`} onClick={() => setF({ ...f, label: l })}>{l}</button>
          ))}
        </div>
        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : 'Save address'}</button>
      </form>
    </Modal>
  )
}
