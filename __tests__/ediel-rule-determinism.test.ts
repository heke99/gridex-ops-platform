// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST, BRP-BORTFALL-FRIST, UPPSAGNING-ANMALAN-FRIST, ANVISAD-INFO-FRIST, Z02-SVAR-FRIST, Z14-SVAR-FRIST, Z06F-MATMETOD-FRIST, Z10M-FRIST, Z03L-SANDFONSTER, Z03LK-SANDFONSTER, Z03C-SANDFONSTER-L, Z03C-SANDFONSTER-LK, Z13V-STARTFONSTER, Z13VH-PERIODFONSTER, PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION, CONTRL-VERSION, AGT-OMTEST-FRIST, ENERGIDELNING-STARTFONSTER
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
// Steg 7: 27.A-perioder för PRODAT-reglerna och PRODAT-ENERGIDELNING-FORMAGA.
// Tåget: steg 8 del 2, källrättningar efter slutgranskningen och steg 10–11 (rest).
// Steg 8 rest: UTILTS-MOTT-203-UNIK (G2-UTILTS-DOKID-UNIK) och PRODAT- och UTILTS-MOTT-208-FEL-MOTTAGARE (E-FEL-MOTTAGARE-208).
// DB176, U-K-132-1-13. E98 får en ny period 2026-10-01 för energiprodukternas tecken.
// Endast regelns 14 förklaringar och 18 parameterutdata ändras i körningen.
// T26/J03: UPPSAGNING-ANMALAN-FRIST ankras i den faktiska uppsägningen (UPPSAGNING_GJORD, KÄLLA);
// endast regelns förklaringar och parametrarna ankare och ankareSakerhet ändras i körningen.
// S-läget: Z13-UPPREPNING-FRIST omfattar Z13S (scope.varianter); bara regelns scope ändras.
// r4456 NY.68, R5.18: ny regel AGT-OMTEST-FRIST (nytt aktörstest inom två veckor); inga andra regler ändras.
// r4456 SV.10, R5.04: ny regel ENERGIDELNING-STARTFONSTER; inga andra regler ändras.
// r4456 SV.11: PRODAT-MOTT-208-FEL-MOTTAGARE går från logg till aktiv, med ett ERC för hela meddelandet; inga andra regler ändras.
// SIM-11: UTILTS-MOTT-206-SVENSK-OFFSET och UTILTS-MOTT-311-ROLL får en aktiv period från 2026-12-31; inga andra regler ändras.
const FACIT = '734a13706cb81a155d44a733883e31d69bf0ab1c50b844d97009892dabc87324'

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
      expect(korning.antal).toBe(9394)
      expect(korning.lyckade).toBe(7579)  // steg 8 del 2 (CONTRL-FRIST-3MIN), steg 10–11 (rest), 27.A-perioden för PRODAT-SAND-226-ENTYDIG och steg 8 rest (UTILTS-MOTT-203-UNIK, PRODAT-/UTILTS-MOTT-208-FEL-MOTTAGARE)
      // Hela steg 6-registret (spår A, 6a, 6b och 6c tillsammans). Förväntade fel: tom tidpunkt i
      // fakta, zonlös tid, datum utan giltig period (BRP-BORTFALL-FRIST och UPPSAGNING-ANMALAN-FRIST
      // gäller först från 2027-01-01, PRODAT-VERSION-SAND och PRODAT-VERSION-MOTTAG från 2026-04-01,
      // UTILTS-mottagningsreglerna från 2026-10-01 och PRODAT-fältreglerna inom sina perioder, med 27.A-perioder från
      // 2027-04-01 efter steg 7), datum
      // efter helgdagskalendern (BRP-BORTFALL-FRIST och Z10M-FRIST räknar vardagar, Z14-SVAR-FRIST och
      // Z06F-MATMETOD-FRIST flyttar sista dagen vid helg) och tomma fakta till UTILTS-mottagningens
      // kontroller (ediel_rule_invalid_facts).
      expect(korning.felPerKod).toEqual({ ediel_rule_invalid_instant: 14, zonlos: 13, ediel_rule_not_valid: 1408, ediel_calendar_out_of_range: 11, ediel_rule_invalid_facts: 369 })
    }
    expect(new Set(korningar.map((korning) => korning.miljo.locale)).size, 'språket ska slå igenom').toBe(2)
    expect(new Set(korningar.map((korning) => korning.hash))).toEqual(new Set([FACIT]))
  })
})
