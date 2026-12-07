# Ej prövade regelrader (33)

De här raderna kan inte avgöras i koden. De kräver något av följande:
- en körning mot Edielportalen (TGT eller AGT);
- kvittenser eller filer från motparten;
- ett riktigt certifikat från Ediel CA;
- driftdata;
- ett avtal med Svenska kraftnät.

De ska prövas vid systemtestet med motpart och vid verifieringen före aktivering.

Slutgranskningen ansåg att skälet var svagt för fem rader, markerade med ⚠. För dem bör den del som går att se i koden prövas, när respektive flöde rättas. KRAV-ACBA385 är omprövad och nu OK.

| Regel-ID | Område | Säkerhet | Skäl |
|---|---|---|---|
| ST-05 | B2 | HÄRLEDD | Portföljövertag mellan elhandlare kräver Svk-avtal om överföring av Ediel-id och motpartens AI-lista; inget kodbeteende att pröva utan sådant underlag. |
| GS7-07 | B2 | HÄRLEDD | Förvaringsland för räkenskapsinformation avgörs av driftmiljöns region (Supabase/Vercel), som inte finns i repot; kräver produktionskonfiguration. |
| ES-32-LUCKA | B2 | GRIDEX | Kräver portalens faktiska godkännande och motpartens felgren (driftbevis från TGT/AGT). |
| KRAV-81F1EE2-LUCKA | B2 | GRIDEX | Kräver faktisk portalacceptans i TGT 8/9 och AGT. |
| T-39-SVAR | B2 | HÄRLEDD | Godkännande inom 90 dagar från publicering på Edielportalen är en avtalsfrist mot Svk; kräver portalens publiceringsdatum. |
| REV3-FLOW-09-LUCKA | B2 | GRIDEX | Portalens godkännande och motpartens felgren är driftfrågor som kräver motpart. |
| V16-O10 | B2 | GRIDEX | Helhetsintyget kräver kvalificerat driftunderlag för 16 driftfall (produktion). |
| VD01-PROV-LUCKA | C1 | GRIDEX | Kravet gäller en separat korrelerad körning mot motpart (TGT/AGT) för EU-tekniskt byte; det går inte att avgöra i koden utan motpartens körning. |
| VE-01-SVAR | C1 | HÄRLEDD | Ediel-avtal, tilldelat id och godkända tester är Svk:s registerdata; kräver portalens uppgifter. |
| T-17 | C1 | KÄLLA | Registrering i Edielportalen och adressbyte 14 dagar i förväg är organisatoriska åtgärder hos Svk; kräver portalens registerdata. Kodens globala SMTP-From (A-SMTP-FROM) prövas i område A. |
| WD-02 | C1 | GRIDEX | Portalinloggningar, kontakter och certifikatansvarig registreras i Edielportalen; kräver portalens registerdata. |
| VW-14 | C1 | KÄLLA | Avvikelser mellan CP/CPS och T om CA-giltighet och nyckellängd kräver verkligt certifikat från Ediel CA för att avgöras. |
| CT-01 | C1 | GRIDEX | Kräver faktisk TGT/AGT-körning mot Edielportalen med registrerad testresurs. |
| CT-03 | C1 | HÄRLEDD | Portalens begränsning (ett öppet testfall) kräver körning mot Edielportalen. |
| CT-03-GRIDEX ⚠ | C1 | GRIDEX | Sekventiell körning mot portalen kräver portalkörning. |
| CT-07 | C1 | HÄRLEDD | AGT för egen roll och ombud avgörs i portalen; kräver portalkörning. |
| CT-07-SVAR | C1 | HÄRLEDD | Ombudets testkrav avgörs i Edielportalen. |
| BP-12 ⚠ | C1 | PROV | Prov för BD-12 kräver körning mot Edielportalens TGT/AGT. |
| BILAGA1-Z01 | C1 | HÄRLEDD | Gridex bygger Z01 (profiltest grönt), men bilaga 1 kräver bilateral verifiering av att motparten tolkar dataelementen lika; kan inte avgöras utan motpartens AGT-körning. |
| BILAGA1-Z02 | C1 | HÄRLEDD | Gridex tolkar Z02 (fält, LI-korrelation), men facit är bilateralt (likartad tolkning hos båda parter); kräver motpartens AGT-körning. |
| V45-PORTAL-R02 | F | HÄRLEDD | Valideringsrapporten skapas av Edielportalen (TGT) per körning; utfallet kan bara avgöras genom en körning hos motparten Svk. |
| V49-U03 | F | GRIDEX | Kräver att Z14-beskedets tidsankare knyts till faktiskt mottagarsystem i ett korrelerat motpartsprov (förfarande 2); det kan inte avgöras utan motpart. |
| R-UTILTS-X-471 | F | KÄLLA | Raden anger inte vilket anvisningsfel portalens testfil innehåller. Gridex prövar inte PIA och produktkoder (F-511), så utfallet beror på vilket fält som är fel i Edielportalens fil, som inte finns i underlaget. |
| R-UTILTS-X-474 | F | KÄLLA | Raden anger inte vilket anvisningsfel portalens testfil innehåller. Gridex prövar inte PIA och produktkoder (F-511), så utfallet beror på vilket fält som är fel i Edielportalens fil, som inte finns i underlaget. |
| V13-O08 | G | GRIDEX | Kräver motpartens faktiska kvitton och verklig sändning per öppet fall (produktions-/portaldata); kan inte avgöras ur koden. |
| R-PRODAT-X-010 ⚠ | G | GRIDEX | Kräver motpartens faktiska felväg. |
| R-ALLM-X-064 | G | GRIDEX | Kräver faktiska godkännanden och två bolag i drift. |
| R-APERAK-X-006 ⚠ | G | GRIDEX | Kräver faktisk mätvärdesrättning och motpartens kvittens. |
| R-ALLM-X-065 | G | GRIDEX | Kräver bevis från verklig drift. |
| V43-I09 | G | GRIDEX | Kräver portalkvitton och verklig transport. |
| V45-I01 | G | GRIDEX | Kräver nätets faktiska filer. |
| V45-I05 | G | GRIDEX | Kräver faktiskt utbyte. |
| V46-I06-LUCKA ⚠ | G | GRIDEX | Kräver provfallens körning. |
