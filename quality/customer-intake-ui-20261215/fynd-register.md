# Fyndregister – nya fel som hittas medan arbetet pågår

Hör till `huvudplan.md` del M. Här förs varje nytt fel in som hittas under rättningarna och genomgångarna H170–H176, liksom varje kandidat för borttagning (del N).

## Allvar
- **Kritisk:** ett bolag kan se eller ändra ett annat bolags uppgifter, eller någon kan göra något utan inloggning eller behörighet.
- **Hög:** en roll kan göra eller se mer än rollkontraktet tillåter, eller data kan bli fel.
- **Medel:** en roll kan inte göra sitt jobb, eller något visar fel sak.
- **Låg:** text, utseende eller annat som inte påverkar data eller behörighet.

## Status
- **Misstänkt:** inte kontrollerat än.
- **Bekräftat:** kontrollerat i koden eller med ett test.
- **Falsklarm:** kontrollerat och inte ett fel. Skälet står i raden.
- **Planerat:** har fått en punkt i huvudplanen.
- **Rättat:** inne i huvudgrenen med test.
- **Ej vår zon:** rapporterat till ägaren av zonen (till exempel Codex-agenten i #840).

## Fel

| Id | Hittat (datum, genomgång) | Område | Allvar | Status | Belägg (fil:rad) | Roll och bolag som berörs | Åtgärd och punkt i huvudplanen |
|---|---|---|---|---|---|---|---|
| F001 | 2026-12-15, kontroll av elmarknadens gränssnitt | Elmarknaden, inkommande post | Medel | Ej vår zon | `scripts/ediel-inbound-tenant-resolution-regression.cjs` har 4 fel, även på huvudgrenen `cd2a1d49` | – | H143: meddelas Codex-agenten |
| F002 | 2026-12-16, förberedelse av våg 0 | Webbansökan och juridisk e-post | Medel | Misstänkt | `scripts/gridex-batch-8-operations-regression.cjs` fallerar med 5 fel, även på huvudgrenen `cd2a1d49`. Kontrollerna läser koden som text | – | Utreds i H116 och H170: är koden fel eller är kontrollen inaktuell? |
| F003 | 2026-12-16, förberedelse av våg 0 | Avtalssidan, juridiskt läge | Låg | Misstänkt | `scripts/gridex-tenant-legal-profile-structured-sync-regression.cjs`: "Contracts page does not expose read-only legal status". Fallerar även på huvudgrenen | – | Utreds i H116 |
| F004 | 2026-12-16, H171 | Spotpris, interna vägar | Hög | Bekräftat | `app/api/internal/spot/lock-month/route.ts:35,40` och `import-month/route.ts:14,18` kräver bara `pricing.write`. Låsningen gäller alla bolag (`spot_price_monthly_summaries` saknar bolag) | Prisansvarig och bolagsansvarig i varje bolag kan låsa en månads spotpris för alla bolag | H31: bara Gridex. Test: bolagsroll får 403 |
| F005 | 2026-12-16, H174 | Mina sidor, ånger | Hög | Bekräftat | `app/portal/avtal/actions.ts:14` skickar alla kopplade kunder. `lib/customer-legal/portalWithdrawal.ts:25,36` kontrollerar inte kontorollen och sparar `actorUserId: null` | Kundkonton med rollen läsare eller faktura kan ångra avtalet. Ingen ser vem som gjorde det, och upprepade tryck ger flera ångrar | H32: bara ägarkontot, vem som gjorde det sparas, skydd mot dubbla tryck, knappen döljs |
| F006 | 2026-12-16, H173 | Personalens åtgärder | Medel | Bekräftat | `lib/admin/guards.ts:320-343` kräver adminmedlemskap. Det påverkar Control Tower, webbansökningar, konsoliderad faktura och dubbletter | Handläggare och kundtjänst har rätten men nekas | H33: guarden kräver skrivbart medlemskap plus rätten. Adminmedlemskap bara för adminåtgärder |
| F007 | 2026-12-16, H171 | Partnerkopplingen | Medel | Bekräftat | `lib/api/publicRouteRegistry.ts:242-245` saknar partnervägarna, så varje anrop kostar 10. Webhookprenumeration debiteras två gånger | Partner får en tiondel av sin gräns | H34: partnervägarna i registret, en kontroll per anrop. Efter #1471 |
| F008 | 2026-12-16, H171 | Admin-API | Låg | Bekräftat | `lib/admin/apiGuards.ts:107-115` visar `error.message` oförändrat. Exempel: `customer-documents/relations` med fel id | Databastext syns för personal | H35: id kontrolleras först, okända fel får en svensk standardtext |
| F009 | 2026-12-16, H171 | Fakturaleverantör | Låg | Bekräftat | `app/api/internal/invoices/[id]/provider-status/route.ts:14-17,58` | Leverantörens råa felsvar syns för den som läser fakturaunderlag | H35 |
| F010 | 2026-12-16, H173 | Personalens åtgärder | Låg | Bekräftat | `app/admin/controltower/actions.ts:46,59,77` och `app/admin/contracts/villkorsandring/actions.ts:37-38` | Databastext syns i meddelanden | H35 |
| F011 | 2026-12-16, H171 | Admin-API | Hög | Misstänkt | `/api/admin/customer-switch-form-options` lämnar hela personnummer till `customers.read` eller `switching.read` | Roller med läsrätt | Utreds i H36 |
| F012 | 2026-12-16, H171 | Admin-API | Medel | Misstänkt | `/api/admin/customer-documents/relations` släpper in den som bara har `poa.read` och returnerar hela revisionsloggen för kunden | Roller med bara fullmaktsrätt | Utreds i H36 |
| F013 | 2026-12-16, H174 | Mina sidor, komplettering | Medel | Misstänkt | `app/portal/komplettera/actions.ts:48` och RPC `gridex_submit_portal_completion_v1` tillåter alla kontoroller | Läsarkonton kan ändra kontakt och mätpunkt | Utreds i H36. Samma beslut som F005 |
| F014 | 2026-12-16, H171 | Faktureringslås | Medel | Misstänkt | `app/api/internal/billing/period-locks/route.ts`: att öppna en exporterad eller stängd period kräver samma rätt som att låsa | Alla med exporträtt | Utreds i H36 |
| F015 | 2026-12-16, H172 | Utseende, gemensam stilfil | Medel | Bekräftat i webbläsare | `app/globals.css` rad 56–59, 151–153, 201–207, 224–236, 255–257 skriver över sidornas färger. Fokusramen har kontrast 1,23:1 och kod i mörka rutor 2,66:1 | Alla roller | H210 (steg 1–3 i `genomgang-utseende-och-struktur.md`) |
| F016 | 2026-12-16, H172 | Tider | Medel | Misstänkt | Tider visas i 28 sidor i serverns tidszon, bland annat revisionsloggen | Alla roller | H211: svensk tid överallt, test med `TZ=UTC` |
| F017 | 2026-12-16, H172 | Mobil | Medel | Bekräftat i webbläsare | I Mina sidor börjar innehållet 441 av 844 bildpunkter ner. Personalens sidhuvud tar 171 bildpunkter. Två h1 på 19 sidor och i portalen | Kunder och personal på mobil | H212, ihop med H151 |
| F018 | 2026-12-16, H172 | Byggstenar | Låg | Bekräftat | Cirka 25 egna statusmärken, 49 egna datumfunktioner, 150 egna utfällbara delar som inte öppnas vid tomt obligatoriskt fält, 5 färger på huvudknappen | Alla | H213 (steg 5 och 7) |
| F019 | 2026-12-16, H173 | Besked efter knapptryck | Medel | Bekräftat | Tre olika sätt. Ett av dem kastar fel så att hela sidan byts mot felsidan | Personal | H214 (steg 8) |

Fullständiga rapporter: `genomgang-api-och-atgarder.md` (F004–F014) och `genomgang-utseende-och-struktur.md` (U01–U63, F015–F019).

## Kandidater för borttagning (del N)

| Id | Vad | Bevis för att det är oanvänt (kod / länkar / loggar 90 dagar / alla miljöer) | Status | Punkt |
|---|---|---|---|---|
