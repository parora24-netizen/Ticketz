'use client'

import { useRef, useState, useTransition } from 'react'
import { saveQualityNote } from './actions'

/**
 * A one-line note that saves itself when you leave the box (or press Enter). A hidden copy of the
 * text sits in the same grid cell, so the box is always as tall as what is written in it.
 */
export function NoteCell({ zone, areaId, field, value, placeholder }: {
  zone: string; areaId: string | null; field: 'working' | 'gaps'; value: string | null; placeholder: string
}) {
  const [text, setText] = useState(value ?? '')
  const saved = useRef(value ?? '')
  const [state, setState] = useState<'idle' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const save = () => {
    const t = text.trim()
    if (t === saved.current.trim()) return
    start(async () => {
      const res = await saveQualityNote({ zone, area_id: areaId, field, text: t })
      if (res.error) { setState('error'); setError(res.error); return }
      saved.current = t
      setState('saved'); setError(null)
      setTimeout(() => setState('idle'), 2000)
    })
  }

  const tone = field === 'working' ? 'focus:border-[#16a34a] focus:shadow-[0_0_0_1px_#16a34a]' : 'focus:border-[#dc2626] focus:shadow-[0_0_0_1px_#dc2626]'
  const box = 'col-start-1 row-start-1 w-full min-w-0 border border-transparent px-2 py-1 text-[12.5px] leading-snug'
  return (
    <div className="relative grid grid-cols-1">
      <div aria-hidden className={`${box} invisible whitespace-pre-wrap break-words`}>{text || placeholder}{' '}</div>
      <textarea
        aria-label={field === 'working' ? `Working well: ${zone}` : `Gaps: ${zone}`}
        value={text}
        rows={1}
        onChange={(e) => { setText(e.target.value.replace(/\n/g, ' ')); setState('idle') }}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur() } }}
        placeholder={placeholder}
        className={`${box} block h-full resize-none overflow-hidden rounded-[3px] bg-transparent outline-none placeholder:text-[#b3bccd] hover:border-[var(--line)] focus:bg-white ${tone}`}
      />
      <span className="pointer-events-none absolute right-1.5 bottom-1 text-[10.5px]" aria-live="polite">
        {pending ? <span className="text-[var(--muted)]">Saving…</span> : state === 'saved' ? <span className="text-[var(--good)]">Saved</span> : state === 'error' ? <span className="text-[var(--crit)]" title={error ?? ''}>Not saved</span> : null}
      </span>
    </div>
  )
}
