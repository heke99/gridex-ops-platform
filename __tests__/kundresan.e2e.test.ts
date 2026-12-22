// Kundresan i ett stycke: bolag → erbjudande → registrering med anläggnings-ID → Z03 → Z04 → aktiv leverans
// → mätvärden → underlag → godkänd faktura → uppsägning → nätägarens Z05 → slutfaktura. Alla migreringar, riktiga serverfunktioner.
// Databasen nås som authenticator → service_role/authenticated, aldrig som superanvändare.
// Förlängning, nytt pris: kundresan-forlangning.e2e.test.ts. Utan anläggnings-ID: kundresan-utan-id.e2e.test.ts.
// Oklar nätägare: kundresan-valj-natagare.e2e.test.ts. Webbansökan: kundresan-webbansokan.e2e.test.ts (utan ID) och -med-id.
// Ånger före bytet och efter leveransstarten: kundresan-anger.e2e.test.ts.
//
// SIMULERAT, med skäl (inget annat; ingen beredskap, spärr eller "klar"-flagga är mockad):
//  - Klockan: resan går över månader. Migreringarna körs vid en fast tidpunkt.
//  - Next.js cookies/omdirigering/after: finns bara i en webbserver. Inloggning och behörighet är riktiga.
//  - E-posttjänsten (Resend) och SMTP till Ediel: yttre tjänster. Det som skickas sparas och kontrolleras.
//  - Nätägaren: registerrader (nätägare, nätområde, väg, technical_owner_only=false), Z04, Z05 och E66. Telegrammen går genom brevlådan
//    och den vanliga mottagningen. Vägraden för Z03 läggs in för hand: FYND F13/F14, ingen skärm eller jobb gör vägen brukbar för Z03.
//  - Ediels externa godkännande: bytet skickas i Ediels testmiljö, eftersom produktion kräver ett godkännande utanför systemet.
//    Därför läggs bolagets Ediel-identitet och förmågan ediel_test in av plattformen.
//  - Plattformens personal, bolagets första användare, rollernas behörigheter och hemligheter för schemalagda jobb: driftsättning.
//  - Underlaget om fakturamottagare och fullmaktens referens på bytet (FYND F17/F18, Ediel-zonen): ingen kod skriver dem, Z03 kräver dem.
//    De hämtas ur resans eget avtal och egen fullmakt, se helpers/kundresan/ediel.ts.
//  - Spotpriserna: börsens svar. Import och låsning är riktiga.
//  - Bolagets fakturanummerserie: driftsättningssteg utan skärm, se helpers/kundresan/faktura.ts.
//  - Rollernas behörigheter är de som ops-dev har, se helpers/kundresan/roller.ts. Bara plattformens administratör får publicera
//    avtalsmallar, och personalen har contracts.create som personlig behörighet: ingen bolagsroll har den.
//  - Webbansökan: bolagets webbplats och dess API-nyckel, postnumrets nätområde och börspriset för prisjämförelsen (elprisetjustnu.se),
//    se helpers/kundresan/hemsida.ts. Ansökan går genom det publika API:et, och personalen granskar fullmakten på kundkortet.
//  - Brevlådan mot nätägaren (IMAP), nätägarens DKIM-nyckel i DNS och dess handläggare, se helpers/kundresan/natagarpost.ts.
//    Mejlet signeras på riktigt och hämtas, kontrolleras och tillämpas av systemets egen körning.
//  - PGlites avvikelser från Postgres (pgcrypto, PostGIS, LATIN1, stack): se helpers/kundresan/databas.ts.
import { journeyWithFacilityId } from './helpers/kundresan/resaMedId'

journeyWithFacilityId('private', 'privatkund')
