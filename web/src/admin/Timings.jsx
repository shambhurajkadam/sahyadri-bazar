import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Spinner } from '../ui.jsx'
import { q, supabase } from '../lib.js'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const toLocal = (ts) => (ts ? new Date(new Date(ts).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '')

export default function Timings() {
  const { notify, reloadShop } = useApp()
  const [s, setS] = useState(null)
  const [days, setDays] = useState([])
  const [hols, setHols] = useState([])
  const [h, setH] = useState({ holiday_date: '', name: '', is_closed: true, opens_at: '', closes_at: '' })

  const load = useCallback(async () => {
    setS(await q(supabase.from('shop_settings').select('*').eq('id', 1).single()))
    setDays(await q(supabase.from('shop_timings').select('*').order('day_of_week')))
    setHols(await q(supabase.from('holidays').select('*').gte('holiday_date', new Date().toISOString().slice(0, 10)).order('holiday_date')))
  }, [])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  if (!s) return <Spinner />
  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const setDay = (i, k, v) => setDays(days.map((d, n) => (n === i ? { ...d, [k]: v } : d)))

  const saveSettings = async () => {
    try {
      await q(supabase.from('shop_settings').update({
        min_order_amount: Number(s.min_order_amount), payment_window_minutes: Number(s.payment_window_minutes),
        allow_scheduled_orders: s.allow_scheduled_orders, max_schedule_days_ahead: Number(s.max_schedule_days_ahead),
        is_temporarily_closed: s.is_temporarily_closed, temporary_closure_until: s.is_temporarily_closed && s.temporary_closure_until ? new Date(s.temporary_closure_until).toISOString() : null,
        is_emergency_closed: s.is_emergency_closed, closure_message: s.closure_message || null,
        sms_otp_enabled: s.sms_otp_enabled, support_phone: s.support_phone || null, support_whatsapp: s.support_whatsapp || null, gstin: s.gstin || null,
      }).eq('id', 1))
      for (const d of days) {
        await q(supabase.from('shop_timings').update({ is_open: d.is_open, opens_at: d.opens_at, closes_at: d.closes_at,
          break_start: d.break_start || null, break_end: d.break_end || null }).eq('day_of_week', d.day_of_week))
      }
      reloadShop(); notify('Saved'); load()
    } catch (e) { notify(/closes_at|break/.test(e.message) ? 'Check the times: closing must be after opening, and the break inside opening hours' : e.message, 'error') }
  }
  const addHoliday = async (e) => {
    e.preventDefault()
    try {
      await q(supabase.from('holidays').insert({ holiday_date: h.holiday_date, name: h.name, is_closed: h.is_closed,
        opens_at: h.is_closed ? null : h.opens_at, closes_at: h.is_closed ? null : h.closes_at }))
      setH({ holiday_date: '', name: '', is_closed: true, opens_at: '', closes_at: '' }); load(); reloadShop()
    } catch (err) { notify(/duplicate/.test(err.message) ? 'That date is already added' : err.message, 'error') }
  }
  const delHoliday = async (id) => { await supabase.from('holidays').delete().eq('id', id); load(); reloadShop() }

  return (
    <>
      <h1>Shop timings & settings</h1>
      <section className="card col">
        <h2>Closures</h2>
        <label className="check"><input type="checkbox" checked={s.is_emergency_closed} onChange={set('is_emergency_closed')} />Emergency closure (shop closed until you switch this off)</label>
        <label className="check"><input type="checkbox" checked={s.is_temporarily_closed} onChange={set('is_temporarily_closed')} />Temporary closure</label>
        {s.is_temporarily_closed && <label className="f">Closed until (leave empty for "until I reopen")<input className="input" type="datetime-local" value={toLocal(s.temporary_closure_until)} onChange={set('temporary_closure_until')} style={{ maxWidth: 280 }} /></label>}
        <label className="f">Extra message to customers while closed (optional)<input className="input" value={s.closure_message || ''} onChange={set('closure_message')} /></label>
        <p className="small muted" style={{ margin: 0 }}>Customers see: “{s.closed_message_en}”</p>
      </section>

      <section className="card col">
        <h2>Weekly timings</h2>
        <div className="tablebox" style={{ border: 0 }}>
          <table className="t">
            <thead><tr><th>Day</th><th>Open</th><th>Opens</th><th>Closes</th><th>Break from</th><th>Break to</th></tr></thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={d.day_of_week}>
                  <td><strong>{DAYS[d.day_of_week]}</strong></td>
                  <td><label className="check"><input type="checkbox" checked={d.is_open} onChange={(e) => setDay(i, 'is_open', e.target.checked)} aria-label={`${DAYS[d.day_of_week]} open`} />{d.is_open ? 'Open' : 'Weekly holiday'}</label></td>
                  <td><input className="input" type="time" value={d.opens_at?.slice(0, 5)} onChange={(e) => setDay(i, 'opens_at', e.target.value)} disabled={!d.is_open} aria-label="Opens" /></td>
                  <td><input className="input" type="time" value={d.closes_at?.slice(0, 5)} onChange={(e) => setDay(i, 'closes_at', e.target.value)} disabled={!d.is_open} aria-label="Closes" /></td>
                  <td><input className="input" type="time" value={d.break_start?.slice(0, 5) || ''} onChange={(e) => setDay(i, 'break_start', e.target.value)} disabled={!d.is_open} aria-label="Break from" /></td>
                  <td><input className="input" type="time" value={d.break_end?.slice(0, 5) || ''} onChange={(e) => setDay(i, 'break_end', e.target.value)} disabled={!d.is_open} aria-label="Break to" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card col">
        <h2>Ordering rules</h2>
        <div className="grid3">
          <label className="f">Minimum order ₹<input className="input" type="number" min="0" value={s.min_order_amount} onChange={set('min_order_amount')} /></label>
          <label className="f">Payment time limit (min)<input className="input" type="number" min="5" max="60" value={s.payment_window_minutes} onChange={set('payment_window_minutes')} /></label>
          <label className="f">Schedule up to (days ahead)<input className="input" type="number" min="0" max="14" value={s.max_schedule_days_ahead} onChange={set('max_schedule_days_ahead')} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={s.allow_scheduled_orders} onChange={set('allow_scheduled_orders')} />Allow customers to schedule orders while the shop is closed</label>
        <label className="check"><input type="checkbox" checked={s.sms_otp_enabled} onChange={set('sms_otp_enabled')} />Show "Login with SMS OTP" (switch on only after the SMS service is set up)</label>
        <div className="grid3">
          <label className="f">Support phone<input className="input" value={s.support_phone || ''} onChange={set('support_phone')} placeholder="+91…" /></label>
          <label className="f">Support WhatsApp<input className="input" value={s.support_whatsapp || ''} onChange={set('support_whatsapp')} placeholder="+91…" /></label>
          <label className="f">GSTIN (on invoices)<input className="input" value={s.gstin || ''} onChange={set('gstin')} /></label>
        </div>
      </section>
      <button className="btn" onClick={saveSettings} style={{ alignSelf: 'flex-start' }}>Save timings & settings</button>

      <section className="card col">
        <h2>Special holidays</h2>
        <form className="row wrap" onSubmit={addHoliday}>
          <input className="input" type="date" required value={h.holiday_date} onChange={(e) => setH({ ...h, holiday_date: e.target.value })} style={{ maxWidth: 180 }} aria-label="Date" />
          <input className="input" required placeholder="Name (e.g. Diwali)" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} style={{ maxWidth: 220 }} aria-label="Holiday name" />
          <label className="check"><input type="checkbox" checked={h.is_closed} onChange={(e) => setH({ ...h, is_closed: e.target.checked })} />Closed all day</label>
          {!h.is_closed && <><input className="input" type="time" required value={h.opens_at} onChange={(e) => setH({ ...h, opens_at: e.target.value })} style={{ maxWidth: 140 }} aria-label="Opens" />
            <input className="input" type="time" required value={h.closes_at} onChange={(e) => setH({ ...h, closes_at: e.target.value })} style={{ maxWidth: 140 }} aria-label="Closes" /></>}
          <button className="btn">Add</button>
        </form>
        {hols.map((x) => (
          <div key={x.id} className="row between" style={{ borderTop: '1px solid #F1EBDA', paddingTop: 8 }}>
            <span><strong>{new Date(x.holiday_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</strong> · {x.name} · {x.is_closed ? 'Closed' : `${x.opens_at?.slice(0, 5)}–${x.closes_at?.slice(0, 5)}`}</span>
            <button className="link" style={{ color: 'var(--red)' }} onClick={() => delHoliday(x.id)}>Remove</button>
          </div>
        ))}
        {!hols.length && <span className="small muted">No upcoming holidays.</span>}
      </section>
    </>
  )
}
