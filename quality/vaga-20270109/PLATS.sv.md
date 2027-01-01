# 53. Förslag om platsuppgifter

**Ingenting raderas.** Tiderna är förslag till ägaren. De ändrar ingen gällande regel. Ägaren behöver säga ja till varje berörd användning innan en radering ens får förberedas. Lagringstiderna är inte en juridisk bedömning.

| Uppgift | Föreslagen tid | När tiden börjar och vad som måste sparas |
| --- | --- | --- |
| Avbruten import av kartunderlag | 30 dagar | Från sista misslyckade försöket. Vänta medan importen kan återupptas eller utreds. |
| Inlästa kartytor, egenskaper och ursprung | 90 dagar | Efter att en ny kontrollerad version tagit över. Behåll hela underlaget om en sparad offert, ett beslut eller en återställning behöver det. |
| Nätområdets karta och kopplingen till källan | Hela giltighetstiden och två år till | Räkna från sista giltighetsdag. Behåll den aktiva och den senast fungerande versionen oavsett ålder. |
| Versionsnummer, källhänvisning, kontrollsumma och datum | Sju år | Från sista användning. Behåll dem längre om äldre underlag fortfarande hänvisar till versionen. |
| Tillfälligt svar om elområde på webben | Högst 15 minuter | Behåll dagens korta giltighet från [uppslaget](../../lib/energy/websiteResolutionCache.ts). Detta är inget underlag för senare beslut. |
| Gemensam adressuppslagning, husnummer, koordinater och källans råsvar | 30 dagar | Från hämtning. [I dag](../../lib/energy/opsPrecisionGridOwnerResolution.ts) är giltighetstiden 90 dagar. Föreslå en kortare tid. Spara inte exakt plats i felsökningsloggen. |
| Förslag på elområde och nätägare, uppslagets underlag och motivering | 90 dagar | Från sista giltighetstid om uppslaget inte har använts i ett ärende eller för ett pris. |
| Utgången oanvänd offert med adress, elområde eller karta | 90 dagar | Från att offerten löpte ut. Säkerställ att den varken antagits eller åberopats. |
| Anläggning, avtal, antagen offert, flytt, mätpunkt, rättelse eller tvist | Ingen egen kortare frist | Behåll hela kedjan så länge verksamhetens gällande regel kräver det. Bevara kopplingen till rätt bolag och kartversion även efter en flytt. |
| Framtida säkerhetskopior för just detta arbete | 30 dagar | Efter godkänt återställningsprov. Vid saknad kontroll, spärr, öppet ärende eller oklar regel ligger underlaget kvar tills beslut fattats. |

Kartorna används av flera bolag. Uppslag, kundärenden och offerter tillhör ett bolag. En bedömning för ett bolag räcker aldrig för att ta bort en gemensam karta. En gammal uppgift kan fortfarande behövas för att förstå en äldre prisberäkning.

## Lokal återläsning

Kör [provet](aterlasning.mjs) från projektets rot med Node 22.

```sh
NODE_OPTIONS=--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs node quality/vaga-20270109/aterlasning.mjs
```

I en separat databas i minnet använder vi tabellernas kolumner och inbyggda kontroller från den aktuella databasbilden. Källan och den tomma kopian ligger i skilda scheman. Bara påhittade uppgifter används. Tillfälliga uppslag ingår inte i återställningsprovet. Kartans innehåll prövas som GeoJSON. Det rumsliga PostGIS-fältet är tomt och ersatt med text. Provets kopior saknar produktens övriga databaskopplingar, åtkomstregler och automatiska händelser.

Återläs först den gemensamma kartan och bolag B. Försök sedan läsa in fel bolag, skadat underlag och en främmande rad mitt i en inläsning av A. Alla tre försök måste nekas och hela den påbörjade inläsningen måste gå tillbaka. Läs därefter in A med rätt underlag. Jämför antal och varje lagrat värde. Kontrollera även att varje offert går att följa till rätt uppslag, kartversion, nätområde och kartans källa. Källan, kartorna och B ska vara oförändrade.

Före ett nytt ägarbeslut behövs även prov med den riktiga databasens geografiska fält, samtliga beroenden och åtkomstregler i en avskild kopia. Kontrollera särskilt spärrade ärenden och att en återläsning inte startar ett utskick.

**Resultat.** Sex gemensamma rader och sex per bolag stämde exakt vid återläsning. Vi följde fyra offerter till rätt kartkälla. Samtliga tre felaktiga försök avvisades. Varje bolags sex rader består av två uppslag, två offerter och två poster ur kundportalens historik. De två sista används också i provet för punkt 54.
