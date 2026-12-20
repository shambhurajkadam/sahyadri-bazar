// Shared helpers for SAHYADRI BAZAR Edge Functions.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

export const admin = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

// Returns the signed-in user from the request's JWT, or null.
export async function getUser(req: Request) {
  const token = (req.headers.get('Authorization') || '').replace('Bearer ', '')
  if (!token) return null
  const { data } = await admin().auth.getUser(token)
  return data.user ?? null
}

export function rzpKeys() {
  const keyId = Deno.env.get('RAZORPAY_KEY_ID')
  const secret = Deno.env.get('RAZORPAY_KEY_SECRET')
  if (!keyId || !secret) return null
  return { keyId, secret }
}

export async function rzp(path: string, init: RequestInit = {}) {
  const k = rzpKeys()
  if (!k) throw new Error('PAYMENTS_NOT_CONFIGURED')
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...init,
    headers: { Authorization: 'Basic ' + btoa(`${k.keyId}:${k.secret}`), 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error?.description || `Razorpay error ${res.status}`)
  return body
}

export async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Constant-time string comparison
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

// Refund a captured payment in full (or the given amount, rupees) and record it.
export async function refundPayment(paymentId: string, amountRupees?: number, note = 'SAHYADRI BAZAR refund') {
  const body: Record<string, unknown> = { notes: { reason: note } }
  if (amountRupees) body.amount = Math.round(amountRupees * 100)
  const r = await rzp(`/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify(body) })
  await admin().rpc('record_refund', {
    p_razorpay_payment_id: paymentId, p_razorpay_refund_id: r.id, p_amount: r.amount / 100,
    p_event_id: null, p_payload: r,
  })
  return r
}
