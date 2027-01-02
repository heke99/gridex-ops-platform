'use client'
import { adminProblem } from '@/lib/admin/adminProblem'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { LegacyAutoHolds, PreviousElectricityHolds } from './LegacyAutoHolds'
import { confirmChangesAction } from './confirmChangesAction'
import { previewChangesAction } from './previewChangesAction'
import type { PreviewState } from './previewChangesAction'

type Props = { previewId:string; sourceSha256:string }

function Values({ values }:{ values:string[] }) {
  if (!values.length) return <p className="text-slate-600">Ingen uppgift</p>
  return <ul>{values.map((text,index) =>
    <li key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text || 'Tomt'}</li>)}</ul>
}

function BeforeAfter({ field }:{ field:{ before:string[]; after:string[] } }) {
  return <dl className="grid gap-2 text-sm sm:grid-cols-2">
    <div className="min-w-0 rounded-lg bg-slate-50 p-3">
      <dt className="font-medium">Nu</dt><dd><Values values={field.before}/></dd>
    </div>
    <div className="min-w-0 rounded-lg bg-teal-50 p-3">
      <dt className="font-medium">Efter ändringen</dt><dd><Values values={field.after}/></dd>
    </div>
  </dl>
}

// A lost reply says nothing about whether the server completed the work.
const saveUnknown = 'Det gick inte att bekräfta att ändringarna sparades. Vänta ett par minuter och ladda om sidan. Där syns om det sparades.'

function ApplyChanges({previewId,sourceSha256,reference,onSubmit}:Props & {reference:string;onSubmit:()=>void}) {
  const [outcome,apply,pending]=useActionState(
    (_previous:Awaited<ReturnType<typeof confirmChangesAction>> | null, form:FormData)=>
      confirmChangesAction(form).catch(()=>({error:saveUnknown})),null)
  if (outcome && 'receipt' in outcome) return <p role="status" className="break-all">
    Registerändringarna är sparade. Kvitto {outcome.receipt}. Inga meddelanden har skickats.
  </p>
  if (outcome) return <p role="alert">{outcome.error}</p>
  return <form action={apply} onSubmit={onSubmit} className="space-y-3 rounded-lg border p-4">
    <h3 className="font-bold">Beslut för alla bolag och roller</h3>
    <details className="text-sm"><summary className="cursor-pointer">Filens kontrollsumma</summary>
      <p className="break-all">{sourceSha256}</p></details>
    <p>Detta sparar filbeslutet och ändrar registret enligt jämförelsen ovan.
      Berörda vägar spärras. Inga nya sändrätter ges. Bolag och utfärdare godkänns separat.</p>
    <input type="hidden" name="previewId" value={previewId}/>
    <input type="hidden" name="reference" value={reference}/>
    <label className="block"><input type="checkbox" required name="reviewed" value="yes" disabled={pending}/>{' '}
      Jag har granskat filen, ändringarna och vägarna som spärras.</label>
    <button type="submit" disabled={pending} className="rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white disabled:opacity-70">
      {pending?'Sparar beslutet, vänta…':'Godkänn filen och genomför registerändringarna'}
    </button>
    {pending ? <p role="status">Beslutet sparas och registret uppdateras. Det kan ta ett par minuter.
      Vänta och låt sidan vara öppen. Extra klick på knappen gör ingen skada.</p> :
      <p className="text-sm text-slate-600">Det kan ta ett par minuter.</p>}
  </form>
}

function Comparison({ state, previewId, sourceSha256, onSubmit }:Props & { state:PreviewState; onSubmit:()=>void }) {
  if ('error' in state) return <p role="alert" className="rounded-lg bg-amber-100 p-3">{state.error}</p>
  if (state.requestedId !== previewId || state.result.sourceSha256 !== sourceSha256) {
    return <p role="alert">Resultatet hör inte till den öppna jämförelsen. Visa ändringarna igen.</p>
  }
  const { result } = state
  const added = result.effects.filter(row => row.change === 'new').length
  return <>
    <p role="status" className="font-semibold">Nya aktörer {added} · Ändrade aktörer {result.effects.length - added}</p>
    {result.previewId !== previewId && <p>
      Samma original har jämförts på nytt.{' '}
      <Link prefetch={false} href={'/admin/ediel/actors/review?preview='+encodeURIComponent(result.previewId)}
        className="font-medium text-teal-900 underline">Öppna den nya jämförelsen</Link>
    </p>}
    {result.effects.map(row => <details key={row.id} className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer font-semibold">Ediel-id {row.id} · {row.change === 'new' ? 'Ny' : 'Ändrad'}</summary>
      {row.fields.map((field,index) => field.label === 'Kontrollsummor'
        ? <details key={index} className="mt-3 border-t pt-3 text-sm">
          <summary className="cursor-pointer">Kontrollsummor</summary><BeforeAfter field={field}/>
        </details>
        : <div key={index} className="mt-3 border-t pt-3">
          <h3 className="mb-2 font-semibold">{field.label}</h3><BeforeAfter field={field}/>
        </div>)}
    </details>)}
    {result.approval && result.previewId===previewId && <>
      <LegacyAutoHolds rows={result.approval.legacy}/>
      <PreviousElectricityHolds rows={result.approval.previous} hasPrevious={result.approval.hasPrevious}/>
      <ApplyChanges key={result.approval.reference} previewId={previewId} sourceSha256={sourceSha256}
        reference={result.approval.reference} onSubmit={onSubmit}/>
    </>}
  </>
}

export function ElectricityChangesPreview({ previewId, sourceSha256 }:Props) {
  // Keep the previous display in the browser. Only the selected id goes back.
  const [state,submit,pending] = useActionState<PreviewState | null,FormData>(
    (_previous,form) => previewChangesAction(form).catch(() =>
      ({ error:adminProblem('GX-EDIEL-D73', 'Svaret från jämförelsen kom inte fram. Inget har ändrats i registret. Ladda om sidan och försök igen.') })), null,
  )
  // A new comparison would remove the decision and its receipt from the screen.
  const [decided,setDecided] = useState(false)
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-bold text-slate-950">Se vad som ändras i aktörsregistret</h2>
    <p>Kontrollera vad som skulle ändras för varje Ediel-id. Inget ändras i registret förrän du godkänner.
      Inga vägar öppnas och inga meddelanden skickas.</p>
    <form action={submit}>
      <input type="hidden" name="previewId" value={previewId}/>
      <button type="submit" disabled={pending || decided}
        className="rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white disabled:opacity-70">
        {pending ? 'Jämför med registret, vänta…' : 'Visa vad som ändras'}
      </button>
    </form>
    {pending ? <p role="status">Filen jämförs med hela registret. Det kan ta ett par minuter.
      Vänta och låt sidan vara öppen. Extra klick på knappen gör ingen skada.</p> :
      state && <Comparison state={state} previewId={previewId} sourceSha256={sourceSha256}
        onSubmit={() => setDecided(true)}/>}
  </section>
}
