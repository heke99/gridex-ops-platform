// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_Z04L_FRIST from './frister/Z04L-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_Z04L_FRIST,
  regel_ACK_FRIST_30MIN,
] as const

/** sha256 över alla regler och perioder (kanonisk JSON, utan funktioner). */
export const EDIEL_RULE_EDITION_HASH = '5c3acb89f8d8d2a1b71092629063ff982f4a054ef244a0c0753e688d8c1c9bba'
