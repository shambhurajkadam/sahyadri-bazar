import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../store.jsx'
import { Modal, Spinner } from '../ui.jsx'
import { imgUrl, money, q, supabase, UNITS, variantLabel } from '../lib.js'

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `item-${Date.now()}`
const blankVariant = () => ({ unit: 'kilogram', unit_size: 1, mrp: '', selling_price: '', max_per_order: 20, is_active: true, _new: true })

function ProductForm({ product, cats, onClose, onSaved }) {
  const { notify } = useApp()
  const [p, setP] = useState(product || { name_en: '', name_mr: '', name_hi: '', brand: '', category_id: cats[0]?.id, description_en: '', description_mr: '', is_active: true, is_featured: false })
  const [variants, setVariants] = useState(product?.product_variants?.length ? product.product_variants.map((v) => ({ ...v })) : [blankVariant()])
  const [images, setImages] = useState(product?.product_images || [])
  const [stock, setStock] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setP({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const setV = (i, k, val) => setVariants(variants.map((v, n) => (n === i ? { ...v, [k]: val } : v)))

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const row = { category_id: p.category_id, name_en: p.name_en.trim(), name_mr: p.name_mr || null, name_hi: p.name_hi || null, brand: p.brand || null,
        description_en: p.description_en || null, description_mr: p.description_mr || null, is_active: p.is_active, is_featured: p.is_featured }
      const saved = p.id
        ? await q(supabase.from('products').update(row).eq('id', p.id).select().single())
        : await q(supabase.from('products').insert({ ...row, slug: `${slugify(p.name_en)}-${Math.random().toString(36).slice(2, 6)}` }).select().single())
      for (const [n, v] of variants.entries()) {
        const vr = { product_id: saved.id, unit: v.unit, unit_size: Number(v.unit_size), label: v.label || null, mrp: Number(v.mrp),
          selling_price: Number(v.selling_price), max_per_order: Number(v.max_per_order) || 20, is_active: v.is_active, sort_order: n }
        if (v.id) await q(supabase.from('product_variants').update(vr).eq('id', v.id))
        else {
          const nv = await q(supabase.from('product_variants').insert(vr).select().single())
          if (Number(stock) > 0) await supabase.rpc('adjust_stock', { p_variant_id: nv.id, p_quantity: Number(stock), p_type: 'purchase', p_reason: 'Opening stock' })
        }
      }
      onSaved()
    } catch (err) {
      notify(/selling_price_check|mrp/.test(err.message) ? 'Selling price must be more than 0 and not above MRP' : err.message, 'error')
    } finally { setBusy(false) }
  }

  const upload = async (file) => {
    if (!p.id) { notify('Save the product first, then add photos'); return }
    if (file.size > 5 * 1024 * 1024) { notify('Photo must be under 5 MB', 'error'); return }
    const path = `${p.id}/${Date.now()}.${file.name.split('.').pop().toLowerCase()}`
    const { error } = await supabase.storage.from('product-images').upload(path, file, { contentType: file.type })
    if (error) { notify(error.message, 'error'); return }
    const img = await q(supabase.from('product_images').insert({ product_id: p.id, storage_path: path, is_primary: images.length === 0, sort_order: images.length }).select().single())
    setImages([...images, img])
  }
  const removeImg = async (img) => {
    await supabase.storage.from('product-images').remove([img.storage_path])
    await supabase.from('product_images').delete().eq('id', img.id)
    setImages(images.filter((x) => x.id !== img.id))
  }

  return (
    <Modal title={p.id ? 'Edit product' : 'Add product'} onClose={onClose}>
      <form className="col" onSubmit={save}>
        <label className="f">Name (English)<input className="input" required minLength={2} value={p.name_en} onChange={set('name_en')} /></label>
        <div className="grid2">
          <label className="f">नाव (मराठी)<input className="input" value={p.name_mr || ''} onChange={set('name_mr')} /></label>
          <label className="f">नाम (हिंदी)<input className="input" value={p.name_hi || ''} onChange={set('name_hi')} /></label>
        </div>
        <div className="grid2">
          <label className="f">Category<select className="input" value={p.category_id} onChange={set('category_id')}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name_en}</option>)}</select></label>
          <label className="f">Brand<input className="input" value={p.brand || ''} onChange={set('brand')} /></label>
        </div>
        <label className="f">Description<textarea className="input" value={p.description_en || ''} onChange={set('description_en')} /></label>
        <div className="row wrap">
          <label className="check"><input type="checkbox" checked={p.is_active} onChange={set('is_active')} />Available to customers</label>
          <label className="check"><input type="checkbox" checked={p.is_featured} onChange={set('is_featured')} />Featured on home</label>
        </div>

        <h3>Pack sizes & prices</h3>
        {variants.map((v, i) => (
          <div key={v.id || i} className="card col" style={{ gap: 8 }}>
            <div className="grid3">
              <label className="f">Size<input className="input" type="number" step="0.001" min="0.001" required value={v.unit_size} onChange={(e) => setV(i, 'unit_size', e.target.value)} /></label>
              <label className="f">Unit<select className="input" value={v.unit} onChange={(e) => setV(i, 'unit', e.target.value)}>{Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
              <label className="f">Max per order<input className="input" type="number" min="1" value={v.max_per_order} onChange={(e) => setV(i, 'max_per_order', e.target.value)} /></label>
              <label className="f">MRP ₹<input className="input" type="number" step="0.01" min="0.01" required value={v.mrp} onChange={(e) => setV(i, 'mrp', e.target.value)} /></label>
              <label className="f">Selling price ₹<input className="input" type="number" step="0.01" min="0.01" required value={v.selling_price} onChange={(e) => setV(i, 'selling_price', e.target.value)} /></label>
              <label className="check" style={{ alignSelf: 'end', minHeight: 46 }}><input type="checkbox" checked={v.is_active} onChange={(e) => setV(i, 'is_active', e.target.checked)} />Active</label>
            </div>
            {v.id && <span className="small muted">Stock: {v.available_qty} available — change stock in Inventory</span>}
          </div>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => setVariants([...variants, blankVariant()])}>+ Add pack size</button>
        {variants.some((v) => !v.id) && <label className="f">Opening stock for new pack sizes<input className="input" type="number" min="0" value={stock} onChange={(e) => setStock(e.target.value)} /></label>}

        {p.id && (
          <>
            <h3>Photos</h3>
            <div className="row wrap">
              {images.map((img) => (
                <div key={img.id} style={{ position: 'relative' }}>
                  <img src={imgUrl(img.storage_path)} alt="" style={{ width: 90, height: 90, objectFit: 'cover', borderRadius: 10 }} />
                  <button type="button" className="link" style={{ color: 'var(--red)' }} onClick={() => removeImg(img)}>Remove</button>
                </div>
              ))}
              <label className="btn ghost sm" style={{ cursor: 'pointer' }}>+ Upload photo
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files[0] && upload(e.target.files[0])} />
              </label>
            </div>
          </>
        )}
        <button className="btn block" disabled={busy}>{busy ? 'Saving…' : 'Save product'}</button>
      </form>
    </Modal>
  )
}

export default function Products() {
  const { notify } = useApp()
  const [cats, setCats] = useState([])
  const [products, setProducts] = useState(null)
  const [edit, setEdit] = useState(null)
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')

  const load = useCallback(async () => {
    setCats(await q(supabase.from('categories').select('*').order('sort_order')))
    setProducts(await q(supabase.from('products').select('*, categories(name_en), product_variants(*), product_images(*)').is('deleted_at', null).order('name_en')))
  }, [])
  useEffect(() => { load().catch((e) => notify(e.message, 'error')) }, [load, notify])

  const toggle = async (p) => { await supabase.from('products').update({ is_active: !p.is_active }).eq('id', p.id); load() }
  const remove = async (p) => {
    if (!window.confirm(`Delete ${p.name_en}? Past orders keep their record.`)) return
    await supabase.from('products').update({ deleted_at: new Date().toISOString(), is_active: false }).eq('id', p.id); load()
  }

  const list = (products || []).filter((p) => (!cat || p.category_id === cat) && (!search || `${p.name_en} ${p.name_mr || ''} ${p.brand || ''}`.toLowerCase().includes(search.toLowerCase())))

  return (
    <>
      <div className="row between wrap"><h1>Products</h1><button className="btn" onClick={() => setEdit({})}>+ Add product</button></div>
      <div className="row wrap">
        <input className="input" style={{ maxWidth: 280 }} placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
        <select className="input" style={{ maxWidth: 240 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name_en}</option>)}
        </select>
      </div>
      {!products ? <Spinner /> : (
        <div className="tablebox">
          <table className="t">
            <thead><tr><th>Product</th><th>Category</th><th>Pack sizes</th><th>Stock</th><th>Available</th><th /></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.name_en}</strong>{p.name_mr && <div className="tiny muted">{p.name_mr}</div>}{p.is_featured && <span className="pill tone-gold">Featured</span>}</td>
                  <td>{p.categories?.name_en}</td>
                  <td className="small">{p.product_variants.map((v) => `${variantLabel(v)} ${money(v.selling_price)}`).join(' · ')}</td>
                  <td className="small">{p.product_variants.map((v) => v.available_qty).join(' · ')}</td>
                  <td><label className="check"><input type="checkbox" checked={p.is_active} onChange={() => toggle(p)} aria-label={`${p.name_en} available`} /></label></td>
                  <td className="row"><button className="btn sm ghost" onClick={() => setEdit(p)}>Edit</button><button className="link" style={{ color: 'var(--red)' }} onClick={() => remove(p)}>Delete</button></td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={6} className="muted">No products.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {edit && <ProductForm product={edit.id ? edit : null} cats={cats} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); notify('Product saved') }} />}
    </>
  )
}
