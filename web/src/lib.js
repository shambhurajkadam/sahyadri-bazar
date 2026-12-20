import { createClient } from '@supabase/supabase-js'

// Public values only (safe in the browser). Secrets live in Supabase Edge Function secrets.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://ghunlztcngoyrjezuqal.supabase.co'
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_09lUzTLhTn6Fexe-3RRc2w_rjHoH9Oi'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

// Errors from our database functions: message = CODE, hint = readable text, details = JSON
export class AppError extends Error {
  constructor(e) {
    super(e?.hint || e?.message || 'Something went wrong')
    this.code = e?.message
    try { this.details = e?.details ? JSON.parse(e.details) : null } catch { this.details = null }
  }
}

export async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new AppError(error)
  return data
}

export async function q(promise) {
  const { data, error } = await promise
  if (error) throw new AppError(error)
  return data
}

export async function callFn(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    let msg = error.message
    try { const j = await error.context.json(); msg = j.error || j.message || msg } catch { /* ignore */ }
    throw new Error(msg)
  }
  return data
}

export const money = (n) => {
  const v = Number(n || 0)
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })
}

export const imgUrl = (path) => (path ? supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl : null)

export const UNITS = {
  gram: 'g', kilogram: 'kg', millilitre: 'ml', litre: 'L', packet: 'packet', piece: 'pc', box: 'box', bottle: 'bottle',
}
export const variantLabel = (v) => v.label || `${Number(v.unit_size)} ${UNITS[v.unit] || v.unit}`

export const fmtTime = (t) => {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  const ap = h >= 12 ? 'pm' : 'am'
  const hh = ((h + 11) % 12) + 1
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`
}

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''

export const toE164 = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length === 10) return '+91' + digits
  if (digits.length === 12 && digits.startsWith('91')) return '+' + digits
  return raw?.startsWith('+') ? raw : '+' + digits
}

export const STATUS = {
  pending_payment: { en: 'Awaiting payment', mr: 'पेमेंट बाकी', hi: 'भुगतान बाकी', tone: 'warn' },
  placed: { en: 'Placed & paid', mr: 'ऑर्डर दिली', hi: 'ऑर्डर दिया', tone: 'gold' },
  accepted: { en: 'Accepted', mr: 'स्वीकारली', hi: 'स्वीकार', tone: 'blue' },
  preparing: { en: 'Preparing', mr: 'तयार होत आहे', hi: 'तैयार हो रहा', tone: 'blue' },
  packed: { en: 'Packed', mr: 'पॅक झाली', hi: 'पैक हुआ', tone: 'purple' },
  out_for_delivery: { en: 'Out for delivery', mr: 'डिलिव्हरीसाठी निघाली', hi: 'डिलीवरी पर', tone: 'green' },
  delivered: { en: 'Delivered', mr: 'पोहोचली', hi: 'पहुँच गया', tone: 'done' },
  rejected: { en: 'Rejected', mr: 'नाकारली', hi: 'अस्वीकार', tone: 'red' },
  cancelled: { en: 'Cancelled', mr: 'रद्द', hi: 'रद्द', tone: 'red' },
  payment_failed: { en: 'Payment failed', mr: 'पेमेंट अयशस्वी', hi: 'भुगतान विफल', tone: 'red' },
  expired: { en: 'Expired', mr: 'कालबाह्य', hi: 'समाप्त', tone: 'muted' },
}

export const ERRORS = {
  SHOP_CLOSED: 'SAHYADRI BAZAR IS CURRENTLY CLOSED. PLEASE VISIT AGAIN DURING OPENING HOURS.',
  CART_EMPTY: 'Your cart is empty',
  ADDRESS_REQUIRED: 'Please choose a delivery address',
  ADDRESS_INVALID: 'Please choose a delivery address',
  VILLAGE_NOT_SERVICEABLE: 'Delivery to this village is paused right now',
  DELIVERY_CHARGE_NOT_SET: 'Delivery charge is not set for this village yet',
  MIN_ORDER_NOT_MET: 'Minimum order amount not reached',
  OUT_OF_STOCK: 'Out of stock',
  INSUFFICIENT_STOCK: 'Not enough stock',
  UNAVAILABLE: 'No longer available',
  MAX_PER_ORDER: 'Too many of this item in one order',
  COUPON_INVALID: 'Invalid coupon code',
  COUPON_EXPIRED: 'Coupon has expired',
  COUPON_LIMIT_REACHED: 'Coupon is no longer available',
  COUPON_MIN_ORDER: 'Order total too low for this coupon',
  COUPON_ALREADY_USED: 'You have already used this coupon',
  COUPON_FIRST_ORDER_ONLY: 'Coupon is for the first order only',
}
