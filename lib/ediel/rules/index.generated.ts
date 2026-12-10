// GENERERAD FIL. Ändra inte för hand.
// Skapas av: node scripts/generate-ediel-rule-index.cjs
// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)

import regel_UTILTS_MOTT_254_SAKNAS from './falt/UTILTS-MOTT-254-SAKNAS'
import regel_UTILTS_MOTT_311_ROLL from './falt/UTILTS-MOTT-311-ROLL'
import regel_UTILTS_MOTT_311_UPPLOSNING from './falt/UTILTS-MOTT-311-UPPLOSNING'
import regel_UTILTS_MOTT_502_SAKNAS from './falt/UTILTS-MOTT-502-SAKNAS'
import regel_UTILTS_MOTT_508_PAR from './falt/UTILTS-MOTT-508-PAR'
import regel_UTILTS_MOTT_509_SAKNAS from './falt/UTILTS-MOTT-509-SAKNAS'
import regel_UTILTS_MOTT_512_FRAMTID from './falt/UTILTS-MOTT-512-FRAMTID'
import regel_UTILTS_MOTT_513_SAKNAS from './falt/UTILTS-MOTT-513-SAKNAS'
import regel_UTILTS_MOTT_514_SAKNAS from './falt/UTILTS-MOTT-514-SAKNAS'
import regel_UTILTS_MOTT_530A_FRAMTID from './falt/UTILTS-MOTT-530A-FRAMTID'
import regel_UTILTS_MOTT_530B_FRAMTID from './falt/UTILTS-MOTT-530B-FRAMTID'
import regel_UTILTS_MOTT_532_FRAMTID from './falt/UTILTS-MOTT-532-FRAMTID'
import regel_UTILTS_MOTT_E50_LEVERANS from './falt/UTILTS-MOTT-E50-LEVERANS'
import regel_UTILTS_MOTT_UNH_KATALOG from './falt/UTILTS-MOTT-UNH-KATALOG'
import regel_ANVISAD_INFO_FRIST from './frist/ANVISAD-INFO-FRIST'
import regel_BRP_BORTFALL_FRIST from './frist/BRP-BORTFALL-FRIST'
import regel_UPPSAGNING_ANMALAN_FRIST from './frist/UPPSAGNING-ANMALAN-FRIST'
import regel_Z04L_FRIST from './frist/Z04L-FRIST'
import regel_UTILTS_MOTT_202_KOD from './kodlista/UTILTS-MOTT-202-KOD'
import regel_UTILTS_MOTT_223_3055 from './kodlista/UTILTS-MOTT-223-3055'
import regel_UTILTS_MOTT_223_KOD from './kodlista/UTILTS-MOTT-223-KOD'
import regel_UTILTS_MOTT_254_KOD from './kodlista/UTILTS-MOTT-254-KOD'
import regel_UTILTS_MOTT_264_KOD from './kodlista/UTILTS-MOTT-264-KOD'
import regel_UTILTS_MOTT_311_BPI from './kodlista/UTILTS-MOTT-311-BPI'
import regel_UTILTS_MOTT_312_KOD from './kodlista/UTILTS-MOTT-312-KOD'
import regel_UTILTS_MOTT_313_KOD from './kodlista/UTILTS-MOTT-313-KOD'
import regel_UTILTS_MOTT_502_KOD from './kodlista/UTILTS-MOTT-502-KOD'
import regel_UTILTS_MOTT_502_TYP from './kodlista/UTILTS-MOTT-502-TYP'
import regel_UTILTS_MOTT_506_3055 from './kodlista/UTILTS-MOTT-506-3055'
import regel_UTILTS_MOTT_506_KOD from './kodlista/UTILTS-MOTT-506-KOD'
import regel_UTILTS_MOTT_511_7143 from './kodlista/UTILTS-MOTT-511-7143'
import regel_ACK_FRIST_30MIN from './kvittens/ACK-FRIST-30MIN'

export const ALL_RULES = [
  regel_UTILTS_MOTT_254_SAKNAS,
  regel_UTILTS_MOTT_311_ROLL,
  regel_UTILTS_MOTT_311_UPPLOSNING,
  regel_UTILTS_MOTT_502_SAKNAS,
  regel_UTILTS_MOTT_508_PAR,
  regel_UTILTS_MOTT_509_SAKNAS,
  regel_UTILTS_MOTT_512_FRAMTID,
  regel_UTILTS_MOTT_513_SAKNAS,
  regel_UTILTS_MOTT_514_SAKNAS,
  regel_UTILTS_MOTT_530A_FRAMTID,
  regel_UTILTS_MOTT_530B_FRAMTID,
  regel_UTILTS_MOTT_532_FRAMTID,
  regel_UTILTS_MOTT_E50_LEVERANS,
  regel_UTILTS_MOTT_UNH_KATALOG,
  regel_ANVISAD_INFO_FRIST,
  regel_BRP_BORTFALL_FRIST,
  regel_UPPSAGNING_ANMALAN_FRIST,
  regel_Z04L_FRIST,
  regel_UTILTS_MOTT_202_KOD,
  regel_UTILTS_MOTT_223_3055,
  regel_UTILTS_MOTT_223_KOD,
  regel_UTILTS_MOTT_254_KOD,
  regel_UTILTS_MOTT_264_KOD,
  regel_UTILTS_MOTT_311_BPI,
  regel_UTILTS_MOTT_312_KOD,
  regel_UTILTS_MOTT_313_KOD,
  regel_UTILTS_MOTT_502_KOD,
  regel_UTILTS_MOTT_502_TYP,
  regel_UTILTS_MOTT_506_3055,
  regel_UTILTS_MOTT_506_KOD,
  regel_UTILTS_MOTT_511_7143,
  regel_ACK_FRIST_30MIN,
] as const

/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */
export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [
]

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = 'e246e4117abea30d686d0a50e85ba18b2a6bfd6409c1d459ccfb1cf98c31a71b'

/** Genererade regeldata i generated/ (45 filer); registret kontrollerar generated/index.json mot den. */
export const EDIEL_RULE_GENERATED_DATA_HASH = '7653405445ff126bec97443c2738ffe7f7333dd4a28b0b10605a2513853bcb8c'

/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade. */
export const EDIEL_RULE_FULL_DATA_HASH = '4cea3663bc52860f982a4c4ed6afcdc0b7237ff312cf59588003389c541d436c'

/** Utgåvans datahash (v2): SQL-delmängden (regler som param() kan läsa) och helhetens hash. */
export const EDIEL_RULE_EDITION_DATA_HASH = 'd6659d424dcaf1770c8b81792a584973eeee63ef472132ab5f12016426e30f0a'
