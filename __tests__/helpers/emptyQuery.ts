// En PostgREST-kedja som alltid ger en tom lista. Används för tabellen
// metering_permissions i tester där ingen tidigare ej godkänd Z13 finns
// (V2-Z13-21D, steg 11).
export function emptyQuery(): Record<string, unknown> {
  const query: Record<string, unknown> = {}
  for (const key of ['select', 'eq', 'neq', 'in', 'not', 'is', 'contains', 'order', 'limit']) query[key] = () => query
  query.maybeSingle = async () => ({ data: null, error: null })
  query.then = (resolve: (value: { data: never[]; error: null }) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve)
  return query
}
