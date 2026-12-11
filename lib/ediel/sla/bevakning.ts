// Bevakningar i läget logg (rättningsplanen steg 11):
// - G-BEVAKNING-PATAL: saknas kvittens på ett eget meddelande ska mottagaren uppmärksammas
//   inom tre vardagar (EIFS 2025:1 1 kap. 4 §). Ankare: kvittensfristens slut.
// - G-INTERN-BEVAKNING: egen E73/E74 utan avtalad svarstid får en intern påminnelse efter
//   fem vardagar (beslut E40).
// - G2-E73-SVAR: ERR, negativ APERAK eller ett E66 som inte täcker hela begäran registreras
//   som besvarad utan (alla) data, larmar, och de saknade delperioderna efterfrågas igen.
// Ren: ingen klocka och ingen I/O; reglerna och deras läge kommer ur registret.

import { evaluateRule, type RegelResultat } from '@/lib/ediel/rules/registry'

/** Påtal av utebliven kvittens: frist tre vardagar från kvittensfristens slut. */
export function kvittensPatalUtfall(input: { kvittensFristAt: string; kvittensAt?: string | null; patalAt?: string | null; kontrolleradAt: string }): RegelResultat | null {
  if (input.kvittensAt && Date.parse(input.kvittensAt) <= Date.parse(input.kvittensFristAt)) return null
  return evaluateRule('KVITTENS-PATAL-FRIST', { patalAt: input.patalAt ?? null, kontrolleradAt: input.kontrolleradAt }, input.kvittensFristAt)
}

/** Intern svarsbevakning för egen E73/E74 utan avtalad svarstid (fem vardagar från sändning). */
export function e73InternSvarsfrist(input: { sentAt: string; svarAt?: string | null; kontrolleradAt: string }): RegelResultat {
  return evaluateRule('E73-INTERN-SVARSFRIST', { svarAt: input.svarAt ?? null, kontrolleradAt: input.kontrolleradAt }, input.sentAt)
}

export type E73Svar = 'ERR' | 'APERAK_NEGATIV' | 'E66'

/** Svaret på egen E73: besvarad, delvis besvarad (saknade delperioder) eller besvarad utan data. */
export function e73SvarUtfall(input: { svar: E73Svar; begard: readonly [string, string]; tackt?: readonly (readonly [string, string])[]; at: string }): {
  status: 'besvarad' | 'delvis_besvarad' | 'besvarad_utan_data'
  saknade: [string, string][]
  regel: RegelResultat
} {
  const [fran, till] = input.begard
  const saknade: [string, string][] = []
  if (input.svar !== 'E66') saknade.push([fran, till])
  else {
    let tackt = fran
    for (const [a, b] of [...(input.tackt ?? [])].sort((x, y) => Date.parse(x[0]) - Date.parse(y[0]))) {
      if (Date.parse(b) <= Date.parse(tackt)) continue
      if (Date.parse(a) > Date.parse(tackt)) saknade.push([tackt, Date.parse(a) < Date.parse(till) ? a : till])
      tackt = Date.parse(b) > Date.parse(tackt) ? b : tackt
      if (Date.parse(tackt) >= Date.parse(till)) break
    }
    if (Date.parse(tackt) < Date.parse(till)) saknade.push([tackt, till])
  }
  const status = input.svar !== 'E66' ? 'besvarad_utan_data' : saknade.length ? 'delvis_besvarad' : 'besvarad'
  return { status, saknade, regel: evaluateRule('E73-SVAR-DATA', { finns: saknade.length === 0 }, input.at) }
}
