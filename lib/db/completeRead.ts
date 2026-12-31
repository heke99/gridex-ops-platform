/**
 * Gemensamt sätt att läsa hela listor. PostgREST lämnar högst ett visst antal
 * rader per svar och en webbadress får inte bli för lång. Därför läses långa
 * listor sida för sida och många id i delar. En gräns som nås blir ett fel,
 * aldrig en kortare lista.
 */
export type ReadPage = PromiseLike<{ data: unknown; error: unknown }>

export const ID_CHUNK_SIZE = 100
const PAGE_SIZE = 500
const MAX_ROWS = 50_000

export class IncompleteReadError extends Error {
  constructor(readonly limit: number) {
    super(`Listan har fler än ${limit} rader och kunde inte läsas helt.`)
    this.name = 'IncompleteReadError'
  }
}

/** `readPage` måste ge en ny fråga för varje anrop och sortera på ett unikt fält sist. */
export async function readAllRows<Row>(
  readPage: (from: number, to: number) => ReadPage,
  options: { pageSize?: number; maxRows?: number; key?: (row: Row) => unknown } = {},
): Promise<Row[]> {
  const pageSize = options.pageSize ?? PAGE_SIZE
  const maxRows = options.maxRows ?? MAX_ROWS
  const key = options.key ?? ((row: Row) => (row as { id?: unknown } | null)?.id ?? row)
  // En rad som flyttas mellan två sidor kan komma två gånger. Den räknas en gång.
  const rows = new Map<unknown, Row>()
  for (let from = 0; ; from += pageSize) {
    if (from >= maxRows) throw new IncompleteReadError(maxRows)
    const { data, error } = await readPage(from, from + pageSize - 1)
    if (error) throw error
    if (!Array.isArray(data)) throw new Error('Listan kunde inte läsas.')
    for (const row of data as Row[]) rows.set(key(row), row)
    if (data.length < pageSize) return [...rows.values()]
  }
}

/** Läser rader för många id utan att adressen blir för lång. */
export async function readByIds<Row>(
  ids: Iterable<string>,
  readPage: (ids: string[], from: number, to: number) => ReadPage,
  options: Parameters<typeof readAllRows<Row>>[1] = {},
): Promise<Row[]> {
  const unique = [...new Set(ids)]
  const rows: Row[] = []
  for (let offset = 0; offset < unique.length; offset += ID_CHUNK_SIZE) {
    const chunk = unique.slice(offset, offset + ID_CHUNK_SIZE)
    rows.push(...await readAllRows<Row>((from, to) => readPage(chunk, from, to), options))
  }
  return rows
}

const likePattern = (value: string) => `"%${value.replace(/([\\%_])/g, '\\$1').replace(/(["\\])/g, '\\$1')}%"`

/**
 * Sökvillkor som databasen prövar innan listan begränsas. Ett helt eller
 * påbörjat id (minst fyra tecken) söks i id-kolumnerna, annan text i textkolumnerna.
 */
export function databaseSearch(value: string | null | undefined, columns: { ids?: string[]; texts?: string[] }): string | null {
  const text = (value ?? '').trim().slice(0, 120)
  if (!text) return null
  const conditions = (columns.texts ?? []).map((column) => `${column}.ilike.${likePattern(text)}`)
  const hex = text.toLowerCase()
  if (/^[0-9a-f-]{4,36}$/.test(hex)) {
    const template = '00000000-0000-0000-0000-000000000000'
    const fits = [...hex].every((char, index) => (char === '-') === (template[index] === '-'))
    if (fits) {
      const low = hex + template.slice(hex.length)
      const high = hex + template.slice(hex.length).replace(/0/g, 'f')
      for (const column of columns.ids ?? []) conditions.push(low === high ? `${column}.eq.${hex}` : `and(${column}.gte.${low},${column}.lte.${high})`)
    }
  }
  // Inget villkor passar: ge ett tomt svar i stället för hela listan.
  return conditions.length ? conditions.join(',') : `${columns.ids?.[0] ?? 'id'}.is.null`
}
