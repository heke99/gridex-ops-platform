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
export const EDIEL_RULE_EDITION_HASH = 'c343ec9f43da613ad8fc96e5dedb51192e1bf291abe0a77f7024f0c895814349'

/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = 'b73c820822df2771c8ad806be9b6778d575cd600e3c602826a7a44cce5e3e222'
