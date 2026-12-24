// r4456: NY.33
import React from 'react'
import { testStartGuidance } from '@/lib/ediel/testing/testStart'

export default function TestStartFields({ code }: { code: string }) {
  const { confirmation, advice } = testStartGuidance(code)
  if (!confirmation && !advice) return null
  return <fieldset className="w-full space-y-2 rounded-lg bg-slate-50 p-3 text-left text-sm text-slate-900">
    <legend className="font-semibold">Före prov {code}</legend>
    {advice && <p>{advice}</p>}
    {confirmation && <>
      <label className="flex items-start gap-2">
        <input type="checkbox" required name="testSetup" value={code} className="mt-1" />
        {confirmation}
      </label>
      <label className="block">Referens till kontrollen i testmiljön
        <input name="testEvidence" maxLength={200} required pattern=".*\S.*" className="mt-1 block w-full rounded border p-2" />
      </label>
    </>}
  </fieldset>
}
