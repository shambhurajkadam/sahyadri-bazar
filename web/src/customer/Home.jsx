import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Icon, Spinner } from '../ui.jsx'
import { imgUrl, q, rpc, supabase } from '../lib.js'
import { nameIn } from '../i18n.js'
import { PRODUCT_SELECT, ProductGrid, prepare } from './ProductCard.jsx'

export default function Home() {
  const { t, lang, user, profile } = useApp()
  const nav = useNavigate()
  const [cats, setCats] = useState([])
  const [products, setProducts] = useState(null)
  const [frequent, setFrequent] = useState([])
  const [recent, setRecent] = useState([])
  const [recommended, setRecommended] = useState([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    q(supabase.from('categories').select('*').order('sort_order')).then(setCats).catch(() => {})
    q(supabase.from('products').select(PRODUCT_SELECT).order('is_featured', { ascending: false }).order('name_en').limit(60))
      .then((ps) => setProducts(ps.map(prepare))).catch(() => setProducts([]))
  }, [])

  useEffect(() => {
    if (!user || profile?.role !== 'customer' || !products) return
    const byId = Object.fromEntries(products.map((p) => [p.id, p]))
    rpc('get_frequently_purchased', { p_limit: 8 }).then((r) => setFrequent(r.map((x) => byId[x.product_id]).filter(Boolean))).catch(() => {})
    rpc('get_recommended_products', { p_limit: 8 }).then((r) => setRecommended(r.map((x) => byId[x.product_id]).filter(Boolean))).catch(() => {})
    supabase.from('recently_viewed').select('product_id').order('viewed_at', { ascending: false }).limit(8)
      .then(({ data }) => setRecent((data || []).map((x) => byId[x.product_id]).filter(Boolean)))
  }, [user, profile, products])

  const featured = (products || []).filter((p) => p.is_featured)

  return (
    <>
      <form className="searchbox" role="search" onSubmit={(e) => { e.preventDefault(); if (query.trim()) nav(`/search?q=${encodeURIComponent(query.trim())}`) }}>
        <Icon name="search" color="#56635C" />
        <label htmlFor="q" style={{ position: 'absolute', left: -9999 }}>Search products</label>
        <input id="q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} enterKeyHint="search" />
      </form>

      <div className="banner offer row between">
        <span className="col" style={{ gap: 0 }}>
          <strong className="serif" style={{ color: 'var(--ink)', fontSize: 19 }}>10% off first order</strong>
          <span className="small">Code WELCOME10 · up to ₹50 · min ₹199</span>
        </span>
        <span className="pill" style={{ background: 'var(--green)', color: '#fff', fontSize: 13, padding: '6px 12px' }}>WELCOME10</span>
      </div>

      <section className="section">
        <div className="section-h"><h2>{t.categories}</h2></div>
        <div className="cats">
          {cats.map((c) => (
            <Link key={c.id} to={`/c/${c.slug}`} className="cat">
              <span className="ic">{c.image_path ? <img src={imgUrl(c.image_path)} alt="" /> : nameIn(c, 'en')[0]}</span>
              {nameIn(c, lang)}
            </Link>
          ))}
        </div>
      </section>

      {frequent.length > 0 && <section className="section"><div className="section-h"><h2>{t.frequent}</h2></div><ProductGrid products={frequent} /></section>}
      {recent.length > 0 && <section className="section"><div className="section-h"><h2>{t.recent}</h2></div><ProductGrid products={recent} /></section>}
      {recommended.length > 0 && <section className="section"><div className="section-h"><h2>{t.recommended}</h2></div><ProductGrid products={recommended.slice(0, 8)} /></section>}

      <section className="section">
        <div className="section-h"><h2>{featured.length ? t.featured : t.all}</h2></div>
        {!products ? <Spinner /> : <ProductGrid products={featured.length ? featured : products} />}
      </section>
      {featured.length > 0 && products && (
        <section className="section">
          <div className="section-h"><h2>{t.all}</h2></div>
          <ProductGrid products={products.filter((p) => !p.is_featured)} />
        </section>
      )}
    </>
  )
}
