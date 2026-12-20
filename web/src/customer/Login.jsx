import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { supabase, toE164 } from '../lib.js'

export default function Login() {
  const { user, profile, notify } = useApp()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') || '/'
  const [mode, setMode] = useState('email') // email | phone
  const [signup, setSignup] = useState(false)
  const [f, setF] = useState({ email: '', password: '', name: '', phone: '', otp: '' })
  const [otpSent, setOtpSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  useEffect(() => { if (user && profile) nav(next, { replace: true }) }, [user, profile, next, nav])

  const run = async (fn) => {
    setBusy(true)
    try { await fn() } catch (e) { notify(e.message, 'error') } finally { setBusy(false) }
  }

  const emailSubmit = (e) => {
    e.preventDefault()
    run(async () => {
      if (signup) {
        const { data, error } = await supabase.auth.signUp({
          email: f.email, password: f.password,
          options: { data: { full_name: f.name }, emailRedirectTo: window.location.origin },
        })
        if (error) throw error
        if (!data.session) notify('Check your email and tap the confirmation link, then log in.')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: f.email, password: f.password })
        if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message)
      }
    })
  }

  const phoneSubmit = (e) => {
    e.preventDefault()
    run(async () => {
      const phone = toE164(f.phone)
      if (!otpSent) {
        const { error } = await supabase.auth.signInWithOtp({ phone })
        if (error) throw new Error(/provider|sms|phone/i.test(error.message) ? 'Mobile OTP login is not switched on yet. Please use email for now.' : error.message)
        setOtpSent(true); notify('OTP sent by SMS')
      } else {
        const { error } = await supabase.auth.verifyOtp({ phone, token: f.otp, type: 'sms' })
        if (error) throw error
      }
    })
  }

  const google = () => run(async () => {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
    if (error) throw new Error(/provider/i.test(error.message) ? 'Google login is not switched on yet. Please use email.' : error.message)
  })

  return (
    <div style={{ minHeight: '100vh', background: 'var(--green)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="card col" style={{ width: '100%', maxWidth: 420, padding: 22, gap: 14 }}>
        <div className="center">
          <div className="serif" style={{ fontSize: 26, fontWeight: 700 }}>SAHYADRI BAZAR</div>
          <div className="muted">सह्याद्री बाजार · घरपोच किराणा</div>
        </div>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={mode === 'email'} className={`tab ${mode === 'email' ? 'on' : ''}`} onClick={() => setMode('email')}>Email</button>
          <button role="tab" aria-selected={mode === 'phone'} className={`tab ${mode === 'phone' ? 'on' : ''}`} onClick={() => setMode('phone')}>Mobile OTP</button>
        </div>

        {mode === 'email' ? (
          <form className="col" onSubmit={emailSubmit}>
            {signup && <label className="f">Full name<input className="input" required value={f.name} onChange={set('name')} autoComplete="name" /></label>}
            <label className="f">Email<input className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></label>
            <label className="f">Password<input className="input" type="password" required minLength={6} value={f.password} onChange={set('password')} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
            <button className="btn block" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
            <button type="button" className="link" onClick={() => setSignup(!signup)}>{signup ? 'Have an account? Log in' : 'New here? Create an account'}</button>
          </form>
        ) : (
          <form className="col" onSubmit={phoneSubmit}>
            <label className="f">Mobile number<input className="input" required value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="98XXXXXXXX" autoComplete="tel" disabled={otpSent} /></label>
            {otpSent && <label className="f">OTP<input className="input" required value={f.otp} onChange={set('otp')} inputMode="numeric" autoComplete="one-time-code" maxLength={6} /></label>}
            <button className="btn block" disabled={busy}>{busy ? 'Please wait…' : otpSent ? 'Verify & log in' : 'Send OTP'}</button>
          </form>
        )}

        <button className="btn ghost block" onClick={google} disabled={busy}>Continue with Google</button>
        <Link to="/shop" className="link center">Continue browsing</Link>
      </div>
    </div>
  )
}
