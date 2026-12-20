import { AUTHORITATIVE_EDIEL_GUIDES } from './guideRegistry'
// For an already selected edition only. Never select an edition by its shared wire code.
export function registeredAssociation(family: 'PRODAT' | 'APERAK' | 'UTILTS', revision: '26-A' | '27-A' | '25-A-5'): string {
  const guides = AUTHORITATIVE_EDIEL_GUIDES.filter(g => g.family === family && g.guideRevision === revision)
  const code = guides[0]?.associationAssignedCode
  if (guides.length !== 1 || !code) throw new Error('Missing or ambiguous registered guide for ' + family + ' ' + revision)
  return code
}
