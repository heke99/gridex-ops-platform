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

/**
 * Genererade regler (scripts/generate-ediel-rules.cjs) i manifestets filordning.
 * Registret läser dem lat, första gången en genererad regel behövs.
 */
export function loadGeneratedRuleData(): readonly (readonly unknown[])[] {
  /* eslint-disable @typescript-eslint/no-require-imports */
  return [
    require('./generated/falt.allm.01.json'),
    require('./generated/falt.aperak.01.json'),
    require('./generated/falt.contrl.01.json'),
    require('./generated/falt.prodat.01.json'),
    require('./generated/falt.prodat.02.json'),
    require('./generated/falt.prodat.03.json'),
    require('./generated/falt.prodat.04.json'),
    require('./generated/falt.prodat.05.json'),
    require('./generated/falt.prodat.06.json'),
    require('./generated/falt.prodat.07.json'),
    require('./generated/falt.prodat.08.json'),
    require('./generated/falt.prodat.09.json'),
    require('./generated/falt.prodat.10.json'),
    require('./generated/falt.prodat.11.json'),
    require('./generated/falt.prodat.12.json'),
    require('./generated/falt.prodat.13.json'),
    require('./generated/falt.prodat.14.json'),
    require('./generated/falt.prodat.15.json'),
    require('./generated/falt.prodat.16.json'),
    require('./generated/falt.prodat.17.json'),
    require('./generated/falt.prodat.18.json'),
    require('./generated/falt.prodat.19.json'),
    require('./generated/falt.prodat.20.json'),
    require('./generated/falt.prodat.21.json'),
    require('./generated/falt.prodat.22.json'),
    require('./generated/falt.prodat.23.json'),
    require('./generated/falt.prodat.24.json'),
    require('./generated/falt.prodat.25.json'),
    require('./generated/falt.prodat.26.json'),
    require('./generated/falt.prodat.27.json'),
    require('./generated/falt.prodat.28.json'),
    require('./generated/falt.prodat.29.json'),
    require('./generated/falt.prodat.30.json'),
    require('./generated/falt.prodat.31.json'),
    require('./generated/falt.prodat.32.json'),
    require('./generated/falt.utilts.01.json'),
    require('./generated/falt.utilts.02.json'),
    require('./generated/falt.utilts.03.json'),
    require('./generated/falt.utilts.04.json'),
    require('./generated/falt.utilts-err.01.json'),
    require('./generated/frist.prodat.01.json'),
    require('./generated/frist.utilts.01.json'),
    require('./generated/kodlista.allm.01.json'),
    require('./generated/kodlista.aperak.01.json'),
    require('./generated/kodlista.contrl.01.json'),
    require('./generated/kodlista.prodat.01.json'),
    require('./generated/kodlista.prodat.02.json'),
    require('./generated/kodlista.utilts.01.json'),
    require('./generated/kvittens.allm.01.json'),
    require('./generated/kvittens.aperak.01.json'),
    require('./generated/kvittens.contrl.01.json'),
    require('./generated/kvittens.prodat.01.json'),
    require('./generated/kvittens.utilts.01.json'),
    require('./generated/kvittens.utilts-err.01.json'),
    require('./generated/process.allm.01.json'),
    require('./generated/process.allm.02.json'),
    require('./generated/process.aperak.01.json'),
    require('./generated/process.contrl.01.json'),
    require('./generated/process.prodat.01.json'),
    require('./generated/process.prodat.02.json'),
    require('./generated/process.prodat.03.json'),
    require('./generated/process.prodat.04.json'),
    require('./generated/process.prodat.05.json'),
    require('./generated/process.prodat.06.json'),
    require('./generated/process.prodat.07.json'),
    require('./generated/process.prodat.08.json'),
    require('./generated/process.prodat.09.json'),
    require('./generated/process.prodat.10.json'),
    require('./generated/process.prodat.11.json'),
    require('./generated/process.prodat.12.json'),
    require('./generated/process.utilts.01.json'),
    require('./generated/process.utilts.02.json'),
    require('./generated/process.utilts-err.01.json'),
    require('./generated/version.allm.01.json'),
    require('./generated/version.aperak.01.json'),
    require('./generated/version.contrl.01.json'),
    require('./generated/version.prodat.01.json'),
    require('./generated/version.utilts.01.json'),
  ]
  /* eslint-enable @typescript-eslint/no-require-imports */
}

/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */
export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [
]

/** sha256 över regler, perioder och källtexten som reglerna laddar. */
export const EDIEL_RULE_EDITION_HASH = '17cd72dfaca8afcfca0a94f9796f4eb5fe8870d182485556c138872ba010c007'

/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */
export const EDIEL_RULE_EDITION_DATA_HASH = '408b9cb2f291650d2a2c95ee2ec75fd3cf2e0574adea99db1a30891bfbc489f9'
