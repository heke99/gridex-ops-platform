# Behörigheter för adminåtgärder i 16.2

Genomgången gäller Codex 1:s tillägg i R44.5.6 efter `996e512b0`. På basen
`00a013831` körs 17 serveråtgärder med 18 olika val. Båda mottagarna i
`saveContact` prövas. Även det omarbetade `onboardSupplierAction` ingår.
Två nya åtgärder på separata grenar tas med när de finns i bygget.
Ingen ny serveråtgärd i `app/admin/platform` tillhörde dessa tillägg.
Momsstatus i `app/admin/customers` tillkom i PROD-BAS.

| Katalog och åtgärder under `app/admin` | Vem kan gå vidare |
|---|---|
| `ediel/ombud` – `saveAgentMandateAction`, `saveStartNoticeAction`, `saveEvidenceAction`, `closeAgentMandateAction`, `completeHandoverAction`, `savePublicationAction` | Global plattformsadministratör |
| `ediel/ny-elhandlare` – `onboardSupplierAction`, `saveAreasAction`, `transferAgent` | Global plattformsadministratör |
| `ediel/kontaktprofil` – `saveContact` för kund | Global plattformsadministratör |
| `ediel/ny-elhandlare` – `saveAgentSetting` och `ediel/kontaktprofil` – `saveContact` för nätföretag | Superadministratör. Uppgifterna är gemensamma för miljön. |
| `ediel/producer-mandates` – `setProducerHandlersAction` och `ediel/rule-reviews` – `reviewHeldEndingAction` (11.7) | `metering.write` i valt bolag |
| `ediel/last-resort` – `saveLastResortRoleAction` | `switching.read`, `metering.read`, `customers.read`, `switching.write`, `metering.write` i valt bolag |
| `ediel/brp-bortfall` – `interruptBrpLossAction` | Bolagsadministratör med `communication.write` |
| `ediel/transportkontroller` – `registerReview` | Operativ medlem med `communication.write` |
| `ediel/bi-list` – `inspectBi` | Operativ medlem med både `communication.read` och `customers.read` |
| `ediel/messages/[id]` – `cancelWithFeedback` (10.2c) | `communication.write` eller `ediel_testing.write`, med rätt att arbeta i meddelandets bolag |
| `customers/[id]/contracts/[contractId]/signature` – `registerEarlyStartAction` | `contracts.write`, rätt kund, bolag och avtal samt godkänd kontroll av skyddad kund |

## Vad provet kontrollerar

`__tests__/r4456-admin-action-roles.test.ts` kör serveråtgärderna med rätt och
fel roll, en användare från fel bolag, ett pausat bolag och en utloggad
användare. Ett uppdragsbolag är aktivt, ett är pausat och Gridex egen
elhandel är aktiv. Sessionen är simulerad. Ordinarie behörighetskod hämtar
roller och rättigheter via `canonical_authenticated_tenant_context` i
en lokal databas. Den som nekas får inget verksamhetskommando och ingen
tabellskrivning. Varje godkänt fall kontrollerar aktör och avsett bolag
eller gemensamt val. Vid annullering kontrolleras meddelandets id.

En bolagsroll i Gridex ger ingen rätt att ändra uppdragsbolaget. För
åtgärder som väljer bolag ur sessionen följer Gridex med även om ett annat
bolag anges i formuläret. Fem ombudsåtgärder och producentmandatet
prövas dessutom mot databasens egna funktioner med ett objekt från fel
bolag. Alla sex nekas där.

Plattformsadministration har en annan räckvidd. Den globala rollen kan
lämna vidare ett pausat bolag till konfigurationsfunktionen. En lokal
administratör i samma bolag stoppas. De två gemensamma inställningarna
kräver även superadministratör. De saknar bolagsfält i kommandot.

Provet slutar normalt vid nästa verksamhetskommando. Underlag för
sistahandsleverans och meddelanderaden är syntetiska. Provet bekräftar
behörighet fram till den gränsen. Senare verksamhetsvillkor, lagring,
extern leverans och möjligheten att sätta ett pausat bolag i drift ingår
inte. Inga behörigheter eller spärrar ändras.

## Lokala körningar

| Kod | Resultat med en testarbetare |
|---|---|
| `00a013831` | 108 av 108 |
| `13969be83` med 11.7 | 113 av 113 |
| `2f9ff8144` med 10.2c | 113 av 113 |

De fem extra fallen på respektive gren gäller dess egen åtgärd.
En första körning med 10.2c nådde tidsgränsen medan modulerna lästes in.
Inläsningen flyttades till provets start utan ändrad tidsgräns.
