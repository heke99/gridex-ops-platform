# Textgenomgång: kundportal, publika sidor och plattformssidor

Datum 2026-12-15. Endast läsning; inga filer i repot är ändrade. Bara text som användaren ser är med. Ordning per fil: rubriker och menyval först, sedan knappar och statusar, sist hjälptexter.
Markering **[K]** = redan beskrivet i `quality/customer-intake-ui-20261215/oversyn-enkelhet.md` eller `rollgenomgang.md`.

---

## Del 1: Kundsidor (målgrupp: vanlig hushållskund)

### app/portal/layout.tsx (portalmenyn)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| app/portal/layout.tsx:59 | Menyval "Status" | Vagt. Överlappar med Ärenden och Komplettera **[K]** | Ta bort. Lägg innehållet under "Ärenden" |
| app/portal/layout.tsx:71 | Menyval "Komplettera" | Kunden vet inte vad som ska kompletteras **[K]** | "Skicka in uppgifter" (eller under Ärenden: "Ny fråga") |
| app/portal/layout.tsx:90 | Menyval "Koppla kund" | Låter som en personalfunktion | "Koppla ditt kundkonto" |
| app/portal/layout.tsx:28 + app/portal/page.tsx:146 | "Kundportal" (överrubrik) bredvid "Mina sidor" | Två namn för samma sak | Använd bara "Mina sidor" |

### app/portal/page.tsx (Översikt)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :80 | "Ingen kundkoppling hittades" | Teknisk rubrik | "Ditt konto är inte kopplat till ett elavtal ännu" |
| :82 | "Ditt login är aktivt…" | Engelska ("login") | "Du är inloggad, men kontot är ännu inte kopplat till ditt kundkonto hos {bolag}." |
| :83 | "…personnummer, e-post, namn och anläggnings-ID." | "anläggnings-ID" förklaras inte | "…och ditt anläggnings-ID (18 siffror som börjar med 735999, står på fakturan från nätbolaget)." |
| :186 / labels.ts:182 | "Senaste testfaktura" / "Testfaktura" | Testdata visas för kund | Visa aldrig testfakturor i kundportalen; annars "Exempelfaktura (inte att betala)" |
| :199, forbrukning:59,84 | "Summa otillgänglig" | Stelt, tekniskt | "Summan kan inte visas ännu" |
| :221 | Kort "Mätpunkter" + antal | Jargong, siffran säger kunden inget | Ta bort kortet, eller "Elmätare" |
| :225 | "…när anläggningsuppgifterna är verifierade." | Teknisk ("verifierade") | "Visas här när vi har fått uppgifterna från ditt nätbolag." |
| :272 | "…tar emot mätvärden från nätägaren och tar fram ditt fakturaunderlag." | "nätägaren" och "fakturaunderlag" är fackord | "{bolag} får din förbrukning från ditt nätbolag och räknar ut din faktura." |
| :274-275 | "…hanteras via en fakturapartner. Preliminära underlag visas inte i fakturalistan." | Intern logik | "Här ser du alla fakturor som har skickats till dig." |

### lib/customer-portal/status.ts (statusrutan på Översikt)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :399 | "Avtalet är aktivt och kundens grunduppgifter är verifierade." | Personalens språk, tredje person ("kundens") | "Ditt avtal är aktivt. Vi levererar el till dig." |
| :408-409 | "Leverantörsbyte förbereds" / "Kundens uppgifter är tillräckliga för nästa operativa steg." | Personalens språk | "Vi förbereder bytet till oss. Du behöver inte göra något." |
| :420-421 | "Anläggningsuppgifter behöver kompletteras innan leverantörsbytet kan starta." | Säger inte vem som ska göra vad | "Vi hämtar uppgifter om din anläggning från ditt nätbolag. Vi hör av oss om vi behöver något från dig." |
| :430-431 | "Nätägare behöver verifieras" / "Nätägare och nätområdesdata behöver verifieras…" | Intern kontroll som kunden inte kan påverka; "nätområdesdata" | "Vi kontrollerar vilket nätbolag du har. Du behöver inte göra något." |
| :440-441 | "Behöver granskas" / "Kundkedjan är skapad men några uppgifter behöver kontrolleras…" | "Kundkedjan" är internt ord; låter som ett fel | "Vi går igenom din ansökan" / "Vi kontrollerar några uppgifter. Vi hör av oss om något saknas." |
| :748-830 (flera) | "nätägaren", "Nätägaren bekräftade…" | Kunder säger "nätbolaget" | Byt ut "nätägare" mot "nätbolag" överallt i kundtexter |
| :798-800 | "Kund- och leverantörsbyte pågår" | Fackord | "Flytt och byte av elavtal pågår" |
| :829 | "Bytet behöver åtgärdas" | Låter som att kunden ska göra något; texten säger att vi gör det | "Bytet kunde inte genomföras – vi utreder" |

### lib/customer-portal/labels.ts och format.ts (statusord som visas i portalen)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| labels.ts:66 | Reservord "Uppgiftsbegäran" | Fackord | "Fråga från oss" |
| labels.ts:36-42 | "Skickad till nätägaren", "Väntar på svar från nätägaren" | "nätägaren" | "…nätbolaget" |
| labels.ts:94 | "Rörligt kvartspris" | Kan läsas som 15-minuterspris eller kvartalspris | "Rörligt pris per kvart (15 min)" eller "…per kvartal", beroende på vad koden betyder |
| labels.ts:95 | "Portföljpris" | Fackord | "Portföljpris (snittpris som vi köper in el till)" |
| labels.ts:120 | "Status behöver kontrolleras" (okänd avtalsstatus) | Låter som ett fel hos kunden | "Uppgift saknas – kontakta kundservice om du har frågor" |
| labels.ts:153 | "Mätpunktsuppgift" | Fackord | "Uppgift om elmätare" |
| labels.ts:186 | "Förfallodatum (TEST)" | Testmärkning syns för kund | Visa inte testfakturor (se ovan) |
| format.ts:36 | "Ett mätvärde sträcker sig över ett månadsskifte eller en leveransgräns. Finare mätvärden behövs för att beräkna summan." | Tekniskt | "Vi kan inte räkna ut summan för månaden ännu. Vi väntar på fler mätvärden från nätbolaget." |
| format.ts:40 | "Mätvärden överlappar. Förbrukningssumman behöver kontrolleras." | Tekniskt | "Några mätvärden behöver kontrolleras. Summan kan ändras." |
| format.ts:41 | "Alla leveransperioder kunde inte verifieras. Endast mätvärden från verifierade leveranser visas." | Tekniskt | "Vi visar bara förbrukning för den tid vi har levererat el till dig." |
| format.ts:92 / :103 | "Okänd mättyp", "Mättyp ej angiven", "Okänd kvalitet", "Kvalitet ej angiven" | Utvecklarnära | Visa ingenting när värdet saknas |

### app/portal/avtal/page.tsx (Mina avtal)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :129-130 | "Statusen … kan användas som underlag vid frågor till kundtjänst." | Stelt | "Här ser du dina elavtal och vad de kostar." |
| :156 | "Verifierade leveransslut kunde inte hämtas." | Tekniskt | "Vi kan inte visa när leveransen slutar just nu. Försök igen senare." |
| :208 | "Bekräftad stopptid (svensk tid)" | Tekniskt | "Leveransen slutar (datum och klockslag)" |
| :224-236 | "Påslag: — öre/kWh" och "Fast pris: — öre/kWh" visas på alla avtal | Ett rörligt avtal visar "Fast pris: —" och tvärtom. Det förvirrar | Visa bara de rader som hör till avtalstypen |
| :246 | "Brytavgift" | Fackord | "Avgift om du säger upp avtalet i förtid" |

### app/portal/status/page.tsx (Status)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :41 | Rubrik "Status" | Vag **[K]** | Slå ihop med "Mina ärenden" |
| :44-45 | "Samlad status för avtal, uppgiftsbegäran och öppna ärenden i ditt kundflöde." | "uppgiftsbegäran", "kundflöde" | "Här ser du dina avtal, frågor från oss och dina ärenden." |
| :58, :76, :105, :113-114, :118, :121 | "Öppna uppgiftsbegäranden", "Uppgiftsbegäran", "Svara på uppgiftsbegäran", "Inga öppna uppgiftsbegäran" | Fackord; dessutom fel böjning på :114 | "Frågor från oss", "Svara", "Vi har inga frågor till dig just nu." |
| :98 | "Status {…} · Uppdaterad" | OK, men "Status" + statusord blir tungt | "{statusord} · uppdaterad {datum}" |
| :151 | "Visa Mina ärenden" | Versal mitt i mening | "Visa alla ärenden" |

### app/portal/arenden/page.tsx och app/(portal-detail)/portal/arenden/[caseId]/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| arenden:44-45 | "…mätvärden och fakturaunderlag." | Fackord | "…din förbrukning och dina fakturor." |
| arenden:58, lib/customer-portal/db.ts:786-787 | Alla ärenden heter "Kundärende" | Kunden kan inte skilja ärendena åt | Rubrik efter typ: "Fråga om faktura", "Flytt", "Byte av elavtal" |
| [caseId]:91 | "Supporten" | Engelskt lånord och annat ord än "Kundservice" på :205 | "Kundservice" |
| [caseId]:168 | "Ärendets konversation" | Stelt | "Ditt ärende" |
| [caseId]:178, lib/customer-portal/caseProjection.ts:60 | "Anläggning {namn · gata · anläggnings-ID}" och reserv "utan namn" | Råa ID:n; "Anläggning utan namn" | Visa adress; reserv "Din anläggning" |
| [caseId]:190 | Önskat utflyttningsdatum visas som 2026-12-31 | Datumformat för maskiner | "31 december 2026" |
| [caseId]:195 | "Kvittot för utflyttningsanmälan kunde inte verifieras." | Låter som att anmälan saknas | "Vi kan inte visa kvittot just nu. Din anmälan är inte borttagen." |
| [caseId]:219 | "Inga publicerade svar ännu." | "publicerade" är internt | "Inget svar ännu." |

### app/portal/fakturor/page.tsx och app/(portal-detail)/portal/fakturor/[id]/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| fakturor:47 | "Fakturaunderlag som ännu inte blivit faktura visas inte…" | Fackord | Ta bort meningen |
| fakturor:52-55 | "Fakturaunderlaget för {månad} behöver granskas." | Intern granskning visas för kund och oroar | "Fakturan för {månad} kommer lite senare. Du behöver inte göra något." |
| fakturor:64 | "{n} fakturor på sidan." | "1 fakturor"; säger inget | Ta bort |
| fakturor:77 | "Referens: {partner_invoice_reference}" | Okänd referens för kund | "Fakturanummer hos {fakturapartner}" eller ta bort |
| [id]:81 | "Fakturareferens {…}" | Oklart om det är OCR | "OCR-nummer" (om det är det) |
| [id]:106, :131 | "Anläggning {facilityReference}" | Rått anläggnings-ID som rubrik | "Anläggning {adress}" |
| [id]:118, :124 | "Ladda ner fakturaunderlag", "Samlingsfakturans underlag…" | Fackord | "Ladda ner specifikation per anläggning", "Specifikationen kan inte visas just nu." |
| [id]:61, :128, :133-136, :147, :153 | "Fakturabelopp (TEST)", "Prisperioder (TEST)", "(exklusiv)", "Svensk sista inkluderade dag", råa tidsstämplar, elområdeskod, "SEK" | Testvy och utvecklartext i kundportalen | Visa inte testfakturor för kunder. Om de ska visas: "Perioden gäller {1 jan}–{31 jan}" |
| [id]:191, :202 | "Faktura-PDF", "Öppna faktura-PDF" | OK men tekniskt | "Fakturan som PDF", "Öppna fakturan" |

### app/portal/forbrukning/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :49-51 | "…från din nätägare … eller inte har kopplats färdigt." | "nätägare", "kopplats" | "…från ditt nätbolag. Saknas en period har vi inte fått värdena ännu." |
| :61, :85 | "{n} mätvärden · ofullständig månad" | Antalet mätvärden säger inget | "Månaden är inte komplett ännu" |
| :97 | Rubrik "Mätvärden" | Fackord | "Förbrukning timme för timme" |
| :115 | "Intervall 60 minuter" | Tekniskt | "Timvärde" / "Kvartsvärde" |
| :118 | "Mätpunkt {735999…}" / "Mätpunktsuppgifter saknas" | Rått 18-siffrigt ID på varje rad | Visa adress; ta bort raden om uppgift saknas |
| :126 | "Inga mätvärden har kopplats till ditt konto ännu." | Tekniskt | "Vi har inte fått någon förbrukning från ditt nätbolag ännu." |

### app/portal/anlaggningar/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :71 | "…anläggningar och mätpunkter…" | "mätpunkter" förklaras inte | "Här ser du adresserna där du har el från oss." |
| :82-83 | "Anläggningarna kunde inte läsas." / "Mätpunkterna kunde inte läsas." | "läsas" är tekniskt | "…kunde inte visas just nu. Försök igen." |
| :93 | Rubrik = site_name eller rått anläggnings-ID | ID som rubrik | Adress som rubrik |
| :105, :156 | "Prisområde: SE3" | Kunder känner ordet "elområde" | "Elområde: SE3 (Stockholm)" |
| :106 | "Anläggnings-ID" | Ej förklarat | "Anläggnings-ID (behövs om du byter elavtal)" |
| :107 | "Nätägare" | Fackord | "Nätbolag" |
| :117, :141 vs actions.ts:15 | "utflyttsanmälan" / "Utflyttningsanmälan" | Två stavningar | "anmälan om flytt" överallt |
| :122 | "Utflyttningsstatus kunde inte bekräftas." | Tekniskt | "Vi kan inte visa om du redan har anmält flytt. Se dina ärenden." |
| :155 | "{meter_point_id}" / "Mätpunkt (ID saknas ännu)" | Rått ID, "ID saknas" | "Elmätare" + ID i liten text; utan ID: visa inget |
| :156 | Elmätarens status använder anläggningens statusord | T.ex. "Byte pågår" på en mätare | Visa inte status per mätare |

### app/portal/komplettera/page.tsx, [requestId]/page.tsx och targeted-request-form.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| page:83 | Rubrik "Komplettera uppgifter" | Vagt **[K]** | "Skicka in uppgifter till oss" |
| page:86-88 | "…kring anläggning, mätpunkt, kontaktuppgifter eller pågående ärende. Kundservice granskar…" | "mätpunkt" | "Har du nya uppgifter, till exempel nytt telefonnummer eller ditt anläggnings-ID? Skicka dem här." |
| page:108 | Knapp "Visa kundkonto" | Oklart vad den gör | "Byt kundkonto" |
| page:139-146 | Fält "Typ": "Saknad uppgift / Mätpunktsuppgift / Kontaktuppgift" | Kunden kan inte välja rätt | "Vad gäller det?": "Något annat", "Uppgifter om elmätaren", "Ny e-post eller telefon" |
| page:150, :157; targetedRequestFields.ts:2-3; teckna-avtal:68,71; ClaimCustomerForm:93,96 | "Anläggnings-ID", "Mätpunkts-ID" | Förklaras inte | Lägg hjälptext: "18 siffror som börjar med 735999. Står på fakturan från ditt nätbolag." Fråga bara efter ett av dem |
| page:202, :224, :232-233, :240 | "Öppna uppgiftsbegäran", "Svara på uppgiftsbegäran", "Inga öppna uppgiftsbegäran" | Fackord, fel böjning | "Frågor från oss", "Svara", "Vi har inga frågor till dig just nu." |
| [requestId]:15 | Rubrik "Svara på uppgiftsbegäran" | Fackord | "Svara på vår fråga" |
| [requestId]:20 | "Ingen svarstid har angetts." | Onödigt, låter konstigt | Ta bort |
| [requestId]:24 | "Uppgiftsbegäran kan inte öppnas. Gå till Status…" | Fackord | "Frågan är redan besvarad eller stängd." |
| targeted-request-form:58 | "Svaret har sparats. Kvitto {receiptId}" | Visar ett rått UUID (36 tecken) | "Tack, vi har fått ditt svar." (visa ett kort kvittonummer om det behövs) |
| [requestId]/actions.ts:136, form:32 | "Det här försöket gäller ett tidigare svar…", "Inget svarskvitto mottogs…" | Tekniskt | "Något gick fel. Försök igen." |

### app/portal/koppla-kund/page.tsx och ClaimCustomerForm.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| page:31 | "Säker koppling till Mina sidor" | OK men abstrakt | "Koppla ditt kundkonto" |
| Form:33 | "…finnas på kundkortet eller som kundkontakt." | Personalens ord ("kundkortet") | "…vara samma som du har uppgett till oss." |
| Form:107-108 | "Alla fyra krav måste matcha samma kundkort … ingen portalåtkomst och ärendet måste hanteras av kundservice." | Personalens ord | "Om något inte stämmer kan du kontakta kundservice, så hjälper vi dig." |
| Form:118 | "Verifierar..." | Tekniskt | "Kontrollerar…" |

### app/portal/not-found.tsx, error.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| not-found:6, :14 | "Sidan eller fakturan hittades inte" + bara länk "Till Mina fakturor" | Gäller alla sidor, inte bara fakturor | "Sidan finns inte" + "Till Mina sidor" |

### app/login/** och lib/auth/loginError.ts
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| login/page.tsx:92 (kundgren) | "Logga in på Mina sidor" utan bolagets namn | Kunden ser inte vilket elbolag det gäller **[K]** | "Logga in på Mina sidor hos {bolag}" |
| forgot-password/page.tsx:30 | "Gridex CIS" | Kunden ser systemets namn **[K]** | Bolagets namn eller ingenting |
| forgot-password:35, :50 | "Säker åtkomst", "Kontoåtkomst" | Stelt | Ta bort överrubrikerna |
| forgot-password:56; update-password:33 | "…ditt användarkonto." | Personalens ord | "…ditt konto." |
| update-password:27 | "Kontoåtkomst" | Stelt | Ta bort |
| loginError.ts:10 | "Kontakta en administratör…" | Kund har ingen administratör | Kund: "Kontakta kundservice." |
| loginError.ts:15 | "…Din verifierade Auth-identitet har nu fått åtkomst." | Engelska/teknik | "Inbjudan är godkänd. Nu kan du logga in." |
| loginError.ts:20 | "Sessionen saknas. Logga in igen med det temporära lösenordet." | Teknik; kund har inget tillfälligt lösenord | "Länken har slutat gälla. Begär en ny länk." |
| loginError.ts:50 | "Din session har gått ut." | "session" | "Du har loggats ut. Logga in igen." |
| login/page.tsx:97 (personal) | "…systemets dashboard." | Engelska | "…startsidan." |
| login/page.tsx:168-170 (personal) | "…roller, permissions och individuella overrides." | Engelska | "…roller och behörigheter." |
| login/page.tsx:44, :92 (personal) | "Gridex CIS" | Okänt namn **[K]** | "Gridex" |

### app/auth/**, app/logout/route.ts
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| auth/action/page.tsx:87 | "…mobilappar eller e-postskydd förbrukar länken i bakgrunden." | Tekniskt | "Tryck på knappen för att fortsätta. Det skyddar ditt konto." |
| auth/company-invite/page.tsx:65, loginError.ts:35 | "Inbjudningslänken saknar token." | Engelska/teknik | "Länken i inbjudan är ofullständig." |
| auth/company-invite/page.tsx:49 | "Gridex-inbjudan" (överrubrik) | Bolagets personal ser plattformens namn | "Inbjudan till {bolag}" |
| logout/route.ts:39 | "Bekräfta för att avsluta din session." | "session" | "Vill du logga ut?" räcker |
| logout/route.ts:41 | "Avbryt" leder till "/" (Gridex säljsida) | Kund hamnar på fel sida | Gå tillbaka till "/portal" för kunder |

### app/teckna-avtal/page.tsx och lib/external-contracts/publicIntakeFlash.ts
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :18 | "…din avtalsbegäran … Bytet av elleverantör startar först när bolaget har verifierat dina uppgifter." | "avtalsbegäran", "verifierat" | "Fyll i dina uppgifter. Vi kontrollerar dem och hör av oss innan bytet startar." |
| :30 | "Avtalsformuläret saknar en verifierbar bolags- eller avtalsreferens. Öppna formuläret via knappen på det publicerade avtalet." | Utvecklartext | "Länken är inte komplett. Gå tillbaka till elbolagets webbplats och välj avtalet igen." |
| :74-81 | "Prisområde" med "SE1…SE4" | Koder utan förklaring | "Elområde" med "SE1 – Norra Sverige … SE4 – Södra Sverige" |
| :102 | "Skicka avtalsbegäran" | Fackord | "Skicka" / "Teckna avtalet" |
| publicIntakeFlash.ts:4 | "…innan flödet går vidare." | Internt ord | "…innan vi går vidare." |

### app/sign/contract/[token]/page.tsx och lib/customer-contracts/frozenPriceDisplay.ts
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :19 | "Avtalsbekräftelsen är köad för utskick…" | Tekniskt | "Avtalsbekräftelsen skickas strax till din e-post." |
| :22 | "Status för avtalsbekräftelsen saknas just nu…" | Tekniskt | "Vi kan inte se om bekräftelsen är skickad. Ditt avtal är ändå signerat." |
| :57, :59 | "Timpris (spot)", "Mixat pris" | Engelska/slang | "Timpris", "Blandat pris" |
| :201, :230 | "Kontrollkod: {64 tecken sha256}" | Rå hash för kund | Göm under "Teknisk information", text "Kontrollkod (behövs bara om avtalet ifrågasätts)" |
| :269 | "Anläggnings-ID hämtas från nätägaren med din fullmakt." | "nätägaren" | "…från ditt nätbolag med din fullmakt." |
| :280 | "Fullmaktsvillkoren kunde inte verifieras." | Tekniskt | "Fullmakten kan inte visas just nu. Försök igen." |
| frozenPriceDisplay.ts:108, :144 | "…enligt avtalets frysta prisvillkor", "Pris enligt den frysta prisversionen i avtalet." | Internt ord "frysta" | "…enligt prisvillkoren i avtalet" |
| frozenPriceDisplay.ts:131 | "Antal anläggningar i prisvalet" | Internt | "Antal adresser i avtalet" |

### app/confirm/identity/[token]/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :101 | "Avtal {contract_number ?? contract_id}" | Rått UUID om avtalsnummer saknas | "Elavtal" + startdatum |
| :102 | "bindningstid till 2027-03-31" | Maskindatum | "31 mars 2027" |
| :115 | "Version {sha256.slice(0,12)}" | Hash som versionsnummer | Ta bort eller "Version från {datum}" |
| :22 | "Avtalsunderlaget har ändrats" | Fackord | "Avtalen har ändrats sedan mejlet skickades" |

### app/legal/[slug]/[type]/[versionId]/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :26 | "Inhämtning av anläggningsuppgifter från nätägare" | "nätägare" | "Hämta uppgifter om din anläggning från ditt nätbolag" |
| :28 | "Överlämning av faktureringsunderlag" | Fackord | "Lämna uppgifter till vår fakturapartner" |
| :154 | `POA_SCOPE_LABELS[scope] ?? scope` | Okänd kod visas rå (t.ex. `meter_data_v2`) | Reservtext "Annan behörighet" |

### app/page.tsx (startsida, publik säljsida) och app/error.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| page:72-77, :233 | Meny "SaaS", "Developers"; överrubrik "SaaS" | Engelska | "Flera bolag", "För utvecklare" |
| page:149-152 | Påhittade siffror 24/12/7/18: "Kunder under onboarding", "Switchärenden" | Ser ut som riktig data; engelska | Ta bort siffrorna eller märk "Exempel"; "Nya kunder", "Pågående byten" |
| page:209 | "…utan att operatören behöver jaga data mellan olika vyer." | Slang | "…utan att leta i flera vyer." |
| page:41 | "Synka mätvärden och underlag" | Slang | "Hämta mätvärden" |
| error.tsx:26 | "Felkod: {digest}" (långt nummer) | OK för support, men oförklarat | "Ange felkoden {…} om du kontaktar oss." |

---

## Del 2: Plattformssidor (målgrupp: Gridex driftpersonal)

### Menyval i PLATFORM_NAVIGATION mot sidans rubrik (lib/admin/navigation.ts)
| file:line | Menyval | Sidans rubrik | Problem | Förslag (samma ord på båda) |
|---|---|---|---|---|
| navigation.ts:140 | "Plattformsöversikt" | "Driftöversikt" (app/admin/page.tsx:326) | Olika namn | "Översikt" |
| navigation.ts:141 | "Bolagsstatistik" | "Usage & plattformsfakturering" (usage/page.tsx:82) | Olika namn, engelska **[K]** | "Bolagsstatistik" |
| navigation.ts:142 | "Plattformsanalys" | "Platform analytics" (analytics/page.tsx:30) | Engelsk rubrik | "Plattformsanalys" |
| navigation.ts:153 | "Användare & roller" | "Användare och access" (users/page.tsx:126) | Olika namn, "access" | "Användare och roller" |
| navigation.ts:154 | "Go-live readiness" | "Produktionssättning" (go-live/page.tsx:20) | Engelska, olika namn **[K]** | "Starta bolag i drift" |
| navigation.ts:155 | "Juridisk readiness" | "Juridisk readiness per bolag" | Engelska | "Juridik per bolag" |
| navigation.ts:156 | "SVK-importer" | "SVK-geometriimporter" | Olika namn, förkortning | "Nätområden från Svenska kraftnät" |
| navigation.ts:167 | "Kundintag" | "Registrera kund" (customers/intake) | Bolagsmenyn säger "Registrera kund" | "Registrera kund" |
| navigation.ts:171 | "Prismotor" | "Prismotor – platformstyrd" | "platformstyrd" (engelsk stavning) | "Prismotor" |
| navigation.ts:182 | "Mätvärdesåtkomst" | Bolagsmenyn: "Mätvärden" | Två namn | "Mätvärden" |
| navigation.ts:176 | Grupp "Operations" | – | Engelska | "Drift" |
| navigation.ts:193 | Grupp "Ediel Control Tower" | – | Engelska **[K]** | "Meddelanden med nätbolag" |
| navigation.ts:196 | "Ediel kontrollvy" | "Ediel Control Tower" | Olika namn, engelsk rubrik | "Ediel-översikt" |
| navigation.ts:197 | "Ediel-meddelanden" | "Global Ediel-meddelandevy" | Olika namn | "Ediel-meddelanden, alla bolag" |
| navigation.ts:198 | "Operativ meddelandevy" | – | Krockar med :197 | "Ediel-meddelanden, valt bolag" |
| navigation.ts:199 | "Ediel workspace" | "Ediel" (ediel/page.tsx:109) | Engelska | "Ediel för valt bolag" |
| navigation.ts:204 | "Regelcenter" | "Globala Ediel-regler" | Olika namn | "Ediel-regler" |
| navigation.ts:233 | Grupp "Routes & avtal" | – | Engelska | "Kommunikationsvägar och avtal" |
| navigation.ts:243 | "Application Reference" | "Ediel-inställningar" | Engelska, olika namn **[K]** | "Ediel-inställningar" |
| navigation.ts:244 | "Routebeslut" | "Ediel runtimekontroll" | Olika namn | "Val av meddelandeversion" |
| navigation.ts:245 | "Partnerroutes (CIS)" | "Kommunikationsrutter" | Olika namn, "CIS" | "Kommunikationsvägar till partner" |
| navigation.ts:250 | Grupp "Inbound Mail Engine" | "Inbound Mail Engine" | Engelska **[K]** | "Inkommande e-post" |
| navigation.ts:253 | "Mailboxar" | "Inbound Mail Engine" | Olika namn | "Brevlådor" |
| navigation.ts:255 | "Manuella mailboxar" | "Manuell kommunikationsbrevlåda" | Olika namn | "Manuella brevlådor" |
| navigation.ts:263 | Grupp "System & governance" | – | Engelska | "Säkerhet och system" |
| navigation.ts:266 | "RBAC" | "Roller och permission-profiler" | Förkortning/engelska **[K]** | "Roller och behörigheter" |
| navigation.ts:267 | "Audit logs" | "Revisionslogg" (bolagsmenyn säger samma) | Engelska | "Revisionslogg" |
| navigation.ts:268 | "API-klienter" | h1 "Hemsida och Mina sidor" (api-clients/page.tsx:279) | Olika namn | "Hemsida och Mina sidor" |
| navigation.ts:269 | "Webhook-leveranser" | "Anslutningens leveranser" | Olika namn | "Leveranser till bolagens system" |
| navigation.ts:270 | "White-label-plattformar" | "White-label plattformar" | Engelska, olika bindestreck | "Partnerplattformar" |
| navigation.ts:272 | "Produktionsskydd" | "Säkerhetskontroll" (security/page.tsx:30) | Olika namn | "Säkerhetskontroll" |
| navigation.ts:273 | "Systemstatus" | "Driftstatus" | Olika namn **[K]** | "Systemstatus" |
| navigation.ts:274 | "Tenant-integritet" | "Tenant-integritet" | Engelska **[K]** | "Kontroll av bolagsgränser" |
| navigation.ts:275 | "Systemdiagnostik" | "Auth-diagnostik" | Olika namn, engelska | "Kontroll av inloggningstjänsten" |
| navigation.ts:128 (partnermeny) | "Go-live" | "Produktionsstatus" (whitelabel/go-live:17) | Olika namn, engelska | "Driftstart" |
| navigation.ts:123 | Grupp "White-label" | – | Engelska **[K]** | "Partnerplattform" |

### Menybeskrivningar med engelska/teknik (lib/admin/navigation.ts; visas under aktivt menyval)
| file:line | Text i dag | Förslag |
|---|---|---|
| :138 | "Platform dashboard, statistik och arbetskö" | "Översikt, statistik och arbetskö" |
| :140-142, :150, :165, :170 | "tenants", "per tenant" | "bolag", "per bolag" |
| :179-180 | "Z03/Z04-flöden i affärsvy", "Z01/Z02 och kompletteringar" | "Byten av elleverantör", "Frågor till nätbolag och kompletteringar" |
| :196-203 | "ACK-kedjor", "Global inbound/outbound-vy", "L1-L7, UL1-UL6…", "EDIFACT … billing … Capway/Aptic TEST", "TGT/AGT-testcenter", "tenant-, route- och objektmatchningar" | "Kvittenser", "Inkommande och utgående för alla bolag", "Testfall för aktörstest", "Testa hela kedjan till faktura", … |
| :204, :206 | "runtime-styrning", "meddelandescope" | "styrning i drift", "vilka meddelanden som omfattas" |
| :236-241 | "Routes och Ediel route profiles", "PRODAT/UTILTS-route", "contact-only suppliers och launch-spärrar", "Backfill … auto-send", "S/MIME-certifikatmetadata" | "Kommunikationsvägar", "…saknade vägar och spärrar inför start", "automatiskt utskick per aktör", "Certifikat och status" |
| :253-254 | "parserresultat", "Smoke tests för parser, tabeller och cron-secret" | "tolkade mejl", "Snabbtest av mejltolkning och schemalagda jobb" |
| :264, :268-269, :272, :274-275 | "RBAC, audit och driftspärrar", "Tokens och scopes", "testevent för tenantwebhookar", "Tenant-isolering", "Canonical audit av tenant, RBAC, kundgraf, outbound och Ediel", "Auth och accessdiagnostik" | "Roller, revisionslogg och spärrar", "Nycklar och behörigheter", "testutskick till bolagens system", "Kontroll att bolagens data hålls isär", … |

### components/admin/AdminHeader.tsx, app/admin/layout.tsx, components/admin/AdminSidebar.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| AdminHeader.tsx:21 | "Platform Control" | Engelska **[K]** | "Plattform" |
| AdminHeader.tsx:22, layout.tsx:68, ediel/runtime:190 | "Gridex Platform" | Engelska; sidomenyn säger "Gridex Plattform" (AdminSidebar.tsx:40) | "Gridex plattform" överallt |
| AdminHeader.tsx:21 | "Bolagsyta" (även för partnerplattform) | Fel när flera bolag visas **[K]** | "Bolag" |
| layout.tsx:70-71 | "Superadmin bolagsvy", "SaaS-plattform" | Engelska/slang | "Plattformen, visar valt bolag", "Plattform" |
| layout.tsx:98 | "Gridex Energy Operations • Platform Control Center" | Engelska **[K]** | "Gridex • Plattform" |
| AdminSidebar.tsx:113, CreateApiClientForm.tsx:150 | Bolagsval visar "{namn} (active)" | Rå statuskod | "{namn} (pausat)" bara när status avviker |

### app/admin/companies/page.tsx (Alla bolag)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :164 | "Bolag på plattformen" | Menyn säger "Alla bolag" | "Alla bolag" |
| :165 | "…plattformens gemensamma source of truth för tenantåtkomst, API, försäljning, automation och outbound." | Engelska | "Bolagets status styr inloggning, försäljning och utskick." |
| :182 | "Den här formen är platform-only. Company admin … tenants här." | Engelska | "Bara plattformen kan skapa bolag. Bolagen ändrar sina uppgifter under Inställningar." |
| :203, :292, :295 | "Lifecycle-knappar…", "Lifecycle-åtgärder", "terminalt stängt" | Engelska/jargong | "Ändra bolagets status", "Bolaget är stängt för gott." |
| :235 | "Kundnummerprefix auto" | Engelska | "Kundnummerprefix: skapas automatiskt" |

### app/admin/companies/[id]/layout.tsx och page.tsx (bolagskortet)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| layout.tsx:9, :18 | Status "Onboarding"; reserv = rå statuskod | Engelska; rå kod | "Uppstart"; reserv "Okänd status" |
| layout.tsx:40, :52 | "Tenant · {status}", "Tenantstatus styr åtkomst och arbete i OPS… live Ediel" | Engelska | "Bolagsstatus", "Bolagsstatus styr inloggning och arbete. Driftgodkännande styr skarpa meddelanden till nätbolag." |
| page.tsx:1410-1411 | "Bolagsöversikt · X" / "Platform-only statistik…" | Engelska | "Bolag · X" / "Statistik för drift och fakturering" |
| page.tsx:1453 | "Tenant ID: {uuid}" | Rått ID i ögonhöjd | Flytta till "Tekniska uppgifter" |
| page.tsx:271, :294-295 | "Kunde inte hämtas ({errorCode})" | Rå felkod | "Kunde inte hämtas" + kod i liten text |
| page.tsx:201-232 | "Eventmail-readiness kunde inte hämtas", "Avtalsreadiness…" | Engelska | "Status för kundmejl…", "Status för avtal…" |
| page.tsx:456, :498, :1498 | "Öppna go-live", "Hantera Ediel routes", "Öppna go-live checklista" | Engelska | "Öppna driftstart", "Hantera kommunikationsvägar" |
| page.tsx:470, :486, :488 | "Separat från intern drift", "Blockeras säkert", "…tills readiness är klar" | Oklart som status | "Inte klart (påverkar bara hemsidan)", "Stoppat", "…tills allt är klart" |
| page.tsx:493, :496, :504 | "Ediel production", "live-send", "Test-BRP, testreceiver och testpayloads … production go-live" | Engelska | "Ediel i drift", "första skarpa utskick", "Testuppgifter hålls separat från driftstart" |
| page.tsx:543, :649 | Statusbricka visar `incomplete` / `verified` / `complete_unreviewed` | Rå kod | "Ofullständig" / "Granskad" / "Komplett, ej granskad" |
| page.tsx:558, :560 | "Bolagets enda redigerbara masterkälla", "…readiness atomiskt" | Jargong | "Bolagsuppgifter (ändras bara här)", "…uppdateras samtidigt" |
| page.tsx:639 | Knapp "Spara bolagsuppgifter och synkronisera juridik" | "synkronisera" | "Spara" |
| page.tsx:645, :647 | "Juridisk status · read-only", "…OPS-standard … overrides" | Engelska | "Juridisk status (kan inte ändras här)", "…egna tillägg bevaras" |
| page.tsx:760 | "Juridisk modul saknas: {rå modulnyckel}" | Rå kod | Använd modulens namn |
| page.tsx:772-773, :780-783, :789-807, :835-852, :865, :883-884, :913 | "OPS master", "hemside-readiness", "Canonical readiness: redo", "canonical juridikmoduler som publiceringsmotorn materialiserar", "tenant-egna", "overrides", "Tenant-override ersätter OPS-standard", "Canonical blockerare", "Ersätter OPS-master" | Engelska/utvecklarord i hela avsnittet | "Standardtexter från Gridex", "Klart för hemsidan", "Bolagets egna texter", "Bolagets text ersätter standardtexten", "Det som stoppar" |
| page.tsx:973-974, :976, :978, :985 | "Ediel-ID, BRP och produktionsstatus", "Receiver, ACK-policy och Application Reference löses av systemet…", "Ediel ID", "Gridex transport", "Primär BRP" | Engelska | "Mottagare, kvittenser och meddelandetyp sköts automatiskt", "Ediel-ID", "Gridex sköter överföringen", "Balansansvarig (BRP)" |
| page.tsx:996 | "…tenantens production Ediel-ID och ev. registrerad sender-subadress … EDIFACT … källan till sanning…" | Engelska | "Ange bolagets Ediel-ID för drift och ev. registrerad underadress. Ändringen gäller bara nya meddelanden." |
| page.tsx:999 | "…blockeras med `ambiguous_sender_settings`." | Rå felkod | "…stoppas eftersom det finns flera aktiva avsändare." |
| page.tsx:1012 | Val "supplier", "grid_owner" | Råa koder | "Elhandlare", "Nätbolag" |
| page.tsx:1016-1018 | "Sender subadress…" | Engelska | "Avsändarens underadress…" |
| page.tsx:1044-1047 | "Shared mailboxes" (hint "company_id får vara null för shared"), "Allowed counterparties", "Senaste inbound/outbound" | Engelska + kolumnnamn | "Gemensamma brevlådor", "Tillåtna motparter", "Senast inkommande/utgående" |
| page.tsx:1050, :1054, :1056-1058 | "…production-värden", "EDIFACT-/route-detaljer", "Route profiles", "Message rules", "Omatchad inbound" | Engelska | "…bara driftvärden", "Tekniska detaljer", "Vägprofiler", "Meddelanderegler", "Inkommande utan träff" |
| page.tsx:1142, :1150, :1168 | "Reply-to", "Sender mode", "Fallback via plattformens avsändare", "From-email" | Engelska | "Svarsadress", "Avsändarläge", "Skickas från Gridex adress", "Avsändaradress" |
| page.tsx:1152-1153 | DKIM/SPF/DMARC visar rå status (t.ex. `pending`) | Rå kod | "Väntar", "Klar", "Fel" |
| page.tsx:1196 | "…utanför Ops scope…" | Engelska | "…hanteras inte här" |
| page.tsx:1264 | "HTML/text body" | Engelska | "Meddelandetext" |
| page.tsx:1267 | Knapp "Redigera" sparar; "Förhandsgranska" är bara en text som ser ut som knapp | Vilseledande | "Spara mall"; ta bort "Förhandsgranska" eller gör den fungerande |
| page.tsx:1287 | Kundkolumn: `customer_id` (UUID) när kundnummer saknas | Rått ID | "Kund utan nummer" |
| page.tsx:1506, :1515, :1517 | "Väntande invites", "Outbound requests", "Senaste audit" | Engelska | "Väntande inbjudningar", "Utgående förfrågningar", "Senaste revisionspost" |
| page.tsx:1553-1554 | "…automatisk pipeline och tenant-spårning", "Mismatch ska bli åtgärd, inte krasch eller felaktigt EDIFACT." | Engelska/utvecklartext | "Ansökningar och var de står", ta bort meningen |
| page.tsx:1570-1572, :1580-1581 | "Eventmail", "…avtalssnapshot…", rå `sender_verification_status`, "Mail-readiness ser klar ut." | Engelska + rå kod | "Automatiska kundmejl", "Kundmejl kan skickas." |
| page.tsx:1589-1615 | "Website readiness", "API-client, webhook … billing-mapping", "Website API", "Email sender", "website onboarding", "API-clients och webhooks", "Website applications" | Engelska | "Klart för hemsidan", "Hemsidans koppling", "Avsändare för e-post", "Webbansökningar" |

### app/admin/companies/[id]/TenantPlatformControls.tsx (avsnitt på bolagskortet)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :598, :608 | "RESEND_API_KEY saknas i miljövariabler", "Platformens fallback-avsändare saknas i miljövariabler" | Utvecklartext i UI | "E-posttjänsten är inte inställd. Kontakta teknik." |
| :263 | "Okänt databasfel" | Tekniskt | "Något gick fel när uppgifterna hämtades" |
| :629, :917, :947, :958, :1113, :1168, :1172, :512 | "canonical avtalsmodellen", "Publicera canonical avtal…", "Välj canonical avtal", "Canonical källa saknas" | Engelska/jargong | "gemensamma avtalet", "Publicera avtalet på hemsidan", "Välj avtal", "Avtalet saknas i avtalslistan" |
| :711 | "Rätta databasschemat eller behörigheten…" | Utvecklartext | "Kontakta teknik innan du publicerar avtal." |
| :734-737 | "…admin lägger in kund manuellt i OPS … hemside-API, allowed origins…" | Engelska | "…när ni registrerar kunder själva. De påverkas inte av hemsidan." |
| :891, :1111, :1123, :1133-1134 | "Readiness + delete preview", "Kör om preview", "Readiness och raderingspreview", "…tekniska rader kan tas bort atomiskt" | Engelska | "Kontrollera om avtalet kan raderas", "Kontrollera igen", "{n} rader kan tas bort." |
| :926-927 | `contract_product_id`, `contract_product_version_id` som löptext | Kolumnnamn i UI | "Samma avtal, pris och villkor används överallt." |
| :1056-1059, :1090-1091 | "Kanoniskt juridikpaket…", "API-status: skickas ut till tenantens hemsida." | Jargong | "Avtalsvillkor: klara/väntar", "Visas på bolagets hemsida" |
| :1271, :1289 | "Scope: `api_contracts.read`", "Saknar scopes" | Rå behörighetskod | "Behörighet att läsa avtal: Ja/Nej" |
| :1402, :1463 | "template saknas", "event saknas", rå `event_key` | Engelska/rå kod | "Mall saknas", "Händelse saknas", händelsens namn |
| :1363 | "…de kanoniska utskicken…" | Jargong | "…de utskick som används" |

### app/admin/companies/[id]/users/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :102-104, :303, :212, :214 | "Auth OK", "Auth saknas", "Auth oklar", kolumn "Auth", "Saknar Auth", "Auth-konto" | Engelska | "Kan logga in", "Saknar inloggning", "Oklart", kolumn "Inloggning" |
| :183 | "…inte en hård delete." | Engelska | "…inte radering." |
| :228 | "Kör användar-/rollmigrationen eller kontrollera company_memberships-kolumnerna." | Utvecklartext | "Kontakta teknik." |
| :258, :261, :265-269 (+ :349-360) | Roller "Admin", "Operations", "Viewer", "Operationsansvarig", "Ekonomi läs", "Ledning läs" | Engelska/blandat | "Administratör", "Drift", "Läsbehörighet", "Driftansvarig", "Ekonomi (läsa)", "Ledning (läsa)" |
| :316-317, :326, :335 | "Auth-ID", "Koppling-ID", "Global: {rå status}", "…appdata men saknas … i Supabase Authentication." | Rå ID/kod, produktnamn | "Användar-ID" i tekniska detaljer; "Kontot finns hos oss men kan inte logga in." |

### app/admin/platform/usage/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :82-83 | "Usage & plattformsfakturering" / "…SaaS-fakturering…" | Engelska **[K]** | "Bolagsstatistik" / "Underlag för fakturering av bolagen" |
| :93 | "Usage som kan ligga till grund för SaaS-fakturering" | Engelska | "Volymer per bolag" |
| :113, :126, :145 | "Usage events", "Usage per tenant", kolumn "Usage" | Engelska | "Händelser", "Per bolag", "Händelser" |
| :118, :120 | "Alla switchärenden per tenant", "Billing/export runs över plattformen" | Engelska | "Alla byten per bolag", "Exportkörningar" |
| :128, :183 | "…tenant-scopat med company_id", "…filtreras per company_id" | Kolumnnamn | "…räknas per bolag" |
| :155 | `{companyStatus ?? 'okänd status'}` | Rå statuskod (`active`) | Svensk statusetikett |

### app/admin/platform/analytics/page.tsx, PlatformAnalyticsForms.tsx, companies/[companyId]/analytics/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| analytics:30 | Titel "Platform analytics", "…per company_id…" | Engelska; menyn säger "Plattformsanalys" | "Plattformsanalys" / "…per bolag…" |
| Forms:71, [companyId]:38 | Knapp "Bygg om analytics" | Engelska | "Räkna om statistiken" |
| [companyId]:32, :35 | "Analytics: X", "Till platform analytics" | Engelska | "Analys: X", "Till plattformsanalys" |
| [companyId]:57 | "Prognos per SE-område" | Blandat | "Prognos per elområde" |

### app/admin/platform/work-queue/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| :26-29, :37 | Filter "Go-live", "Usage", "Tenantstatus", "Info" | Engelska | "Driftstart", "Statistik", "Bolagsstatus", "Information" |
| :87, :99 | "Superadmin-vy över tenants … usage…", "…superadmin-flödet…" | Engelska | "Bolag som behöver kontroll" |
| :104 | Länk "Usage" | Engelska | "Bolagsstatistik" |

### app/admin/platform/api-clients/page.tsx och CreateApiClientForm.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| page:278-279 | "Platform · Go-live" / "Hemsida och Mina sidor" | Engelska; menyn säger "API-klienter" | "Plattform · Driftstart" |
| page:281 | "…aktivera klienter, readiness eller capabilities…" | Engelska | "…aktivera något separat." |
| page:289 | "Security guardrails" | Engelsk rubrik | "Säkerhetsregler" |
| page:327-330 | "tenantklient", "smoke-test", "readiness-regler", "`launch_ready` sätts automatiskt" | Engelska + kolumnnamn | "…snabbtest och alla kontroller körs. När allt är klart öppnas trafiken." |
| page:112, :114 | "Databasen saknar stöd för canonical Mina sidor-URL.", "Databasens readiness-vy saknas." | Utvecklartext | "Tekniskt fel i databasen. Kontakta teknik." |
| page:110 | "…cron-konfiguration är inte redo." | Teknik | "Schemalagda jobb för kundflödet är inte igång." |
| page:376, :392 | "prefix {…}", "Inga origins" | Engelska | "Nyckel börjar med …", "Inga webbadresser" |
| page:453 | "Sätt live / revalidera" | Engelska | "Starta / kontrollera igen" |
| Form:92, :276 | "…kör hela readiness-kontrollen…", "Knappen provisionerar eller revaliderar, kör smoke/readiness…" | Engelska | "Knappen skapar eller kontrollerar kopplingen och öppnar trafiken när allt är klart." |
| Form:156, :180, :196, :226, :233, :243, :253 | "Mina sidor URL", "HTTPS-origin", "Rate limit/minut", "outbound-IP", "Webhook URL", "Events", "Signing secret reference" | Engelska | "Adress till Mina sidor", "webbadress (https)", "Max anrop per minut", "fast utgående IP-adress", "Adress för aviseringar", "Händelser", "Referens till signeringsnyckel" |

### app/admin/platform/go-live/** och komponenter som visas där
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| go-live/page.tsx:20-21 | "Produktionssättning" / "Superadmin-vy för go-live… live-spärrar…" | Menyn säger "Go-live readiness" | "Starta bolag i drift" (samma på menyn) |
| [companyId]:124 | "…aktuell readiness, production dry run och live-aktivering…" | Engelska | "…kontroll, provkörning och start…" |
| [companyId]:131 | "Enkel production approval" | Engelska | "Godkänn för drift" |
| [companyId]:141, :143, :208 | "2. Kör dry run", "production dry run", "Sparat produktionsmeddelande för dry run" | Engelska | "2. Provkör", "provkörning utan utskick" |
| [companyId]:147, :149, :155 | "3. Godkänn production", "canonical production live och send-lock…", "Ediel send-lock" | Engelska | "3. Godkänn", "…utskicksspärren hävs" |
| [companyId]:194, :215 | "Kontrollera & godkänn bolaget", "Kontrollera & godkänn production" | Två knappnamn för samma sak | "Kontrollera och godkänn" |
| [companyId]:200 | "Nuvarande readiness: …" | Engelska | "Status just nu: …" |
| [companyId]:209 | Platshållare "Meddelandets UUID" | Rått ID-format | "Meddelandets ID" |
| [companyId]:237, :249 | "Production-evidens kunde inte laddas", "Production readiness kunde inte laddas" | Engelska | "Testbevisen kunde inte hämtas", "Driftkontrollen kunde inte hämtas" |
| route-wizard:149-150 | "Ediel production routes · X", "…receiver-fält…" | Engelska | "Kommunikationsvägar i drift · X", "…utan att ange mottagare" |
| route-wizard:106, :141, :200, :203, :223, :278, :281, :309, :320, :330 | "Production route finns", "Gridex shared mailbox", "Skapa PRODAT och UTILTS för production", "Superadmin ska inte skriva receiver, SMTP, Application Reference", "production actor settings", "Inga fasta receivers…", "Skapa valda production routes" | Engelska | "Väg för drift finns", "Gridex gemensamma brevlåda", "Skapa vägar för PRODAT och UTILTS", "Mottagare och meddelandetyp fylls i automatiskt" |
| route-wizard:293-303 | Kort "PRODAT Application Reference", "Receiver strategy", "Production send" | Engelska | "Meddelandetyp", "Hur mottagaren väljs", "Skarpt utskick" |
| route-wizard/actions.ts:69, :72, :74 | "Kör senaste SQL-migrationen och försök igen.", "…migrations." | Utvecklartext | "Tekniskt fel. Kontakta teknik." |
| approval-actions.ts:53, :70, :120; actor-testing/actions.ts:480, :531 | "Production dry run blockerades…", "Readiness, dry run och production-aktivering är klara." | Engelska | "Provkörningen stoppades…", "Bolaget är i drift." |
| components/admin/go-live/TenantWebsiteGoLivePanel.tsx:75 | Blockerare visas som `JSON.stringify(blocker)` | Rå JSON | Visa blockerarens text |
| TenantWebsiteGoLivePanel.tsx:35-36, :65, :81, :90 | "production-nyckel … credential", "production-gaten", "runtime-gated", "Kör provisioning, smoke-test, capability-reconciliation… idempotent och tenant-separerat." | Engelska | "Kör kontrollen igen. Den kan köras flera gånger utan risk." |
| TenantWebsiteGoLivePanel.tsx:109 | Platshållare ".../dashboard" | Engelska | ".../mina-sidor" |
| components/admin/go-live/CertificationEvidencePanel.tsx:82 | `{current.status}` | Rå statuskod | Svensk etikett |
| CertificationEvidencePanel.tsx:121, :160 | "evidence package", "APPROVE EVIDENCE" | Engelska | "bevispaket", skriv "GODKÄNN" |
| components/admin/ediel/ProductionReadinessViews.tsx:160-304 | "Readiness score", "Sender/Receiver subaddress", "Actor role", "Tenant ID", "Primary production route", "Production mailbox", "Latest poll", "Test route profile", "Latest inbound/outbound", "Unresolved / Failed / Negative APERAK" | Engelska etiketter | "Klar till {n} %", "Underadress avsändare/mottagare", "Aktörsroll", "Bolags-ID", "Huvudväg i drift", "Brevlåda i drift", "Senaste hämtning", … |
| ProductionReadinessViews.tsx:411, :443, :506 | "Skriv APPROVE FIRST LIVE SEND…", "ACTIVATE PRODUCTION", "RESUME PRODUCTION" | Engelska bekräftelseord | "GODKÄNN FÖRSTA UTSKICK", "STARTA DRIFT", "ÅTERUPPTA DRIFT" |
| components/admin/ediel/GoLiveSetupViews.tsx:153-170, :403 | "Message family", "Process", "Receiver source", "Fast receiver", "Sender identity" | Engelska | "Meddelandetyp", "Process", "Hur mottagaren väljs", "Fast mottagare", "Avsändare" |
| components/admin/go-live/EdielGateAdminForms.tsx:17-18, :50-52, :77 | Val "production/test", "outbound/inbound/both"; "Köa om med nytt UNB/0020" | Råa koder | "Drift/Test", "Utgående/Inkommande/Båda", "Skicka om med nytt löpnummer" |

### app/admin/platform/actor-testing/** och companies/[companyId]/testing/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| actor-testing/page.tsx:17 | "Superadmin-vy … egen go-live spärr." | Engelska | "Alla bolag. Varje bolag har egna tester och egen spärr inför start." |
| actor-testing/page.tsx:24, [companyId]:41 | "Usage-statistik", "Usage" | Engelska | "Bolagsstatistik" |
| evidence/page.tsx:28, :34, :56, :70 | "…payload och audit…", "Rå JSON/payload", "Payload", "Ingen rå payload sparad." | Engelska | "Meddelandeinnehåll", "Ladda ner rådata" |
| testing/page.tsx:110, :116-120 | "Production-vyn…", "Test sender subadress", "Testreceiver", "Application Reference" | Engelska | "Driftvyn…", "Underadress (test)", "Mottagare (test)", "Meddelandetyp" |
| testing/page.tsx:117 | Reserv "91100" som testmottagare | Hårdkodat värde visas som om det vore inställt | "Ej angiven" |
| components/admin/ediel/ActorTestingViews.tsx:424 | "Inga blockerade faktureringsflöden" alltid grön (`ok: true`) | Vilseledande: kontrollen görs inte | Ta bort raden eller koppla till riktig kontroll |
| ActorTestingViews.tsx:316-317, :325-334 | Både "Marknadsroll" och "Actor role"; "Test sender subaddress", "Test Application Reference" | Dubbla fält, engelska | Ett fält "Marknadsroll"; "Underadress (test)", "Meddelandetyp (test)" |

### app/admin/platform/legal-readiness/page.tsx och legal-templates/page.tsx
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| legal-readiness:32-33 | "Juridisk readiness per bolag", "Superadmin-vy: vilka tenants…" | Engelska | "Juridik per bolag", "Vilka bolag har alla texter och fullmakt" |
| legal-readiness:40-44 | "Master legal templates", "Create global templates, render tenant placeholders and bulk-generate…", "Open template editor" | Helt engelskt | "Standardtexter", "Skapa gemensamma texter och kontrollera att alla bolag har dem", "Öppna standardtexterna" |
| legal-templates:291-292 | Titel "Master legal templates", "Superadmin UI for global immutable legal templates…" | Hela sidan är på engelska | "Juridiska standardtexter" / "Gemensamma texter som fylls i med varje bolags uppgifter" |
| legal-templates:63, :71, :75-76, :87-88, :90, :94 | "Master templates", "Drafts", "Missing", "Complete", "Create master template", "New platform legal template", "Master templates are rendered directly from the immutable canonical version…", "Legal readiness" | Engelska | "Standardtexter", "Utkast", "Saknas", "Klart", "Ny standardtext", "Texten fylls i med bolagets namn och organisationsnummer…", "Juridik per bolag" |
| legal-templates:111, :115, :118, :121 | "Power of attorney for {{brand_name}}", "…is authorized to…", "Publish immediately", "Create template" | Engelska | "Fullmakt för {{brand_name}}", "…får…", "Publicera direkt", "Skapa text" |
| legal-templates:132-138 | "Placeholder contract", "Supported tenant placeholders", "missing for preview tenant" | Engelska | "Fält som fylls i", "saknas för exempelbolaget" |
| legal-templates:149-188 | "Tenant coverage validation", "Validate canonical master templates for tenants", "This validates…", "Apply to all tenants below", "Validate only the canonical module set", "Use published canonical versions", kolumner "Select/Tenant/Org no./Support email", "Validate tenant legal coverage" | Engelska | "Kontrollera bolagens texter", "Alla bolag nedan", kolumner "Välj/Bolag/Org.nr/E-post till kundservice", "Kontrollera" |
| legal-templates:200-211, :229, :241 | "Preview rendered for…", "Title", "Body", "Missing placeholders for preview tenant", "Version … · Published … · Updated…", "Archive" | Engelska | "Förhandsvisning för …", "Rubrik", "Text", "Saknade fält", "Publicerad/Uppdaterad", "Arkivera" |
| legal-templates:307-329 | "Active master templates", "At least one published immutable version per canonical module must exist.", "No published master templates found.", "Editable draft templates", "No draft templates.", "Archive", "Archived master templates", "No archived templates." | Engelska | "Publicerade standardtexter", "Varje text måste ha en publicerad version.", "Inga …", "Utkast", "Arkiverade" |

### app/admin/platform/white-labels/page.tsx och app/admin/whitelabel/**
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| white-labels:48 | "White-label plattformar" / "Platform-only översikt. White-label admin…" | Engelska | "Partnerplattformar" / "Bara plattformen ser alla partner." |
| white-labels:65 | "slug saknas" | Engelska | "Kortnamn saknas" |
| white-labels:97 | "…Migrationen skapar tabellerna; skapa första plattformen via SQL/adminflöde…" | Utvecklartext; funktionen finns inte **[K]** | "Det finns inga partnerplattformar ännu. Kontakta teknik för att skapa en." (och bygg funktionen) |
| whitelabel/*:17 | workspaceName "Min plattform" | Oklart vems | "{partnerplattformens namn}" |
| whitelabel/go-live:17 | "Produktionsstatus" / "White-label-vy för go-live-status…" | Menyn säger "Go-live"; engelska | "Driftstart" / "Bolagens status inför start" |
| whitelabel/{companies,actor-testing,go-live} | Tre sidor med samma innehåll | **[K]** | Slå ihop till en sida |
| whitelabel/portfolio:118 | "Fullmakter / mätvärdesbegäran" | OK men tungt | "Fullmakter och begärda mätvärden" |

### app/admin/platform/ediel/** (plattformsvyer)
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| messages:133-134 | "Ediel message center", "Alla meddelanden per tenant" | Engelska | "Ediel-meddelanden", "Alla meddelanden per bolag" |
| messages:124, :136 | "…inbound, outbound, ACK-kedjor…", "…sender/receiver Ediel-ID, subadress, route…" | Engelska | "…inkommande, utgående, kvittenser…", "…avsändare, mottagare, underadress, väg…" |
| messages:148, :163-164, :172 | "Alla tenants", "Inbound", "Outbound", "Production" | Engelska | "Alla bolag", "Inkommande", "Utgående", "Drift" |
| messages:185-186 | "Outbound drafts", "Felade" | Engelska/slang | "Utkast som inte skickats", "Misslyckade" |
| messages:200, :211, :213, :217-223 | Kolumn "Routing"; rå `direction`/`environment`; "Sender:", "Receiver:", "AppRef:", "Tenant: {rå status}", "Business: {rå status}" | Engelska + råa koder | "Väg"; "Avsändare", "Mottagare", "Typ", "Bolag: matchat/ej matchat", "Ärende: …" |
| routes:31 | "Platform Ediel routes" / "Global route-governance … Company admins … tenant-scopade route-yta." | Engelska | "Ediel-vägar, alla bolag" |
| routes:36-41 | Råa `route_scope`/`route_type`, "scope saknas", "type saknas", "Company: … global/okopplad", "Target saknas" | Engelska + råa koder | "Omfattning saknas", "Typ saknas", "Bolag: … gemensam", "Mottagare saknas" |
| rules:39 | "…runtime-beteende…" | Engelska | "…hur de används i drift" |
| runtime:187-188, :198, :201 | "Ediel runtimekontroll", "Platform-only vy… route-hälsa, tenantprofiler…", "Runtime governance", "…vilken version runtime väljer outbound…" | Engelska; menyn säger "Routebeslut" | "Val av meddelandeversion", "Vilken version systemet använder för utgående och tar emot för inkommande" |
| runtime:222-224, :231, :241-245, :260 | "family/code/standard-grupper", "Ambigua aktiva regler", "Saknar vald outbound", "outbound selected/current/previous och inbound accepted per message family", kolumner "Family", "Outbound", "Inbound accepterade", "current … previous" | Engelska | "Regelgrupper", "Flera aktiva regler", "Saknar version för utgående", kolumner "Familj", "Utgående", "Inkommande som tas emot", "nuvarande … förra" |

### app/admin/platform/security, svk-import-runs, data-cleanup, customers/archived, contract-trace, metering-period-attribution
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| security:30 | "Säkerhetskontroll" / "Faktisk RLS-policyrapport för risk-tabeller, tenant-scope och service-role-kontroller." | Engelska; menyn säger "Produktionsskydd" | "Kontroll att bolagens data hålls isär i databasen" |
| security:18 | "Company scope saknas" | Engelska | "Bolagsgräns saknas" |
| security:50 | "…via vyn `gridex_batch_2c_rls_policy_report_v`." | Utvecklarnamn ("batch_2c") | Ta bort meningen |
| security:58-59 | Kolumner "RLS", "Policies" | Förkortning/engelska | "Radskydd", "Regler" |
| svk-import-runs:55-56 | "SVK-geometriimporter" | "SVK", "geometri" | "Nätområden från Svenska kraftnät" |
| svk-import-runs:66 | "…(`needs_review` eller `failed_retryable`)." | Råa koder | "…(behöver granskas eller kan köras om)." |
| data-cleanup:47 | "Platform admin" (överrubrik) | Engelska | "Plattform" |
| data-cleanup:54 | "Visa usage" | Engelska | "Visa bolagsstatistik" |
| data-cleanup:94 | "Switch {n}" | Engelska | "Byten {n}" |
| data-cleanup:100, :133 | Rå `row.status`, "Inga cleanup-kandidater hittades." | Rå kod, engelska | Svensk status, "Inga kunder att rensa." |
| customers/archived:161, :170, :173 | "Platformvy … tenants", "Platform only", "…läcker inte tenantdata till andra tenants." | Engelska | "Arkiverade kunder i alla bolag", "Bara plattformen", ta bort meningen |
| customers/archived:212, :216, :229 | Kolumner "Tenant", "Source"; "Saknar tenant"; rått `company_id` som reserv | Engelska + rått ID | "Bolag", "Källa", "Bolag saknas" |
| contract-trace:88 | Platshållare "quote reference, kundnummer, fakturanummer, UUID…" | Engelska | "Offertnummer, kundnummer, fakturanummer eller ID" |
| contract-trace:123-128 | "Tenant: {company_id}", "Kund: {customer_id}", råa tidsstämplar och statuskoder | Råa ID och koder | Bolagsnamn, kundnummer, svenskt datum, svensk status |
| metering-period-attribution:24 vs :31 | Titel "Periodkoppling av mätvärden", h1 "Mätning före aktivering" | Två rubriker; "läget logg/aktiv", "karantän" oförklarat | "Koppla mätvärden till rätt leveransperiod"; förklara "Bara logg = inget ändras" / "Aktiv = värden utanför perioden hålls undan" |

### app/admin/system/tenant-integrity och auth-diagnostics
| file:line | Text i dag | Problem | Förslag |
|---|---|---|---|
| tenant-integrity:65 | "Tenant-integritet" | Engelska **[K]** | "Kontroll av bolagsgränser" |
| tenant-integrity:66 | "Canonical audit av tenant, användare, RBAC, kundgraf, outbound…" | Engelska | "Kontrollerar att användare, kunder och meddelanden hör till rätt bolag. Inget ändras automatiskt." |
| tenant-integrity:39, :76 | "Auditfel", "Release-gate fynd" | Engelska | "Kontrollen misslyckades", "Stoppar release" |
| tenant-integrity:82-98 | "Kör integritetsaudit", "Användare & RBAC", "Kund & operations", "Kör global audit" | Engelska | "Kör kontroll", "Användare och roller", "Kunder och drift", "Kontrollera alla bolag" |
| tenant-integrity:107-108 | "Tenant-status", "…supersedar äldre globala resultat…" | Engelska | "Status per bolag", "…ersätter äldre resultat…" |
| tenant-integrity:157, :166, :197 | "…teknisk evidens och canonical IDs…", "Release gate", "Audit", "Canonical regelregister" | Engelska | "…tekniska bevis och ID…", "Stoppar release", "Kontroll", "Regler som kontrolleras" |
| tenant-integrity:220 | Rått `company_id` som reserv; "Alla tenants" | Rått ID, engelska | "Okänt bolag", "Alla bolag" |
| auth-diagnostics:61-62 | "Auth-diagnostik" / "…Vercel-servern … Supabase Authentication-användare med service-role." | Engelska; menyn säger "Systemdiagnostik" | "Kontroll av inloggningstjänsten" / "Kontrollerar att servern kan skapa och läsa inloggningskonton." |
| auth-diagnostics:68, :74, :93, :100, :114 | "Auth-admin status", "Project ref", "Senaste Auth-users…", "Auth-ID", "Inga Auth-users kunde läsas." | Engelska | "Status för inloggningstjänsten", "Projekt", "Senaste inloggningskonton", "Konto-ID" |

---

## Redan kända punkter (från oversyn-enkelhet.md och rollgenomgang.md)
Med i tabellerna ovan som **[K]**: "Platform Control" (AdminHeader.tsx:21, layout.tsx:98); "Go-live readiness", "Tenant-integritet", "RBAC", "Ediel Control Tower", "Inbound Mail Engine", "AI-lista"; menyval mot rubrik `navigation.ts:141` mot `usage/page.tsx:82`, `:243` mot `ediel/settings`; "Systemstatus" mot "Driftstatus"; "via SQL" (`white-labels/page.tsx:97`); tre likadana partnersidor (`whitelabel/{companies,actor-testing,go-live}`); "Bolagsyta" för partnerplattform; portalmenyn med överlappande Status/Ärenden/Komplettera (`app/portal/layout.tsx:36-92`); "Gridex CIS" (`forgot-password/page.tsx:30`); kundinloggning utan bolagets namn.

## Utanför området men hittat under sökningen (inte genomgånget)
"Batch …" och "Lazy-loadad" finns i andra admindelar: `app/admin/contracts/page.tsx:1169` ("Lazy-loadad avtalsdiagnostik"), `app/admin/customers/tenant-test/page.tsx:95,140-160`, `app/admin/billing/ai-parser/page.tsx:78`, `app/admin/ediel/{masterdata-reconciliation:28,certification:83,rule-profiles:111}`, `app/admin/operations/automation/page.tsx:95,161`, `app/admin/inbound-mail/diagnostics/page.tsx:40`. Inget fynd med "foreign keys" i de granskade sökvägarna.
