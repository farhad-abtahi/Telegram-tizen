import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { useState } from 'react'

export type Layout = 'en' | 'EN' | 'fa' | 'num' | 'sym' | 'phone' | 'hex'

const LAYOUTS: Record<Layout, string[][]> = {
  en: [
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
    ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'],
    ['u', 'v', 'w', 'x', 'y', 'z', '.', '-', '_', '@'],
  ],
  EN: [
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    ['K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T'],
    ['U', 'V', 'W', 'X', 'Y', 'Z', '.', '-', '_', '@'],
  ],
  fa: [
    ['ا', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ', 'ح', 'خ', 'د'],
    ['ذ', 'ر', 'ز', 'ژ', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ'],
    ['ع', 'غ', 'ف', 'ق', 'ک', 'گ', 'ل', 'م', 'ن', 'و'],
    ['ه', 'ی', 'آ', 'ئ', 'ء', '‌'],
  ],
  num: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ],
  sym: [
    ['!', '?', '#', '$', '%', '&', '*', '(', ')', '+'],
    ['=', '/', '\\', ':', ';', ',', "'", '"', '<', '>'],
    ['[', ']', '{', '}', '^', '~', '`', '|', '€', '£'],
  ],
  phone: [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['+', '0'],
  ],
  hex: [
    ['0', '1', '2', '3', '4', '5', '6', '7'],
    ['8', '9', 'a', 'b', 'c', 'd', 'e', 'f'],
  ],
}

const NAMES: Partial<Record<Layout, string>> = { en: 'abc', EN: 'ABC', fa: 'فا', num: '123', sym: '#+=' }

// A focusable grid keyboard. The TV's own IME fights spatial navigation and the Back key, so the app never opens it.
// `layouts`: which key sets the viewer can switch between (first one shown first).
export function Keyboard({ value, onChange, focusKey, layouts = ['en', 'fa', 'num'], onDone, doneLabel, max }: {
  value: string
  onChange: (v: string) => void
  focusKey: string
  layouts?: Layout[]
  onDone?: () => void
  doneLabel?: string
  max?: number
}) {
  const [layout, setLayout] = useState<Layout>(layouts[0])
  const { ref, focusKey: key } = useFocusable({ focusKey, saveLastFocusedChild: true })
  const type = (c: string) => (max === undefined || value.length < max ? onChange(value + c) : undefined)
  const others = layouts.filter((l) => l !== layout && NAMES[l])
  const textual = layout !== 'phone' && layout !== 'hex' && layout !== 'num'

  return (
    <FocusContext.Provider value={key}>
      <div ref={ref} className={`keyboard kb-${layout}`} dir={layout === 'fa' ? 'rtl' : 'ltr'}>
        {LAYOUTS[layout].map((row, r) => (
          <div key={`${layout}-${r}`} className="kb-row">
            {row.map((c, i) => (
              <Key key={c} focusKey={r === 0 && i === 0 ? `${focusKey}-first` : undefined} label={c === '‌' ? '½' : c} onPress={() => type(c)} />
            ))}
          </div>
        ))}
        <div className="kb-row" dir="ltr">
          {(textual || layouts.indexOf('num') >= 0) && layout !== 'phone' && layout !== 'hex' && <Key label="Space" wide onPress={() => value && !value.endsWith(' ') && type(' ')} />}
          <Key label="⌫" onPress={() => onChange(value.slice(0, -1))} focusKey={`${focusKey}-del`} />
          <Key label="Clear" onPress={() => onChange('')} />
          {others.map((l) => (
            <Key key={l} label={NAMES[l]!} onPress={() => setLayout(l)} />
          ))}
          {onDone && <Key label={doneLabel ?? 'OK'} wide primary onPress={onDone} focusKey={`${focusKey}-done`} />}
        </div>
      </div>
    </FocusContext.Provider>
  )
}

function Key({ label, onPress, wide, focusKey, primary }: { label: string; onPress: () => void; wide?: boolean; focusKey?: string; primary?: boolean }) {
  const { ref, focused } = useFocusable({ focusKey, onEnterPress: onPress })
  return (
    <div ref={ref} className={`key ${wide ? 'wide' : ''} ${primary ? 'primary' : ''} ${focused ? 'focused' : ''}`} onClick={onPress}>
      {label}
    </div>
  )
}
