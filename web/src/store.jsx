import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, rpc, q } from './lib.js'
import { T } from './i18n.js'

const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } },
}

export function AppProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [lang, setLangState] = useState(store.get('sb.lang', 'mr'))
  const [villageId, setVillageIdState] = useState(store.get('sb.village', null))
  const [villages, setVillages] = useState([])
  const [shop, setShop] = useState(null)
  const [toast, setToast] = useState(null)
  const [cart, setCart] = useState({}) // variant_id -> qty
  const toastTimer = useRef()

  const notify = useCallback((msg, tone = 'info') => {
    setToast({ msg, tone })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3500)
  }, [])

  // ---- auth
  const loadProfile = useCallback(async (uid) => {
    if (!uid) { setProfile(null); return }
    const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
    setProfile(data)
    if (data?.preferred_lang) { setLangState(data.preferred_lang); store.set('sb.lang', data.preferred_lang) }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      loadProfile(data.session?.user?.id).finally(() => setAuthReady(true))
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      setTimeout(() => loadProfile(s?.user?.id), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  // ---- reference data
  const loadVillages = useCallback(async () => {
    const vs = await q(supabase.from('villages').select('id,name_en,name_mr,name_hi,est_delivery_minutes,sort_order,delivery_charges(charge,free_delivery_above,effective_to)').order('sort_order'))
    setVillages(vs.map((v) => ({ ...v, charge: v.delivery_charges?.find((d) => !d.effective_to) || null })))
  }, [])
  const loadShop = useCallback(async () => setShop(await rpc('get_shop_status')), [])
  useEffect(() => {
    loadVillages().catch(() => {})
    loadShop().catch(() => {})
    const t = setInterval(() => loadShop().catch(() => {}), 60000)
    const ch = supabase.channel('shop').on('postgres_changes', { event: '*', schema: 'public', table: 'shop_settings' }, () => loadShop()).subscribe()
    return () => { clearInterval(t); supabase.removeChannel(ch) }
  }, [loadVillages, loadShop])

  // ---- cart (guest cart in browser, merged into the account on login)
  const uid = session?.user?.id
  const isCustomer = profile?.role === 'customer'
  const loadCart = useCallback(async () => {
    if (!uid) { setCart(store.get('sb.guestCart', {})); return }
    const rows = await q(supabase.from('cart_items').select('variant_id,quantity'))
    setCart(Object.fromEntries(rows.map((r) => [r.variant_id, r.quantity])))
  }, [uid])

  useEffect(() => {
    (async () => {
      if (uid && isCustomer) {
        const guest = store.get('sb.guestCart', {})
        for (const [vid, n] of Object.entries(guest)) { try { await rpc('add_to_cart', { p_variant_id: vid, p_quantity: n }) } catch { /* skip */ } }
        store.set('sb.guestCart', {})
      }
      await loadCart()
    })().catch(() => {})
  }, [uid, isCustomer, loadCart])

  const setQty = useCallback(async (variantId, qty) => {
    if (!uid) {
      const next = { ...store.get('sb.guestCart', {}) }
      if (qty <= 0) delete next[variantId]; else next[variantId] = qty
      store.set('sb.guestCart', next); setCart(next); return
    }
    try {
      const r = await rpc('add_to_cart', { p_variant_id: variantId, p_quantity: qty })
      setCart((c) => { const n = { ...c }; if (r.quantity <= 0) delete n[variantId]; else n[variantId] = r.quantity; return n })
      if (r.capped) notify('Maximum quantity per order reached')
    } catch (e) { notify(e.message, 'error') }
  }, [uid, notify])

  const setLang = useCallback(async (l) => {
    setLangState(l); store.set('sb.lang', l)
    if (uid) await supabase.from('profiles').update({ preferred_lang: l }).eq('id', uid)
  }, [uid])

  const setVillageId = useCallback((id) => { setVillageIdState(id); store.set('sb.village', id) }, [])

  const value = useMemo(() => ({
    session, user: session?.user || null, profile, authReady, reloadProfile: () => loadProfile(uid),
    lang, setLang, t: T[lang] || T.en, villages, reloadVillages: loadVillages, villageId, setVillageId,
    village: villages.find((v) => v.id === villageId) || null,
    shop, reloadShop: loadShop, cart, setQty, reloadCart: loadCart,
    cartCount: Object.values(cart).reduce((a, b) => a + b, 0),
    notify, toast,
  }), [session, profile, authReady, loadProfile, uid, lang, setLang, villages, loadVillages, villageId, setVillageId, shop, loadShop, cart, setQty, loadCart, notify, toast])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
