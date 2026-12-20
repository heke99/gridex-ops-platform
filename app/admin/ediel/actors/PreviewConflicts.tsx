import React from 'react'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export default function PreviewConflicts({ metadata }: { metadata: unknown }) {
  if (!isRecord(metadata) || metadata.mode !== 'preview' || !isRecord(metadata.preview)) return null
  const issues = metadata.preview.issues
  if (!Array.isArray(issues)) return null
  const conflicts = issues.filter(isRecord).filter(issue =>
    issue.issueType === 'identifier_conflict' && issue.severity === 'blocking',
  )
  if (!conflicts.length) return null

  return (
    <section className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-red-950">
      <h4 className="font-bold">Importen är spärrad</h4>
      <p className="mt-1">Kontrollera vilken juridisk part som äger varje Ediel-ID före import.</p>
      <ul className="mt-2 max-h-56 list-disc space-y-1 overflow-auto break-words pl-4">
        {conflicts.map((issue, index) => {
          const id = isRecord(issue.metadata) && typeof issue.metadata.edielId === 'string'
            ? issue.metadata.edielId : 'saknas'
          const name = typeof issue.recordName === 'string' ? issue.recordName : 'Okänd aktör'
          return <li key={index}><strong>{name}</strong> · Ediel-ID {id}</li>
        })}
      </ul>
    </section>
  )
}
