import { useEffect, useState } from 'react'
import { Spinner } from '../ui.jsx'
import { fmtDate, q, supabase } from '../lib.js'
import { Thread } from '../customer/Support.jsx'

export default function SupportInbox() {
  const [threads, setThreads] = useState(null)
  const [open, setOpen] = useState(null)

  const load = async () => {
    const msgs = await q(supabase.from('support_messages').select('customer_id,body,created_at,is_from_staff,read_at,customers(profiles(full_name,phone,email))').order('created_at', { ascending: false }).limit(500))
    const by = {}
    for (const m of msgs) {
      by[m.customer_id] ||= { id: m.customer_id, last: m, unread: 0, who: m.customers?.profiles }
      if (!m.is_from_staff && !m.read_at) by[m.customer_id].unread++
    }
    setThreads(Object.values(by))
  }
  useEffect(() => {
    load().catch(() => setThreads([]))
    const ch = supabase.channel('inbox').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_messages' }, () => load()).subscribe()
    return () => supabase.removeChannel(ch)
  }, [])

  return (
    <>
      <h1>Customer support</h1>
      <div className="row wrap" style={{ alignItems: 'flex-start', gap: 16 }}>
        <div className="col" style={{ flex: '1 1 260px', gap: 8 }}>
          {!threads ? <Spinner /> : threads.map((t) => (
            <button key={t.id} className="card col" style={{ gap: 0, textAlign: 'left', cursor: 'pointer', borderColor: open === t.id ? 'var(--green)' : undefined }} onClick={() => setOpen(t.id)}>
              <span className="row between"><strong>{t.who?.full_name || t.who?.phone || t.who?.email || 'Customer'}</strong>{t.unread > 0 && <span className="pill tone-gold">{t.unread} new</span>}</span>
              <span className="small muted">{t.last.body.slice(0, 60)}</span>
              <span className="tiny muted">{fmtDate(t.last.created_at)}</span>
            </button>
          ))}
          {threads && !threads.length && <p className="muted">No messages yet.</p>}
        </div>
        <div style={{ flex: '999 1 400px', minWidth: 0 }}>
          {open ? <Thread key={open} customerId={open} asStaff /> : <p className="muted">Choose a conversation.</p>}
        </div>
      </div>
    </>
  )
}
