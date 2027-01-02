# 91. Bolagsgränsen efter åtkomstbeslutet

`__tests__/role-contract/populated-companies.test.ts` har 22 godkända prov i PGlite med projektets schema, senare migreringar och två påhittade bolag. Testdatabasen fylls med samma radbyggare som i databasens behörighetsprov. Den skapar även historik för gallring. För två aktiva kunder tas dessa syntetiska gallringsmarkeringar bort i förberedelsen. Provet kontrollerar att utlösarna åter är på när frågorna körs.

| Del | Kontroll i båda riktningarna |
| --- | --- |
| Kund, avtal, råa och normaliserade mätvärden, faktura, ärende, dokument, manuellt mejl | Två rader i varje tabell före provet. En lista ger bara den egna raden. Läsning, uppdatering och borttagning med det andra bolagets id träffar noll rader utan databasfel. Därefter jämförs hela tabellen mot utgångsläget. |
| Egen ändring | Handläggarens bolag sparar kundens nya namn, läser tillbaka det och jämför den andra kundens hela rad före och efter. |
| Portalens läsare | Avtal, faktura och dokument syns för rätt kund. Det andra bolagets kund-id ger varken avtal, faktura eller dokument. |
| Publikt kund-API och maskinanrop | `GET /api/v1/customer/contracts` och `GET /api/v1/events` ska ge 200 med exakt en rad och det egna bolagets markör. Den andras markör får inte förekomma. |

Anropen använder tjänsterollens databasrättigheter och produktens bolagsfilter. PostgREST ersätts av en lokal SQL-adapter. Proven startar efter valet av behörigt bolag och kund. Åtkomstbeslut, gallringskontroll för portalen samt integrationens loggning är lokala provvärden. Inget skickas.

Fjorton kompletterande filer med 140 godkända prov omfattar roller, sidhandlingar, personal, portalsidor, dokument, mätvärden, kundändring, webbansökningar och partnerns händelser och skrivningar. De använder även tabeller i minnet och simulerade externa gränssnitt. De bevisar de valda vägarna, inte samtliga frågor i alla adminsidor eller varje produktionskonfiguration.
