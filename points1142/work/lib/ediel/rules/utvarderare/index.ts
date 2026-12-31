// Granskade utvärderare som regler väljer med `utvardering.typ`. Betrodd
// infrastruktur: en ny utvärderare läggs till här och i INFRA_FILES i
// scripts/generate-ediel-rule-index.cjs, och granskas som vanlig kod.

import type { Period, Regel, Utfall } from '../defineRule'
import type { Instant } from '../tid'
import * as datumfonster from './datumfonster'
import * as faltkontroll from './faltkontroll'
import * as frist from './frist'
import * as matrisrad from './matrisrad'
import * as utiltsfaltkontroll from './utiltsfaltkontroll'
import * as version from './version'

export type Utvarderare = {
  /** Kontrollerar regelns konfiguration och parametrar. Tom lista = giltig. */
  readonly validera: (rule: Regel) => string[]
  /** Ren: samma indata ger samma utfall. Fakta är kopierade och frysta. */
  readonly utvardera: (rule: Regel, fakta: Readonly<Record<string, unknown>>, params: Period['params'], at: Instant) => Utfall
}

const UTVARDERARE: Readonly<Record<string, Utvarderare>> = Object.freeze({
  datumfonster: Object.freeze({ validera: datumfonster.validera, utvardera: datumfonster.utvardera }),
  faltkontroll: Object.freeze({ validera: faltkontroll.validera, utvardera: faltkontroll.utvardera }),
  frist: Object.freeze({ validera: frist.validera, utvardera: frist.utvardera }),
  matrisrad: Object.freeze({ validera: matrisrad.validera, utvardera: matrisrad.utvardera }),
  utiltsfaltkontroll: Object.freeze({ validera: utiltsfaltkontroll.validera, utvardera: utiltsfaltkontroll.utvardera }),
  version: Object.freeze({ validera: version.validera, utvardera: version.utvardera }),
})

export function utvarderare(typ: unknown): Utvarderare | null {
  return typeof typ === 'string' && Object.hasOwn(UTVARDERARE, typ) ? UTVARDERARE[typ] : null
}
