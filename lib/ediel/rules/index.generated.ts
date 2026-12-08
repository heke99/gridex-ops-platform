// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_ANVISAD_INFO_FRIST from './frist/ANVISAD-INFO-FRIST'
import regel_BRP_BORTFALL_FRIST from './frist/BRP-BORTFALL-FRIST'
import regel_UPPSAGNING_ANMALAN_FRIST from './frist/UPPSAGNING-ANMALAN-FRIST'
import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_ANVISAD_INFO_FRIST,
  regel_BRP_BORTFALL_FRIST,
  regel_UPPSAGNING_ANMALAN_FRIST,
  regel_Z04L_FRIST,
  regel_ACK_FRIST_30MIN,
] as const

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = 'd45a70b7c01ab7962f136bc5e7ddef8201b10096aa8716c79aa05ae8eae5167b'

/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = '004b34402d99382f415a3aa19cf6b29accfd9e38e2cb7d6ecbc8bdc59889520e'
