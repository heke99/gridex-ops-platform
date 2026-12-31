// OPS-170: en läsning kan kortas utan fel vid databasens radgräns. Ett par får bara bedömas på en fullständig lista.
type Page = { data: unknown; error: unknown; count?: number | null }
export const PAGE_SIZE = 1000

/** Läser alla rader i id-ordning. Går det inte att visa att listan är hel ges ett fel, aldrig en del av listan. */
export async function readComplete<T extends { id: string }>(page: (after: string | null) => PromiseLike<Page>): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = []
  for (let after: string | null = null; ;) {
    const { data, error, count } = await page(after)
    if (error) return { rows: [], error }
    const own = (data ?? []) as T[]
    rows.push(...own)
    // count gäller de rader som återstår efter den senast lästa, så en lägre radgräns i databasen märks också.
    const more = typeof count === 'number' ? own.length < count : own.length >= PAGE_SIZE
    if (!more) return { rows, error: null }
    const last = own.at(-1)?.id
    if (!last || (after !== null && last <= after)) return { rows: [], error: new Error('energy_sharing_read_incomplete') }
    after = last
  }
}
