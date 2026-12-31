// Läser genererade regeldata (lib/ediel/rules/generated/*.json) från filsystemet,
// lat och bara i serverkod. Betrodd infrastruktur. Filerna importeras aldrig
// statiskt, så de hamnar inte i paketen för moduler som bara använder handskrivna
// regler. En route som behöver genererade regler ska ha katalogen i
// outputFileTracingIncludes i next.config.ts.
//
// Den enda filen i rules/ som får läsa filsystemet (registerkontrollen tillåter
// process.getBuiltinModule bara här). Fail closed: saknad fil eller fel namn kastar.

const KATALOG = 'lib/ediel/rules/generated'
const NAMN = /^[a-z0-9][a-z0-9.-]*\.json$/

type Fs = { readFileSync: (path: string, encoding: 'utf8') => string }

/** Läser och tolkar lib/ediel/rules/generated/<namn> relativt till processens arbetskatalog. */
export function lasGenereradJson(namn: string): unknown {
  if (!NAMN.test(namn)) throw new Error(`ediel_rule_generated_invalid_name:${namn}`)
  const fs = process.getBuiltinModule('node:fs') as Fs | undefined
  if (!fs) throw new Error('ediel_rule_generated_unavailable:node:fs')
  let text: string
  try {
    text = fs.readFileSync(`${process.cwd()}/${KATALOG}/${namn}`, 'utf8')
  } catch {
    throw new Error(`ediel_rule_generated_unavailable:${namn}`)
  }
  return JSON.parse(text)
}
