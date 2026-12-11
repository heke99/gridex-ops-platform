# Motsägelser och öppna källfrågor

Här samlas varje motsägelse som har hittats i källor, matris eller beslut under rättningsplanen. För varje post anges vad som står emot vad, vilket val koden gör nu och vad som behövs för ett slutligt svar. En post stängs först när svaret är belagt med en källa eller ett ägarbeslut, och då med datum och belägg.

Status:
- **ÖPPEN:** inget svar ännu.
- **TILLFÄLLIGT VAL:** koden följer en tolkning tills svaret finns.
- **STÄNGD:** belagt svar.

| ID | Område | Motsägelse | Kodens val nu | Behövs för svar | Status |
|---|---|---|---|---|---|
| M-01 | PRODAT APERAK 26-A och 27-A, SG4 RFF-ordning | 261104 APERAK-anvisningar: det positiva exemplet visar RFF+LI före RFF+Z07 (26-A rad cirka 5834–5835, 27-A rad cirka 5850–5851 i textversionerna). Segmenttabellen (27-A rad 4735–4759) och exemplet på 27-A rad cirka 5868 visar Z07 före LI. | Ägarbeslut 2026-12-11: ta emot båda, sänd Z07→LI. Mottagning (`direction: 'inbound'`) godtar Z07→LI och LI→Z07; sändning, byggare och okänd riktning kräver Z07→LI. Högst två RFF, inga dubbletter (`lib/ediel/core/unsmGrammar.ts`, `// motsägelse: M-01`; test `__tests__/ediel-aperak-rff-order-m01.test.ts`). | Fråga till Ediel/Svk står kvar: vilken ordning gäller? Eller en rättad utgåva av anvisningen. | TILLFÄLLIGT VAL |
| M-02 | UTILTS-MOTT-502-KOD | Matrisraden FK-U-F-051-1-03/S02 gäller fält 501 (Marknad). Fält 502 förekommer bara i citatutdraget, så det finns ingen exakt rad för 502. | Regeln pekar på FK-U-F-051-1-03/S02 | Egen rad för fält 502 i matris v57, eller ett belägg i UTILTS-guiden | ÖPPEN |
| M-03 | SISTAHAND-Z04A-FONSTER | Citatet är ordagrant mot radens `regel` (ägarbeslut), inte mot `kalla_citat` (P 27.A s. 66/15). | Ägarbeslutets text används | Märk citatet som regeltext, eller byt till källcitatet i matris v57 | ÖPPEN |
| M-04 | Citat utanför `kalla_citat` | UTILTS-MOTT-S02-TOLV-MANADER, UTILTS-MOTT-S02-NEGATIV, UTILTS-MOTT-S02-AVTAL, E73-INTERN-SVARSFRIST och PRODAT-MOTT-Z05H-FALTFEL citerar andra fält i raden än källcitatet. UTILTS-KVITTENS-PER-ORIGINAL har tom `kalla_citat` (Gridex-krav). | Citaten behålls | Fyll i `kalla_citat` i matris v57, eller märk raderna som Gridex-krav | ÖPPEN |
| M-05 | Z02 fält 209, felkod | Fältdiagnostiken säger "saknas" (ERC 41), medan felkoden `FIELD_MATRIX_FIELD_FORMAT_INVALID` och rubriken "ogiltig registerstruktur" säger "ogiltig". | "saknas" (ERC 41) styr kvittensen | Rätta felkoden och rubriken, eller belägg ERC 42 i P 26.A §2.2 | ÖPPEN |
| M-06 | DGI E66 före aktivt uppdrag | 20261211000600 (G2-DGI-HOLD) ger E50 när uppdraget inte täcker giltigheten. Det är oklart om ett uppdrag som väntar på godkännande ska räknas som "täcker inte" (E50) eller som "saknat avtalsunderlag" (intern hållning). | E50 / UTILTS-ERR | Ägarbeslut | TILLFÄLLIGT VAL |
| M-07 | Z09B, undantag från månadsstart | Steg 3:s ägarbeslut ger undantag för återställning av balansansvar och för sen Z04. G2-Z09B-MANADSSTART (R-ALLM-X-043) saknade undantagen. | Undantagen byggs i nästa tåg (20261213104000) | Bekräfta att R-ALLM-X-043-SVAR inom 10 vardagar täcker återställningsundantaget | TILLFÄLLIGT VAL |
| M-08 | Matrisfrågor från omgång 20 | DUBBEL-LI; 327 som period → 40/109; Z06E-ICKEDOD; E22; S05 valuta; S02 dygnsavräkning; E47 fält 210; skyddad identitet (matrisen har kod 89 före 1); kvittens per IDE | Matrisen följs | Svar i matris v57 eller ägarbeslut per punkt | ÖPPEN |
| M-09 | Fältkatalogens luckor | 37 cellerna KAT-* är HÄRLEDDA (`quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json`) och körs i läget `logg`. | `logg`, och matrisen vinner över katalogen | Mätning i drift plus källbelägg innan läget blir `aktiv`. Utfallen sparas per bolag i `ediel_rule_log_measurements` (migrering 20261213510000) och visas på `/admin/ediel/rule-log`. Omslag kräver minst 14 dagars mätning och att varje "skulle avvisa" är granskat som verkligt fel; annars en ny rad här | ÖPPEN |
| M-10 | CRL-hämtning via LDAP-CDP | Matrisen (`regelmatris-v54/bygghandbok/00_kuvert_och_transport.md` §10.5) och Svenska kraftnäts Ediel-anvisning bilaga A.3.4 s. 47 anger CDP för EDIEL CA v2 och v3 som `ldap://sodir01.expisoft.se:389/cn=EDIEL CA v2/v3,…?certificateRevocationList;binary?`; det finns ingen officiell HTTPS-källa. Tåget #1362 godtog bara HTTPS (`crlFetch.ts`, `trustAdmin.ts`, propose_v2 och CHECK i 20261208810000). | LDAP stöds från nästa tåg: framåtmigrering 20261213310000 (endast DN för EDIEL CA v2/v3, port 389, attributet `certificateRevocationList;binary`) och LDAP-väg i `lib/ediel/security/crl/crlFetch.ts`. `EDIEL_CRL_ALLOWED_HOSTS` innehåller bara exakta värdnamn, föreslaget `sodir01.expisoft.se` | Värdlistan för produktion bekräftas mot CDP i de aktiva produktionscertifikaten | TILLFÄLLIGT VAL |

## Arbetsgång

1. Varje agent och granskare som hittar en motsägelse lägger till en rad här, i samma PR som koden som berörs.
2. Koden väljer en tolkning och har en kommentar som pekar på raden, till exempel `// motsägelse: M-01`.
3. Frågor som kräver ett svar utifrån, från Svk/Ediel eller en motpart, samlas per utskick. Ägaren skickar dem. Agenter skickar aldrig något till marknaden.
4. När svaret finns uppdateras koden och regeln, och raden får status STÄNGD med datum och belägg.
