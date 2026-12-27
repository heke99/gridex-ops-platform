import { AUTHORITATIVE_EDIEL_GUIDES } from './guideRegistry'
import { prodatInboundUnhAccepted, prodatFieldRuleDate, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'

/** Databasens nycklar för de PRODAT-utgåvor som finns. En ny utgåva läggs till här och i databasens prodat_send_edition_v1. */
const RULE_PACK_KEYS = { '26A': '26.A:r3', '27A': '27.A:r1' } as const

/** Regelpaketet för PRODAT som gäller vid sändning. Dagen (svensk tid) väljs av regelregistret. */
export function prodatRulePackEdition(asOf: Date = new Date()): { guideVersion: string; guideRevision: string } {
  const version = selectRulebookVersion({ family: 'PRODAT', asOf }).selectedVersion
  if (!Object.hasOwn(RULE_PACK_KEYS, version)) throw new Error(`ediel_prodat_rule_pack_edition_unknown:${version}`)
  const [guideVersion, guideRevision] = RULE_PACK_KEYS[version as keyof typeof RULE_PACK_KEYS].split(':r')
  return { guideVersion, guideRevision }
}

/** Utgåvan som rutter och utkast anger den, till exempel 26A. */
export function prodatRouteEdition(asOf: Date = new Date()): string {
  return prodatRulePackEdition(asOf).guideVersion.replace('.', '')
}

/** Koden i UNH för en utgåva som anges som 26A eller 27A. Andra värden är redan en kod och lämnas som de är. */
export function prodatEditionAssociation(version: string): string {
  if (!Object.hasOwn(RULE_PACK_KEYS, version)) return version
  const guide = AUTHORITATIVE_EDIEL_GUIDES.find(g => g.family === 'PRODAT' && g.guideRevision.replace('-', '') === version)
  if (!guide?.associationAssignedCode) throw new Error('prodat_catalog_guide_missing')
  return guide.associationAssignedCode
}

/** Z08LK i någon av de kända utgåvorna. Databasen avgör vilken av dem som får sändas i dag. */
export function isKnownZ08LkProfileKey(key: string | null | undefined): boolean {
  return Object.values(RULE_PACK_KEYS).some((edition) => key === `PRODAT:Z08:LK:${edition}`)
}

/** Databasens nej till en utgången PRODAT-utgåva, med orsaken till handläggaren. Anropet har rullats tillbaka och inget har sänts. */
export function prodatEditionExpired(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const { code, message, hint } = error as { code?: unknown; message?: unknown; hint?: unknown }
  if (code !== '23514' || message !== 'outbound_dispatch_prodat_edition_expired') return null
  return `${message}: ${typeof hint === 'string' && hint.trim() ? hint.trim() : 'Meddelandet är skrivet med en PRODAT-utgåva som inte gäller i dag. Gör ett nytt underlag.'}`
}

/** One catalog view for a chosen day, including historical guide scopes. */
export function prodatCatalogEdition(asOf: Date = new Date()) {
  const pack = prodatRulePackEdition(asOf)
  const guide = AUTHORITATIVE_EDIEL_GUIDES.find(g => g.family === 'PRODAT' && g.guideRevision.replace('-', '.') === pack.guideVersion)
  if (!guide?.associationAssignedCode) throw new Error('prodat_catalog_guide_missing')
  return { ...pack, associationAssignedCode: guide.associationAssignedCode, effectiveFrom: guide.effectiveFrom, document: guide.documentName }
}

/** The physical UNH edition selects the original's fields only after receipt
 * qualifies. During the overlap this can differ from today's send edition. */
export function receivedProdatEditionDate(type: readonly string[], receivedDay: string): string | null {
  if (!prodatInboundUnhAccepted(type, receivedDay)) return null
  return prodatFieldRuleDate(type[4], receivedDay) ?? receivedDay
}

/** Only a registered pair can attest a received original. No date selection here. */
export function registeredProdatGuide(guide: { guideRevision: string; associationAssignedCode: string | null }, association: string | null): boolean {
  return !!association && guide.associationAssignedCode === association
    && AUTHORITATIVE_EDIEL_GUIDES.some(g => g.family === 'PRODAT' && g.guideRevision === guide.guideRevision
      && g.associationAssignedCode === association)
}
