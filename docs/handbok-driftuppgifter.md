# Handbok för dig som hanterar driftuppgifter

Börja i [Driftuppgifter](/admin/operations/tasks). För kundens övriga ärenden finns [Från ny kund till faktura](../quality/vaga-20270112/HANDBOK.sv.md). Kontrollera valt bolag och om ärendet gäller test eller produktion. Om en svarstid är hotad eller redan har gått ut, öppna bevakningen direkt. Be ansvarig för kommunikationen ta över om du saknar behörighet. Vänta inte på nästa automatiska kontroll.

## Hitta rätt ärende

1. Börja under **Behöver hanteras först**. Sök sedan i **Uppgiftslista** på uppgift eller typ. För en kund, anläggning eller mätpunkt anger du hela id-numret. Välj **Status** och **Prioritet** och tryck på **Filtrera**. Använd **Nästa sida** om det finns fler uppgifter. **Rensa** tar bort filtren.
2. Läs vem som ansvarar för uppgiften och vad som står vid **Senast**. En gammal uppgift kan visas före en ny med kortare frist. **Ingen fastställd frist** betyder att du behöver kontrollera underlaget. Räkna aldrig från den dag du råkade öppna uppgiften.
3. Öppna länken på raden. Jämför bolag, kund, anläggning, period och referens med originalet. Finns både förbrukning och produktion hos samma kund, kontrollera vilken mätpunkt saken gäller.
4. Välj **Pågår** när du arbetar med uppgiften. Välj **Blockerad** om något hindrar nästa steg och tala om för den ansvariga vad som saknas. En statusändring flyttar ingen frist.

## När ett meddelande väntar på svar

### Hotad svarstid i Ediel

Välj **Öppna bevakningen**. Ta reda på om vi ska svara eller om vi väntar på motparten. Kontrollera sändningstid, mottagningstid och vilket original svaret hör till. Om **Kontrollera sändningsvägen för kvittenser** visas, be kommunikationsansvarig kontrollera att svaret går till rätt mottagare.

| Det du väntar på | När du ska reagera |
| --- | --- |
| Teknisk kvittens (CONTRL) | Normalt inom 3 minuter från ankomst till mottagarens Ediel-system. Kontrollera en försening direkt. |
| Kvittens som vi ska lämna | För meddelanden som kräver kvittens är fristen 30 minuter från mottagandet. Följ den visade fristen. Lägg aldrig 30 minuter ovanpå de första 3. |
| Utebliven kvittens på vårt meddelande | Uppmärksamma mottagaren på den saknade kvittensen inom 3 vardagar från kvittensfristens slut. Kontrollera först om kvittensen kommit men inte kopplats till originalet. |
| Svar på en fråga om anläggningen (Z01L eller Z01LK) | Nätföretaget har 30 minuter från mottagandet att lämna Z02L, Z02LK eller ett negativt APERAK. Kontrollera detta svar för sig, även om CONTRL har kommit. |

En teknisk kvittens visar hur filen togs emot. Läs också svaret på själva ärendet. Om ett sändningsförsök kan ha nått mottagaren, kontrollera utfallet innan någon försöker igen.

### Stoppat svar eller utgången meddelandeversion

Gå via **Öppna meddelandet**. När bolaget är oklart, lämna ärendet till plattformsadministratören för kontroll i **Osäkra matchningar**. Välj aldrig bolag på gissning.

| Uppgift | Så går du vidare |
| --- | --- |
| **Versionen för avtalsmeddelanden har gått ut** | Kontrollera om det är vårt eget meddelande eller ett mottaget meddelande som behöver svar. Leta efter en redan utförd rättelse eller ett sänt svar i giltig utgåva för just det originalet. Om du behöver avsluta manuellt, ange varför under **Skäl utan personuppgifter**. |
| **Fel eller saknad uppgift i fält 311** | Kontrollera bolagets roll och vilket svar som krävs. Följ **Svar senast**. Före fristen eller om den saknas får administratören avsluta manuellt bara om svar faktiskt inte kan lämnas. |
| **Bolagets status stoppade kvittensen** | Den ursprungliga svarsfristen har gått ut. Låt administratören utreda om svar fortfarande behövs och kontrollera utkorgen. **Dokumentera att inget nytt utskick behövs** används bara när det är klarlagt. |

Plattformsadministratören hittar **Stoppade svar och meddelanden i valt bolag** i **Osäkra matchningar**. **Spara beslut och avsluta uppgiften** registrerar beslutet. Utkorgen ändras inte och inget svar skickas.

## Kund, byte och tillstånd

- **Kontroll av kunduppgifter** eller **Uppföljning av Ediel-meddelande**. Välj **Öppna bytet** om länken finns. Jämför avtalet med anläggningen och datumen i originalet. För ett godkänt byte efter en fullständig Z03L som nätföretaget tog emot från och med 31 december 2026 gäller 24 löpande timmar för bekräftelsen Z04L. Använd bevakningens tid för äldre ärenden. Vid avslag eller återtag, följ beskedet i stället för att vänta på en bekräftelse.
- **Underlag för tillstånd saknas** eller **Annullerad tillståndsbegäran**. Kontrollera kundens uppdrag, medgivande, berörda anläggningar och nätföretagets besked var för sig. Använd inga låsta mätvärden. För Z13V och Z13VH har nätföretaget 21 dagar på sig att svara. Om mottagningstiden saknas utgår bevakningen från vår sändningstid. Ett uteblivet svar ger ingen rätt att använda uppgifterna.
- **Uppsägning av tillstånd skickades inte**. Kontrollera original, slutdatum, orsak och eventuell tidigare sändning. Vid återkallat medgivande ska användningen av mätvärden upphöra direkt, även om nätföretagets besked dröjer.
- **Väntar på godkänt aktörstest**. Välj **Kontrollera aktörstestet** och kontrollera rätt bolag och meddelandetyp. Om en ändring gjort ett tidigare godkännande ogiltigt ska det nya testet vara godkänt inom två veckor från bortfallet. Lämna uppgiften till den som hanterar kommunikationen. Ett godkänt test visar inte i sig att bolaget har startat i produktion.

## Mätvärden och fakturor

**Saknade mätvärden**. Kontrollera mätpunkt, riktning, period och eventuella rättelser. För saknade validerade värden får en begäran (E73) göras först efter att rapporteringstiden gått ut och tidigast fem vardagar efter periodens sista dag. Det krävs också att bolagets avtal med nätföretaget ger rätt att begära E73. För en redan sänd E73 eller E74 gäller avtalad svarstid. Saknas en sådan är fem vardagar från sändningen en intern påminnelse.

**Rättad mätuppgift för fakturaunderlag**. Välj **Öppna fakturering och mätvärden**. Jämför kWh, belopp och moms för samma kund och månad. Den som får ändra fakturaunderlag väljer åtgärd utifrån hur långt faktureringen har kommit.

| Vad finns sedan tidigare? | Åtgärd |
| --- | --- |
| Bara ett låst pris | Välj **Släpp priset** och beräkna om månaden. |
| Ett outgivet utkast med gammal mängd | Välj **Makulera utkastet** och beräkna om månaden. |
| En stoppad export | Om ett försök kan ha nått fakturapartnern, be partnern bekräfta att raden inte kommit fram. Först då kan du välja **Avbryt exporten** och beräkna om. |
| En utfärdad faktura | Motivera **Fakturan står fast** om den ska gälla. Välj **Fakturan är krediterad** först efter en verklig kreditering. Ange kreditfakturans nummer och skälet. Kontrollera att kunden bara debiteras en gång. |

### Kontrollera förbrukning

På sidan **Faktureringsunderlag** kan en mätpunkt behöva granskas. Kontrollera dygn, förbrukning och det värde som används för jämförelsen. Saknas en jämförelse, bedöm den största timmen och det största dygnet innan du godkänner utkastet.

Vid onormalt hög förbrukning behöver en behörig handläggare verifiera värdet och ange skälet. Välj **Godkänn dygnets värden** först när du kan styrka mängden. Skapa underlaget igen. En ändrad mätserie kräver en ny bedömning. Om dygnets förbrukning är negativ, kontrollera rättelsen mot den tidigare serien och följ rutinen för den ursprungliga fakturan. Skapa ingen fristående kredit.

## Produktion och leverans

- **Mottagen anvisning eller mottagning av el**. Läs originalet per anläggning. Vid mottagningsplikt väljer du **Registrera mottagningen** om du har rätt att ändra grunddata och hantera kommunikation. Läs vilka anläggningar som blev klara. Följ upp de återstående var för sig.
- **Oklar förbrukningsanläggning i Z04D**. Kontrollera vilket uttag som hör till produktionen. Stanna om kopplingen är osäker.
- När du ska göra en ny anmälan för produktion, välj **Visa underlag och sparat förslag** och **Beräkna förslag**. Kontrollera original, avtal, datum och eventuell **Sista dag**. Efter **Spara granskat förslag** kan **Skapa utkast** visas. Öppna meddelandet och kontrollera det före separat godkännande. Ett utkast ligger ännu inte i sändningskön.
- **Stoppad produktionsersättning** eller en fråga om moms. Välj **Öppna moms och självfakturering**. Kontrollera producentens dokumenterade momsstatus för perioden, avtalet och mätvärdena. En varning om att ersättningen närmar sig momsgränsen avgör inte vilken moms som gäller.
- **Återställ balansansvar**. Välj **Öppna balansansvar** och kontrollera nätföretagets första underrättelse. Från den 1 januari 2027 börjar du räkna nästa dag. Återställ balansansvaret inom 10 vardagar. Fristen får aldrig bli längre än 15 kalenderdagar. Vid styrkt hinder, välj **Ange hinder** och registrera tid och referens. Hindret stoppar möjligheten att återställa balansansvaret.

## Information till nätföretag och kunder

**Uppsägning till nätföretaget**. Välj **Öppna uppsägningen**. Från 1 januari 2027 ska bolagets egen uppsägning av ett uttagsavtal anmälas samma dag som bolaget säger upp det. Det gäller även om uppsägningen registrerades senare. Kundens egen uppsägning hanteras separat.

- Vid hävning krävs en annan granskare än den som registrerat hävningen eller laddat upp underlaget. Följ upp Z08H tills nätföretaget lämnat positivt APERAK. Ett separat produktionsavtal påverkas inte.
- Vid annan uppsägning ska den skriftliga anmälan kunna styrkas. Kontrollera mottagare, godkänd kontaktväg och leveransbevis innan du registrerar den faktiska tiden. Saknas godkänd kontaktväg, be plattformsadministratören om hjälp direkt.

**Kvartalsinformation vid anvisad leverans**. Välj **Öppna lagkrav**. Kontrollera att kunden fortfarande har anvisat avtal. Den första informationen ska lämnas utan dröjsmål. Följ sedan datumet på raden för information minst en gång per kvartal.

**Sistahandsleverans** gäller från 1 juli 2027. Välj **Registrera ärende** för en ny anmälan eller **Öppna ärendet** för att följa upp ett befintligt. Registrera genomförda steg och hänvisa till bekräftelsen. Informationen ska lämnas så snart som möjligt. Bolagets måldag är en intern planering. Ett utkast till information visar inte att kunden har fått den.

## Innan du avslutar

I **Prövningar och frister** väljer du **Kräver åtgärd** och **Visa**. Välj **Ta ansvar** när du tar över. Skriv vad du har kontrollerat, beslutet och skälet utan personuppgifter. Ange referens till beskedet om det finns. **Avgör utan att verkställa** sparar beslutet utan att genomföra ändringen. En rad med **Kontroll av mätvärden** och status **Prövad** under **Alla** är en observation och kräver inget avslutsbeslut.

Gå tillbaka till **Driftuppgifter**. Kontrollera resultatet även om raden står under **Kan sannolikt stängas**. När du kan styrka åtgärden väljer du **Klar**. Under **Kan sannolikt stängas** heter knappen **Markera klar**. I **Uppgiftslista** kan motsvarande knapp heta **Stäng som löst** eller **Markera uppgiften som klar**. Kontrollera alltid att uppgiften gäller rätt kund och att en eventuell rättelse är omhändertagen. Om uppgiften kräver ett särskilt beslut eller en kvittens följer du den vägen. Har uppgiften ändrats under tiden, läs om den innan du fortsätter.
