# 100. Från tom bolagslista till första leverantörsbytet

Kör `GRIDEX_LOCAL_CHROMIUM=/sökväg/till/chromium bash quality/vaga-20270113/klick.sh` från projektroten med installerade beroenden. En lokal webbläsare räcker. Provets nätspärr stoppar externa anslutningar och en mottagare i minnet tar emot det syntetiska signeringsmejlet. Ingen extern provmiljö används. Provet använder en arbetare och avbryter vid första felet.

## Fynd och rättningar

- Bolagslistan nekade aktivering före avtalspublicering. Feltexten talade om ”website_sales-scopes” och ”tenantens webbflöde”. Nu hänvisar den till behörigheterna under Avancerat och visar hur man aktiverar och publicerar ett avtal. Provet försöker aktivera för tidigt och kontrollerar att både stoppet och vägledningen finns kvar.
- Knappen **Kontrollera och aktivera för kundregistrering** räckte inte för att få upp det fasta priset på sidan där handläggaren registrerar kunden. Även efter publicering på hemsidan saknades avtalet. Nu finns **Publicera för kundregistrering** vid den kontrollerade avtalsversionen. Knappen använder samma behörighetskontroll och serveråtgärd som övrig publicering och väljer den interna kanalen. Knappen för hemsidan är separat.
- Texten vid **Skicka signeringslänk** lovade att det räcker med en knapp. Den förklarar nu att kunden även måste kryssa i godkännandena. I provet granskar kunden anläggningen och godkänner både fullmakt och betalningsskyldighet.

## Ordning för ett nytt elhandelsbolag

1. Skapa bolaget och godta inbjudan till den första administratören. Kontrollera identiteten, ombudet, driftkontakten och behörigheterna. Två olika superadministratörer registrerar och granskar underlaget.
2. Förbered **Hemsida och Mina sidor** med rätt adresser och behörigheter. Öppna **Avtal**. Skapa ett fastprisavtal för SE3. Välj **Alla** för att även se utkast och välj **Kontrollera och aktivera för kundregistrering**.
3. Öppna **Styr hemsidepublicering** och välj **Publicera på hemsidan**. På det ännu inaktiva bolaget sparas kanalvalet med en varning och en referens. Aktivera bolaget i bolagslistan och kontrollera publiceringen på nytt. Att kanalen är sparad betyder inte att webbplatsen är lanserad.
4. Kontrollera nätägaren, mottagarcertifikatet och sändningsvägarna. Välj **Godkänn för produktion** efter godkända prov. Kontrollera att sidan visar att bolaget är i drift.
5. Välj **Publicera för kundregistrering**. Gå till bolagskortet och leta upp **Egen elleverantör**. Kontrollera organisationsnumret och välj **Registrera bolaget som egen elleverantör** innan den första kunden signerar. Öppna det gemensamma mejlstoppet bara när det är säkert för alla bolag. Kontrollera att den första kundens avtal går att välja.
6. Registrera kunden och välj ett utkast. Bolagets utsedda godkännare väljer just denna kund och detta avtal i **Byten och flyttar** och godkänner den första anmälan före underskriften.
7. Begär signering på avtalet. Låt den utsedda godkännaren läsa och godkänna det första mejlet innan kunden öppnar länken och signerar. Kontrollera därefter ärendet i **Byten och flyttar**.

## Vad provet mäter

Bolagstabellen är tom före första klicket. Provet återanvänder bolagsprovets syntetiska behörighetskatalog, aktörsregister, systemprov och externa tjänster. Grunddata och migreringar läses in före bolagsregistreringen. Det här provar inte att en ren installation har alla roller, se punkt 103. Ingen direkt databasskrivning för bolag, kund, avtal, beslut eller anmälan ingår i resan.

Chromium kör de riktiga klientformulären för nytt bolag, avtalsutkast och kundregistrering. Övriga klick använder sidornas serverrenderade formulär, ibland det enskilda formuläret. Formulären lämnar sina egna fält till ordinarie serveråtgärder via en lokal koppling. Inbjudningar accepteras i webbläsaren. Sidornas serveråtgärder körs direkt för att förbereda inbjudningarna, aktörsprofil, ombud, nätområden, balansansvar, fakturapartner, bolagsprofil, domänkontroll, mottagningsvillkor, systemprov, aktörsprov, underlag för sändningsvägar och certifikat. Det gäller även provkörningen inför produktionsbeslutet. Godkännandena av juridikprofil, aktörsprov och produktion sker via klick. Användarbyte, inbjudan, inkommande mejl och dokumentlagring simuleras lokalt. Provet omfattar inte hela Next-serverns navigering, riktiga externa register, BankID eller leverans till nätägare.
