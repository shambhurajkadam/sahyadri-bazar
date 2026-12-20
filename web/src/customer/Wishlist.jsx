import { useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Empty, Spinner } from '../ui.jsx'
import { q, supabase } from '../lib.js'
import { PRODUCT_SELECT, ProductGrid, prepare } from './ProductCard.jsx'

export default function Wishlist() {
  const { t } = useApp()
  const [products, setProducts] = useState(null)
  useEffect(() => {
    q(supabase.from('wishlists').select(`created_at, products(${PRODUCT_SELECT})`).order('created_at', { ascending: false }))
      .then((rows) => setProducts(rows.map((r) => r.products).filter(Boolean).map(prepare)))
      .catch(() => setProducts([]))
  }, [])
  return (
    <div style={{ padding: 16, marginTop: 8 }}>
      <h1 style={{ marginBottom: 12 }}>{t.wishlist}</h1>
      {!products ? <Spinner /> : products.length ? <ProductGrid products={products} /> : <Empty>Tap the ♥ on any product to save it here.</Empty>}
    </div>
  )
}
