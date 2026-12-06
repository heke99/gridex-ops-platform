# Frågor till ägaren inför rättningen av Gridex OPS (2026-12-06)

Svara under varje fråga. Det räcker med "Ja", "Nej" eller ett kort val. Underlaget finns i `GAPRAPPORT.md`, `ATGARDSPLAN.md` och `ARKITEKTUR_CENTRALA_REGLER.md`.

---

**1. Arkitektur och ordning**
Förslaget:
- Varje Ediel-regel ligger i en egen fil under `lib/ediel/rules/`, med giltighetsdatum.
- Fältstatus, kodlistor, felkoder och frister genereras ur byggmatrisen, så att matrisen blir den enda källan.
- All kod frågar ett centralt register.
- CI stoppar hårdkodade regelvärden.

Rättningarna görs i små PR:er i den här ordningen:
- Fas 0: före 2026-12-31.
- Fas 1: januari.
- Fas 2: 27.A till 2027-04-01.
- Fas 3: 2027-07-01.
- Fas 4: övrigt.

Godkänner du arkitekturen och ordningen?
Svar:

**2. Kvittenser utan kryptering**
Main har beslutet TR-09 (2026-10-04): i produktion skickas kvittenser (CONTRL, APERAK och UTILTS-ERR) bara krypterade med S/MIME. Saknas certifikat stoppas kvittensen. T 24.A r7 §3.1 säger "Däremot inte tillhörande kvittenser", och ditt svar Svk 25 bekräftade samma sak. Ska kvittenser skickas okrypterade enligt källan, så att TR-09 upphävs?
Svar:

**3. Startdatum för 24-timmarsbevakningen av Z04L**
Gridex bevakar att nätet svarar med Z04L efter vår Z03L. Enligt ditt beslut F-016 räknas 24 h löpande från nätets mottagning av Z03L. EU-regeln gäller från 2026-12-31 och branschens besked från 2027-01-01. Förslag: 3 kalenderdagar för Z03L som nätet tog emot till och med 2026-12-30, och 24 h från 2026-12-31. Bevakningen gäller bara Z03L/LK, inte Z03C. Godkänner du det?
Svar:

**4. Bevakning av Z14 (24 h eller 21 dagar)**
I main larmar bevakningen om Z14 inte har kommit inom 24 h efter vår Z13. Fristkatalogen och källan säger att nätet har 21 dagar på sig. Är 24 h en avsiktlig intern larmtröskel, som då blir ett eget Gridex-krav, eller ska bevakningen följa 21 dagar?
Svar:

**5. Energidelning som elhandlare från 2027-01-01 (lagkrav)**
Elhandlarens lagstadgade del saknas helt:
- ta emot anmälan, granska den och begära komplettering;
- föra register och bekräfta anmälan;
- göra avdrag per kvart, högst lika stort som kundens uttag.

Det är stort att bygga och testa före 2027-01-01. Vilket alternativ väljer du?
- (a) Bygg allt före 2027-01-01, med högsta prioritet.
- (b) Från 2027-01-01 tas anmälan emot och registreras manuellt, med bekräftelse till kunden. Avdraget byggs i januari och görs retroaktivt från första fakturan.
- (c) Annat.

Svar:

**6. Energidelning som energitjänsteföretag (DGI)**
Spärren i main står kvar tills en kommersiell start är beslutad. Det gäller PRODAT Z13–Z18 med S17 (januari–mars 2027) och S19 (från 2027-04-01). Ska Gridex erbjuda energidelning som DGI, och i så fall från vilket datum?
Svar:

**7. Regelexporten på main**
Generatorn behöver byggmatrisens export som låst källa. Exporten är `regler_v54.jsonl.gz` och är cirka 11 MB. Får den checkas in på main under `quality/sources/`, med kontrollsumma?
Svar:

**8. E74 och S07 (bilaterala UTILTS)**
E74 är begäran om aggregerade serier och S07 är bilaterala avräkningsunderlag. Main hanterar dem medvetet manuellt och bygger inga meddelanden. Ska det vara kvar så?
Svar:

**9. Ändring av redan godkända masterplan-regler**
Flera rättningar ändrar beteende som redan är VERIFIED i masterplanens coverage. Exempel:
- TR-09 (kryptering av kvittens);
- ACK-10/P-17 (avvisning av saknat fält 313);
- IMP-04/ENV-03 (subadress i UTILTS).

Enligt AGENTS.md krävs då claim på #766, och att testet och coverage-raden revideras i samma PR. Godkänner du att dessa regler revideras enligt källan?
Svar:

**10. Rättelser i byggmatrisen (omgång 20)**
Jämförelsen hittade elva ställen där matrisen bör rättas eller avgränsas (`MATRIS_ANMARKNINGAR.md` M1–M11). Exempel:
- produktkod i 7111 ska ge CONTRL, inte APERAK;
- fält 316 och 225 får kontrolleras;
- allmän APERAK och nätets egna krav flyttas till utanför rollen.

Ska jag göra omgång 20 med oberoende granskning innan kodrättningen börjar, eller parallellt?
Svar:

**11. Leverans till main**
Rättningarna levereras som små PR:er mot main. Den befintliga leveransägaren mergar dem efter två oberoende granskare, enligt AGENTS.md. Ska jag skapa PR:erna, eller vill du se varje ändring först?
Svar:

**12. Gammal schemalagd påminnelse**
Det finns en schemalagd påminnelse den 2026-12-10 kl. 04:30 UTC från matrisarbetet, och den behövs inte längre. Ska jag ta bort den?
Svar:
