// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_Z04L_FRIST,
  regel_ACK_FRIST_30MIN,
] as const

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = '5438ef959b10318ee6b028a6295ed187397d9349e00b69241074322db8c02fb1'
