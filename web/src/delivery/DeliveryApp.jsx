import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Icon, Spinner, StatusPill } from '../ui.jsx'
import { fmtDate, money, q, rpc, supabase } from '../lib.js'

const mapsUrl = (a) => a.latitude && a.longitude
  ? `https://www.google.com/maps/dir/?api=1&destination=${a.latitude},${a.longitude}`
  : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([a.line1, a.landmark, a.village, 'Maharashtra'].filter(Boolean).join(', '))}`

export default function DeliveryApp() {
  const { profile, user, notify } = useApp()
  const [tab, setTab] = useState('active')
  const [rows, setRows] = useState(null)
  const [me, setMe] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = useCallback(async () => {
    const data = await q(supabase.from('delivery_assignments')
      .select('id,is_active,assigned_at,picked_up_at,delivered_at, orders(id,order_number,status,total_amount,delivery_address,customer_notes,order_items(quantity,product_name,variant_label))')
      .eq('delivery_boy_id', user.id).order('assigned_at', { ascending: false }).limit(100))
    setRows(data.filter((r) => r.orders))
    setMe(await q(supabase.from('delivery_boys').select('*').eq('id', user.id).maybeSingle()))
  }, [user.id])

  useEffect(() => {
    load().catch((e) => notify(e.message, 'error'))
    const ch = supabase.channel('my-deliveries')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_assignments', filter: `delivery_boy_id=eq.${user.id}` }, () => { load(); notify('Deliveries updated') })
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [load, notify, user.id])

  const move = async (orderId, status) => {
    setBusy(orderId)
    try { await rpc('update_order_status', { p_order_id: orderId, p_status: status }); await load(); notify(status === 'delivered' ? 'Marked delivered ✓' : 'Picked up — on the way') }
    catch (e) { notify(e.message, 'error') } finally { setBusy(null) }
  }
  const toggleDuty = async () => { await supabase.from('delivery_boys').update({ is_available: !me.is_available }).eq('id', user.id); load() }

  const active = (rows || []).filter((r) => r.is_active && ['placed', 'accepted', 'preparing', 'packed', 'out_for_delivery'].includes(r.orders.status))
  const history = (rows || []).filter((r) => r.orders.status === 'delivered')
  const today = history.filter((r) => new Date(r.delivered_at || 0).toDateString() === new Date().toDateString()).length
  const list = tab === 'active' ? active : history

  return (
    <div style={{ maxWidth: 640, margin: '0 auto', minHeight: '100vh' }}>
      <header className="top" style={{ paddingBottom: 18 }}>
        <div className="row between">
          <span className="col" style={{ gap: 0 }}><span className="sub">SAHYADRI BAZAR · Delivery</span><span className="serif" style={{ color: '#fff', fontSize: 22, fontWeight: 700 }}>Namaste, {profile.full_name || 'friend'}</span></span>
          {me && <button className="openchip" style={{ border: 0, cursor: 'pointer', minHeight: 32, background: me.is_available ? 'var(--green-3)' : '#6B6B6B', color: '#fff' }} onClick={toggleDuty}>● {me.is_available ? 'On duty' : 'Off duty'}</button>}
        </div>
        <div className="grid3" style={{ marginTop: 12 }}>
          {[[active.length, 'To deliver'], [today, 'Delivered today'], [history.length, 'All delivered']].map(([v, l]) => (
            <span key={l} style={{ background: 'var(--green-2)', borderRadius: 12, padding: 8, textAlign: 'center' }}>
              <span style={{ display: 'block', fontSize: 20, fontWeight: 700, color: 'var(--gold-2)' }}>{v}</span><span className="tiny" style={{ color: '#CFE0D8' }}>{l}</span>
            </span>
          ))}
        </div>
      </header>
      <div className="col" style={{ padding: 16, gap: 12 }}>
        <div className="row between">
          <div className="tabs"><button className={`tab ${tab === 'active' ? 'on' : ''}`} onClick={() => setTab('active')}>Assigned</button><button className={`tab ${tab === 'history' ? 'on' : ''}`} onClick={() => setTab('history')}>History</button></div>
          <button className="link" onClick={async () => { await supabase.auth.signOut(); window.location.hash = '#/login' }}>Log out</button>
        </div>
        {!rows ? <Spinner /> : !list.length ? <div className="empty">{tab === 'active' ? 'No deliveries assigned right now.' : 'No deliveries yet.'}</div> : list.map((r) => {
          const o = r.orders, a = o.delivery_address
          return (
            <div key={r.id} className="card col" style={{ gap: 8 }}>
              <div className="row between"><strong className="serif" style={{ fontSize: 18 }}>{a.village} · {a.recipient_name}</strong><StatusPill status={o.status} /></div>
              <span className="small muted">{o.order_number} · {o.order_items.reduce((s, i) => s + i.quantity, 0)} items · {money(o.total_amount)} <strong style={{ color: 'var(--green-3)' }}>paid online</strong></span>
              <span>{a.line1}{a.landmark ? `, ${a.landmark}` : ''}</span>
              {(a.instructions || o.customer_notes) && <span className="small" style={{ background: 'var(--gold-soft)', borderRadius: 8, padding: '6px 10px' }}>Note: {[a.instructions, o.customer_notes].filter(Boolean).join(' · ')}</span>}
              <details><summary className="small" style={{ cursor: 'pointer' }}>Items</summary>{o.order_items.map((i, n) => <div key={n} className="small">{i.quantity} × {i.product_name} {i.variant_label}</div>)}</details>
              {tab === 'active' && (
                <>
                  <div className="grid2">
                    <a className="btn ghost" href={`tel:${a.phone}`}><Icon name="phone" size={18} />Call</a>
                    <a className="btn ghost" href={mapsUrl(a)} target="_blank" rel="noreferrer"><Icon name="nav" size={18} />Navigate</a>
                  </div>
                  {o.status === 'packed' && <button className="btn block" style={{ minHeight: 52 }} disabled={busy === o.id} onClick={() => move(o.id, 'out_for_delivery')}>Mark picked up</button>}
                  {o.status === 'out_for_delivery' && <button className="btn block" style={{ minHeight: 52 }} disabled={busy === o.id} onClick={() => move(o.id, 'delivered')}>Mark delivered</button>}
                  {['placed', 'accepted', 'preparing'].includes(o.status) && <span className="small muted center">Shop is preparing this order — you can pick it up once it's packed.</span>}
                </>
              )}
              {tab === 'history' && <span className="tiny muted">Delivered {fmtDate(r.delivered_at)}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
