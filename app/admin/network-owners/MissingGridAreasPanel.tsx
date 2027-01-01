import { gridAreasWithoutOwner } from '@/lib/actor-registry/settleRegistryGridAreas'

/** Shown to the platform's super administrators. A customer in such an area cannot get a grid owner. */
export default async function MissingGridAreasPanel() {
  const areas = await gridAreasWithoutOwner().catch(() => undefined)
  return <section className="space-y-3 rounded-3xl border p-6 text-sm" aria-labelledby="areas-without-owner">
    <h2 id="areas-without-owner" className="text-lg font-semibold">Nätområde utan nätägare</h2>
    {areas === undefined ? <p role="alert">Det gick inte att läsa nätområdena. Ladda om sidan.</p>
      : areas === null ? <p>Det finns ingen publicerad registerfil att jämföra med.</p>
      : !areas.length ? <p role="status">Alla nätområden har en nätägare i den senaste registerfilen.</p>
      : <>
        <p>Områdets nätägare finns inte i den senaste registerfilen. Kunder där kan inte få en nätägare förrän det är utrett vem som har tagit över.</p>
        <ul>{areas.map(row => <li key={row.area}><strong>{row.area}</strong> · {row.name ?? 'Nätägare saknas'}</li>)}</ul>
      </>}
  </section>
}
