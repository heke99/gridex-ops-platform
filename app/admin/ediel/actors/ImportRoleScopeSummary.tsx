import React from 'react'
import { ACTOR_IMPORT_OUT_OF_SCOPE_LABEL } from '@/lib/actor-registry/importRoleScope'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
const list = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : []
const strings = (value: unknown) => Array.isArray(value) ? value.filter((code): code is string => typeof code === 'string') : []
const codes = (value: unknown) => strings(value).join(', ')
const ROLE_LABELS: Record<string, string> = { grid_owner: 'nätägare', electricity_supplier: 'elleverantör', balance_responsible: 'balansansvarig', balance_responsible_party: 'balansansvarig' }
const PLURAL_LABELS: Record<string, string> = { grid_owner: 'nätägare', electricity_supplier: 'elleverantörer', balance_responsible: 'balansansvariga' }
const labels = (value: unknown, names = ROLE_LABELS) => strings(value).map(role => names[role] ?? role)
// "a", "a och b", "a, b och c"
const sentence = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} och ${items.at(-1)}` : items.join('')

function row(item: Record<string, unknown>) {
  const name = typeof item.name === 'string' ? item.name : 'Okänd aktör'
  const id = typeof item.edielId === 'string' ? item.edielId : 'saknas'
  const market = typeof item.market === 'string' ? ` · ${item.market}` : ''
  return `${name} · Ediel-ID ${id}${market} · roller i filen: ${codes(item.sourceRoles) || 'inga'}`
}

/** Skipped and narrowed rows of one preview or applied import. Shown, never counted as conflicts. */
export default function ImportRoleScopeSummary({ metadata }: { metadata: unknown }) {
  if (!isRecord(metadata)) return null
  const scope = metadata.mode === 'preview' && isRecord(metadata.preview) ? metadata.preview.importRoleScope : metadata.importRoleScope
  if (!isRecord(scope) || typeof scope.outOfScopeCount !== 'number') return null
  const skipped = list(scope.outOfScope), narrowed = list(scope.narrowed), unclear = list(scope.unclearRoleCodes)
  const included = sentence(labels(scope.includedRoles, PLURAL_LABELS))

  return (
    <section className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-900">
      <div className="font-black">{ACTOR_IMPORT_OUT_OF_SCOPE_LABEL}: {scope.outOfScopeCount}</div>
      <p>Importen tar bara med {included}. Raderna nedan importeras inte och ändrar ingenting som redan finns i registret. De räknas inte som konflikter.</p>
      {typeof scope.narrowedCount === 'number' && scope.narrowedCount > 0 ? <div>Importeras bara med sina ingående roller: {scope.narrowedCount}</div> : null}
      {skipped.length > 0 ? (
        <details className="mt-1"><summary className="cursor-pointer font-semibold">Visa rader utanför omfattningen ({skipped.length})</summary>
          <ul className="mt-1 max-h-48 overflow-auto break-words">{skipped.map((item, index) => <li key={index}>{row(item)}</li>)}</ul>
        </details>
      ) : null}
      {narrowed.length > 0 ? (
        <details className="mt-1"><summary className="cursor-pointer font-semibold">Visa rader med roller som inte importeras ({narrowed.length})</summary>
          <ul className="mt-1 max-h-48 overflow-auto break-words">{narrowed.map((item, index) => <li key={index}>{row(item)} · importeras som {labels(item.importedRoles).join(', ')}</li>)}</ul>
        </details>
      ) : null}
      {unclear.length > 0 ? (
        <div className="mt-1">Oklara rollkoder (gissas inte): {unclear.map(item => `${String(item.code)} (${String(item.records)})`).join(', ')}</div>
      ) : null}
    </section>
  )
}
