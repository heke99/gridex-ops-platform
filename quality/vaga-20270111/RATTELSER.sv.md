# 75. Rättelse av uppskattad förbrukning och kvittenstext

Vid en misslyckad rättelse använder fakturaberäkningen redan den berörda kundens id. I `billing-ready-underlay-stores-contract-snapshot-json.test.ts` finns ett prov med två kunder för det interna fakturautkastet och ett för filunderlaget. Den andra kundens underlag ska kunna gå vidare även när den första får ett ärende.

I meddelandelistan och detaljvyn ska en kvittens med samma familj och kod bara ha ett namn. En kod som ger mer information, till exempel Z03 för PRODAT, finns kvar. Sparade meddelanden ändras inte. Äldre texter där koden upprepas får en enda benämning när personalen läser dem.
