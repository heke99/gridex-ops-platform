# Spår A2: kontrollsummor

| Migrering | sha256 |
|---|---|
| 20270120680050_first_mail_approval_page.sql | 85c480818588a9805088a2dd898d43498099ee022748446706348f88c34dcbc4 |

## Granskarens punkter

- [x] "Förbered utskick" i ärendesidan och listan heter "Anmäl leverantörsbyte" eller "Anmäl inflyttning".
- [x] Ägarens första godkännande: kund och avtal väljs med namn, inga koder eller interna id syns.
- [x] "Förbered E73" heter "Begär mätvärden".
- [x] "Skicka ändrade uppgifter" är dold. Det finns inget säkert flöde för ändringen från ärendet.
- [x] "Inget Z03 har skapats" visas som att ingen anmälan har gjorts.
- [x] "En avvikelse behöver utredas" säger nu vad som ska kontrolleras.
- [x] Prov ritar upp ärendesidan och kundkortets del om bytet och nekar koder i synlig text.
