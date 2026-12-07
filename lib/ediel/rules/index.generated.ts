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
export const EDIEL_RULE_EDITION_HASH = '83b91a6c9c1fbd896ac92ef96a1c4e356671205b16c4a910228aac2250270926'

/** sha256 över det som publiceras till SQL (regel-id, utvärderingstyp, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = 'e5b7a50f40b332467e3e69496b71709717caca32bfa44d7fb94641cb889b2dd1'
