// Utvärderaren `faltkontroll`: prövar värdet i ett mottaget eller byggt
// PRODAT-fält mot regelns parametrar. Betrodd infrastruktur; regler väljer
// kontrollen som data:
//
//   utvardering: { typ: 'faltkontroll', kontroll: '<namn>' }
//   params per period: { falt: '<fältnummer>', plats: '<fysisk plats>', ... }
//
// Fältet läses av mottagaren (lib/ediel/prodat/mottagning/registerregler.ts)
// ur den fysiska platsen i params.plats; utvärderaren ser bara fakta:
//
//   kodlista          fakta { varden: string[] }        params { tillatna: string[] }
//   monster           fakta { varden: string[] }        params { monster: string } (reguljärt uttryck)
//   storreAnNoll      fakta { varden: string[] }
//   maxAntal          fakta { antal: number }           params { max: number }
//   likaMed           fakta { varde, annat }            värdena ska vara lika när båda finns
//   skildFran         fakta { varde, annat }            värdena får inte vara lika
//   inteEfter         fakta { tidpunkter: string[] }    ingen tidpunkt får ligga efter `at`
//   klockslag         fakta { varden: string[] }        params { klockslag: 'HHMM' } (format 203)
//   giltigtDatum      fakta { varden: string[] }        CCYYMMDDHHMM (format 203) med giltigt datum
//   kundId            fakta { poster: [{ varde, kod }] } params { format: { '<1131>/<3055>': 'orgnr' | 'personnummer' | 'fodelsedatum' | 'fritt' } }
//   produktFranDatum  fakta { varden, datum }           params { fran: { '<kod>': 'ÅÅÅÅ-MM-DD' } }
//   krav              fakta { finns: boolean }          params { saknas: 'inget_fel' | 'fel', extra?: 'ignoreras' }
//                     (extra = ignoreras: ett medskickat värde i det oanvända fältet ger inget fel)
//   produkttabell     fakta { produkt, kontext: { '<fält>': string[] } }
//                     params { tabell: { '<produkt>': { '<fält>': string[] } }, giltiga: { '<fält>': string[] },
//                              alltidTillatna?: { '<fält>': string[] } }
//                     Produkten ska finnas i tabellen, och angivna giltiga kontextvärden ska höra till
//                     produkten. Värden utanför giltiga prövas av fältets egen kodlista, inte här.
//
// Utfall: not_applicable när fältet saknas (utom krav), annars pass eller fail
// med detalj { falt, varde }. Ren: ingen klocka och ingen I/O.

import type { Data, Period, Regel, Utfall } from '../defineRule'
import { type Instant, toInstant } from '../tid'

type Params = Period['params']
type Fakta = Readonly<Record<string, unknown>>

const KONTROLLER = Object.freeze([
  'kodlista',
  'monster',
  'storreAnNoll',
  'maxAntal',
  'likaMed',
  'skildFran',
  'inteEfter',
  'klockslag',
  'giltigtDatum',
  'kundId',
  'produktFranDatum',
  'krav',
  'produkttabell',
] as const)
type Kontroll = (typeof KONTROLLER)[number]
const KUNDFORMAT = Object.freeze(['orgnr', 'personnummer', 'fodelsedatum', 'fritt'])
const DATUM = /^\d{4}-\d{2}-\d{2}$/

/** Läser ett faktafält bara om det är fältets eget värde (aldrig via prototypen). */
function faktum(fakta: Fakta, falt: string): unknown {
  return Object.hasOwn(fakta, falt) ? fakta[falt] : undefined
}

function strangar(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function strangLista(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.length > 0)
}

function kontrollFor(rule: Regel): Kontroll | null {
  const k = rule.utvardering.kontroll
  return typeof k === 'string' && (KONTROLLER as readonly string[]).includes(k) ? (k as Kontroll) : null
}

function giltigDag(ar: number, manad: number, dag: number): boolean {
  if (manad < 1 || manad > 12 || dag < 1) return false
  const skott = (ar % 4 === 0 && ar % 100 !== 0) || ar % 400 === 0
  const dagar = [31, skott ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][manad - 1]
  return dag <= dagar
}

/** CCYYMMDD med giltigt kalenderdatum. */
function giltigtDatum8(text: string): boolean {
  if (!/^\d{8}$/.test(text)) return false
  return giltigDag(Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6, 8)))
}

/** CCYYMMDDHHMM (format 203) med giltigt datum och klockslag. */
function giltigTidpunkt12(text: string): boolean {
  if (!/^\d{12}$/.test(text) || !giltigtDatum8(text.slice(0, 8))) return false
  return Number(text.slice(8, 10)) <= 23 && Number(text.slice(10, 12)) <= 59
}

/** Kontrollsiffra enligt Luhn (modulus 10) över tio siffror. */
function luhn10(siffror: string): boolean {
  if (!/^\d{10}$/.test(siffror)) return false
  let summa = 0
  for (let i = 0; i < 10; i += 1) {
    let v = Number(siffror[i]) * (i % 2 === 0 ? 2 : 1)
    if (v > 9) v -= 9
    summa += v
  }
  return summa % 10 === 0
}

function kundIdGiltigt(format: string, varde: string): boolean {
  if (format === 'orgnr') return luhn10(varde)
  if (format === 'personnummer') return /^\d{12}$/.test(varde) && luhn10(varde.slice(2))
  if (format === 'fodelsedatum') return giltigtDatum8(varde)
  return varde.trim().length > 0
}

const fel = (falt: unknown, varde: string): Utfall => ({ status: 'fail', detalj: { falt: String(falt ?? ''), varde } })
const PASS: Utfall = Object.freeze({ status: 'pass' })
const EJ: Utfall = Object.freeze({ status: 'not_applicable' })

export function validera(rule: Regel): string[] {
  const felLista: string[] = []
  const nycklar = Object.keys(rule.utvardering).filter((k) => k !== 'typ' && k !== 'kontroll')
  if (nycklar.length) felLista.push(`faltkontroll tar bara kontroll (${nycklar.join(', ')})`)
  const kontroll = kontrollFor(rule)
  if (!kontroll) return [...felLista, `okänd kontroll ${String(rule.utvardering.kontroll)}`]
  rule.perioder.forEach((period, index) => {
    const p = period.params
    const namn = `period ${index + 1}`
    if (typeof p.falt !== 'string' || !p.falt) felLista.push(`${namn}: falt saknas`)
    if (typeof p.plats !== 'string' || !p.plats) felLista.push(`${namn}: plats saknas`)
    if (kontroll === 'kodlista' && !strangLista(p.tillatna)) felLista.push(`${namn}: tillatna saknas`)
    if (kontroll === 'monster') {
      if (typeof p.monster !== 'string') felLista.push(`${namn}: monster saknas`)
      else {
        try {
          new RegExp(p.monster)
        } catch {
          felLista.push(`${namn}: monster är inte ett giltigt uttryck`)
        }
      }
    }
    if (kontroll === 'maxAntal' && !(Number.isInteger(p.max) && (p.max as number) >= 0)) felLista.push(`${namn}: max saknas`)
    if ((kontroll === 'likaMed' || kontroll === 'skildFran') && (typeof p.annanPlats !== 'string' || typeof p.annatFalt !== 'string')) {
      felLista.push(`${namn}: annanPlats och annatFalt krävs`)
    }
    if (kontroll === 'klockslag' && !(typeof p.klockslag === 'string' && /^\d{4}$/.test(p.klockslag))) felLista.push(`${namn}: klockslag saknas`)
    if (kontroll === 'kundId') {
      const format = p.format
      if (!format || typeof format !== 'object' || Array.isArray(format) || !Object.keys(format).length
        || Object.values(format).some((v) => !KUNDFORMAT.includes(String(v)))) felLista.push(`${namn}: format saknas eller är okänt`)
    }
    if (kontroll === 'produktFranDatum') {
      const fran = p.fran
      if (!fran || typeof fran !== 'object' || Array.isArray(fran) || !Object.keys(fran).length
        || Object.values(fran).some((v) => typeof v !== 'string' || !DATUM.test(v))) felLista.push(`${namn}: fran saknas`)
    }
    if (kontroll === 'krav' && !['inget_fel', 'fel'].includes(String(p.saknas))) felLista.push(`${namn}: saknas ska vara inget_fel eller fel`)
    if (kontroll === 'krav' && p.extra !== undefined && p.extra !== 'ignoreras') felLista.push(`${namn}: extra ska vara ignoreras`)
    if (kontroll === 'produkttabell') {
      const tabell = p.tabell
      const giltiga = p.giltiga
      const listor = (v: unknown) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every(strangLista)
      if (!tabell || typeof tabell !== 'object' || Array.isArray(tabell) || !Object.keys(tabell).length || !Object.values(tabell).every(listor)) {
        felLista.push(`${namn}: tabell saknas`)
      }
      if (!listor(giltiga) || !Object.keys(giltiga as object).length) felLista.push(`${namn}: giltiga saknas`)
      if (p.alltidTillatna !== undefined && !listor(p.alltidTillatna)) felLista.push(`${namn}: alltidTillatna är ogiltig`)
    }
  })
  return felLista
}

export function utvardera(rule: Regel, fakta: Fakta, params: Params, at: Instant): Utfall {
  const kontroll = kontrollFor(rule)
  const falt = params.falt
  const varden = strangar(faktum(fakta, 'varden'))
  switch (kontroll) {
    case 'kodlista': {
      if (!varden.length) return EJ
      const tillatna = params.tillatna as readonly Data[]
      const fallerar = varden.find((v) => !tillatna.includes(v))
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'monster': {
      if (!varden.length) return EJ
      const uttryck = new RegExp(params.monster as string)
      const fallerar = varden.find((v) => !uttryck.test(v))
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'storreAnNoll': {
      if (!varden.length) return EJ
      const fallerar = varden.find((v) => !/^\d+(?:[.,]\d+)?$/.test(v) || Number(v.replace(',', '.')) <= 0)
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'maxAntal': {
      const antal = faktum(fakta, 'antal')
      if (typeof antal !== 'number' || antal === 0) return EJ
      return antal <= (params.max as number) ? PASS : fel(falt, String(antal))
    }
    case 'likaMed':
    case 'skildFran': {
      const varde = faktum(fakta, 'varde')
      const annat = faktum(fakta, 'annat')
      if (typeof varde !== 'string' || typeof annat !== 'string' || !varde || !annat) return EJ
      const lika = varde === annat
      return (kontroll === 'likaMed') === lika ? PASS : fel(falt, varde)
    }
    case 'inteEfter': {
      const tidpunkter = strangar(faktum(fakta, 'tidpunkter'))
      if (!tidpunkter.length) return EJ
      const fallerar = tidpunkter.find((t) => toInstant(t).getTime() > at.epochMs)
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'klockslag': {
      if (!varden.length) return EJ
      const fallerar = varden.find((v) => !/^\d{12}$/.test(v) || v.slice(8) !== params.klockslag)
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'giltigtDatum': {
      if (!varden.length) return EJ
      const fallerar = varden.find((v) => !giltigTidpunkt12(v))
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'kundId': {
      const poster = faktum(fakta, 'poster')
      if (!Array.isArray(poster) || !poster.length) return EJ
      const format = params.format as Readonly<Record<string, string>>
      for (const post of poster as readonly Readonly<Record<string, unknown>>[]) {
        const varde = typeof post?.varde === 'string' ? post.varde : ''
        const kod = typeof post?.kod === 'string' ? post.kod : ''
        const typ = Object.hasOwn(format, kod) ? format[kod] : null
        // En okänd kvalificerare prövas inte här (1131/3055 har egen kontroll).
        if (typ !== null && !kundIdGiltigt(typ, varde)) return fel(falt, varde)
      }
      return PASS
    }
    case 'produktFranDatum': {
      const datum = faktum(fakta, 'datum')
      if (!varden.length || typeof datum !== 'string' || !DATUM.test(datum)) return EJ
      const fran = params.fran as Readonly<Record<string, string>>
      const fallerar = varden.find((v) => Object.hasOwn(fran, v) && datum < fran[v])
      return fallerar === undefined ? PASS : fel(falt, fallerar)
    }
    case 'produkttabell': {
      const produkt = faktum(fakta, 'produkt')
      if (typeof produkt !== 'string' || !produkt) return EJ
      const tabell = params.tabell as Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
      if (!Object.hasOwn(tabell, produkt)) return { status: 'fail', detalj: { falt: String(falt ?? ''), varde: produkt, orsak: 'okand_produkt' } }
      const rad = tabell[produkt]
      const giltiga = params.giltiga as Readonly<Record<string, readonly string[]>>
      const alltid = (params.alltidTillatna ?? {}) as Readonly<Record<string, readonly string[]>>
      const kontext = faktum(fakta, 'kontext')
      const angivet = kontext && typeof kontext === 'object' && !Array.isArray(kontext) ? (kontext as Readonly<Record<string, unknown>>) : {}
      for (const [kontextFalt, tillatna] of Object.entries(rad)) {
        for (const varde of strangar(Object.hasOwn(angivet, kontextFalt) ? angivet[kontextFalt] : undefined)) {
          if (!(giltiga[kontextFalt] ?? []).includes(varde)) continue
          if ((alltid[kontextFalt] ?? []).includes(varde) || tillatna.includes(varde)) continue
          return { status: 'fail', detalj: { falt: String(falt ?? ''), varde: produkt, orsak: 'oforenlig', kontextFalt, kontextVarde: varde } }
        }
      }
      return PASS
    }
    case 'krav': {
      if (faktum(fakta, 'finns') === true) return PASS
      return params.saknas === 'inget_fel' ? PASS : { status: 'fail', detalj: { falt: String(falt ?? ''), varde: '' } }
    }
    default:
      return EJ
  }
}
