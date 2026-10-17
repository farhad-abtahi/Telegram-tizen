import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useEffect, useState } from 'react'
import { Button } from '../components/Button'
import { Keyboard } from '../components/Keyboard'
import { saveCredentials, validConfig } from '../lib/config'

// No api_id / api_hash yet (config.json missing): explain, and let them be typed with the remote as a fallback.
export function Setup() {
  const [step, setStep] = useState<'info' | 'id' | 'hash'>('info')
  const [id, setId] = useState('')
  const [hash, setHash] = useState('')
  const [err, setErr] = useState('')
  const { ref, focusKey } = useFocusable({ focusKey: 'setup', isFocusBoundary: true })
  useEffect(() => {
    const t = setTimeout(() => setFocus(step === 'info' ? 'setup-type' : 'setup-kb-first'), 50)
    return () => clearTimeout(t)
  }, [step])
  const save = () => {
    const c = validConfig({ apiId: id, apiHash: hash })
    if (!c) {
      setErr('api_hash must be 32 characters (0-9, a-f).')
      return
    }
    saveCredentials(c)
    location.reload()
  }
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className="setup page-pad">
        <h1>Telegram for TV</h1>
        {step === 'info' && (
          <>
            <p className="lead">This app logs in with <b>your own</b> Telegram API key (free, 2 minutes):</p>
            <ol className="steps">
              <li>On a PC or phone open <b>my.telegram.org</b> and log in with your phone number.</li>
              <li>Open <b>API development tools</b>, create an app (any title, platform "Other").</li>
              <li>Put <b>api_id</b> and <b>api_hash</b> into <b>config.json</b> and build the app again (INSTALL.md), or type them here.</li>
            </ol>
            <div className="actions">
              <Button focusKey="setup-type" variant="primary" onPress={() => setStep('id')}>
                Type them with the remote
              </Button>
            </div>
          </>
        )}
        {step === 'id' && (
          <>
            <p className="lead">api_id (digits)</p>
            <div className="input big" dir="ltr">{id || <span className="placeholder">1234567</span>}</div>
            <Keyboard focusKey="setup-kb" value={id} onChange={(v) => setId(v.replace(/\D/g, ''))} layouts={['num']} max={12} onDone={() => id && setStep('hash')} doneLabel="Next" />
          </>
        )}
        {step === 'hash' && (
          <>
            <p className="lead">api_hash (32 characters)</p>
            <div className="input big mono" dir="ltr">{hash || <span className="placeholder">0123456789abcdef…</span>}</div>
            <p className="muted">{hash.length} / 32</p>
            <Keyboard focusKey="setup-kb" value={hash} onChange={(v) => setHash(v.toLowerCase())} layouts={['hex']} max={32} onDone={save} doneLabel="Save" />
            {err && <p className="error">{err}</p>}
          </>
        )}
      </div>
    </FocusContext.Provider>
  )
}
