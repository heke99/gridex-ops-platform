// r4456: 19.2
import { readFileSync } from 'node:fs'
export const start = Date.parse('2026-12-31T22:00:00+01:00')
export const at = (minute: number) => new Date(start + minute * 60_000)
export const crons: { path: string; schedule: string }[] = JSON.parse(readFileSync('vercel.json', 'utf8')).crons
function matches(field: string, value: number) {
  return field.split(',').some((term) => {
    const parts = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(term)
    if (!parts) throw new Error('unsupported_schedule')
    const low = parts[1] === '*' ? 0 : Number(parts[1])
    const high = parts[1] === '*' ? Infinity : Number(parts[2] ?? parts[1])
    return value >= low && value <= high && (value - low) % Number(parts[3] ?? 1) === 0
  })
}
export const minutes = Array.from({ length: 541 }, (_, i) => i)
export function due(path: string) {
  const job = crons.find((j) => j.path === path)
  if (!job) throw Error(path)
  const fields = job.schedule.split(' ')
  if (fields.length !== 5 || (fields[2] !== '*' && fields[4] !== '*')) throw Error('unsupported_schedule')
  return minutes.filter((m) => {
    const d = at(m)
    const columns = [d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCDay()]
    return fields.every((f, i) => matches(f, columns[i]))
  })
}
