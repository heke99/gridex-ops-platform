// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_BRP_BORTFALL_FRIST from './frist/BRP-BORTFALL-FRIST'
import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_BRP_BORTFALL_FRIST,
  regel_Z04L_FRIST,
  regel_ACK_FRIST_30MIN,
] as const

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = 'ca30e7680f33bd9422d783ee5573bc20f91ecd45de83ade1a05138fbb6f729cd'

/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = '20083f905560991da63bce846917aba7202839e326226574b6bd1d429eb6941d'
