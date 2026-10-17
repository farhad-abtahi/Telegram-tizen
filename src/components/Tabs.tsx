import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation'

export function Tabs<T extends string>({ tabs, value, onChange, focusKey }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; focusKey: string }) {
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true, preferredChildFocusKey: `${focusKey}-${value}` })
  return (
    <FocusContext.Provider value={key}>
      <div ref={ref} className="tabs">
        {tabs.map((t) => (
          <Tab key={t.id} id={`${focusKey}-${t.id}`} label={t.label} active={t.id === value} onPress={() => onChange(t.id)} />
        ))}
      </div>
    </FocusContext.Provider>
  )
}

function Tab({ id, label, active, onPress }: { id: string; label: string; active: boolean; onPress: () => void }) {
  // Moving onto a tab switches to it (like TV apps do); OK does the same.
  const { ref, focused } = useFocusable({ focusKey: id, onEnterPress: onPress, onFocus: onPress })
  return (
    <div ref={ref} className={`tab ${active ? 'active' : ''} ${focused ? 'focused' : ''}`} onClick={onPress}>
      {label}
    </div>
  )
}
