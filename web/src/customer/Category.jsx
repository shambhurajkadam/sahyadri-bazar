import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { Empty, Icon, Spinner } from '../ui.jsx'
import { q, supabase } from '../lib.js'
import { nameIn } from '../i18n.js'
import { PRODUCT_SELECT, ProductGrid, prepare } from './ProductCard.jsx'

export default function Category() {
  const { slug } = useParams()
  const { lang } = useApp()
  const [cat, setCat] = useState(null)
  const [products, setProducts] = useState(null)

  useEffect(() => {
    setProducts(null)
    ;(async () => {
      const c = await q(supabase.from('categories').select('*').eq('slug', slug).maybeSingle())
      setCat(c)
      if (!c) { setProducts([]); return }
      const ps = await q(supabase.from('products').select(PRODUCT_SELECT).eq('category_id', c.id).order('name_en'))
      setProducts(ps.map(prepare))
    })().catch(() => setProducts([]))
  }, [slug])

  return (
    <>
      <div className="pagehead" style={{ marginTop: 8 }}>
        <Link to="/shop" className="icon-btn" aria-label="Back"><Icon name="back" /></Link>
        <h1>{cat ? nameIn(cat, lang) : '…'}</h1>
      </div>
      <div style={{ padding: '0 16px' }}>
        {!products ? <Spinner /> : products.length ? <ProductGrid products={products} /> : <Empty>No products here yet.</Empty>}
      </div>
    </>
  )
}
