import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { fmtDate, q, supabase } from '../lib.js'

export function Thread({ customerId, asStaff }) {
  const { user, notify } = useApp()
  const [msgs, setMsgs] = useState([])
  const [text, setText] = useState('')
  const [params] = useSearchParams()
  const end = useRef()

  const load = useCallback(async () => {
    const m = await q(supabase.from('support_messages').select('*').eq('customer_id', customerId).order('created_at'))
    setMsgs(m)
    const unread = m.filter((x) => !x.read_at && x.is_from_staff !== asStaff).map((x) => x.id)
    if (unread.length) await supabase.from('support_messages').update({ read_at: new Date().toISOString() }).in('id', unread)
  }, [customerId, asStaff])

  useEffect(() => {
    load().catch(() => {})
    const ch = supabase.channel(`support-${customerId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_messages', filter: `customer_id=eq.${customerId}` }, () => load())
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [customerId, load])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs])

  const send = async (e) => {
    e.preventDefault()
    if (!text.trim()) return
    try {
      await q(supabase.from('support_messages').insert({
        customer_id: customerId, sender_id: user.id, is_from_staff: asStaff, body: text.trim(),
        order_id: !asStaff ? params.get('order') || null : null,
      }))
      setText(''); load()
    } catch (err) { notify(err.message, 'error') }
  }

  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="card col" style={{ minHeight: 240, maxHeight: '55vh', overflowY: 'auto', gap: 8 }}>
        {!msgs.length && <p className="small muted">{asStaff ? 'No messages.' : 'Ask us anything about your order, delivery or products. We reply during shop hours.'}</p>}
        {msgs.map((m) => {
          const mine = m.is_from_staff === asStaff
          return (
            <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', background: mine ? 'var(--green)' : 'var(--mint)', color: mine ? '#fff' : 'var(--ink)', borderRadius: 14, padding: '8px 12px' }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              <div className="tiny" style={{ opacity: 0.75 }}>{m.is_from_staff ? 'SAHYADRI BAZAR' : 'Customer'} · {fmtDate(m.created_at)}</div>
            </div>
          )
        })}
        <div ref={end} />
      </div>
      <form className="row" onSubmit={send}>
        <label htmlFor="msg" style={{ position: 'absolute', left: -9999 }}>Message</label>
        <input id="msg" className="input grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" maxLength={2000} />
        <button className="btn">Send</button>
      </form>
    </div>
  )
}

export default function Support() {
  const { user, t, shop } = useApp()
  return (
    <div className="col" style={{ padding: 16, marginTop: 8, gap: 12 }}>
      <h1>{t.support}</h1>
      <Thread customerId={user.id} asStaff={false} />
      {shop?.support_phone && <a className="btn ghost" href={`tel:${shop.support_phone}`}>Call the shop</a>}
      {shop?.support_whatsapp && <a className="btn ghost" href={`https://wa.me/${shop.support_whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">WhatsApp the shop</a>}
    </div>
  )
}
