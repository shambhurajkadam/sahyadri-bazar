import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../store.jsx'
import { callFn, supabase } from '../lib.js'

// Mobile accounts log in with an internal placeholder email (no SMS needed).
const PHONE_DOMAIN = 'm.sahyadribazar.in'
const cleanPhone = (raw) => {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  return d
}

const TXT = {
  mr: { mobile: 'मोबाईल नंबर', email: 'ईमेल', password: 'पासवर्ड', name: 'पूर्ण नाव', login: 'लॉगिन करा', create: 'नवीन खाते तयार करा',
    haveAcc: 'आधीच खाते आहे? लॉगिन करा', newHere: 'नवीन आहात? खाते तयार करा', browse: 'खरेदी पाहत राहा', wait: 'कृपया थांबा…', welcome: 'स्वागत आहे!', otp: 'OTP ने लॉगिन', sendOtp: 'OTP पाठवा', code: 'SMS मधील 6 अंकी OTP', verify: 'OTP तपासा व लॉगिन', resend: 'OTP पुन्हा पाठवा', withPassword: 'पासवर्डने', nameNew: 'नाव (नवीन ग्राहकांसाठी)', change: 'नंबर बदला' },
  hi: { mobile: 'मोबाइल नंबर', email: 'ईमेल', password: 'पासवर्ड', name: 'पूरा नाम', login: 'लॉगिन करें', create: 'नया खाता बनाएँ',
    haveAcc: 'पहले से खाता है? लॉगिन करें', newHere: 'नए हैं? खाता बनाएँ', browse: 'खरीदारी देखते रहें', wait: 'कृपया रुकें…', welcome: 'स्वागत है!', otp: 'OTP से लॉगिन', sendOtp: 'OTP भेजें', code: 'SMS वाला 6 अंकों का OTP', verify: 'OTP जाँचें और लॉगिन', resend: 'OTP फिर भेजें', withPassword: 'पासवर्ड से', nameNew: 'नाम (नए ग्राहकों के लिए)', change: 'नंबर बदलें' },
  en: { mobile: 'Mobile number', email: 'Email', password: 'Password', name: 'Full name', login: 'Log in', create: 'Create account',
    haveAcc: 'Have an account? Log in', newHere: 'New here? Create an account', browse: 'Continue browsing', wait: 'Please wait…', welcome: 'Welcome!', otp: 'Login with OTP', sendOtp: 'Send OTP', code: '6-digit OTP from SMS', verify: 'Verify & log in', resend: 'Resend OTP', withPassword: 'With password', nameNew: 'Name (for new customers)', change: 'Change number' },
}

export default function Login() {
  const { user, profile, notify, lang } = useApp()
  const L = TXT[lang] || TXT.en
  const nav = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') || '/'
  const [mode, setMode] = useState('phone') // phone | email
  const [signup, setSignup] = useState(false)
  const [f, setF] = useState({ phone: '', email: '', password: '', name: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [otpOn, setOtpOn] = useState(false)
  const [otpSent, setOtpSent] = useState(false)
  const [code, setCode] = useState('')
  const [wait, setWait] = useState(0)
  useEffect(() => {
    supabase.from('shop_settings').select('sms_otp_enabled').eq('id', 1).maybeSingle().then(({ data }) => {
      if (data?.sms_otp_enabled) { setOtpOn(true); setMode('otp') }
    })
  }, [])
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t) }, [wait])
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErr('') }

  useEffect(() => { if (user && profile) nav(next, { replace: true }) }, [user, profile, next, nav])

  const loginEmail = () => (mode === 'phone' ? `${cleanPhone(f.phone)}@${PHONE_DOMAIN}` : f.email.trim().toLowerCase())

  const submit = async (e) => {
    e.preventDefault()
    setErr('')
    if (mode === 'phone' && !/^[6-9]\d{9}$/.test(cleanPhone(f.phone))) { setErr('Please enter a valid 10-digit mobile number'); return }
    setBusy(true)
    try {
      if (signup) await callFn('signup', { mode, phone: f.phone, email: f.email, password: f.password, name: f.name })
      const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(), password: f.password })
      if (error) {
        if (/invalid login/i.test(error.message)) throw new Error(mode === 'phone' ? 'Wrong mobile number or password' : 'Wrong email or password')
        if (/not confirmed/i.test(error.message)) throw new Error('This email is not confirmed yet. Please create the account again with your mobile number.')
        throw error
      }
      notify(L.welcome)
    } catch (e2) {
      setErr(e2.message)
    } finally { setBusy(false) }
  }

  const sendOtp = async (e) => {
    e?.preventDefault()
    setErr('')
    const d = cleanPhone(f.phone)
    if (!/^[6-9]\d{9}$/.test(d)) { setErr('Please enter a valid 10-digit mobile number'); return }
    setBusy(true)
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone: '+91' + d, options: { data: f.name.trim() ? { full_name: f.name.trim(), phone: '+91' + d } : { phone: '+91' + d } } })
      if (error) throw new Error(/provider|sms|hook/i.test(error.message) ? 'OTP service is not available right now. Please log in with password.' : /rate|seconds/i.test(error.message) ? 'Please wait a minute before asking for another OTP.' : error.message)
      setOtpSent(true); setWait(60)
    } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }
  const verifyOtp = async (e) => {
    e.preventDefault()
    setErr('')
    setBusy(true)
    try {
      const { error } = await supabase.auth.verifyOtp({ phone: '+91' + cleanPhone(f.phone), token: code.trim(), type: 'sms' })
      if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'Wrong or expired OTP. Please try again.' : error.message)
      notify(L.welcome)
    } catch (e2) { setErr(e2.message) } finally { setBusy(false) }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--green)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="card col" style={{ width: '100%', maxWidth: 420, padding: 22, gap: 14 }}>
        <div className="center">
          <div className="serif" style={{ fontSize: 26, fontWeight: 700 }}>SAHYADRI BAZAR</div>
          <div className="muted">सह्याद्री बाजार · घरपोच किराणा</div>
        </div>
        <h2 className="center" style={{ fontSize: 19 }}>{mode === 'otp' ? L.otp : signup ? L.create : L.login}</h2>
        <div className="tabs" role="tablist" style={{ justifyContent: 'center' }}>
          {otpOn && <button type="button" role="tab" aria-selected={mode === 'otp'} className={`tab ${mode === 'otp' ? 'on' : ''}`} onClick={() => { setMode('otp'); setErr('') }}>OTP</button>}
          <button type="button" role="tab" aria-selected={mode === 'phone'} className={`tab ${mode === 'phone' ? 'on' : ''}`} onClick={() => { setMode('phone'); setErr('') }}>{otpOn ? `${L.mobile} · ${L.withPassword}` : L.mobile}</button>
          <button type="button" role="tab" aria-selected={mode === 'email'} className={`tab ${mode === 'email' ? 'on' : ''}`} onClick={() => { setMode('email'); setErr('') }}>{L.email}</button>
        </div>

        {mode === 'otp' ? (
          !otpSent ? (
            <form className="col" onSubmit={sendOtp}>
              <label className="f">{L.mobile}
                <div className="row" style={{ gap: 6 }}>
                  <span className="input" style={{ width: 64, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F6F1E3' }}>+91</span>
                  <input className="input grow" required value={f.phone} onChange={set('phone')} inputMode="numeric" maxLength={14} placeholder="98XXXXXXXX" autoComplete="tel-national" />
                </div>
              </label>
              <label className="f">{L.nameNew}<input className="input" value={f.name} onChange={set('name')} autoComplete="name" /></label>
              {err && <p role="alert" className="small" style={{ color: 'var(--red)', margin: 0, fontWeight: 600 }}>{err}</p>}
              <button className="btn block" style={{ minHeight: 50 }} disabled={busy}>{busy ? L.wait : L.sendOtp}</button>
            </form>
          ) : (
            <form className="col" onSubmit={verifyOtp}>
              <p className="small muted" style={{ margin: 0 }}>+91 {cleanPhone(f.phone)} · <button type="button" className="link" onClick={() => { setOtpSent(false); setCode('') }}>{L.change}</button></p>
              <label className="f">{L.code}<input className="input" required value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setErr('') }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} style={{ fontSize: 22, letterSpacing: 8, textAlign: 'center' }} /></label>
              {err && <p role="alert" className="small" style={{ color: 'var(--red)', margin: 0, fontWeight: 600 }}>{err}</p>}
              <button className="btn block" style={{ minHeight: 50 }} disabled={busy || code.length !== 6}>{busy ? L.wait : L.verify}</button>
              <button type="button" className="link" disabled={wait > 0 || busy} onClick={sendOtp}>{wait > 0 ? `${L.resend} (${wait})` : L.resend}</button>
            </form>
          )
        ) : (
        <form className="col" onSubmit={submit}>
          {signup && <label className="f">{L.name}<input className="input" required minLength={2} value={f.name} onChange={set('name')} autoComplete="name" /></label>}
          {mode === 'phone'
            ? <label className="f">{L.mobile}
                <div className="row" style={{ gap: 6 }}>
                  <span className="input" style={{ width: 64, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F6F1E3' }}>+91</span>
                  <input className="input grow" required value={f.phone} onChange={set('phone')} inputMode="numeric" maxLength={14} placeholder="98XXXXXXXX" autoComplete="tel-national" />
                </div>
              </label>
            : <label className="f">{L.email}<input className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></label>}
          <label className="f">{L.password}<input className="input" type="password" required minLength={6} value={f.password} onChange={set('password')} autoComplete={signup ? 'new-password' : 'current-password'} />
            {signup && <span className="tiny muted" style={{ fontWeight: 400 }}>At least 6 characters</span>}
          </label>
          {err && <p role="alert" className="small" style={{ color: 'var(--red)', margin: 0, fontWeight: 600 }}>{err}</p>}
          <button className="btn block" style={{ minHeight: 50 }} disabled={busy}>{busy ? L.wait : signup ? L.create : L.login}</button>
          <button type="button" className="link" onClick={() => { setSignup(!signup); setErr('') }}>{signup ? L.haveAcc : L.newHere}</button>
        </form>
        )}

        <Link to="/shop" className="link center">{L.browse}</Link>
      </div>
    </div>
  )
}
