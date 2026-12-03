import {execFileSync} from 'node:child_process'

// Disposable, network-isolated Postgres (`docker run --network none`) holding
// the canonical schema. Never a shared stack: the container name is mandatory.
export function isolatedNativeSql<T>(input: string): T {
  const container = process.env.GRIDEX_ISOLATED_PG_CONTAINER
  if (!container) throw new Error('isolated_native_container_required')
  const out = execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-h', '127.0.0.1', '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    {input, encoding: 'utf8', timeout: 30000, maxBuffer: 2_000_000}).trim()
  return out ? JSON.parse(out) as T : undefined as T
}

export const dollar = (value: string) => {
  if (value.includes('$q$')) throw new Error('dollar_quote_collision')
  return `$q$${value}$q$`
}
