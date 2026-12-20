import { useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Icon } from '../ui.jsx'
import { imgUrl, money, supabase, variantLabel } from '../lib.js'
import { nameIn } from '../i18n.js'

export const PRODUCT_SELECT =
  'id,slug,name_en,name_mr,name_hi,brand,is_featured,category_id,description_en,description_mr,description_hi,' +
  'product_variants(id,unit,unit_size,label,mrp,selling_price,available_qty,max_per_order,is_active,sort_order),' +
  'product_images(storage_path,is_primary,sort_order)'

export function prepare(p) {
  const variants = (p.product_variants || []).filter((v) => v.is_active).sort((a, b) => a.sort_order - b.sort_order || a.selling_price - b.selling_price)
  const imgs = (p.product_images || []).sort((a, b) => (b.is_primary - a.is_primary) || a.sort_order - b.sort_order)
  return { ...p, variants, image: imgs[0] ? imgUrl(imgs[0].storage_path) : null }
}

export function useWishlist() {
  const { user } = useApp()
  const [ids, setIds] = useState(new Set())
  useEffect(() => {
    if (!user) { setIds(new Set()); return }
    supabase.from('wishlists').select('product_id').then(({ data }) => setIds(new Set((data || []).map((r) => r.product_id))))
  }, [user])
  const toggle = async (pid) => {
    if (!user) { window.location.hash = '#/login'; return }
    const next = new Set(ids)
    if (ids.has(pid)) { next.delete(pid); await supabase.from('wishlists').delete().eq('product_id', pid) }
    else { next.add(pid); await supabase.from('wishlists').insert({ customer_id: user.id, product_id: pid }) }
    setIds(next)
  }
  return { ids, toggle }
}

export function ProductCard({ p, liked, onLike }) {
  const { lang, t, cart, setQty, user } = useApp()
  const [vid, setVid] = useState(p.variants[0]?.id)
  const v = p.variants.find((x) => x.id === vid) || p.variants[0]
  if (!v) return null
  const qty = cart[v.id] || 0
  const off = Math.round((1 - v.selling_price / v.mrp) * 100)
  const soldOut = v.available_qty <= 0
  const title = nameIn(p, lang)

  return (
    <div className="pcard">
      <div className="pimg">
        {p.image ? <img src={p.image} alt={title} loading="lazy" /> : <span className="mark" aria-hidden="true">{p.name_en[0]}</span>}
        {off > 0 && <span className="off">{off}% off</span>}
      </div>
      <button className="heart" aria-label={liked ? 'Remove from wishlist' : 'Add to wishlist'} aria-pressed={liked}
        onClick={() => { onLike?.(p.id); if (user) supabase.rpc('track_product_view', { p_product_id: p.id }) }}>
        <Icon name="heart" size={18} color="#B3261E" fill={liked ? '#B3261E' : 'none'} />
      </button>
      <span className="pname">{title}</span>
      {lang !== 'en' && <span className="tiny muted">{p.name_en}</span>}
      {p.variants.length > 1 ? (
        <select className="vsel" value={v.id} onChange={(e) => setVid(e.target.value)} aria-label={`Pack size for ${title}`}>
          {p.variants.map((x) => <option key={x.id} value={x.id}>{variantLabel(x)} — {money(x.selling_price)}</option>)}
        </select>
      ) : <span className="small muted">{variantLabel(v)}</span>}
      <div className="row between" style={{ marginTop: 'auto' }}>
        <span className="col" style={{ gap: 0 }}>
          <span className="price">{money(v.selling_price)}</span>
          {v.mrp > v.selling_price && <span className="mrp">{money(v.mrp)}</span>}
        </span>
        {soldOut ? <span className="pill tone-red">{t.outOfStock}</span>
          : qty === 0 ? <button className="addbtn" onClick={() => setQty(v.id, 1)}>{t.add}</button>
          : (
            <span className="stepper">
              <button onClick={() => setQty(v.id, qty - 1)} aria-label="Remove one">−</button>
              <span>{qty}</span>
              <button onClick={() => setQty(v.id, qty + 1)} aria-label="Add one" disabled={qty >= Math.min(v.available_qty, v.max_per_order)}>+</button>
            </span>
          )}
      </div>
    </div>
  )
}

export function ProductGrid({ products }) {
  const { ids, toggle } = useWishlist()
  return (
    <div className="products">
      {products.map((p) => <ProductCard key={p.id} p={p} liked={ids.has(p.id)} onLike={toggle} />)}
    </div>
  )
}
