import { useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Icon } from '../ui.jsx'
import { supabase } from '../lib.js'
import Dashboard from './Dashboard.jsx'
import AdminOrders from './AdminOrders.jsx'
import Products from './Products.jsx'
import Inventory from './Inventory.jsx'
import Villages from './Villages.jsx'
import Coupons from './Coupons.jsx'
import Timings from './Timings.jsx'
import Staff from './Staff.jsx'
import Reports from './Reports.jsx'
import SupportInbox from './SupportInbox.jsx'

export default function AdminApp() {
  const { profile, notify } = useApp()
  const [newOrders, setNewOrders] = useState(0)
  const isAdmin = ['owner', 'manager'].includes(profile.role)

  useEffect(() => {
    const count = () => supabase.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'placed').then(({ count: c }) => setNewOrders(c || 0))
    count()
    const ch = supabase.channel('admin-orders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (p) => {
        count()
        if (p.new?.status === 'placed' && p.old?.status !== 'placed') {
          notify(`New order ${p.new.order_number}`)
          try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play() } catch { /* ignore */ }
        }
      }).subscribe()
    return () => supabase.removeChannel(ch)
  }, [notify])

  const links = [
    ['', 'Overview'], ['orders', 'Orders', newOrders ? `${newOrders} new` : null], ['products', 'Products', null, true],
    ['inventory', 'Inventory'], ['villages', 'Villages', null, true], ['coupons', 'Coupons', null, true],
    ['timings', 'Shop timings', null, true], ['support', 'Support'], ['reports', 'Reports', null, true],
    ['staff', 'Staff & roles', null, true],
  ].filter((l) => !l[3] || isAdmin)

  return (
    <div className="admin">
      <aside className="side">
        <div className="col" style={{ gap: 0, padding: '0 8px' }}>
          <span className="serif" style={{ color: 'var(--gold-2)', fontSize: 21, fontWeight: 700 }}>SAHYADRI BAZAR</span>
          <span className="small" style={{ color: '#CFE0D8' }}>{profile.full_name || 'Owner'} · {profile.role}</span>
        </div>
        <nav className="col" style={{ gap: 2 }}>
          {links.map(([to, label, badge]) => (
            <NavLink key={to} to={`/admin${to ? '/' + to : ''}`} end={!to} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>{label}</span>{badge && <span className="pill" style={{ background: 'var(--gold)', color: 'var(--ink)' }}>{badge}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="col" style={{ marginTop: 'auto', gap: 6 }}>
          <Link to="/shop" style={{ color: '#CFE0D8' }}><span className="row"><Icon name="store" size={18} />Open shop</span></Link>
          <a href="#/" onClick={async (e) => { e.preventDefault(); await supabase.auth.signOut(); window.location.hash = '#/login' }} style={{ color: '#CFE0D8' }}>
            <span className="row"><Icon name="logout" size={18} />Log out</span>
          </a>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="support" element={<SupportInbox />} />
          {isAdmin && <>
            <Route path="products" element={<Products />} />
            <Route path="villages" element={<Villages />} />
            <Route path="coupons" element={<Coupons />} />
            <Route path="timings" element={<Timings />} />
            <Route path="reports" element={<Reports />} />
            <Route path="staff" element={<Staff />} />
          </>}
        </Routes>
      </main>
    </div>
  )
}
