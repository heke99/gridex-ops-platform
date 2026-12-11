// Utvärderaren `version`: avgör om en meddelandeversion (UNH/S009/0057, fält 312)
// är tillåten. Betrodd infrastruktur; regler väljer den som data:
//
//   utvardering: { typ: 'version' }     // inga andra inställningar
//   params per period: { versioner: [<version>, ...], ... }
//   fakta: { version: '<version i meddelandet>' }
//
// pass om versionen finns i listan, fail om den inte gör det, pending om fakta
// saknar version. Den första versionen i listan är den som sänds när regeln
// gäller sändning; registret ordnar inget annat.
//
// Ren: ingen klocka och ingen I/O. Fakta är kopierade och frysta av registret.

import type { Period, Regel, Utfall } from '../defineRule'

const VERSION_MONSTER = /^[A-Z0-9]{2,12}$/

export function validera(rule: Regel): string[] {
  const fel: string[] = []
  const nycklar = Object.keys(rule.utvardering ?? {}).filter((key) => key !== 'typ')
  if (nycklar.length) fel.push(`utvärderaren version tar inga inställningar (${nycklar.join(', ')})`)
  rule.perioder.forEach((period: Period, index) => {
    const versioner = period.params.versioner
    if (!Array.isArray(versioner) || versioner.length === 0) {
      fel.push(`period ${index + 1}: versioner ska vara en icke-tom lista`)
      return
    }
    if (versioner.some((v) => typeof v !== 'string' || !VERSION_MONSTER.test(v))) {
      fel.push(`period ${index + 1}: varje version ska vara 2–12 versaler eller siffror`)
    }
    if (new Set(versioner).size !== versioner.length) fel.push(`period ${index + 1}: en version förekommer flera gånger`)
  })
  return fel
}

export function utvardera(_rule: Regel, fakta: Readonly<Record<string, unknown>>, params: Period['params']): Utfall {
  const version = Object.hasOwn(fakta, 'version') ? fakta.version : undefined
  if (typeof version !== 'string' || version.trim() === '') return { status: 'pending' }
  const versioner = params.versioner as readonly string[]
  const tillatna = Object.freeze({ tillatna: versioner.join(',') })
  return { status: versioner.includes(version.trim().toUpperCase()) ? 'pass' : 'fail', detalj: tillatna }
}
