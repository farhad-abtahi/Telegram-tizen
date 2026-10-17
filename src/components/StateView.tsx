import type { ReactNode } from 'react'
import { describeError } from '../lib/errors'
import { t } from '../lib/i18n'
import { Button } from './Button'

type QueryLike = { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }

// Every list has loading, empty and error states, the error one with Retry.
export function ErrorBox({ error, onRetry, focusKey, centered }: { error: unknown; onRetry: () => void; focusKey?: string; centered?: boolean }) {
  return (
    <div className={`state-box ${centered ? 'centered' : ''}`}>
      <p className="error">{describeError(error)}</p>
      <Button focusKey={focusKey} variant="primary" onPress={onRetry}>
        {t('retry')}
      </Button>
    </div>
  )
}

export function QueryState({ q, empty, isEmpty, retryKey, centered, children }: { q: QueryLike; empty?: string; isEmpty?: boolean; retryKey?: string; centered?: boolean; children: ReactNode }) {
  if (q.isLoading) return <div className={`spinner ${centered ? 'center' : 'grid-spinner'}`} />
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} focusKey={retryKey} centered={centered} />
  if (isEmpty) return <p className="note">{empty ?? t('empty')}</p>
  return <>{children}</>
}
