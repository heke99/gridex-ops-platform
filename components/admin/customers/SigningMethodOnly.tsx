'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Shows (and sends) its fields only while the form's signing method is `method`. */
export default function SigningMethodOnly({ methodFieldName, method, children }: { methodFieldName: string; method: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form) return
    const read = () => setShown(new FormData(form).get(methodFieldName) === method)
    read()
    form.addEventListener('change', read)
    return () => form.removeEventListener('change', read)
  }, [methodFieldName, method])
  return <div ref={ref} hidden={!shown}>{shown ? children : null}</div>
}
