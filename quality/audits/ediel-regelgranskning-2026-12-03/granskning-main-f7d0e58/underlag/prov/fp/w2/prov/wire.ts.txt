// Enkel EDIFACT-hantering för prob (standardalfabet :+.? ')
export type Seg = string[][]   // element -> komponenter
export function split(raw: string): { una: string; segs: Seg[] } {
  const una = raw.startsWith('UNA') ? raw.slice(0, 9) : ''
  const body = raw.slice(una.length)
  const segs: Seg[] = []; let el: string[] = []; let comp = ''; let seg: Seg = []
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '?') { comp += c + body[i + 1]; i++; continue }
    if (c === ':') { el.push(comp); comp = ''; continue }
    if (c === '+') { el.push(comp); seg.push(el); el = []; comp = ''; continue }
    if (c === "'") { el.push(comp); seg.push(el); segs.push(seg); seg = []; el = []; comp = ''; continue }
    comp += c
  }
  return { una, segs }
}
export function join(una: string, segs: Seg[]): string {
  return una + segs.map(s => s.map(e => { const x = [...e]; while (x.length > 1 && x[x.length - 1] === '') x.pop(); return x.join(':') }).join('+').replace(/\++$/, '')).join("'") + "'"
}
export function fixUnt(segs: Seg[]): Seg[] {
  const h = segs.findIndex(s => s[0][0] === 'UNH'), t = segs.findIndex(s => s[0][0] === 'UNT')
  if (h >= 0 && t > h) segs[t][1] = [String(t - h + 1)]
  return segs
}
export const tag = (s: Seg) => s[0][0]
export const q = (s: Seg, el = 1) => s[el]?.[0] ?? ''
export function S(...els: (string | string[])[]): Seg { return els.map(e => Array.isArray(e) ? e : [e]) }
