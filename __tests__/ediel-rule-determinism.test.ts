// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST, BRP-BORTFALL-FRIST, UPPSAGNING-ANMALAN-FRIST, ANVISAD-INFO-FRIST
// Skyddsnät för regelregistrets renhet: samma tabell av fakta och tidpunkter
// körs i underprocesser med olika tidszon och språk, med klock- och
// slumpkällor stubbade så att de kastar redan innan registret laddas. Alla
// körningar ska ge samma hash, och den ska vara lika med det incheckade facit.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..')
const RUNNER = path.join(ROOT, 'scripts', 'lib', 'ediel-rule-determinism-run.cjs')
const TIDSZONER = ['UTC', 'America/New_York', 'Europe/Stockholm', 'Asia/Kolkata', 'Pacific/Kiritimati']
const SPRAK = ['en_US.UTF-8', 'sv_SE.UTF-8']
// Incheckat facit: hashen över alla utdata (utgåvans hash ersatt med en
// platshållare). Ändras den har regelbeteendet ändrats; uppdatera bara med avsikt.
const FACIT = 'bb5ab38df6e109e9e290d5caed9c6ef17e21272ea828a1e6585cfbc0bcb0ab66'

type Korning = {
  hash: string
  antal: number
  lyckade: number
  felPerKod: Record<string, number>
  stubbar: boolean
  nondeterministic: boolean
  miljo: { tz: string; locale: string }
}

function kor(tz: string, sprak: string): Korning {
  const result = spawnSync(process.execPath, [RUNNER], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TZ: tz, LANG: sprak, LC_ALL: sprak },
    timeout: 60_000,
  })
  expect(result.status, `${tz} ${sprak}: ${result.stderr}`).toBe(0)
  return JSON.parse(result.stdout) as Korning
}

describe('regelregistret är deterministiskt', () => {
  it('ger samma utdata i alla tidszoner och språk, utan klocka eller slump', { timeout: 120_000 }, () => {
    const korningar = TIDSZONER.flatMap((tz) => SPRAK.map((sprak) => ({ tz, sprak, ...kor(tz, sprak) })))
    for (const korning of korningar) {
      // ICU kan ge ett alias (Asia/Kolkata blir Asia/Calcutta); jämför med samma upplösning här.
      const vantad = new Intl.DateTimeFormat('en-US', { timeZone: korning.tz }).resolvedOptions().timeZone
      expect(korning.miljo.tz, 'TZ ska slå igenom i underprocessen').toBe(vantad)
      expect(korning.stubbar, `${korning.tz}: stubbarna ska vara aktiva`).toBe(true)
      expect(korning.nondeterministic, `${korning.tz} ${korning.sprak}: en klock- eller slumpkälla anropades`).toBe(false)
      expect(korning.antal).toBe(2982)
      expect(korning.lyckade).toBe(2356)
      // Förväntade fel: tom tidpunkt i fakta, zonlös tid, datum utan giltig period
      // (BRP-BORTFALL-FRIST och UPPSAGNING-ANMALAN-FRIST gäller först från
      // 2027-01-01), PRODAT-fältreglerna (spår 6c) utanför sina perioder och ett
      // datum efter helgdagskalendern (BRP-BORTFALL-FRIST räknar vardagar).
      expect(korning.felPerKod).toEqual({ ediel_rule_invalid_instant: 14, zonlos: 13, ediel_rule_not_valid: 598, ediel_calendar_out_of_range: 1 })
    }
    expect(new Set(korningar.map((korning) => korning.miljo.locale)).size, 'språket ska slå igenom').toBe(2)
    expect(new Set(korningar.map((korning) => korning.hash))).toEqual(new Set([FACIT]))
  })
})
