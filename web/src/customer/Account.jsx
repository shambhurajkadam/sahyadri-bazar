import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Icon } from '../ui.jsx'
import { q, supabase, toE164 } from '../lib.js'
import { nameIn } from '../i18n.js'
import AddressForm from './AddressForm.jsx'

export default function Account() {
  const { user, profile, reloadProfile, t, lang, setLang, notify } = useApp()
  const nav = useNavigate()
  const [name, setName] = useState(profile?.full_name || '')
  const [cust, setCust] = useState(null)
  const [addresses, setAddresses] = useState([])
  const [edit, setEdit] = useState(null)

  const loadAddr = () => q(supabase.from('addresses').select('*, villages(name_en,name_mr,name_hi)').eq('is_deleted', false).order('created_at')).then(setAddresses)
  useEffect(() => {
    supabase.from('customers').select('*').eq('id', user.id).maybeSingle().then(({ data }) => setCust(data))
    loadAddr().catch(() => {})
  }, [user.id])

  const save = async () => {
    try {
      await q(supabase.from('profiles').update({ full_name: name }).eq('id', user.id))
      if (cust) await q(supabase.from('customers').update({
        whatsapp_number: cust.whatsapp_number ? toE164(cust.whatsapp_number) : null, whatsapp_opt_in: cust.whatsapp_opt_in,
      }).eq('id', user.id))
      await reloadProfile(); notify('Saved')
    } catch (e) { notify(e.message, 'error') }
  }
  const removeAddr = async (id) => { await supabase.from('addresses').update({ is_deleted: true }).eq('id', id); loadAddr() }
  const logout = async () => { await supabase.auth.signOut(); nav('/shop') }

  return (
    <div className="col" style={{ padding: 16, marginTop: 8, gap: 12 }}>
      <h1>{t.account}</h1>
      <section className="card col">
        <span className="small muted">{profile?.phone || user.email}</span>
        <label className="f">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        {cust && (
          <>
            <label className="f">WhatsApp number for order updates & invoices
              <input className="input" value={cust.whatsapp_number || ''} onChange={(e) => setCust({ ...cust, whatsapp_number: e.target.value })} inputMode="tel" placeholder="98XXXXXXXX" />
            </label>
            <label className="check"><input type="checkbox" checked={cust.whatsapp_opt_in} onChange={(e) => setCust({ ...cust, whatsapp_opt_in: e.target.checked })} />Send me WhatsApp updates</label>
          </>
        )}
        <label className="f">Language
          <select className="input" value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="mr">मराठी</option><option value="hi">हिंदी</option><option value="en">English</option>
          </select>
        </label>
        <button className="btn" onClick={save}>Save</button>
      </section>

      <section className="card col">
        <div className="row between"><h3>Saved addresses</h3><button className="link" onClick={() => setEdit({})}>+ Add</button></div>
        {addresses.map((a) => (
          <div key={a.id} className="row between" style={{ borderTop: '1px solid #F1EBDA', paddingTop: 8 }}>
            <span className="col grow" style={{ gap: 0 }}><strong>{a.label} · {nameIn(a.villages, lang)}</strong><span className="small muted">{a.line1}</span></span>
            <button className="link" onClick={() => setEdit(a)}>Edit</button>
            <button className="link" style={{ color: 'var(--red)' }} onClick={() => removeAddr(a.id)}>Remove</button>
          </div>
        ))}
        {!addresses.length && <span className="small muted">No addresses yet.</span>}
      </section>

      <div className="grid2">
        <Link className="btn ghost" to="/orders"><Icon name="box" size={18} />{t.orders}</Link>
        <Link className="btn ghost" to="/support"><Icon name="chat" size={18} />{t.support}</Link>
      </div>
      <button className="btn danger" onClick={logout}><Icon name="logout" size={18} />{t.logout}</button>
      {edit && <AddressForm initial={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); loadAddr() }} />}
    </div>
  )
}
