# Spår A2: kontrollsummor

| Migrering | sha256 |
|---|---|
| 20270120680050_first_mail_approval_page.sql | 85c480818588a9805088a2dd898d43498099ee022748446706348f88c34dcbc4 |
| 20270120680051_first_send_owner_assignment.sql | 378fddc30728de5fea5fee90c1cec013edf787c2a983605e2827f852aae02bfa |
| 20270120680052_first_mail_never_stuck.sql | c6073688fe452b520ea285773c91626580f37117af2dd824f1ce07c405c42a02 |
| 20270120680053_stopped_mail_ways_out.sql | 5527d0b68f356ffad2a28c2861366e07619c41d83fabce73110f219f300279ed |

## Granskarens punkter

- [x] "Förbered utskick" i ärendesidan och listan heter "Anmäl leverantörsbyte" eller "Anmäl inflyttning".
- [x] Ägarens första godkännande: kund och avtal väljs med namn, inga koder eller interna id syns.
- [x] "Förbered E73" heter "Begär mätvärden".
- [x] "Skicka ändrade uppgifter" är dold. Det finns inget säkert flöde för ändringen från ärendet.
- [x] "Inget Z03 har skapats" visas som att ingen anmälan har gjorts.
- [x] "En avvikelse behöver utredas" säger nu vad som ska kontrolleras.
- [x] Prov ritar upp ärendesidan och kundkortets del om bytet och nekar koder i synlig text.
- [x] Ett godkänt mejl fastnar inte: reservationen släpps när felet kom före leverantören. Ett okänt utfall visas som "leverans oklar" och skickas aldrig om av sig självt.
- [x] Två kunder kan signera innan den första bekräftelsen har gått ut. Båda får bekräftelse och ångerinformation, med ett ja per kvarvarande mejl.
- [x] En superadmin utser vem som godkänner på go-live-sidan. Valet gäller tills det ändras och loggas. Mejl kräver inte att Ediel är live, första anmälan gör det.
- [x] Ärendet öppnas igen om det stängs medan mejlet väntar. Krockar läses om.
- [x] Sparade texter behåller sin betydelse. Bara meningen som inte går att skriva om byts ut.
- [x] Meddelanden om anvisad leverans, mottagning och återtag har egna ord.
- [x] Stoppad anmälan visar rätt skäl, till exempel flera vägar eller att bolagets Ediel-id saknas.
- [x] Solelspriset får vara 0 öre. "Skicka igen" för första kunden visas bara för superadmin. Uppföljning av ånger stoppar bara avtal som fanns då.
- [x] Leverantörens listor, ärende, uppgifter och arbetskö ritas upp i prov som nekar koder.
- [x] Loggen visar varför inloggningen inte går att nå, utan personuppgifter.
- [x] Säger mejltjänsten nej (avsändaren, anslutningen eller innehållet) är mejlet säkert inte skickat. Databasen släpper reservationen, ärendet säger varför och andra mejl av samma slag går vidare. Tidsgräns, avbrott, 409, 429 och 5xx räknas inte som ett säkert nej.
- [x] Support kan avbryta ett väntande, stoppat eller oklart mejl. Det loggas och ett nytt kan skapas.
- [x] Support ser alla stoppade och oklara mejl och kan skicka ett säkert oskickat mejl igen. Ägarens godkännande prövas på nytt.
- [ ] Köns arbetare och systemhälsosidan behöver raderna i patchen A3-ko-och-systemhalsa, eftersom filerna är låsta av andra spår.
