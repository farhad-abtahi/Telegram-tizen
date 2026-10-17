import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/Button'
import { Keyboard } from '../components/Keyboard'
import { QrCode } from '../components/QrCode'
import { log } from '../lib/log'
import { tg } from '../tg'
import { describeTgError, isTgError } from '../tg/errors'
import type { LoginStep } from '../tg/types'

type Step = 'qr' | 'phone' | 'code' | 'password' | 'signup'

// Log in like Telegram Desktop: scan a QR code with the phone (no typing), or phone number + code; then the
// cloud password if the account has two-step verification.
export function Login({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>('qr')
  const [qr, setQr] = useState('')
  const [phone, setPhone] = useState('+')
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [hint, setHint] = useState('')
  const [via, setVia] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const stepRef = useRef(step)
  stepRef.current = step
  const { ref, focusKey } = useFocusable({ focusKey: 'login', isFocusBoundary: true })

  const next = (r: LoginStep) => {
    setErr('')
    if (r.next === 'done') onDone()
    else if (r.next === 'password') {
      setHint(r.hint ?? '')
      setStep('password')
    } else if (r.next === 'code') {
      setVia(r.via)
      setStep('code')
    } else setStep('signup')
  }
  const run = async (f: () => Promise<LoginStep>) => {
    if (busy) return
    setBusy(true)
    setErr('')
    try {
      next(await f())
    } catch (e) {
      if (!isTgError(e, 'cancelled')) {
        log('login', false, e)
        setErr(describeTgError(e))
      }
    } finally {
      setBusy(false)
    }
  }

  // QR loop: runs while the QR step is shown
  useEffect(() => {
    if (step !== 'qr') return
    let stop = false
    void tg
      .qrLogin((q) => setQr(q.url), () => stop || stepRef.current !== 'qr')
      .then(next, (e) => {
        if (!stop && !isTgError(e, 'cancelled')) {
          log('login', false, e)
          setErr(describeTgError(e))
        }
      })
    return () => {
      stop = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  useEffect(() => {
    const target = step === 'qr' ? 'login-phone' : step === 'signup' ? 'login-back' : 'login-kb-first'
    const t = setTimeout(() => setFocus(target), 60)
    return () => clearTimeout(t)
  }, [step])

  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="login page-pad">
        {step === 'qr' && (
          <div className="login-qr">
            <div className="qr-box">{qr ? <QrCode text={qr} /> : <div className="spinner" />}</div>
            <div className="login-side">
              <h1>Log in to Telegram</h1>
              <ol className="steps">
                <li>Open Telegram on your phone</li>
                <li>Go to <b>Settings → Devices → Link Desktop Device</b></li>
                <li>Point your phone at this screen</li>
              </ol>
              {err && <p className="error">{err}</p>}
              <div className="actions">
                <Button focusKey="login-phone" onPress={() => setStep('phone')}>
                  Log in with phone number
                </Button>
              </div>
            </div>
          </div>
        )}
        {step === 'phone' && (
          <Form title="Your phone number" note="With the country code, e.g. +98 912 345 6789." value={phone} err={err} busy={busy}>
            <Keyboard focusKey="login-kb" value={phone} onChange={(v) => setPhone(v.indexOf('+') === 0 ? v : '+' + v.replace(/\+/g, ''))} layouts={['phone']} max={18} onDone={() => run(() => tg.sendCode(phone))} doneLabel="Next" />
            <Button onPress={() => setStep('qr')}>Use the QR code instead</Button>
          </Form>
        )}
        {step === 'code' && (
          <Form title="Enter the code" note={`Telegram sent a login code to ${via}.`} value={code} err={err} busy={busy}>
            <Keyboard focusKey="login-kb" value={code} onChange={(v) => setCode(v.replace(/\D/g, ''))} layouts={['phone']} max={8} onDone={() => run(() => tg.signIn(code))} doneLabel="Log in" />
            <Button onPress={() => setStep('phone')}>Change number</Button>
          </Form>
        )}
        {step === 'password' && (
          <Form title="Two-step verification" note={`Your account is protected with a cloud password.${hint ? ' Hint: ' + hint : ''}`} value={'•'.repeat(pw.length)} err={err} busy={busy}>
            <Keyboard focusKey="login-kb" value={pw} onChange={setPw} layouts={['en', 'EN', 'num', 'sym', 'fa']} onDone={() => run(() => tg.password(pw))} doneLabel="Log in" />
          </Form>
        )}
        {step === 'signup' && (
          <div className="state-box centered">
            <p className="error">This phone number has no Telegram account yet. Sign up in the Telegram app on your phone first.</p>
            <Button focusKey="login-back" variant="primary" onPress={() => setStep('qr')}>
              Back
            </Button>
          </div>
        )}
      </div>
    </FocusContext.Provider>
  )
}

function Form({ title, note, value, err, busy, children }: { title: string; note: string; value: string; err: string; busy: boolean; children: React.ReactNode }) {
  return (
    <div className="login-form">
      <h1>{title}</h1>
      <p className="muted">{note}</p>
      <div className="input big" dir="ltr">
        {value}
        {busy && <span className="spinner inline" />}
      </div>
      {err && <p className="error">{err}</p>}
      <div className="login-kb">{children}</div>
    </div>
  )
}
