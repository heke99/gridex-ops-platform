# 87. Hämtning av kundfiler

Kundens dokumentlista, enskild referens, översikt och fakturadetalj hämtar nu en ny länk vid läsning av en godkänd lagrad fil. Giltighetstiden är 60 sekunder. En tidigare sparad lagringslänk används aldrig som underskrift. En läsare som har väntat för länge behöver hämta dokumentuppgifterna på nytt. En utfärdad länk kan användas av den som har den under giltighetstiden.

Bolag och kund kommer från den verifierade portalen. Filens rad måste stämma med båda och sökvägen måste tillhöra kunden. För motstridiga avtalskopplingar visas ingen länk. För såväl äldre som nya avtal kontrolleras att handlingarna finns kvar både före och efter signering. För fakturor måste även fakturan stämma. Äldre fakturakopior utan fakturans egen mapp kräver lagringsbevis för just den fakturaraden. En extra kontroll görs efter signering av fakturabilagor. En spärrad bilaga eller ett fel vid signering ger ingen länk.

Privata filer i kundernas dokumentlager och avtalens PDF-lager omfattas. Äldre externa partnerlänkar utan lagrad sökväg omfattas inte av lagringssigneringen. De har kvar webbens krav på godkänd värd. Samlingsfiler för fakturaexport får inte göras åtkomliga från mobilen. Poster utan en verifierbar koppling behöver granskas. Ändringen återskapar inga filer.

32 lokala prov i fyra filer, inklusive två bolag och kontroll av fakturabilagor. Fem ändrade TypeScript-filer typkontrollerade med beroenden. Lagringstjänsten och svaren på tillgänglighetskontrollerna ersattes i provet. Varken verklig filhämtning eller driftsatt miljö har provats.
