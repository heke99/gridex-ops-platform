// Produktkod (242) i Z06: fysisk placering och produkttabellen ur regelregistret.
//
// Ersätter lib/ediel/rulebook/prodatProductScope.ts (steg 6, en fältkälla).
// Produkttabellen (produkt → tillåten mätmetod 217 och avräkningsmetod 254)
// är regeln PRODAT-MOTT-Z06-242-PRODUKTTABELL i registret. Den här modulen
// läser bara den fysiska placeringen:
//
// - produktparet hör till första registrets SG14 före RFF/NAD (P 26.A r4 s. 20, 68–69);
// - vid mottagning ignoreras produktkod i register 2 och senare (P 26.A r4 s. 16, 117;
//   T 24.A r7 §7.5) och extra värden i de oanvända komponenterna 7111, 1131 och 3055
//   (X i C889, T 24.A r7 §7.5 s. 37). Vid sändning är de fortfarande fel;
// - ett 217- eller 254-värde utanför fältets kodlista prövas av fältets egen regel
//   (A904 217 respektive 254), inte här.

import { prodatComponentEvidence } from '@/lib/ediel/prodat/prodatFailureEvidence'
import { prodatTokenFieldDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { segmentComposite, segmentElementCount, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { parseUna, type EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { prodatRegisterGroups, prodatRegisterMessageSegments } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { evaluateRule, rulesForStage } from '@/lib/ediel/rules/registry'
import type { Regel } from '@/lib/ediel/rules/defineRule'
import type { FieldMatrixEvaluationInput, RulebookFieldRule } from '@/lib/ediel/rulebook/fieldMatrix'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'

const KONTEXT: readonly { readonly falt: string; readonly kvalificerare: string }[] = Object.freeze([
  { falt: '217', kvalificerare: 'Z04' },
  { falt: '254', kvalificerare: 'Z15' },
])

function hasPopulatedTrailingElements(segment: EdifactTokenizedSegment, last: number, una: EdifactServiceStringAdvice): boolean {
  for (let element = last + 1; element <= segmentElementCount(segment, una); element += 1) {
    if (segmentComposite(segment, element, una).some(part => part.trim())) return true
  }
  return false
}

const kvalificerare = (token: EdifactTokenizedSegment, una: EdifactServiceStringAdvice) => segmentComposite(token, 2, una)[0]?.trim().toUpperCase()

/**
 * Bedömningstidpunkten: uttrycklig, annars meddelandets dokumentdatum (DTM+137) mitt på dagen.
 * Ett eget meddelande som byggs utan datum bedöms när det byggs (nu). Ett mottaget fragment
 * utan tidpunkt får ingen (fail closed).
 */
function bedomningstid(input: FieldMatrixEvaluationInput, tokens: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice, inbound: boolean): string | null {
  if (input.bedomningstid) return input.bedomningstid
  const dtm = tokens.find(token => token.tag === 'DTM' && segmentComposite(token, 1, una)[0] === '137')
  const varde = dtm ? segmentComposite(dtm, 1, una)[1] ?? '' : ''
  if (/^\d{8}/.test(varde)) return `${varde.slice(0, 4)}-${varde.slice(4, 6)}-${varde.slice(6, 8)}T12:00:00+01:00`
  return inbound ? null : new Date().toISOString()
}

function produkttabell(at: string | null, riktning: 'tar_emot' | 'skickar'): Regel | null {
  if (!at) return null
  return rulesForStage('validering', { familj: 'PRODAT', meddelande: 'PRODAT Z06', riktning, ursprung: 'handskriven' }, at)
    .find(rule => rule.utvardering.typ === 'faltkontroll' && rule.utvardering.kontroll === 'produkttabell') ?? null
}

/** Objektets egna 217- och 254-värden i första registrets gemensamma del (före RFF/NAD). */
function kontextVarden(scope: readonly EdifactTokenizedSegment[], una: EdifactServiceStringAdvice): { varden: Record<string, string[]>; flera: boolean } {
  const parent = scope.findIndex(token => ['RFF', 'NAD'].includes(token.tag))
  const common = parent < 0 ? scope : scope.slice(0, parent)
  const varden: Record<string, string[]> = {}
  let flera = false
  for (const { falt, kvalificerare: kval } of KONTEXT) {
    const cci = scope.filter(token => token.tag === 'CCI' && kvalificerare(token, una) === kval)
    const v = common.flatMap((token, index) => token.tag === 'CCI' && kvalificerare(token, una) === kval && common[index + 1]?.tag === 'CAV'
      ? [(segmentComposite(common[index + 1], 1, una)[0] ?? '').trim().toUpperCase()].filter(Boolean) : [])
    if (cci.length > 1 || (cci.length === 1 && v.length !== 1)) flera = true
    varden[falt] = v
  }
  return { varden, flera }
}

/** Inspect all supplied Z06 product pairs BEFORE first-register narrowing.
 * P p68: field242 is first7110, field506 is second7110 (not used in Z06).
 * SG14 precedes RFF/party groups; other objects/registers cannot supply it.
 */
export function validateProdatProductScope(
  input: FieldMatrixEvaluationInput,
  rules: readonly RulebookFieldRule[],
  direction?: string,
): EdielRulebookIssue[] {
  if (input.code !== 'Z06' || !rules.some(rule => rule.fieldNumber === '242')) return []
  const inbound = direction === 'inbound'
  const una = input.una ?? parseUna(null)
  const { groups, tokens } = prodatRegisterGroups(prodatRegisterMessageSegments(input.rawSegments ?? [], una), una, input.code)
  // Utan bedömningstidpunkt finns ingen gällande produkttabell: produkten kan inte godtas (fail closed).
  const at = bedomningstid(input, tokens, una, inbound)
  const regel = produkttabell(at, inbound ? 'tar_emot' : 'skickar')
  const scopes = groups.filter(group => !group.validRegisterChain || group.registerPosition === 1).map(group => group.segments)
  if (!groups.length && !tokens.some(token => ['UNB', 'UNH', 'BGM', 'NAD', 'RFF'].includes(token.tag))) scopes.push(tokens)
  // Mottagning: produktkod i register 2 och senare ignoreras.
  const senare = new Set(inbound ? groups.filter(group => group.validRegisterChain && group.registerPosition > 1).flatMap(group => group.segments.map(token => token.index)) : [])
  const permitted = new Map<number, EdifactTokenizedSegment[]>()
  const duplicates = new Set<number>()
  for (const scope of scopes) {
    const pairs: number[] = []
    for (const token of scope) {
      if (['NAD', 'RFF'].includes(token.tag)) break
      if (token.tag === 'CCI' && kvalificerare(token, una) === 'Z14') {
        const cav = scope[scope.indexOf(token) + 1], parts = cav?.tag === 'CAV' ? segmentComposite(cav, 1, una) : []
        if (!inbound || parts[3]?.trim() || !parts[4]?.trim()) pairs.push(token.index)
      }
    }
    for (const index of pairs) {
      permitted.set(index, scope)
      if (pairs.length > 1) duplicates.add(index)
    }
  }
  // Mottagning: 7111, 1131 och 3055 är oanvända (X) i produktparet och prövas inte.
  const forstaAnvanda = inbound ? 3 : 0
  return tokens.flatMap((token, index): EdielRulebookIssue[] => {
    const descriptor = segmentComposite(token, 2, una)
    if (token.tag !== 'CCI' || descriptor[0]?.trim().toUpperCase() !== 'Z14') return []
    if (senare.has(token.index)) return []
    const cav = tokens[index + 1]
    const parts = cav?.tag === 'CAV' ? segmentComposite(cav, 1, una) : []
    if (inbound && !parts[3]?.trim() && parts[4]?.trim()) return []
    const value = parts[3]?.trim().toUpperCase() ?? ''
    const scope = permitted.get(token.index)
    const misplaced = !scope
    const kontext = scope ? kontextVarden(scope, una) : null
    const tabell = regel && at && value
      ? evaluateRule(regel.id, { produkt: value, kontext: kontext?.varden ?? {} }, at).utfall
      : null
    const okandProdukt = tabell?.status === 'fail' && tabell.detalj?.orsak === 'okand_produkt'
    const unusedFault = parts.slice(forstaAnvanda, 3).some((part, i) => (forstaAnvanda + i === 2 ? part.length > 3 : Boolean(part.trim())))
    const malformed = duplicates.has(token.index) || !value || okandProdukt || regel === null
      || segmentComposite(token, 1, una).some(part => part.trim()) || descriptor.slice(1).some(part => part.trim())
      || hasPopulatedTrailingElements(token, 2, una)
      || (cav && hasPopulatedTrailingElements(cav, 1, una))
      || tokens[index + 2]?.tag === 'CAV'
      || (parts[3]?.length ?? 0) > 35 || (!inbound && unusedFault)
      || parts.slice(inbound ? 5 : 4).some(part => part.trim())
    const incompatible = Boolean(scope) && (Boolean(kontext?.flera) || (tabell?.status === 'fail' && tabell.detalj?.orsak === 'oforenlig'))
    if (!misplaced && !malformed && !incompatible) return []
    const detail = misplaced
      ? 'produktparet måste ligga i första registrets SG14 före RFF/NAD'
      : incompatible
        ? 'produktkoden måste stämma med objektets egna angivna mät- och avräkningsmetoder enligt produkttabellen'
        : 'exakt en giltig EL-produkt krävs i första 7110; gas/energi-id, tomma eller dubbla par och oanvända komponenter får inte ersätta produktkoden'
    // Retain the components this owner rejected, including all conflicting
    // candidates; a correct product cannot stand in for an invalid qualifier.
    const candidates = duplicates.has(token.index) && scope ? scope.filter(t => duplicates.has(t.index)) : [token]
    const kandProdukt = (p: readonly string[]) => regel !== null && at !== null && Boolean(p[3]?.trim())
      && evaluateRule(regel.id, { produkt: p[3].trim().toUpperCase() }, at).utfall.status !== 'fail'
    const evidence = candidates.flatMap(t => {
      const v = tokens[tokens.indexOf(t) + 1], p = v?.tag === 'CAV' ? segmentComposite(v, 1, una) : []
      const failures = [
        ...(!kandProdukt(p) || (p[3]?.length ?? 0) > 35 ? [3] : []),
        ...(!inbound && p[0]?.trim() ? [0] : []), ...(!inbound && p[1]?.trim() ? [1] : []), ...(!inbound && (p[2]?.length ?? 0) > 3 ? [2] : []),
        ...p.flatMap((x, i) => i >= (inbound ? 5 : 4) && x.trim() ? [i] : []),
      ]
      const cciFault = segmentComposite(t, 1, una).some(x => x.trim()) || segmentComposite(t, 2, una).slice(1).some(x => x.trim()) || hasPopulatedTrailingElements(t, 2, una)
      if (cciFault) return prodatComponentEvidence(t.raw, 'CCI+Z14', Array.from({ length: segmentElementCount(t, una) }, (_, i) => segmentComposite(t, i + 1, una)).flat())
      if (v?.tag === 'CAV' && hasPopulatedTrailingElements(v, 1, una)) return prodatComponentEvidence(v.raw, 'CAV/C889', Array.from({ length: segmentElementCount(v, una) }, (_, i) => segmentComposite(v, i + 1, una)).flat())
      const extra = tokens[tokens.indexOf(t) + 2]
      if (v?.tag === 'CAV' && extra?.tag === 'CAV') return [v, extra].flatMap(candidate => prodatComponentEvidence(candidate.raw, 'CAV/C889', segmentComposite(candidate, 1, una)))
      return prodatComponentEvidence((v?.tag === 'CAV' ? v : t).raw, 'CCI+Z14/CAV', v?.tag === 'CAV' ? p : segmentComposite(t, 2, una), candidates.length === 1 ? (failures.length ? failures : [3]) : undefined)
    })
    return [{
      prodatDiagnostic: prodatTokenFieldDiagnostic('242', input, token, 'PRODAT26A:P20/68–69', evidence),
      scope: 'prodat_dependent', severity: 'error', blocking: true, fieldPath: 'CCI++Z14/CAV',
      code: misplaced ? 'PRODAT_DEPENDENT_PRODUCT_SCOPE_INVALID' : 'PRODAT_DEPENDENT_PRODUCT_INVALID',
      title: 'Ogiltig PRODAT-produktkod',
      description: `Z06:242, P26.A s.20,68–69${regel ? ` (${regel.id})` : ''}: ${detail}.`,
    }]
  })
}
