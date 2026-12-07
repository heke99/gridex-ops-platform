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
export const EDIEL_RULE_EDITION_HASH = '6c13ddb7f11702920ad82271fba8abdf7dde8917540ff8b84d5fef4a574d4fa3'
