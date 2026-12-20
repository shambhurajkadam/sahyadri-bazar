import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Empty, Icon, Spinner } from '../ui.jsx'
import { q, rpc, supabase } from '../lib.js'
import { PRODUCT_SELECT, ProductGrid, prepare } from './ProductCard.jsx'

export default function Search() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const { t } = useApp()
  const term = params.get('q') || ''
  const [text, setText] = useState(term)
  const [products, setProducts] = useState(null)

  useEffect(() => {
    setProducts(null)
    ;(async () => {
      const hits = await rpc('search_products', { p_query: term, p_limit: 60 })
      if (!hits.length) { setProducts([]); return }
      const ids = hits.map((h) => h.id)
      const full = await q(supabase.from('products').select(PRODUCT_SELECT).in('id', ids))
      const byId = Object.fromEntries(full.map((p) => [p.id, prepare(p)]))
      setProducts(ids.map((id) => byId[id]).filter(Boolean))
    })().catch(() => setProducts([]))
  }, [term])

  return (
    <>
      <div className="pagehead" style={{ marginTop: 8 }}>
        <Link to="/shop" className="icon-btn" aria-label="Back"><Icon name="back" /></Link>
        <form className="grow" onSubmit={(e) => { e.preventDefault(); nav(`/search?q=${encodeURIComponent(text)}`) }}>
          <label htmlFor="sq" style={{ position: 'absolute', left: -9999 }}>Search</label>
          <input id="sq" className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t.search} autoFocus />
        </form>
      </div>
      <div style={{ padding: '0 16px' }}>
        {!products ? <Spinner /> : products.length ? <ProductGrid products={products} /> : <Empty>No results for “{term}”.</Empty>}
      </div>
    </>
  )
}
