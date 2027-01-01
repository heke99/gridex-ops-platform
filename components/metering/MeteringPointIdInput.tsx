'use client'

import { useCallback, useId, useRef, useState, type ComponentProps } from 'react'
import { changedIdProblem } from '@/lib/metering/edielMeteringPointId'

type Props = Omit<ComponentProps<'input'>, 'onInput' | 'ref'> & {
  /** Ett id som redan är sparat och inte ändras stoppar inte formuläret. */
  savedValue?: string | null
}

/** Fält för mätpunkts-id. Fel kontrollsiffra visas direkt och formuläret kan inte skickas. */
export function MeteringPointIdInput({ savedValue, ...props }: Props) {
  const messageId = useId()
  const element = useRef<HTMLInputElement | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const check = useCallback(() => {
    const input = element.current
    if (!input) return
    const next = changedIdProblem(input.value, savedValue)
    input.setCustomValidity(next ?? '')
    setProblem(next)
  }, [savedValue])
  const attach = useCallback((input: HTMLInputElement | null) => {
    element.current = input
    check()
  }, [check])

  return <>
    <input {...props} ref={attach} onInput={check} aria-invalid={Boolean(problem) || props['aria-invalid']}
      aria-describedby={problem ? messageId : props['aria-describedby']} />
    {problem ? <span id={messageId} role="alert" className="text-xs text-red-700">{problem}</span> : null}
  </>
}
