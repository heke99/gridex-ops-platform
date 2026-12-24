import { useState } from 'react'
import type { BiPreview } from '@/lib/ediel/biListPreview'

export default function BiResult({ result }: { result: BiPreview }) {
  const [offset, setOffset] = useState(0)
  return <section className="space-y-3">
    <h2 className="text-xl font-semibold">Enligt listan den {result.day}</h2>
    <p>Mottagare {result.recipient} · {result.role} · {result.environment === 'production' ? 'Produktion' : 'Test'} · Ändringen gäller från {result.effective}</p>
    {result.needsReview && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-950">
      {result.rows.length ? 'Vissa rader har utelämnats.' : 'Inga rader kunde visas.'} Be en handläggare kontrollera bolagets rätt till anläggningarna på ändringsdagen.
    </p>}
    {result.rows.length > 0 && <>
      <div className="overflow-auto"><table className="w-full text-left">
        <thead><tr><th>Anläggning</th><th>Kodlista</th><th>Nätområde</th><th>Nätföretagets Ediel-id</th></tr></thead>
        <tbody>{result.rows.slice(offset, offset + 50).map((row, i) => <tr key={offset+i} className="border-t">
          <td>{row.point}</td><td>{row.agency}</td><td>{row.area}</td><td>{row.network}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="flex gap-4">
        <button className="underline disabled:opacity-40" disabled={!offset} onClick={() => setOffset(offset - 50)}>Föregående</button>
        <span>{offset + 1}–{Math.min(offset + 50, result.rows.length)} av {result.rows.length}</span>
        <button className="underline disabled:opacity-40" disabled={offset + 50 >= result.rows.length} onClick={() => setOffset(offset + 50)}>Nästa</button>
      </div>
    </>}
  </section>
}
