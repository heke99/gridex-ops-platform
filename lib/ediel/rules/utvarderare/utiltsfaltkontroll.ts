// Utvärderaren `utiltsfaltkontroll`: prövar ett mottaget UTILTS-fält mot regelns data
// (kodlista, obligatoriskt fält, datum som inte får ligga i framtiden eller
// tillåtna par av värden). Betrodd infrastruktur; regler väljer den som data.
// PRODAT-mottagningen har en egen utvärderare (`faltkontroll`) med andra parametrar
// och andra fakta; de två delar inte namn, så att ingen mottagning läser den andras regler.
//
//   utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' | 'obligatorisk' | 'ejFramtid' | 'tillatnaPar' | 'lika' | 'inomPeriod' }
//   params per period: {
//     falt: '<fältnummer i APERAK, A904>',
//     niva: 'huvud' | 'transaktion',
//     utdrag: { ... },                        // var mottagningen läser fältet (data för mottagningskoden)
//     koder?: [...],                          // kodlista: tillåtna värden
//     koderPerTyp?: { '<typ>': [...] },       // kodlista: tillåtna värden per meddelandetyp
//     par?: [[a, b], ...],                    // tillatnaPar: tillåtna par
//   }
//
// Fakta (mottagningskoden läser dem ur meddelandet enligt params.utdrag):
//   kodlista:     { varden: string[], typ?: string }   // bara närvarande värden; saknat fält prövas inte här
//   obligatorisk: { varden: string[] }                 // minst ett icke-tomt värde krävs
//   ejFramtid:    { tider: string[], mottagen: string } // zonade tidpunkter; ingen får ligga efter mottagen
//   tillatnaPar:  { par: [string, string][] }          // varje par ska finnas i params.par
//   lika:         { par: [string, string][] }          // varje par ska ha två lika värden
//   inomPeriod:   { fran, till, leveransFran, leveransTill? } // zonade tidpunkter; perioden ska ligga inom leveransen
//   inteSenareAn: { par: [tid, grans][] }               // zonade tidpunkter; tid får inte ligga efter grans
//
// Utfall: pass, fail (detalj: orsak och varde) eller not_applicable (inget att pröva).
// Ren: ingen klocka och ingen I/O. Fakta är kopierade och frysta av registret.

import type { Period, Regel, Utfall } from '../defineRule'
import { instant } from '../tid'

const KONTROLLER: readonly string[] = Object.freeze(['kodlista', 'obligatorisk', 'ejFramtid', 'tillatnaPar', 'lika', 'inomPeriod', 'inteSenareAn'])
const NIVAER: readonly string[] = Object.freeze(['huvud', 'transaktion'])

const arStrangar = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const arPar = (value: unknown): value is readonly (readonly [string, string])[] =>
  Array.isArray(value) && value.every((item) => arStrangar(item) && item.length === 2)

function faktum(fakta: Readonly<Record<string, unknown>>, falt: string): unknown {
  return Object.hasOwn(fakta, falt) ? fakta[falt] : undefined
}

function fail(orsak: string, varde: string): Utfall {
  return { status: 'fail', detalj: Object.freeze({ orsak, varde }) }
}

function tillatnaKoder(params: Period['params'], typ: unknown): readonly string[] | null {
  if (arStrangar(params.koder)) return params.koder
  const perTyp = params.koderPerTyp
  if (perTyp && typeof perTyp === 'object' && !Array.isArray(perTyp) && typeof typ === 'string' && Object.hasOwn(perTyp, typ)) {
    const koder = (perTyp as Readonly<Record<string, unknown>>)[typ]
    return arStrangar(koder) ? koder : null
  }
  return null
}

export function validera(rule: Regel): string[] {
  const fel: string[] = []
  const kontroll = rule.utvardering.kontroll
  if (typeof kontroll !== 'string' || !KONTROLLER.includes(kontroll)) fel.push(`utiltsfaltkontroll: okänd kontroll ${String(kontroll)}`)
  const ovriga = Object.keys(rule.utvardering).filter((key) => key !== 'typ' && key !== 'kontroll')
  if (ovriga.length) fel.push(`utiltsfaltkontroll tar bara kontroll (${ovriga.join(', ')})`)
  rule.perioder.forEach((period, index) => {
    const p = period.params
    const namn = `period ${index + 1}`
    if (typeof p.falt !== 'string' || p.falt.trim() === '') fel.push(`${namn}: falt saknas`)
    if (typeof p.niva !== 'string' || !NIVAER.includes(p.niva)) fel.push(`${namn}: niva ska vara huvud eller transaktion`)
    if (!p.utdrag || typeof p.utdrag !== 'object' || Array.isArray(p.utdrag)) fel.push(`${namn}: utdrag saknas`)
    if (kontroll === 'kodlista') {
      const perTyp = p.koderPerTyp
      const perTypOk =
        perTyp !== undefined &&
        typeof perTyp === 'object' &&
        perTyp !== null &&
        !Array.isArray(perTyp) &&
        Object.values(perTyp).every((koder) => arStrangar(koder) && koder.length > 0)
      if (!(arStrangar(p.koder) && p.koder.length > 0) && !perTypOk) fel.push(`${namn}: kodlista kräver koder eller koderPerTyp`)
    }
    if (kontroll === 'tillatnaPar' && !(arPar(p.par) && p.par.length > 0)) fel.push(`${namn}: tillatnaPar kräver par`)
  })
  return fel
}

export function utvardera(rule: Regel, fakta: Readonly<Record<string, unknown>>, params: Period['params']): Utfall {
  const kontroll = rule.utvardering.kontroll
  if (kontroll === 'kodlista') {
    const varden = faktum(fakta, 'varden')
    if (!arStrangar(varden)) throw new Error(`ediel_rule_invalid_facts:${rule.id}`)
    if (varden.length === 0) return { status: 'not_applicable' }
    const koder = tillatnaKoder(params, faktum(fakta, 'typ'))
    if (!koder) return { status: 'not_applicable' }
    const fel = varden.find((varde) => !koder.includes(varde))
    return fel === undefined ? { status: 'pass' } : fail('kod_ej_tillaten', fel)
  }
  if (kontroll === 'obligatorisk') {
    const varden = faktum(fakta, 'varden')
    if (!arStrangar(varden)) throw new Error(`ediel_rule_invalid_facts:${rule.id}`)
    return varden.some((varde) => varde.trim() !== '') ? { status: 'pass' } : fail('saknas', '')
  }
  if (kontroll === 'ejFramtid') {
    const tider = faktum(fakta, 'tider')
    const mottagen = faktum(fakta, 'mottagen')
    if (!arStrangar(tider)) throw new Error(`ediel_rule_invalid_facts:${rule.id}`)
    if (tider.length === 0 || mottagen === undefined || mottagen === null) return { status: 'not_applicable' }
    const grans = instant(mottagen).epochMs
    const fel = tider.find((tid) => instant(tid).epochMs > grans)
    return fel === undefined ? { status: 'pass' } : fail('framtida_tid', fel)
  }
  if (kontroll === 'tillatnaPar' || kontroll === 'lika') {
    const par = faktum(fakta, 'par')
    if (!arPar(par)) throw new Error(`ediel_rule_invalid_facts:${rule.id}`)
    if (par.length === 0) return { status: 'not_applicable' }
    const tillatna = arPar(params.par) ? params.par : []
    const fel =
      kontroll === 'lika'
        ? par.find(([a, b]) => a !== b)
        : par.find(([a, b]) => !tillatna.some(([x, y]) => x === a && y === b))
    return fel === undefined ? { status: 'pass' } : fail(kontroll === 'lika' ? 'olika_varden' : 'par_ej_tillatet', fel.join(':'))
  }
  if (kontroll === 'inomPeriod') {
    const fran = faktum(fakta, 'fran')
    const till = faktum(fakta, 'till')
    const leveransFran = faktum(fakta, 'leveransFran')
    const leveransTill = faktum(fakta, 'leveransTill')
    if (fran === undefined || till === undefined || leveransFran === undefined || leveransFran === null) return { status: 'not_applicable' }
    const utanfor =
      instant(fran).epochMs < instant(leveransFran).epochMs ||
      (leveransTill !== undefined && leveransTill !== null && instant(till).epochMs > instant(leveransTill).epochMs)
    return utanfor ? fail('utanfor_leverans', `${String(fran)}/${String(till)}`) : { status: 'pass' }
  }
  if (kontroll === 'inteSenareAn') {
    const par = faktum(fakta, 'par')
    if (!arPar(par)) throw new Error(`ediel_rule_invalid_facts:${rule.id}`)
    if (par.length === 0) return { status: 'not_applicable' }
    const fel = par.find(([tid, grans]) => instant(tid).epochMs > instant(grans).epochMs)
    return fel === undefined ? { status: 'pass' } : fail('senare_an_grans', fel.join('>'))
  }
  throw new Error(`ediel_rule_unknown_check:${rule.id}:${String(kontroll)}`)
}
