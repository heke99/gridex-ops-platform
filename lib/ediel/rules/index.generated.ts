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

/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */
export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [
]

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = '3c83deaf3da6ed2ffbd8e8894bb6346a22a43bcba707388756b756fa7666481c'

/** Genererade regeldata i generated/ (45 filer); registret kontrollerar generated/index.json mot den. */
export const EDIEL_RULE_GENERATED_DATA_HASH = '9e1eb942856bf36130258e28fb327b7fdbc9db75c27da4d8c247bc1c10ff1e68'

/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade. */
export const EDIEL_RULE_FULL_DATA_HASH = '773843ec03fde2dc74ce616ca7aec0b1da27adbd55fa0add6cef008c0eda14ec'

/** Utgåvans datahash (v2): SQL-delmängden (regler som param() kan läsa) och helhetens hash. */
export const EDIEL_RULE_EDITION_DATA_HASH = '45bac0611e09551a3557fc6c081386c0dd056921fb011b5a02ebcd9517bc0f54'
