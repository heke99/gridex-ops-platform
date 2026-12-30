// Fristående motpart: bygger och läser meddelanden efter källans exempel (KRAVSPEC 3.4-3.6, bilaga B4 5.2-5.7).
// Filen får inte importera något ur systemet (ingen '@/').
import { randomUUID } from 'node:crypto'
export const nyRef = (p = 'M', n = 14) => (p + randomUUID().replaceAll('-', '').toUpperCase()).slice(0, n)
const esc = (v: unknown) => String(v).replace(/[?'+:]/g, c => '?' + c)
/** Normaltid (UTC+1) som ÅÅÅÅMMDDTTMM. */
export const normaltid = (d = new Date()) => new Date(d.getTime() + 3600_000).toISOString().replace(/[-:T]/g, '').slice(0, 12)
export type Parter = { fran: string; till: string; app: string; ref?: string; juridiskFran?: string; juridiskTill?: string }
export function kuvert(p: Parter, typ: string, kropp: string[], opt: { kvittens?: boolean; unh?: string } = {}) {
  const ref = p.ref ?? nyRef('N'), nu = normaltid(), unh = opt.unh ?? '1'
  return { ref, ra: ["UNA:+.? '", `UNB+UNOC:3+${p.fran}:ZZ+${p.till}:ZZ+${nu.slice(2, 8)}:${nu.slice(8)}+${ref}++${p.app}${opt.kvittens === false ? '' : '++1'}++1'`.replace(/\+\+1\+\+1'$/, "++1++1'"),
    `UNH+${unh}+${typ}'`, ...kropp.map(s => s + "'"), `UNT+${kropp.length + 2}+${unh}'`, `UNZ+1+${ref}'`].join('\r\n') }
}
const PRODAT = 'PRODAT:D:97A:UN:E2SE6A'
const dag = (d: string) => d.length === 10 ? d.replaceAll('-', '') + '0000' : d
const par = (cci: string, cav: string) => [`CCI++${cci}`, `CAV+${cav}`]
export type Kund = { id: string; kval?: string; namn?: string; gata?: string; ort?: string; postnr?: string }
const ud = (k: Kund, adress = true) => `NAD+UD+${esc(k.id)}:${k.kval ?? 'SE2'}:260++${esc(k.namn ?? 'Synthetic Own Customer')}` + (adress ? `+${esc(k.gata ?? 'Testgatan 1')}+${esc(k.ort ?? 'Teststad')}++${esc(k.postnr ?? '12345')}+SE` : '+++++SE')
const it = (a: string) => `NAD+IT+${a}::9+++Testgatan 1+Teststad++12345+SE`
const huvud = (kod: string, p: Parter, bgm: string) => [`BGM+${kod}+${bgm}+9+AB`, `DTM+137:${normaltid()}:203`, 'DTM+ZZZ:1:805',
  `NAD+FR+${p.juridiskFran ?? p.fran}:160:SVK+++++++SE`, `NAD+DO+${p.juridiskTill ?? p.till}:160:SVK+++++++SE`]
type Bas = { p: Parter; anl: string; li: string; omrade: string; kund: Kund; bgm?: string }
export function z04(i: Bas & { start: string; brp: string; typ?: string; register?: boolean }) {
  const bgm = i.bgm ?? nyRef('Z04', 18), reg = i.register !== false
  return { bgm, ...kuvert(i.p, PRODAT, [...huvud('Z04', i.p, bgm), `LIN+1++${i.anl}:::9`, `DTM+92:${dag(i.start)}:203`, 'DTM+354:15:806', 'QTY+31:11087:KWH',
    ...(reg ? par('Z02', ':::1') : []), ...par('Z04', 'Z04'), ...(reg ? par('Z05', ':::6') : []), ...par('Z07', 'Z12'), ...par('Z12', ':::D'), ...par('Z13', i.typ ?? 'Z22'), ...par('Z14', ':::L639Q'), ...par('Z15', 'Z32'), ...(reg ? par('Z16', ':::901') : []),
    'RFF+MG:38230', `RFF+LI:${esc(i.li)}`, `RFF+Z05:${i.omrade}`, ud(i.kund), it(i.anl), `NAD+Z02+${i.brp}:160:SVK`]) }
}
export function z05(i: Bas & { slut: string; brp: string; typ?: string }) {
  const bgm = i.bgm ?? nyRef('Z05', 18)
  return { bgm, ...kuvert(i.p, PRODAT, [...huvud('Z05', i.p, bgm), `LIN+1++${i.anl}:::9`, `DTM+93:${dag(i.slut)}:203`, ...par('Z13', i.typ ?? 'Z22'),
    `RFF+LI:${esc(i.li)}`, `RFF+Z05:${i.omrade}`, ud(i.kund), it(i.anl), `NAD+Z02+${i.brp}:160:SVK`]) }
}
export function z14v(i: Bas & { fran: string; tillstand: string; upplosning?: string }) {
  const bgm = i.bgm ?? nyRef('Z14', 18)
  return { bgm, ...kuvert(i.p, PRODAT, [...huvud('Z14', i.p, bgm), `LIN+1++${i.anl}:::9`, `DTM+90:${dag(i.fran)}:203`, `DTM+354:${i.upplosning ?? '15'}:806`, `DTM+693:${normaltid()}:203`,
    ...par('Z04', 'Z04'), ...par('Z12', ':::D'), ...par('Z13', 'S17'), ...par('Z14', '::::8716867000030'), ...par('Z22', 'E19'), ...par('Z23', 'A74'), ...par('Z24', 'B72'),
    `RFF+Z05:${i.omrade}`, `RFF+LI:${esc(i.li)}`, `RFF+Z09:${esc(i.tillstand)}`, ud(i.kund, false), it(i.anl)]) }
}
/** Kvittenser på systemets egna meddelanden. */
export function contrl(orig: Last, kod = '1') {
  const b = orig.unb
  const ref = nyRef('K')
  const nu = normaltid()
  return { ref, ra: ["UNA:+.? '", `UNB+UNOC:3+${b[3][0]}:ZZ+${b[2][0]}:ZZ+${nu.slice(2, 8)}:${nu.slice(8)}+${ref}++${b[7][0]}+++1'`.replace("+++1'", "++++1'"), "UNH+1+CONTRL:2:2:UN:EDIEL2'",
    `UCI+${b[5][0]}+${b[2][0]}:ZZ+${b[3][0]}:ZZ+${kod}'`, "UNT+3+1'", `UNZ+1+${ref}'`].join('\r\n') }
}
export function aperakProdat(orig: Last, o: { ok?: boolean; kod?: string; falt?: string; text?: string } = {}) {
  const bgm = orig.seg('BGM')[0], fr = orig.nad('FR'), doo = orig.nad('DO'), rader: string[] = []
  const lin = orig.seg('LIN')[0], li = orig.seg('RFF').find(s => s[1][0] === 'LI')
  rader.push(...(o.ok === false ? [`ERC+${o.kod ?? '42'}::260`, `FTX+AAO++${o.falt ?? '227'}::260+${esc(o.text ?? 'Felaktigt Kund-id')}`] : ['ERC+100::260', 'FTX+AAO+++OK']),
    ...(lin?.[3]?.[0] ? [`RFF+Z07:${lin[3][0]}`] : []), `RFF+LI:${esc(li![1][1])}`)
  return kuvert({ fran: orig.unb[3][0], till: orig.unb[2][0], app: orig.unb[7][0] }, 'APERAK:D:96A:UN:E2SE6A', ['BGM+++34', `DTM+137:${normaltid()}:203`,
    `RFF+ACW:${esc(bgm[2][0])}`, `NAD+FR+${doo}:160:SVK+++++++SE`, `NAD+DO+${fr}:160:SVK+++++++SE`, ...rader])
}
export type Period = { start: Date; slut: Date }
/** E66 med kvarts- eller timvärden. Alla tider i normaltid. */
export function e66(i: { p: Parter; roll: 'DDQ' | 'DGI'; anl: string; omrade: string; period: Period; varden: (n: number) => string; upplosningMin?: number; dok?: string; tx?: string; registrerad?: Date; kvalitet?: (n: number) => string | null }) {
  const min = i.upplosningMin ?? 15, antal = Math.round((i.period.slut.getTime() - i.period.start.getTime()) / 60000 / min)
  const dok = i.dok ?? nyRef('NE66', 18), tx = i.tx ?? nyRef('NTX', 18)
  const obs = Array.from({ length: antal }, (_, n) => { const k = i.kvalitet?.(n + 1); return [`SEQ++${n + 1}`, `QTY+136:${i.varden(n + 1)}`, ...(k ? [`STS+8+${k}`] : [])] }).flat()
  return { dok, tx, antal, ...kuvert(i.p, 'UTILTS:D:02B:UN:E5SE5A', [`BGM+E66::260+${dok}+9+AB`, `DTM+137:${normaltid()}:203`, 'DTM+735:?+0100:406', 'MKS+23+E02::260',
    `NAD+MS+${i.p.fran}:SVK:260`, `NAD+MR+${i.p.till}:SVK:260`, `NAD+${i.roll}`, `IDE+24+${tx}`, `LOC+172+${i.anl}::9`, `LOC+239+${i.omrade}:SVK:260`, 'LIN+++8716867000030:::9',
    `DTM+324:${normaltid(i.period.start)}${normaltid(i.period.slut)}:719`, `DTM+597:${normaltid(i.registrerad ?? i.period.slut)}:203`, `DTM+354:${min}:806`, 'STS+7++E23::260', 'MEA+AAZ++KWH',
    'CCI+++E12::260', 'CAV+E17::260', ...obs]) }
}
/** Egen läsare av EDIFACT. */
export type Last = { ra: string; segment: string[][][]; unb: string[][]; seg: (t: string) => string[][][]; nad: (q: string) => string | undefined; typ: string }
export function las(ra: string): Last {
  const text = ra.replace(/^\s*UNA.{6}/s, ''), segment: string[][][] = []
  let kompo = '', el: string[] = [], sg: string[][] = []
  for (let n = 0; n < text.length; n++) {
    const c = text[n]
    if (c === '?') { kompo += text[++n] ?? ''; continue }
    if (c === ':') { el.push(kompo); kompo = '' } else if (c === '+') { el.push(kompo); sg.push(el); el = []; kompo = '' }
    else if (c === "'") { el.push(kompo); sg.push(el); segment.push(sg); el = []; sg = []; kompo = '' }
    else if (c !== '\r' && c !== '\n') kompo += c
  }
  const seg = (t: string) => segment.filter(s => s[0][0] === t)
  return { ra, segment, unb: seg('UNB')[0], seg, nad: q => seg('NAD').find(s => s[1][0] === q)?.[2]?.[0], typ: seg('UNH')[0]?.[2]?.[0] }
}
/** Bygger om ett meddelande: ändrar segmenten mellan UNH och UNT och räknar om UNT. */
export function om(ra: string, fn: (s: string[]) => string[], unb: (s: string) => string = s => s) {
  const alla = ra.replace(/[\r\n]+/g, '').split(/(?<!\?)'(?=(?:UN|[A-Z]{3}\+)|$)/).filter(Boolean), una = alla[0].startsWith('UNA') ? ["UNA:+.? '"] : [], s = alla.filter(x => !/^UNA/.test(x) && x.trim())
  const unh = s[1].split('+')[1], kropp = fn(s.slice(2, -2))
  return [...una, unb(s[0]) + "'", s[1] + "'", ...kropp.map(x => x + "'"), `UNT+${kropp.length + 2}+${unh}'`, s.at(-1)! + "'"].join('\r\n')
}
const delar = (ra: string) => { let k: string[] = []; om(ra, s => (k = s)); return k }
/** Flera meddelanden (UNH) i samma kuvert. */
export function flerUnh(ras: string[]) {
  const s = ras[0].replace(/[\r\n]+/g, '').split("'").filter(x => x.trim()), unb = s.find(x => x.startsWith('UNB'))!, typ = s.find(x => x.startsWith('UNH'))!.split('+').slice(2).join('+'), ref = s.at(-1)!.split('+')[2]
  return ["UNA:+.? '", unb + "'", ...ras.flatMap((r, i) => { const k = delar(r); return [`UNH+${i + 1}+${typ}'`, ...k.map(x => x + "'"), `UNT+${k.length + 2}+${i + 1}'`] }), `UNZ+${ras.length}+${ref}'`].join('\r\n')
}
/** Flera anläggningar (LIN) i samma meddelande. */
export function flerLin(ras: string[], nummer = ras.map((_, i) => i + 1)) {
  return om(ras[0], s => [...s.slice(0, s.findIndex(x => x.startsWith('LIN'))), ...ras.flatMap((r, i) => { const k = delar(r); return k.slice(k.findIndex(x => x.startsWith('LIN'))).map(x => x.replace(/^LIN\+\d+/, `LIN+${nummer[i]}`)) })])
}
/** Valfritt PRODAT med en anläggning, efter exemplen i P bilaga 5. */
export function prodat(kod: string, p: Parter, objekt: string[][], bgm = nyRef(kod, 18)) { return { bgm, ...kuvert(p, PRODAT, [...huvud(kod, p, bgm), ...objekt.flat()]) } }
export const falt = { dag: (q: string, d: string) => `DTM+${q}:${dag(d)}:203`, par, ud, it, nu: () => normaltid() }
/** Flera transaktioner (IDE) i samma UTILTS. */
export function flerTx(ras: string[]) { return om(ras[0], s => [...s.slice(0, s.findIndex(x => x.startsWith('IDE'))), ...ras.flatMap(r => { const k = delar(r); return k.slice(k.findIndex(x => x.startsWith('IDE'))) })]) }
export function z14n(i: { p: Parter; li: string; status?: string }) { return prodat('Z14', i.p, [['LIN+1', ...par('Z13', 'Z96'), ...par('Z23', i.status ?? 'A76'), `RFF+LI:${esc(i.li)}`]]) }
export function z15(i: Bas & { slut: string; godkand: string; tillstand: string; typ?: string; status?: string; orsak?: string }) {
  return prodat('Z15', i.p, [[`LIN+1++${i.anl}:::9`, `DTM+693:${i.godkand}:203`, `DTM+164:${dag(i.slut)}:203`, ...par('Z13', i.typ ?? 'S17'), ...par('Z23', i.status ?? 'A75'), ...par('Z25', i.orsak ?? 'B79'), `RFF+Z05:${i.omrade}`, `RFF+LI:${esc(i.li)}`, `RFF+Z09:${esc(i.tillstand)}`, ud(i.kund, false)]])
}
