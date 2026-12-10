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
export const EDIEL_RULE_EDITION_HASH = '5dc0944bef5a85312c8918dadfe6342ab0084acdb43518c0080eb1d532e2017b'

/** Genererade regeldata i generated/ (45 filer); registret kontrollerar generated/index.json mot den. */
export const EDIEL_RULE_GENERATED_DATA_HASH = '861b3fe4db44172b46f405c1e7443591b552cb4cb8f64b694426765357d57eb6'

/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade. */
export const EDIEL_RULE_FULL_DATA_HASH = 'd3bf58adcb528b8436a5836a18ff88b5f425d5cc71b6996ed24cfb9cf2997999'

/** Utgåvans datahash (v2): SQL-delmängden (regler som param() kan läsa) och helhetens hash. */
export const EDIEL_RULE_EDITION_DATA_HASH = '3b0d902cdb9e96ea02da0b1070d6fc04ea27f42de716dfef1738115de6e021ad'
