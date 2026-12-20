// Supabase Auth "Send SMS" hook → MSG91 (DLT-approved OTP template).
// Secrets: SEND_SMS_HOOK_SECRET (from Supabase hook settings), MSG91_AUTH_KEY, MSG91_TEMPLATE_ID,
// optional MSG91_OTP_VAR (template variable name, default "otp").
// The hook signs its requests, so JWT verification is off and the signature is checked here.
import { Webhook } from 'npm:standardwebhooks@1.0.0'

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  const secret = (Deno.env.get('SEND_SMS_HOOK_SECRET') || '').replace('v1,whsec_', '')
  const authKey = Deno.env.get('MSG91_AUTH_KEY')
  const templateId = Deno.env.get('MSG91_TEMPLATE_ID')
  const otpVar = Deno.env.get('MSG91_OTP_VAR') || 'otp'
  if (!secret || !authKey || !templateId) {
    return reply(500, { error: { http_code: 500, message: 'SMS is not configured yet' } })
  }

  const payload = await req.text()
  let data: { user: { phone: string }; sms: { otp: string } }
  try {
    data = new Webhook(secret).verify(payload, Object.fromEntries(req.headers)) as typeof data
  } catch (_) {
    return reply(401, { error: { http_code: 401, message: 'Invalid hook signature' } })
  }

  const mobile = String(data.user.phone || '').replace(/\D/g, '') // e.g. 919876543210
  if (!/^91[6-9]\d{9}$/.test(mobile)) {
    return reply(400, { error: { http_code: 400, message: 'Only Indian mobile numbers are supported' } })
  }

  const res = await fetch('https://control.msg91.com/api/v5/flow', {
    method: 'POST',
    headers: { authkey: authKey, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ template_id: templateId, short_url: '0', recipients: [{ mobiles: mobile, [otpVar]: data.sms.otp }] }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body?.type === 'error') {
    return reply(502, { error: { http_code: 502, message: `SMS could not be sent: ${body?.message || res.status}` } })
  }
  return reply(200, {})
})
