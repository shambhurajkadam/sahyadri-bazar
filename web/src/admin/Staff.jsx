import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Spinner } from '../ui.jsx'
import { q, rpc, supabase } from '../lib.js'

const ROLES = { customer: 'Customer', staff: 'Shop staff', manager: 'Manager', delivery: 'Delivery boy', owner: 'Owner' }

export default function Staff() {
  const { notify, profile } = useApp()
  const [team, setTeam] = useState(null)
  const [term, setTerm] = useState('')
  const [found, setFound] = useState([])
  const isOwner = profile.role === 'owner'

  const load = useCallback(async () => {
    setTeam(await q(supabase.from('profiles').select('id,full_name,phone,email,role,is_active, delivery_boys!delivery_boys_id_fkey(vehicle_number)').neq('role', 'customer').order('role')))
  }, [])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  const search = async (e) => {
    e.preventDefault()
    const t = term.trim().replace(/[%,()]/g, '')
    if (!t) return
    const digits = t.replace(/\D/g, '')
    const or = digits.length >= 6 ? `phone.ilike.%${digits.slice(-10)}%,email.ilike.%${t}%` : `email.ilike.%${t}%,full_name.ilike.%${t}%`
    setFound(await q(supabase.from('profiles').select('id,full_name,phone,email,role,is_active').or(or).limit(10)))
  }
  const setRole = async (p, role) => {
    let vehicle = null
    if (role === 'delivery') vehicle = window.prompt('Vehicle number (optional)') || null
    try { await rpc('set_user_role', { p_user_id: p.id, p_role: role, p_designation: null, p_vehicle: vehicle }); notify(`${p.full_name || p.phone || p.email} is now ${ROLES[role]}`); load(); setFound([]) }
    catch (e) { notify(e.message, 'error') }
  }
  const toggleActive = async (p) => {
    try { await q(supabase.from('profiles').update({ is_active: !p.is_active }).eq('id', p.id)); load() } catch (e) { notify(e.message, 'error') }
  }

  const RoleSelect = ({ p }) => (
    <select className="input" style={{ maxWidth: 170 }} value={p.role} disabled={!isOwner || p.id === profile.id} onChange={(e) => setRole(p, e.target.value)} aria-label="Role">
      {Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  )

  return (
    <>
      <h1>Staff & roles</h1>
      <div className="card small">
        <strong>How to add staff or a delivery boy:</strong> ask them to open the app and create an account (email or mobile). Then search for them here and choose their role. They will see the dashboard or the delivery app the next time they open the app.
        {!isOwner && <div style={{ color: 'var(--red)' }}>Only the owner can change roles.</div>}
      </div>
      <form className="row wrap" onSubmit={search}>
        <input className="input" style={{ maxWidth: 320 }} placeholder="Search by mobile, email or name" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Search people" />
        <button className="btn">Search</button>
      </form>
      {found.length > 0 && (
        <div className="tablebox"><table className="t"><tbody>
          {found.map((p) => <tr key={p.id}><td><strong>{p.full_name || '—'}</strong></td><td>{p.phone || p.email}</td><td><RoleSelect p={p} /></td></tr>)}
        </tbody></table></div>
      )}
      <h2>Team</h2>
      {!team ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Name</th><th>Contact</th><th>Role</th><th>Vehicle</th><th>Active</th></tr></thead>
            <tbody>
              {team.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.full_name || '—'}</strong>{p.id === profile.id && <span className="muted"> (you)</span>}</td><td>{p.phone || p.email}</td>
                  <td><RoleSelect p={p} /></td><td>{p.delivery_boys?.vehicle_number || '—'}</td>
                  <td><label className="check"><input type="checkbox" checked={p.is_active} disabled={!isOwner || p.id === profile.id} onChange={() => toggleActive(p)} aria-label="Active" /></label></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
