import { setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { Component, Fragment, useEffect, type ReactNode } from 'react'
import { log } from '../lib/log'
import { t } from '../lib/i18n'
import { Button } from './Button'

type Props = { children: ReactNode; label: string; onBack?: () => void }
type State = { error: Error | null; attempt: number }

// No white screens, ever: a crash in one screen shows a message with Retry / Back and leaves the
// rest of the app (and the remote) working.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error) {
    log(`crash ${this.props.label}`, false, error)
  }

  render() {
    if (!this.state.error) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    return <Crash label={this.props.label} message={this.state.error.message} onRetry={() => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))} onBack={this.props.onBack} />
  }
}

function Crash({ label, message, onRetry, onBack }: { label: string; message: string; onRetry: () => void; onBack?: () => void }) {
  const key = `crash-retry-${label}`
  useEffect(() => {
    const id = setTimeout(() => setFocus(key), 0)
    return () => clearTimeout(id)
  }, [key])
  return (
    <div className="state-box centered">
      <p className="error">{t('errCrash')}</p>
      <p className="muted latin" dir="ltr">{message.slice(0, 160)}</p>
      <div className="actions">
        <Button focusKey={key} variant="primary" onPress={onRetry}>
          {t('retry')}
        </Button>
        {onBack && <Button onPress={onBack}>{t('back')}</Button>}
      </div>
    </div>
  )
}
