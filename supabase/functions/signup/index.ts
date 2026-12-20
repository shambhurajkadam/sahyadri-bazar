// Creates a customer account that can log in immediately (no confirmation email / SMS needed).
// Mobile accounts get an internal placeholder email <10 digits>@m.sahyadribazar.in for password login.
import { admin, cors, json } from '../_shared/razorpay.ts'

const PHONE_DOMAIN = 'm.sahyadribazar.in'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try {
    const { mode, phone, email, password, name } = await req.json()
    const fullName = String(name || '').trim().slice(0, 120)
    if (fullName.length < 2) return json({ error: 'Please enter your name' }, 400)
    if (typeof password !== 'string' || password.length < 6 || password.length > 72) return json({ error: 'Password must be at least 6 characters' }, 400)

    let loginEmail: string
    let e164: string | undefined
    if (mode === 'phone') {
      let digits = String(phone || '').replace(/\D/g, '')
      if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
      if (!/^[6-9]\d{9}$/.test(digits)) return json({ error: 'Please enter a valid 10-digit mobile number' }, 400)
      e164 = '+91' + digits
      loginEmail = `${digits}@${PHONE_DOMAIN}`
    } else {
      loginEmail = String(email || '').trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(loginEmail) || loginEmail.endsWith('@' + PHONE_DOMAIN)) return json({ error: 'Please enter a valid email' }, 400)
    }

    const { error } = await admin().auth.admin.createUser({
      email: loginEmail,
      password,
      email_confirm: true,
      ...(e164 ? { phone: e164, phone_confirm: true } : {}),
      user_metadata: { full_name: fullName, ...(e164 ? { phone: e164 } : {}) },
    })
    if (error) {
      if (/already|registered|exists|duplicate/i.test(error.message)) {
        return json({ error: mode === 'phone' ? 'This mobile number already has an account. Please log in.' : 'This email already has an account. Please log in.' }, 409)
      }
      return json({ error: error.message }, 400)
    }
    return json({ ok: true, login: loginEmail })
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
