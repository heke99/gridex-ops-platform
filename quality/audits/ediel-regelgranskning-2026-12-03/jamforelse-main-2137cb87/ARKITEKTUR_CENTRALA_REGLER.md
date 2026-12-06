# Arkitektur: centrala Ediel-regler i Gridex OPS (förslag)

Status: förslag 2026-12-06, ingen kod ändrad. Kräver ägarens godkännande och claim enligt #766 före genomförande. Åtgärdsordningen samordnas med `ATGARDSPLAN.md`.

**Underlag:** `origin/main` @ `2137cb87` (läst i en skrivskyddad worktree, WT) och regelmatris v54, omgång 19b (`regler_v54.jsonl.gz` med 50 295 rader, `regler_v54_meta.json`, `JAMFORELSE_INSTRUKTION.md`). Sökvägar i dokumentet är relativa till WT och är kontrollerade där. Dokumentet beskriver bara en design; ingen fil har ändrats.

---

## 0. Sammanfattning

Varje Ediel-regel får **en fil** under `lib/ediel/rules/<område>/<RULE-ID>.ts`. Filen definieras med `defineRule` och har daterade perioder (`validFrom`/`validTo`) med typade parametrar. Regler som är data genereras ur v54-exporten till `lib/ediel/rules/generated/*.json`. De genererade filerna checkas in och granskas som diff. All övrig kod läser regler bara genom `lib/ediel/rules/registry.ts`, direkt eller via den befintliga `canonicalEdielFacade`. En ändring 2027 blir då en ny daterad period i en regelfil eller en ny matrisexport, inte en ändring i motorerna.

Designen bygger vidare på mönster som redan finns i stället för att införa nya:
- `scripts/ediel-normative-authority-guard.cjs`, en literal- och importvakt med tillåtelselistor;
- `scripts/generate-ediel-common-header-source.cjs`, som projicerar TS till SQL med hashad input och platshållare;
- `scripts/compile-ediel-unsm-grammar.py` med `lib/ediel/core/unsmGrammar.generated.json`, det vill säga en hashlåst källa till incheckad, genererad JSON;
- budgetmönstret i `quality/large-source-file-budget.json`.

## 1. Nuläge (verifierat i WT, med rättelser till tidigare kartläggning)

| Iakttagelse | Belägg i WT |
|---|---|
| Fem ID-scheman sida vid sida | `docs/ediel/masterplan-v2/registers/rules.json` (121 regler), `lib/ediel/rulebook/canonicalRules.ts` (`key`), `CanonicalEdielErrorKey` i `lib/ediel/rulebook/mapEdielError.ts`, fältnummer i `lib/ediel/prodat/prodat26AFieldMatrix.ts` och sidhänvisningar i `deadlinePolicy.ts` |
| **Nytt: ID-krock.** 17 masterplan-ID (`P-01`–`P-15` med flera) finns också som v54-ID och betyder något annat. Masterplan P-05 gäller fält 314/258, medan v54 P-05 är fristen för Z04L. | `rules.json` jämfört med `regler_v54.jsonl.gz` |
| **Nytt: R-ID i v54 är inte stabila mellan versioner** (S5-15). Bara `befintligt_id` är stabilt. | `JAMFORELSE_INSTRUKTION.md` §2 |
| Fristkatalogen har 32 poster, en enda utgåva `'26A'` och ingen giltighet per regel | `lib/ediel/rulebook/deadlinePolicy.ts` (typen `source.edition: '26A'`) |
| Kvittensfristen 30 min är hårdkodad på minst fyra ställen i TS och i 6 SQL-migreringar | `specRegistry.ts:49`, `ack/acknowledgementEngine.ts:30`, `fileEngine.ts:614` (`30 * 60 * 1000`), `lib/inbound-mail/inboundOverdueMonitor.ts:41` (`?? 30`); `interval '30 minutes'` i bland annat `supabase/migrations/20260904090000_z01_parallel_sla_watchdog.sql` |
| Övervakningen avviker från katalogen för både Z04 och Z14 | `inboundOverdueMonitor.ts:42–43` använder 24 h för båda. Katalogen säger 3 kalenderdagar för Z04L (`deadlinePolicy.ts:101`) och 21 dagar för Z14 (`:140–142`). |
| ERC 41/42 väljs med strängheuristik | `decisionEngine.ts:212` (`code.includes('MISSING')`), `prodat/prodatAperak.ts:14` (`includes('missing')`) |
| **Nytt: möjlig felkod.** `INCORRECT_PERMISSION_STATUS` ger ERC 41, men matrisen (FK-PF-Z14V-322) säger ERC 41 för saknat värde och 42 för fel innehåll. | `mapEdielError.ts` jämfört med matrisens kolumn Felkod |
| Literaler | `23-DDQ-PRODAT` finns i 36 filer under `lib/ediel` och i 20 migreringar. `E2SE6A` finns i 29 filer under `lib/ediel`. `E2SE7A` finns inte alls. |
| Valideraren kopplas för hand | `rulebook/validator.ts` har 52 importrader |
| Fasaden importeras från 36 filer i `lib/app/components` | `rulebook/canonicalEdielFacade.ts` |
| Det finns en tvåveckorsfrist men ingen helgdagskalender. **Nytt:** `marketCalendar.ts` läser arbetsdagar ur DB-tabellen `ediel_market_calendar_entries`. | `guideRegistry.ts:271–315` (`effectiveFrom + 13`), `lib/ediel/calendar/marketCalendar.ts:21` |
| Energidelning är spärrad | `EDIEL_ENERGY_SHARING_CAPABILITY` (`activation: 'held'`) i `guideRegistry.ts` |
| **Rättelse:** filbudgeten är **1 800** rader, inte 2 000. Budgeten gäller `.ts`/`.js` under `app`, `lib` och `scripts`, men inte `.json`. | `quality/large-source-file-budget.json`, `scripts/check-large-source-file-budget.cjs:10` |
| **Nytt:** täckningsskriptet skriver aldrig `coverage.json`, eftersom godkännande ska vara en granskad redigering | kommentaren i `scripts/ediel-masterplan-test-coverage.cjs` |
| **Nytt:** v54-exporten finns inte på main, bara på grenen `claude/tender-hopper-zbpipx` | `git ls-files` |

## 2. Målmodell

### 2.1 Katalogstruktur

```
lib/ediel/rules/
  defineRule.ts          typer + defineRule (inga beroenden utanför rules/)
  registry.ts            getRule, rulesFor, param, evaluateRule
  index.ts               ALL_RULES – barrel, kontrolleras av CI
  calendar/
    swedishHolidays.ts   daterade helgdagar (data)
    sfs1930_173.ts       ENDA stället för helgflytt
  kvittens/              EIFS-D-01-04-002.ts (30 min), Z01Z02-FAULT.ts (ERC-klass), …
  version/               BD-01.ts (aktuell version + 14 dagars övergång), BPI-PRODAT.ts, …
  frister/               P-05.ts (Z04L 3 d → 24 h), Z14-frister.ts, …
  prodat/  utilts/  contrl/   handskriven process- och tillståndslogik per familj
  generated/
    prodat-fields.<variant>.json   fältstatus, väg, format, koder, felkoder
    utilts-fields.json  codelists.json  errors.json  guides.json
    manifest.json        sha256 för export + generator + rader per fil
```

**Beroenderegel:** `lib/ediel/rules/**` importerar ingenting från `lib/ediel` utanför `rules/` (förutom typer). Det förhindrar cirkulära beroenden, och samma laddare (TS-transpile, som i `generate-ediel-common-header-source.cjs`) kan då läsa registret i skript.

### 2.2 `defineRule`

```ts
// lib/ediel/rules/defineRule.ts
export type Sakerhet = 'KÄLLA' | 'HÄRLEDD' | 'BESLUT' | 'GRIDEX' | 'LUCKA'
export type Role = 'DDQ' | 'DGI' | 'OMBUD'
export type Direction = 'skickar' | 'tar_emot' | 'båda'
export type IsoDate = `${number}-${number}-${number}`
export type Alias = `mp:${string}` | `key:${string}` | `err:${string}`   // namnrymd krävs (ID-krocken)

export type SourceCitation = {
  dokument: string; sida: string; citat?: string
  beslut?: string            // t.ex. 'Svk13', 'F-018'
  lucka?: readonly string[]  // L-…/K-… ur matrisen
}

export type Period<P> = {
  validFrom: IsoDate | null   // null = källan anger ingen nedre gräns
  validTo: IsoDate | null     // inklusive, samma semantik som giltig_till
  params: Readonly<P>
  sakerhet: Sakerhet
  source: SourceCitation
  matrixIds: readonly string[] // v54-rader som belägger perioden (R-… tillåts bara här, med flik:rad)
}

export type AckOutcome =
  | { kind: 'APERAK'; erc: '40' | '41' | '42'; a903?: string; a904?: string; a905: string; bgm1225?: '27' | '34' }
  | { kind: 'UTILTS_APERAK'; a902: '41' | '42'; a904?: string }
  | { kind: 'UTILTS_ERR'; reason531: string }
  | { kind: 'CONTRL'; uci0083: '4' | '7' | '8' }
  | { kind: 'IGNORE' }          // T 24.A r7 §7.5: oanvänt fält får inte ge negativ kvittens

export type RuleOutcome<D = unknown> =
  | { status: 'pass' } | { status: 'not_applicable' }
  | { status: 'fail'; ack: AckOutcome; detail?: D }

export type RuleResult<D = unknown> = RuleOutcome<D> & {
  ruleId: RuleId; at: IsoDate; periodFrom: IsoDate | null; sakerhet: Sakerhet
}

export type RuleDef<P, C = never, D = never> = {
  id: string                         // stabilt v54-ID (befintligt_id), aldrig R-…
  aliases?: readonly Alias[]         // 'mp:P-04', 'key:ACK_NO_APERAK_ON_APERAK', 'err:MANDATORY_FIELD_MISSING'
  scope: {
    messages: readonly string[]      // 'PRODAT Z04', 'APERAK', 'UTILTS E66'
    variants?: readonly string[]     // 'Z04L', 'Z04LK'
    roles: readonly Role[]
    direction: Direction
  }
  holidayShift?: 'sfs1930_173' | 'none'   // krävs för dag-frister (se §4.3)
  periods: readonly Period<P>[]           // sorterade, utan överlapp (kontrolleras)
  evaluate?: (ctx: C, params: Readonly<P>, at: IsoDate) => RuleOutcome<D>
}

export function defineRule<const P, C = never, D = never>(def: RuleDef<P, C, D>) {
  assertPeriodsOrdered(def.id, def.periods)   // kastar vid överlapp/glapp som inte är deklarerat
  return deepFreeze(def)
}
```

Exempel: kvittensfristen, som i dag finns på fyra ställen.

```ts
// lib/ediel/rules/kvittens/EIFS-D-01-04-002.ts
export default defineRule({
  id: 'EIFS-D-01-04-002',
  aliases: ['mp:ACK-…'],   // fylls ur rules.json vid migreringen
  scope: { messages: ['CONTRL', 'APERAK', 'UTILTS ERR'], roles: ['DDQ', 'DGI'], direction: 'båda' },
  holidayShift: 'none',    // minutfrist
  periods: [{
    validFrom: null, validTo: null, params: { minutes: 30 }, sakerhet: 'KÄLLA',
    source: { dokument: 'EIFS 2025:1; T 24.A r7', sida: 'EIFS 1 kap. 4 §; T s. 11',
              citat: 'kvittera mottagna meddelanden inom 30 minuter …' },
    matrixIds: ['EIFS-D-01-04-002', 'V36-AK-ACK-FRIST'],
  }],
})
```

### 2.3 Register-API

```ts
// lib/ediel/rules/registry.ts
export type RuleId = (typeof ALL_RULES)[number]['id']          // literal-union ur barrel
type ParamsOf<I extends RuleId> = Extract<(typeof ALL_RULES)[number], { id: I }>['periods'][number]['params']

export function getRule<I extends RuleId>(id: I | Alias, at: IsoDate): ResolvedRule<ParamsOf<I>>
// kastar 'ediel_rule_not_valid:<id>:<at>' om ingen period täcker datumet (fail closed)

export function rulesFor(q: { message: string; variant?: string; direction: Direction;
                              role: Role; at: IsoDate }): readonly ResolvedRule[]

export function param<I extends RuleId, K extends keyof ParamsOf<I>>(id: I, key: K, at: IsoDate): ParamsOf<I>[K]

export function evaluateRule<I extends RuleId>(id: I, ctx: CtxOf<I>, at: IsoDate): RuleResult
// = getRule + evaluate + { ruleId, at, periodFrom, sakerhet }
```

`at` är **alltid ett uttryckligt affärsdatum**, aldrig `new Date()` inne i registret. Vid sändning är det sändningsdatumet. Vid mottagning är det mottagningsdatumet, och fristens ankare är tiden för mottagen Z03L. Datumet räknas fram av `stockholmBusinessDate` i `lib/ediel/core/executionContext.ts`.

### 2.4 Spårbarhet till APERAK

- `EdielRulebookIssue` i `lib/ediel/rulebook/rulebook.ts:40` och `EdielAperakApplicationError` i `lib/ediel/ack.ts:110` får fälten `ruleId?: string` och `rulePeriodFrom?: string | null`. De är valfria under migreringen och blir obligatoriska när PR 5 är klar.
- Byggaren av APERAK läser `erc`, `a903`, `a904` och `a905` ur `RuleResult.ack` i stället för att räkna fram dem. `ruleId` skrivs inte ut på tråden. Det sparas i den befintliga beviskedjan för kvittensen, `lib/ediel/core/ackSourceRulePackEvidence.ts` eller dess jsonb-bevis. Om ett nytt kolumnfält behövs görs det som en forward-only-migrering (öppet beslut AR-B6).
- En rapport för en kvittens kan då gå `ruleId → regelfil → matrixIds → kalla_sida/citat`.

## 3. Vad som är data och vad som är kod

| Klass | Exempel | Var | Hur det ändras |
|---|---|---|---|
| **Data (genereras)** | Fältstatus R/D/O/– per variant, väg och format, tillåtna koder per fält och period, Felkod (ERC/A904/A905, A902, 531, UCI), BPI och versionstoken per familj och period | `rules/generated/*.json` | Ny export, kör `node scripts/generate-ediel-rules-from-matrix.cjs`, granska diffen |
| **Data (handskriven, få rader)** | Frister, övergångsfönster, helgdagar | `rules/frister/*.ts`, `rules/calendar/*.ts` | Ny `Period` i regelfilen |
| **Kod (handskriven per familj)** | Tillståndsmaskiner, korrelation, beroende villkor (Z14, 223/226), dubbletter | `rules/prodat/*`, `rules/utilts/*`, `rules/contrl/*` | `evaluate` läser parametrar **bara** via `params` eller `param()` |

**Generatorn** (`scripts/generate-ediel-rules-from-matrix.cjs`, enligt samma mönster som `compile-ediel-unsm-grammar.py`):

1. Den läser den hashlåsta exporten (`quality/sources/ediel-regelmatris-v54/regler_v54.jsonl.gz` och `sha256` i `source_manifest.json`). Den filtrerar `sakerhet ∈ {KÄLLA, HÄRLEDD, BESLUT}`. GRIDEX-rader läggs i en egen fil med flaggan `gridex: true`. PROV, INFO och UTANFÖR tas aldrig med.
2. Den läser de strukturerade kolumnerna i `kolumner`: Segment, Element, Format, R/D/O i undertypen, Tillåtna kodvärden och Felkod. **Fail closed:** en KÄLLA-rad vars Felkod inte går att tolka stoppar genereringen, utom när raden finns i `rules/generated/overrides.ts` med motivering. Mätning: bara 2 833 av 6 633 fältrader följer mönstret `ERC nn, A904 xxx`. Resten är "Används inte" (→ `IGNORE`), rader för UTILTS/CONTRL med andra koder eller fri text.
3. Den delar utdata per meddelande och variant, så att ingen fil blir ohanterligt stor. JSON omfattas inte av radbudgeten, men varje fil hålls under ungefär 1 MB för läsbara diffar.
4. Den skriver `manifest.json` med input-hashar. CI kör generatorn igen och kräver en identisk diff (§5).

Matrisen förblir därmed den enda källan. TS-filerna är en granskad projektion av den, och kod läser aldrig matrisen vid körning.

## 4. Giltighet och versionering

### 4.1 Grundprincip

Ett regelbyte är en **ny period** med egna `matrixIds` och en egen `source`. Ingen gren i motorerna testar `if (date >= '2027-04-01')`. Registret väljer period utifrån `at`. Giltighet och aktivering är olika saker. En regel kan vara giltig enligt källan men spärrad av en förmåga, till exempel energidelning (`activation: 'held'`). Spärren ligger kvar i `EDIEL_ENERGY_SHARING_CAPABILITY` och kontrolleras separat.

### 4.2 Övergångarna 2026→2027

```ts
// lib/ediel/rules/version/BD-01.ts  (aktuell version + tvåveckorsövergång, T §1.4 s. 4, Svk13/Svk19)
export default defineRule({
  id: 'BD-01', scope: { messages: ['PRODAT'], roles: ['DDQ', 'DGI'], direction: 'båda' },
  periods: [
    { validFrom: '2026-04-01', validTo: '2027-03-31', sakerhet: 'KÄLLA',
      params: { outbound: 'E2SE6A', inboundAccepted: ['E2SE6A'], guide: 'P 26.A r4' }, … },
    { validFrom: '2027-04-01', validTo: '2027-04-14', sakerhet: 'KÄLLA',
      params: { outbound: 'E2SE7A', inboundAccepted: ['E2SE7A', 'E2SE6A'], guide: 'P 27.A r1' }, … },
    { validFrom: '2027-04-15', validTo: null, sakerhet: 'KÄLLA',
      params: { outbound: 'E2SE7A', inboundAccepted: ['E2SE7A'], guide: 'P 27.A r1' }, … },
  ],
})
```

- **E2SE6A→E2SE7A.** Den tvåveckorsövergång som i dag räknas ut i `guideRegistry.ts:303` (`effectiveFrom + 13`) skrivs i stället ut som en egen period. Regeln blir då synlig och testbar. En utgången version ger ERC 42 med A904 312 enligt FK-PF-Z01L-312. Det läses ur genererade `Felkod`-data, inte ur en gren. `versionSelector.ts:45` (`aperakAssociationForSource` returnerar `'E2SE6A'` hårdkodat) byts mot `param('BD-01', 'outbound', at)`.
- **Z04L 3 dagar → 24 h** (`P-05`, HÄRLEDD, med `P-05-SVAR` och `BD-03`):

```ts
periods: [
  { validFrom: null, validTo: '2026-12-30', params: { offset: 3, unit: 'calendar_days', anchor: 'received_PRODAT_Z03_L' },
    sakerhet: 'HÄRLEDD', source: { dokument: 'EIFS 2025:1', sida: '11 kap. 6 §' }, matrixIds: ['P-05', 'P-05-SVAR'] },
  { validFrom: '2026-12-31', validTo: null, params: { offset: 24, unit: 'hours', anchor: 'received_PRODAT_Z03_L' },
    sakerhet: 'HÄRLEDD', source: { dokument: 'EU 2026/855 art. 3', sida: '…', beslut: 'F-018' }, matrixIds: ['P-05', 'BD-03', 'VD01-CAL'] },
]
```

  Matrisen har två startdatum: 2026-12-31 (EU, `VD01-CAL` BESLUT) och 2027-01-01 (bransch, `BD-03-LUCKA`). Ägaren väljer, se AR-B2. Bytet berör bara regelfilen.
- **S17→S19.** Det här är inget byte. S17 gäller fortfarande för V-varianterna. S19 tillkommer i 27.A för Z13S/Z14S/Z15S/Z18S, enligt `P27-PF-Z13S-223` med flera. Kodlistan för fält 223 per variant genereras som daterade rader. Att S19 används på tråden kräver dessutom att energidelningsförmågan är aktiverad.
- **PRODAT 26.A r4.** Revisionen blir en egen period i `guides.json`. Fältmatrisen i dag (`prodat26AFieldMatrix.ts`) ersätts av genererade data med `giltig_till = 2027-03-31`. 27.A-raderna (13 385 med `giltig_fran = 2027-04-01`) genereras i samma steg men får ingen effekt före sitt datum.

### 4.3 Helgdagskalender (SFS 1930:173)

- `rules/calendar/swedishHolidays.ts` är **daterad data**: en rad per år och datum (`{date, kind: 'allmän helgdag' | 'midsommarafton' | 'julafton' | 'nyårsafton'}`) för 2026–2030. Raderna genereras av ett skript med påskalgoritmen, men tabellen checkas in och granskas. Algoritmen används inte vid körning.
- `rules/calendar/sfs1930_173.ts` är det **enda** stället som flyttar en frist: `shiftDeadline(lastDay)` flyttar till nästa vardag om dagen är en lördag, söndag eller någon av dagarna i tabellen ovan.
- Helgflytt är en egenskap hos regeln. Den gäller frister i EIFS 2025:1 (`P-05-SVAR`, beslut Ei2). Handbokens frister är branschregler och flyttas inte (`VT-27`, metadata för omgång 17). Därför kräver `defineRule` att `holidayShift` anges för varje frist med enheten `calendar_days` eller `business_days`. CI kontrollerar det.
- `lib/ediel/calendar/marketCalendar.ts` läser i dag DB-tabellen `ediel_market_calendar_entries`. Den börjar läsa kodkalendern, och DB-raderna blir en projektion (AR-B4).

## 5. Skydd i CI

1. **Literalvakten** bygger ut `scripts/ediel-normative-authority-guard.cjs`. Ingen ny vakt skrivs.
   - Nya mönster: ERC i kvittenssammanhang (`ercCode:\s*'4[012]'`, `'100'`), BPI (`\b\d{2}-(DDQ|DGI)-(PRODAT|UTILTS)\b`), versionstoken (`\bE\dSE\d[A-Z]\b`, `EDIEL2`), fristminuter (`\b\d+\s*\*\s*60\s*\*\s*1000\b`, `DEADLINE_MINUTES\s*=\s*\d+`, `\?\?\s*\d+\s*\*\s*60`).
   - Tillåtet utan budget: `lib/ediel/rules/**`.
   - Codecs (tokenizer, serializer) får läsa tokens från registret men inte äga dem.
   - **Spärrhake:** `quality/ediel-literal-budget.json` håller antal träffar per fil, som i `large-source-file-budget.json`. Antalet får minska men aldrig öka, och nya filer har 0. `__tests__/**`, `lib/ediel/testing/**` och fixtures är undantagna, eftersom tester ska kunna kontrollera vad som går ut på tråden.
   - Publicerade SQL-migreringar är frysta (forward-only). Vakten granskar bara migreringar som är nyare än en brytpunkt. I dem måste Ediel-literaler ligga inom genererade block (`-- BEGIN GENERATED ediel-rules <hash>`).
2. **Registerkontrollen** är ett nytt skript, `scripts/check-ediel-rule-registry.cjs`, som laddar registret med transpile-laddaren. Den kontrollerar att:
   - varje fil under `rules/` (utom `generated/` och `calendar/`) har exakt en `defineRule`, och att filnamnet är lika med `id`;
   - `id`, `aliases` och alla generator-ID tillsammans är unika globalt;
   - aliases har en namnrymd;
   - varje `matrixIds` finns i den låsta exporten;
   - `id` inte börjar med `R-`;
   - perioderna inte överlappar;
   - `sakerhet` är densamma som i matrisraderna eller strängare;
   - varje fil finns med i `index.ts`.
3. **Testkrav.** Taggen `// masterplan:` tolkas av `scripts/ediel-masterplan-test-coverage.cjs`. Den utökas till att godta `// ediel-rule: <id>` och lösa upp `mp:`-alias via registret. Varje regel med `sakerhet ∈ {KÄLLA, HÄRLEDD, BESLUT}` och ett `evaluate` eller en handskriven period ska ha minst ett taggat test som anropar koden. Spärrhaken gäller här också: listan över regler som saknar test får bara krympa. Genererade fältrader prövas med ett tabelldrivet test per variant, med TF1/TF2/TF3 ur `testfall`.
4. **`coverage.json`.** Generatorn skriver **ID-förrådet** (vilka ID som finns, med alias och säkerhetsnivå) till `quality/audits/ediel-masterplan-v2/coverage.rules.generated.json`. Statusfälten (`VERIFIED`/`PASSED`) förblir en granskad handredigering, vilket stämmer med skriptets nuvarande regel att det aldrig skriver `coverage.json`. Om förrådet ska slås ihop med `coverage.json` är beslut AR-B5.
5. **SQL-projektionen.** `scripts/generate-ediel-rule-sql-projection.cjs` följer mönstret i `generate-ediel-common-header-source.cjs`: platshållare i en **ny** migrering, input-hashar och vägran att skriva om en publicerad migrering. Den genererar en `IMMUTABLE`-funktion `gridex_ediel_rules.param(rule_id text, key text, at date) returns jsonb` (CASE över perioderna). Funktionen behöver ingen tabell, så RLS påverkas inte. Native-RPC:er som rörs i en PR byter sina `interval '30 minutes'` mot ett anrop till funktionen i en ny migrering. CI jämför hashen av registret med den senast publicerade utgåvan och kräver en ny migrering om de skiljer sig.
6. **Driftkontroll av generatorn.** CI kör generatorn och sedan `git diff --exit-code lib/ediel/rules/generated`.

## 6. Migreringsplan (små PR som bevarar beteendet, strangler-mönster via `canonicalEdielFacade`)

Allmänt för varje PR:
- först ett karakteriseringstest som låser dagens utdata;
- sedan flytten;
- samma test grönt efteråt;
- `canonicalEdielFacade` får en ny funktion som delegerar till registret, och anropare flyttas dit;
- två oberoende granskningar enligt AGENTS.md.

Ingen PR ändrar RLS, tenant-logik eller publicerade migreringar.

**PR 0 – Förutsättning: lås exporten på main**
- **Filer:** `quality/sources/ediel-regelmatris-v54/regler_v54.jsonl.gz`, `regler_v54_meta.json` (från `claude/tender-hopper-zbpipx`), ny post i `docs/ediel/masterplan-v2/registers/source_manifest.json` med sha256.
- **Test:** ett hashtest som också kontrollerar att `antal == 50295`.
- **Risk:** cirka 11 MB binärfil i repot (AR-B1).
- **Återställning:** revert.

**PR 1 – Registrets skelett, `defineRule` och kvittensfristen**
- **Filer, nya:** `lib/ediel/rules/{defineRule,registry,index}.ts`, `rules/kvittens/EIFS-D-01-04-002.ts`, `scripts/check-ediel-rule-registry.cjs`.
- **Filer, ändrade:**
  - `specRegistry.ts:49` → `EDIEL_ACK_DEADLINE_MINUTES` blir en deprecated re-export av `param(…)`;
  - `ack/acknowledgementEngine.ts:30`;
  - `fileEngine.ts:614`;
  - `core/ackPolicy.ts:124`, `sla/createAckTimers.ts:28`, `technicalExpectations.ts:8` → `canonicalAckDeadlineMinutes(at)` i fasaden;
  - `inboundOverdueMonitor.ts:41` (bara standardvärdet för kvittens).
- **Test:** `__tests__/ediel-rules-registry.test.ts` (periodval, fail closed, alias), samt ett karakteriseringstest av due-at på fasta tidsstämplar. Tagg: `// ediel-rule: EIFS-D-01-04-002`.
- **Risk:** cirkulära importer, vilket beroenderegeln förhindrar. Om tidpunkten utvärderas vid import blir en konstant fel datumbunden. Lösningen är att använda funktioner i stället för konstanter.
- **Återställning:** revert. Ingen DB berörs.

**PR 2 – ERC/A903/A904 utan strängheuristik**
- **Filer:**
  - nya `rules/kvittens/Z01Z02-FAULT.ts` (felklass → ERC: `missing→41`, `invalid→42`, `processing→40` + A903) och `rules/kvittens/P-DE-105-16.ts` (9321-koder);
  - `decisionEngine.ts:211–216` och `prodat/prodatAperak.ts:14` läser `issue.failureClass` och `issue.ruleId` i stället för `includes('MISSING')`;
  - de som skapar issues i `prodat/prodatBusinessRules.ts` sätter `failureClass`;
  - `mapEdielError.ts` blir alias `err:*` på regel-ID.
- **Test:** ett golden-test som kör dagens fixturer genom `decideProdatAperak` och kräver identisk ERC/A904/FTX. Ett nytt test kräver att `ruleId` finns på varje fel.
- **Risk:** en producent som inte sätter `failureClass`. Då faller koden tillbaka på den gamla heuristiken, med varning och en räknare, tills listan är tom. Avvikelsen i `INCORRECT_PERMISSION_STATUS` (41/42) rättas **inte** här, utan i en egen PR efter AR-B7.
- **Återställning:** revert. Reservvägen gör att utdata inte ändras.

**PR 3 – BPI och versionstoken**
- **Filer:**
  - `rules/version/BD-01.ts` (bara perioden för 26.A);
  - `rules/version/BPI-PRODAT.ts` (`23-DDQ-PRODAT`/`23-DGI-PRODAT` per variant, enligt FK-PF-*-311);
  - `rulebook/versionSelector.ts`, `rulebook/guideRegistry.ts` (projektion), `ackGuidePolicy.ts` (`technicalProfile`), `core/edifactReferenceConstraints.ts`;
  - de största konsumenterna först: `rulebook/validator.ts`, `transport/index.part-2.ts`, `intent/renderers/customerMasterdataZ01.ts`;
  - spärrhaken i literalvakten införs med de nuvarande antalen.
- **Test:** befintliga `ediel-prodat-common-header-sql-regression.mjs` och `test-ediel-guide-governance.cjs` ska vara gröna. Ett nytt test kör `rulesFor` per variant.
- **Risk:** `generate-ediel-common-header-source.cjs` läser `guideRegistry` och `prodat26AFieldMatrix`. Den ska läsa registret, men dess utdata måste vara byte-identisk så att ingen ny utgåva skapas.
- **Återställning:** revert. Spärrhaken kan sänkas igen.

**PR 4 – Frister med giltighet och helgdagskalendern**
- **Filer:**
  - `rules/frister/*` genereras ur de 32 posterna i `CANONICAL_EDIEL_DEADLINE_RULES`, en fil per meddelandefamilj och en period var (`validFrom: '2026-04-01'`);
  - `deadlinePolicy.ts` blir en tunn projektion;
  - `rules/calendar/{swedishHolidays,sfs1930_173}.ts`;
  - `calendar/marketCalendar.ts` och `calendar/deadlineCalculator.ts`;
  - `holidayShift` anges per frist.
- **Test:** karakterisering av `evaluateCanonicalEdielActionDeadline`, tabelltest för helgflytt (julafton, midsommarafton, påsk 2027) och ett test som kräver att handbokens frister **inte** flyttas.
- **Risk:** `inboundOverdueMonitor.ts:42–43` (24 h jämfört med 3 d och 21 d) ändras **inte** här. Antingen är det GRIDEX-larmtrösklar som ska bli egna GRIDEX-regler, eller så är det fel (AR-B3).
- **Återställning:** revert. Kalendern i DB finns kvar orörd.

**PR 5 – Fältmatriserna genereras ur v54**
- **Filer:**
  - `scripts/generate-ediel-rules-from-matrix.cjs`, `rules/generated/prodat-fields.*.json`, `overrides.ts`;
  - `prodat/prodat26AFieldMatrix.ts` och `rulebook/fieldMatrix.ts` blir laddare av genererade data;
  - lokala kodlistor i `rulebook/prodatZ14Policy.ts:16–18` och felkoder i `prodat/prodatAperakText.ts`.
- **Test:**
  - jämförelse rad för rad, gamla matrisen mot den genererade (77 fält × 13 koder), där varje skillnad ska förklaras i PR-texten;
  - TF1/TF2/TF3 per variant;
  - `scripts/ediel-field-matrix-regression.cjs`.
- **Risk:** **hög**. Matrisen kan skilja sig från dagens kod på riktigt. Varje skillnad blir då en beteendeändring. Lösningen är att dela upp: PR 5a genererar data och lägger ett test som visar alla skillnader; PR 5b, 5c och så vidare byter variant för variant.
- **Återställning:** varje variant styrs av en flagga i laddaren (gammal eller genererad), så att en variant i taget kan återställas.

**PR 6 – UTILTS-katalogerna**
- **Filer:** `rulebook/utiltsFieldMatrix.ts`, `utilts25A4.ts`, `utilts25A5.ts` blir perioder i `guides.json` och `utilts-fields.json`. `utiltsAckPolicy.ts` (A902, 531) och `UTILTS_25_A_*_POLICY` blir `rules/utilts/*`. Kontrollen `hasQualifiedUtiltsOctoberIdentityRules` ersätts av periodval.
- **Test:** `ediel-utilts-25a5-*-sql-regression.mjs` och `scripts/ediel-utilts-reason-regression.cjs`.
- **Risk:** SHA-vittnena i `UTILTS_25_A_5_SOURCE` måste följa med oförändrade.
- **Återställning:** revert.

**PR 7 – 2027-posterna (en PR per punkt)**
- **7a:** perioderna för 27.A i `BD-01`, med E2SE7A och övergången, plus fältdata för 27.A.
- **7b:** Z04L 24 h (`P-05`).
- **7c:** S19 i kodlistan, bakom spärren för energidelning.
- **7d:** SQL-projektionen av de nya perioderna i en ny migrering.
- **Test:** tidsresetester med `at` = 2026-12-30/31, 2027-03-31, 2027-04-01, 2027-04-14 och 2027-04-15. Ett test kräver att S19 ger avvisning när förmågan är `held`.
- **Risk:** felaktigt startdatum (AR-B2). Utgåvan P 27.A r1 kan rättas före april.
- **Återställning:** ta bort perioden i regelfilen. Koden behöver inte ändras.

## 7. Icke-mål

- **Ingen behörighet eller tenant-logik i regler.** Rolltillhörighet, ombud, företagskoppling och RLS avgörs som i dag vid körning, i bland annat `lib/ediel/core/tenantResolver.ts` och `actionAccess.ts`. `scope.roles` säger bara vilka roller regeln gäller för. Det är ingen behörighetskontroll, och registret cachar inget per tenant.
- **DB:n blir inte styrande.** `ediel_rule_packs`, `ediel_code_lists` och `ediel_code_list_values` förblir bevis. Vakten `FORBIDDEN_NORMATIVE_DB_READS` utökas med dessa tabeller och med `ediel_market_calendar_entries` (AR-B4).
- **Native SQL-kontroller tas inte bort.** De finns kvar men genereras (§5.5). Publicerade migreringar skrivs aldrig om.
- **Ingen läsning av matrisen vid körning**, och ingen regelmotor som tolkar fri text i matrisen vid körning.
- **Ingen omskrivning av processmotorerna.** De behåller sin struktur och läser bara parametrar via registret.
- **Ingen rättelse av matrisen för att den ska stämma med koden** (JAMFORELSE §6).

## 8. Risker och öppna beslut för ägaren

| # | Beslut eller risk | Förslag |
|---|---|---|
| AR-B1 | Var ska exporten ligga på main (cirka 11 MB gz)? Vill ni ha Git LFS? | `quality/sources/ediel-regelmatris-v54/` med sha256 i `source_manifest.json`, utan LFS, eftersom CI ska kunna köra generatorn |
| AR-B2 | Startdatum för Z04L 24 h: 2026-12-31 (EU, VD01-CAL) eller 2027-01-01 (bransch, BD-03-LUCKA)? Räknas 24 h i klocktimmar eller "vilken arbetsdag som helst"? | Ägaren väljer. Valet blir en `Period` med `beslut` i `source`. |
| AR-B3 | Är 24 h för Z04 och Z14 i `inboundOverdueMonitor.ts` en avsiktlig larmtröskel (GRIDEX) eller ett fel jämfört med 3 d och 21 d? | Gör dem till egna GRIDEX-regler om de är avsiktliga, annars rätta dem i en egen PR |
| AR-B4 | Helgdagskalendern: kod som styrande och DB `ediel_market_calendar_entries` som projektion? | Ja. Projektionen genereras på samma sätt som SQL-projektionen. |
| AR-B5 | Ska `coverage.json` genereras helt, eller bara ID-förrådet med statusfälten kvar som handgranskning? | Bara förrådet. Det bevarar skriptets regel att godkännande ska vara granskat. |
| AR-B6 | Ska `ruleId` sparas i befintligt jsonb-bevis eller i en ny kolumn? | Befintligt bevis först. En kolumn bara om rapporter behöver index, och då som forward-only. |
| AR-B7 | ERC 41 för `INCORRECT_PERMISSION_STATUS`/`_END_REASON` i `mapEdielError.ts` jämfört med matrisens ERC 42 för fel innehåll | Pröva mot källan (P 26.A r4 §3.3) och rätta i en egen PR med test |
| AR-B8 | Ska `id` vara v54-ID när R-ID inte är stabila? | Använd bara `befintligt_id` som primärt ID. R-rader får bara förekomma i `matrixIds`, ankrade med flik och rad, och registerkontrollen larmar när en ny export numrerar om. |
| AR-B9 | Namnrymd för alias, med 17 krockande `P-nn` | Inför `mp:`, `key:` och `err:`. Taggen `// masterplan: P-05` tolkas som `mp:P-05`. |
| R1 | Generatorns tolkning av fri text (Tillåtna kodvärden, Felkod) | Stoppa genereringen när en rad inte går att tolka, använd overrides med motivering och dela PR 5 per variant |
| R2 | Prestanda. `rulesFor` anropas per meddelande. | Indexera vid start per (message, variant). Datumvalet är en binärsökning över ett fåtal perioder. Cachen är per process och oberoende av tenant. |
| R3 | Parallellt arbete i PRODAT-filerna (36 filer med BPI-literaler) | Spärrhaken i stället för en stor PR. En familj per PR. |
| R4 | Dubbelt underhåll under strangler-fasen | Fasaden delegerar direkt. De gamla exporterna markeras `@deprecated`, och vakten förbjuder nya importer av dem. |

---

### Critical Files for Implementation
- lib/ediel/rulebook/canonicalEdielFacade.ts
- scripts/ediel-normative-authority-guard.cjs
- lib/ediel/rulebook/deadlinePolicy.ts
- lib/ediel/decisionEngine.ts
- scripts/generate-ediel-common-header-source.cjs