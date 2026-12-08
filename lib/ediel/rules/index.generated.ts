// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_ANVISAD_INFO_FRIST from './frist/ANVISAD-INFO-FRIST'
import regel_UPPSAGNING_ANMALAN_FRIST from './frist/UPPSAGNING-ANMALAN-FRIST'
import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_ANVISAD_INFO_FRIST,
  regel_UPPSAGNING_ANMALAN_FRIST,
  regel_Z04L_FRIST,
  regel_ACK_FRIST_30MIN,
] as const

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = '67c67623198c0cf35b9186379d0509b99a903026f3a46a35c6afd5cc013ee36e'

/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = 'd4d5f6039d9a4ea5bbffedde8a0a411789bd477d9dcb2bfd8d0cbdb5427a23b2'
