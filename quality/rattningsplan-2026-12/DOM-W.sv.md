# Dom för paket W: webb, kundportal och mejl

Utgångspunkt: main afa164973. Proven ligger i `__tests__/`. "Rött före" betyder att provet kördes mot main och föll där.

Migreringarna 20270120679600–679604 måste vara körda innan koden driftsätts. Schemafil, databastyper och fingeravtryck är inte ändrade här. De tas av det vanliga exportflödet.

## Fall ur historiken

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| PROD-268 | RÄTTAD | Kundmejl länkar till bolagets egen adress för Mina sidor. Bara https. Annars plattformens inloggning | ratta-w-portal |
| PROD-24 | RÄTTAD | En ansökan debiteras en gång per bolag. Äldre dubbletter markeras som ej debiterbara (679600) | ratta-w-portal-sql, ratta-w-portal |
| PROD-145 | RÄTTAD | Kundens svar markerar begäran som mottagen i samma transaktion. Gamla svar rättas (679601) | ratta-w-portal-sql |
| PROD-25 | RÄTTAD | Stängt avtal skickas till prenumeranten med erbjudandets referens (679602). Händelser som redan fastnat sänds inte om | ratta-w-portal-sql |
| PROD-293 | RÄTTAD | Läsfel i händelselistan ger fel som får provas igen, inte en tom lista | ratta-w-portal |
| PROD-169 | RÄTTAD | Kund med flera elhandlare väljer bolag i portalens topp | ratta-w-portal |
| PROD-228 | RÄTTAD för kontaktuppgifter | Nyckeln sparas med ändringen. Ett omförsök skriver inte över en senare ändring. En adress som ansöks om igen efter förlorat kvitto omfattas inte | customer-profile-update-receipt-recovery |
| PROD-230 | RÄTTAD | Startar inte uppföljningen efter adressändring får handläggaren en uppgift | customer-profile-update-receipt-recovery |
| PROD-96 | RÄTTAD | Mejl om stängd portal som inte kom fram ger en uppgift och högst tre försök (679604) | ratta-w-portal-sql, ratta-w-portal |
| PROD-122 | RÄTTAD | Handläggaren öppnar en stängd portal från kundkortet. Orsak krävs | ratta-w-portal |
| PROD-245 | RÄTTAD | Kundens meddelande flyttar upp ärendet (679603) | ratta-w-portal-sql |
| PROD-256 | RÄTTAD | Samma nyckel ger samma meddelande, även efter avbrott (679603) | ratta-w-portal-sql, ratta-w-portal |
| PROD-179 | RÄTTAD | Avsändaren prövas igen före sändning. En länk till en gammal adress skickas inte | ratta-w-mejlkoer |
| PROD-104 | RÄTTAD | Kvittosidan visar slutligt fel och studs. Osäker leverans kallas inte köad | ratta-w-listor |
| PROD-161 | RÄTTAD | Ett omförsök skickar samma innehåll som första gången även om klienten bytt API-version | partner-webhook-public-event-contract |
| PROD-217 | RÄTTAD | Anläggningen länkar till Komplettera med rätt anläggning vald. Listan säger till vid 100 | kodgranskning, inget eget prov |
| PROD-108 | RÄTTAD | Mejlet säger "tidigast den". Text som bolaget själv har ändrat påverkas inte | ratta-w-portal |
| PROD-74 | RÄTTAD i OPS, VÄNTAR WEBB | Kundsynken får provas igen med samma nyckel. Webbens del nedan | ratta-w-portal |
| PROD-292 | RÄTTAD | Mina avtal använder samma start för visning och bindningstid. Faktisk start går före bekräftad, som går före planerad. Ett ogiltigt faktiskt datum ger ingen reservstart | portal-contract-binding-end, fyra röda före rättningen |
| AVT-057 | REDAN RÄTTAT, PROVAT | Sedan 9c1ecee0f används inte mottagarens adress som support. När adressen saknas utelämnas kontaktraden och mejlet kan skickas. | `application-contact-address`, `online-signing` och mallproven, med och utan kontaktuppgift |
| PROD-253 | RÄTTAD | Redan i 2111cf3b6 använder `onlineSigning.ts` bolagets supportadress eller svarsadress. Saknas båda tar `templateRenderer.ts` bort kontaktmeningen i text och HTML | email-template-variable-contract, signature-email-dispatch, e01-k15-sender-reply-to |
| PROD-142 | RÄTTAD | Redan i 2111cf3b6 räknar `lib/ops/health.ts` webbmeddelanden med oklar leverans. Läsfel får inte visas som frisk kö | history-cases-v |
| PROD-88 | ÄGARBESLUT | Se nedan | |
| PROD-82, 257, 197, 212, 282 | VÄNTAR WEBB | Se nedan | |

## Nyare fall

| Id | Dom | Vad som ändrats | Bevis |
|---|---|---|---|
| OPS-054 | RÄTTAD | Värden mellan två leveranser tar inte plats i listan. Högst 20 sidor läses | ratta-w-listor |
| OPS-055 | RÄTTAD | Alla anläggningar läses även vid lägre radtak. Över 1 000 blir det ett tydligt fel | ratta-w-listor |
| OPS-112 | RÄTTAD | Ett värde prövas bara mot den egna mätpunktens perioder | ratta-w-listor |
| OPS-113 | RÄTTAD | Första sidan innehåller kundens första värde. Högst 20 tomma sidor hoppas över per anrop | ratta-w-listor |
| OPS-128 | RÄTTAD | Fortsättningen på en lång konversation försvinner inte vid lägre radtak. Sidans storlek är oförändrad | ratta-w-listor |
| OPS-129 | RÄTTAD | Personalens svar läser bara ärendets id | ratta-w-listor |
| OPS-077 | RÄTTAD | Statussvaret klarar 200 000 leveranser | ratta-w-listor |
| OPS-121 | RÄTTAD | Ansökan och spegelpost är ett ärende på kundkortet, med arbetsvyns läge | ratta-w-listor |
| OPS-124 | RÄTTAD | En avbruten ansökan tas över efter 15 minuter på samma ärende. Bara ett av två samtidiga försök går vidare | ratta-w-avbruten-ansokan |
| OPS-064 | RÄTTAD | Anläggningen läses en gång | portal-sync-unique-customer |
| OPS-116 | RÄTTAD | Kund 1 001 får också sin avisering | ratta-w-portal |
| OPS-046 | RÄTTAD | Väntetiden prövas igen när mejlet låses | ratta-w-mejlkoer |
| OPS-047 | RÄTTAD | Bolag B får sin tur bakom 249, 250 och 1 000 stoppade mejl från A. A:s mejl är orörda | ratta-w-mejlkoer |
| OPS-087 | RÄTTAD för dubbel läsning | Bilagan läses en gång. Att ta bort bilagor efter sändning är ett eget beslut om lagringstid | ratta-w-mejlkoer |
| OPS-089 | RÄTTAD | Fel i ett bolags kontroll stoppar bara det bolaget. Raden väntar fem minuter med sparad orsak | ratta-w-mejlkoer |
| OPS-091 | FINNS EJ | Ett förlorat svar blir osäker leverans och provas inte om av sig självt. Mottagarbyte ger därför inget andra utskick | manual-email-site-address-version |
| OPS-052 | FINNS EJ som fel | Klienten kan redan välja bort leveranshistoriken (`omit-webhook-diagnostics`). Över gränsen blir det ett tydligt fel | kodläsning |
| OPS-051 | FINNS EJ som fel | Händelse och utkorg sparas tillsammans. Uppslagen kostar tid men tappar inget | kodläsning |
| OPS-127 | FINNS EJ som fel | De extra kontrollerna är avsiktliga. De stoppar ett konto som gallras medan sidan läses | kodläsning |
| OPS-111 | FINNS EJ som fel | Stort svar delas redan i sidor. Behörigheten läses om per sida med avsikt | kodläsning |
| OPS-053 | ÄGARBESLUT | Sammanfattningen följer det publika kontraktet. Webben kan redan be om färre delar med `include`. Att ändra standardsvaret kräver ny API-version | kodläsning |
| OPS-068 | RÄTTAD | Ansökan visas medan kundhistoriken hämtas. Teknisk historik hämtas separat och endast för superadmin. Vid läsfel visas ett meddelande i rätt del | admin-website-application-copy. Med 500 ms syntetisk fördröjning i driftuppgifter respektive workflowhändelser väntade huvudsidan hela fördröjningen före ändringen och ingen del efteråt. Ingen mätning i drift |
| OPS-048 | RÄTTAD | I 2111cf3b6 får saknade brev egna omtag och andra brev kan behandlas | i-post-hamtning-och-kopplingar, manual-mailbox-poll-scheduling |
| OPS-049 | RÄTTAD | Samma brev via två kanaler delar ärende endast med samma underlag. En osäker kopia får inte ersätta ett verifierat ärende | i-post-hamtning-och-kopplingar, i-post-kvitton-sql |
| OPS-050, OPS-093 | RÄTTAD | Ett kvitto per modellkörning, se DOM-I | i-post-modellkorningar, i-post-kvitton-sql |
| OPS-090 | RÄTTAD | Vid öppning visas bara filuppgifter. Bilageinnehåll kräver separat behörig hämtning av vald del | manual319-controlled-read, manual-mail-review-page, manual-mail-review-attachment-access |
| OPS-092 | RÄTTAD | Identiska bilagor i ett brev läses en gång och behåller skilda källhänvisningar | i-post-bilagor, manual-mail-document-evidence |

## Vad webben behöver göra (gridex-web)

- **PROD-82:** Skapa portaljobbet i samma steg som kontrolläsningen bekräftar signeringen (`checkoutStatusReadback.ts`, `portalClaim.ts`). I dag skapas det först när kunden öppnar sidan.
- **PROD-74:** Skicka samma `metadata.source` och samma innehåll i `onboarding.ts:605` och `portalClaim.ts:336`. Olika innehåll med samma nyckel nekas.
- **PROD-257:** I `lib/customerPortal/outbox.ts`: räkna en rad som en annan körning tagit som förlorad och fortsätt med nästa. Avbryt inte omgången.
- **PROD-197:** I `lib/ops/config.ts:162`: visa den verkliga byggtiden. Saknas den ska värdet vara tomt, inte tiden just nu.
- **PROD-212:** I `api/support/public/route.ts:82-89` och `attachments/route.ts:10-11`: skilj på för många anrop och fel i spärren, på samma sätt som `checkoutRateLimitResponse`.
- **PROD-282:** I `lib/mobile/supportWrites.ts`: ta bort blanksteg i kanterna och räkna tecken som OPS gör (kodpunkter).

## Färdiga förslag till andra paket

- **V, PROD-145:** I `lib/customer-portal/labels.ts`: ge läget `received` texten "Mottaget". I dag visas "Under handläggning".
- **F, PROD-169:** I `app/portal/page.tsx`: visa "Bytet gick inte. Försök igen." vid `?bolag=ej-bytt`.

## Väntar innan sammanslagning

- **A, bolagsprovet:** `r4456-rpc-company-isolation.test.ts` är rött för fyra databasfunktioner (`gridex_add_customer_support_message_v2`, `gridex_failed_portal_access_closure_notices_v1`, `gridex_replace_failed_portal_access_closure_notice_v1` och den ändrade `gridex_portal_access_closure_status_v1`) tills de får fall i `helpers/rpcCompanyCases.ts` och `helpers/rpcCompanyExceptions.ts`. Filerna ägs av paket A. Fallen är skrivna och provade i en egen kopia: 525 av 525 gröna.

- **Vågen, manifestet:** `scripts/migration-history-manifest.additions.json` ägs av vågen. Dessa kontrollsummor (sha256) ska in där innan sammanslagning:

| Migrering | Kontrollsumma |
|---|---|
| 20270120679600_usage_application_billed_once.sql | `77e253178a206cd2d48697d8d3305f246811d33b1940d38a1f4906db13e2d0aa` |
| 20270120679601_portal_reply_marks_request_received.sql | `308a7eed869a845eb4755ca7eb59e7db79a1f905c8ac0e852c4fa39456cf47ef` |
| 20270120679602_contract_closed_webhook.sql | `3e2820f276e1ead5b1cc63d7414d9180f26ca5890f8c682c6c7de36c69aa4bd0` |
| 20270120679603_support_message_receipt.sql | `a90bcc9a30fbc58d945f06790040e1984e2f73ff9aa7339bb76dbed5b7b671b3` |
| 20270120679604_portal_closure_failed_notice.sql | `3c1c54a77966799177c08de29f7e05f51b466cbd276f984e0ccbe16667a0520f` |

## Rättat efter granskning

- **PROD-256:** Kvittot är bundet till kunden. Samma nyckel från två kunder ger två meddelanden. Ett omförsök får sitt sparade meddelande även när ärendet hunnit avslutas (ratta-w-portal-sql, tenantservice-support-conversation).
- **PROD-96:** Ett mejl som studsat efter sändning räknas inte som framme. Portalen stängs inte, och handläggaren får en uppgift (ratta-w-portal-sql).
- **PROD-96:** En uppgift som handläggaren stängt skapas inte om för samma mejl. Ett nytt misslyckat försök ger en ny uppgift (ratta-w-portaluppgift).
- **PROD-268:** Mejlet om stängd portal länkar till bolagets egen adress (portal-retention-cron).

- **PROD-179:** Ett signeringsmejl vars begäran gäller men vars länk går till en gammal adress får en egen orsak, och handläggaren får en uppgift om att skicka en ny länk (ratta-w-mejlkoer).
- **PROD-96:** Ett nytt mejl som redan köats när körningen avbröts kopplas till aviseringen. Det skickas inte igen och räknas inte som ett nytt försök (ratta-w-portal, ratta-w-portal-sql).
- **PROD-24:** Tabellen låses under rensningen, så att ingen ny dubblett hinner in.
- Nya databasfrågor går via den bolagsbundna klienten. Spårets ökning av direkta frågor är noll eller lägre.

## Ägarbeslut

- **PROD-88:** Personalens API säger `has_more` efter 100 kontakter, adresser eller anläggningar men har ingen väg till resten. Det kräver tre nya listor per kund och en ny API-version. Förslag: ta det i nästa planerade version.
