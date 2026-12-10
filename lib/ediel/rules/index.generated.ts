// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_ANVISAD_INFO_FRIST from './frist/ANVISAD-INFO-FRIST'
import regel_BRP_BORTFALL_FRIST from './frist/BRP-BORTFALL-FRIST'
import regel_UPPSAGNING_ANMALAN_FRIST from './frist/UPPSAGNING-ANMALAN-FRIST'
import regel_Z02_SVAR_FRIST from './frist/Z02-SVAR-FRIST'
import regel_Z03C_SANDFONSTER_L from './frist/Z03C-SANDFONSTER-L'
import regel_Z03C_SANDFONSTER_LK from './frist/Z03C-SANDFONSTER-LK'
import regel_Z03L_SANDFONSTER from './frist/Z03L-SANDFONSTER'
import regel_Z03LK_SANDFONSTER from './frist/Z03LK-SANDFONSTER'
import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_Z06F_MATMETOD_FRIST from './frist/Z06F-MATMETOD-FRIST'
import regel_Z10M_FRIST from './frist/Z10M-FRIST'
import regel_Z13V_STARTFONSTER from './frist/Z13V-STARTFONSTER'
import regel_Z13VH_PERIODFONSTER from './frist/Z13VH-PERIODFONSTER'
import regel_Z14_SVAR_FRIST from './frist/Z14-SVAR-FRIST'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'
import regel_CONTRL_VERSION from './version/CONTRL-VERSION'
import regel_PRODAT_VERSION_MOTTAG from './version/PRODAT-VERSION-MOTTAG'
import regel_PRODAT_VERSION_SAND from './version/PRODAT-VERSION-SAND'
import regel_UTILTS_VERSION from './version/UTILTS-VERSION'

export const ALL_RULES = [
  regel_ANVISAD_INFO_FRIST,
  regel_BRP_BORTFALL_FRIST,
  regel_UPPSAGNING_ANMALAN_FRIST,
  regel_Z02_SVAR_FRIST,
  regel_Z03C_SANDFONSTER_L,
  regel_Z03C_SANDFONSTER_LK,
  regel_Z03L_SANDFONSTER,
  regel_Z03LK_SANDFONSTER,
  regel_Z04L_FRIST,
  regel_Z06F_MATMETOD_FRIST,
  regel_Z10M_FRIST,
  regel_Z13V_STARTFONSTER,
  regel_Z13VH_PERIODFONSTER,
  regel_Z14_SVAR_FRIST,
  regel_ACK_FRIST_30MIN,
  regel_CONTRL_VERSION,
  regel_PRODAT_VERSION_MOTTAG,
  regel_PRODAT_VERSION_SAND,
  regel_UTILTS_VERSION,
] as const

/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */
export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [
]

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = '599a37ddbd12222af4765e019ad0d1d8d994d14faf194c30902e21169ec645de'

/** Genererade regeldata i generated/ (45 filer); registret kontrollerar generated/index.json mot den. */
export const EDIEL_RULE_GENERATED_DATA_HASH = 'f212d2ab5c266c0fe645b6911f0a158c73b8942dd66f9e6ca54b477582b29df6'

/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade. */
export const EDIEL_RULE_FULL_DATA_HASH = '9b7f559f49410f5d3b3b1f25ed65b408dc1903cc3848ca90fa3ad4a0fdd1c2df'

/** Utgåvans datahash (v2): SQL-delmängden (regler som param() kan läsa) och helhetens hash. */
export const EDIEL_RULE_EDITION_DATA_HASH = '63777b3286c19a15bdc138323c4729401270950ce5939f244a0a545010b5fe84'
