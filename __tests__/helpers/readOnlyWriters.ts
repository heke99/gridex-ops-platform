/**
 * Funktioner i public som är märkta STABLE eller IMMUTABLE men som når en radlåsning eller en skrivning, direkt eller
 * genom andra funktioner. Läser texten i schema.sql. Strängar och kommentarer räknas inte, så dynamisk SQL syns inte.
 */
export function readOnlyWriters(schema: string): Array<{ name: string; path: string }> {
  const functions = new Map<string, Array<{ readOnly: boolean; body: string }>>()
  for (const match of schema.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION ([a-z_0-9]+\.[a-z_0-9"]+)\(([\s\S]*?)\) RETURNS([\s\S]*?)\n {4}AS (\$\w*\$)([\s\S]*?)\4;/gm)) {
    const entry = { readOnly: /\b(?:STABLE|IMMUTABLE)\b/.test(match[3]), body: match[5].replace(/--[^\n]*|'(?:[^']|'')*'/g, ' ') }
    functions.set(match[1], [...functions.get(match[1]) ?? [], entry])
  }
  const writes = (body: string) => /\bFOR (?:SHARE|UPDATE|KEY SHARE|NO KEY UPDATE)\b/i.test(body) || /\b(?:INSERT INTO|DELETE FROM)\b|\bUPDATE [a-z_]+\./i.test(body)
  const writers = new Set<string>(), calls = new Map<string, string[]>()
  for (const [name, entries] of functions) {
    if (entries.some(entry => writes(entry.body))) writers.add(name)
    calls.set(name, [...new Set(entries.flatMap(entry => [...entry.body.matchAll(/\b([a-z_0-9]+\.[a-z_0-9]+)\s*\(/g)].map(call => call[1])))].filter(call => call !== name && functions.has(call)))
  }
  const found: Array<{ name: string; path: string }> = []
  for (const [name, entries] of functions) {
    if (!name.startsWith('public.') || !entries.some(entry => entry.readOnly)) continue
    const from = new Map<string, string | null>([[name, null]])
    for (const current of from.keys()) {
      if (writers.has(current)) {
        const path = [current]
        for (let step = from.get(current); step; step = from.get(step)) path.unshift(step)
        found.push({ name, path: path.join(' <- ') })
        break
      }
      for (const call of calls.get(current) ?? []) if (!from.has(call)) from.set(call, current)
    }
  }
  return found
}
