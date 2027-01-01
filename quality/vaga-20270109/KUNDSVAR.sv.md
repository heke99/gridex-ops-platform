# 52. Kortare svar till kundsidan

GET och POST på `/api/v2/customer/portal-bundle` hämtar normalt avtal, anläggningar, mätpunkter, godkännanden, fullmakter och ansökningar. Kundstatus beräknas som tidigare. De fem valfria listorna är tomma tills webben ber om dem. Då görs heller inga extra läsningar för de utelämnade listorna.

- Med `?include=invoices,documents` får webben också fakturor och dokument.
- För mätvärden, dokument och händelser är gränsen normalt 30 poster per vald lista. Samma inställningar för antal som i den första versionen fungerar.
- Med `?include=metering_values,documents,events,invoices,notifications&summary=0` får webben samma urval och gränser som tidigare. Även vid POST står valen i adressen.

Dagens `/api/v1/customer/portal-bundle` behåller alla fem listor som standard. Båda adresserna använder samma inloggning, behörigheter, skydd för gallrade uppgifter och svarsformat. En kund som använder ett äldre svarsformat behåller det.

Proven i [portal-bundle-audit-status.test.ts](../../__tests__/portal-bundle-audit-status.test.ts) följer anropen från båda adresserna till en lokal ersättare för databasen och kontrollerar även vad som loggas.
