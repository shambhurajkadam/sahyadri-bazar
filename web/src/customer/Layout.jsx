import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Icon, Modal } from '../ui.jsx'
import { fmtTime, money } from '../lib.js'
import { nameIn } from '../i18n.js'

export function VillagePicker({ onClose }) {
  const { villages, villageId, setVillageId, lang, t } = useApp()
  return (
    <Modal title={t.chooseVillage} onClose={onClose}>
      <div className="col">
        {villages.map((v) => (
          <button key={v.id} className="card row between" style={{ cursor: 'pointer', borderColor: v.id === villageId ? 'var(--green)' : undefined, borderWidth: v.id === villageId ? 2 : 1 }}
            onClick={() => { setVillageId(v.id); onClose() }}>
            <span className="col" style={{ gap: 0, textAlign: 'left' }}>
              <strong>{nameIn(v, lang)}</strong>
              <span className="small muted">~{v.est_delivery_minutes} {t.min}{v.charge?.free_delivery_above ? ` · free above ${money(v.charge.free_delivery_above)}` : ''}</span>
            </span>
            <strong>{v.charge ? money(v.charge.charge) : '—'}</strong>
          </button>
        ))}
        {!villages.length && <p className="muted">No delivery villages are open yet.</p>}
      </div>
    </Modal>
  )
}

export function ShopChip() {
  const { shop, t } = useApp()
  if (!shop) return null
  return shop.is_open
    ? <span className="openchip">● {t.open} · {t.closesAt} {fmtTime(shop.today?.closes_at)}</span>
    : <span className="openchip closed">● Closed</span>
}

export default function CustomerLayout() {
  const { t, lang, setLang, village, shop, cartCount, profile } = useApp()
  const [picker, setPicker] = useState(false)
  const loc = useLocation()
  const showCartBar = cartCount > 0 && !['/cart', '/support'].includes(loc.pathname) && !loc.pathname.startsWith('/orders/')
  const isStaff = profile && profile.role !== 'customer'

  return (
    <div className="shell">
      <header className="top">
        <div className="row between">
          <div className="col" style={{ gap: 0 }}>
            <Link to="/shop" className="brand">SAHYADRI BAZAR</Link>
            <span className="sub">सह्याद्री बाजार · {t.tagline}</span>
          </div>
          <div className="row">
            {isStaff && <Link className="btn sm gold" to={profile.role === 'delivery' ? '/delivery' : '/admin'}>{profile.role === 'delivery' ? 'Delivery' : 'Dashboard'}</Link>}
            <label style={{ position: 'absolute', left: -9999 }} htmlFor="lang">Language</label>
            <select id="lang" className="lang" value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="mr">मराठी</option><option value="hi">हिंदी</option><option value="en">English</option>
            </select>
          </div>
        </div>
        <button className="village-btn" onClick={() => setPicker(true)}>
          <Icon name="pin" color="#E2C45A" />
          <span className="col grow" style={{ gap: 0 }}>
            <strong>{village ? `${t.deliverTo} ${nameIn(village, lang)} ▾` : `${t.chooseVillage} ▾`}</strong>
            <span className="small" style={{ color: '#CFE0D8' }}>
              {village ? `${t.delivery} ${village.charge ? money(village.charge.charge) : '—'} · ~${village.est_delivery_minutes} ${t.min}` : 'Girvi · Phaltan · Lonand · Baramati…'}
            </span>
          </span>
          <ShopChip />
        </button>
      </header>

      {shop && !shop.is_open && (
        <div className="banner" style={{ background: 'var(--red-soft)', color: 'var(--red)', fontWeight: 700, marginTop: 40 }} role="alert">
          {shop.message?.en}
          <div style={{ fontWeight: 500 }}>{shop.message?.mr}</div>
          {shop.closure_message && <div className="small" style={{ fontWeight: 500, color: 'var(--ink)' }}>{shop.closure_message}</div>}
        </div>
      )}

      <Outlet />

      {showCartBar && (
        <Link to="/cart" className="cartbar">
          <span className="col" style={{ gap: 0 }}><span className="small" style={{ color: '#CFE0D8' }}>{cartCount} {t.items}</span></span>
          <strong style={{ color: 'var(--gold-2)' }}>{t.viewCart} →</strong>
        </Link>
      )}

      <nav className="bottomnav" aria-label="Main">
        <NavLink to="/shop" className={({ isActive }) => (isActive || loc.pathname === '/' ? 'active' : '')}><Icon name="home" />{t.home}</NavLink>
        <NavLink to="/wishlist"><Icon name="heart" />{t.wishlist}</NavLink>
        <NavLink to="/cart"><Icon name="cart" />{t.cart}{cartCount > 0 && <span className="badge">{cartCount}</span>}</NavLink>
        <NavLink to="/orders"><Icon name="box" />{t.orders}</NavLink>
        <NavLink to="/account"><Icon name="user" />{t.account}</NavLink>
      </nav>
      {picker && <VillagePicker onClose={() => setPicker(false)} />}
    </div>
  )
}
