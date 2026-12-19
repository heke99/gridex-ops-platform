# Överlämning: fullmakter, Ediel, signering och juridik (2026-12-19)

Den här grenen, `claude/tender-sagan-ew7glv-handoff`, innehåller hela planen och den sista kodrättningen. Nästa agent tar över härifrån och pushar när den är klar.

## Vad grenen innehåller

1. **Allt från PR #1546.** Grenen utgår från `0bd13e3b06`, som är PR #1546:s godkända version (två oberoende slutgranskare, CI grön utom `targeted-regressions`, som också fallerar på main).
2. **Commit `28ec453876`: granskningsrättningen, inte pushad till PR-grenen.**
   - `savePowerOfAttorney` uppdaterar bara raden som den lästes, med samma `status` och `revoked_at`. En återkallelse mellan läsning och sparande kan därför inte längre återaktivera fullmakten.
   - Verifiera stoppar en återkallad fullmakt före verifierings-RPC:n.
   - Filer: `lib/operations/db.part-1.ts`, `app/admin/customers/[id]/document-actions.part-2.ts`, samt testerna `poa-terminal-state-activation.test.ts`, `poa-verification-action.test.ts` och `staff-public-resource-reference-insert.test.ts` (där `is()` lades till i låtsasklienten).
   - Lokalt verifierat: 50 testfiler och 1017 tester godkända. Lint, typkontroll, typkontroll av tester, ratchet (2336) och storleksbudget är gröna.
3. **Planen i den här katalogen:**
   - `01-samlad-atgardsplan.md`: aktuell helhetsplan. Gjort, luckor L1–L9, allt kvar per våg, ägarbeslut, efterhantering och uppdelning i spår A–G. Samma innehåll finns i Claude Docs: https://claude.ai/artifact/F4NRM77kJZ593MjovuW6M6
   - `02-atgardsplan-v2-seriell.md`: den seriella kedjan (steg 0–19) och krockkartan.
   - `03-atgardsplan-v1-vagor.md`: den ursprungliga planen i vågor, med detaljer per åtgärd.
   - `04-granskning-runda1.md` och `05-granskning-runda2.md`: granskningsrapporterna med fynd-ID.

## Så pushar nästa agent

Push till en ny gren utan PR startar ingen CI, så den här grenen har inte kostat några körningar.

1. **Bara koden till PR #1546:** cherry-picka `28ec453876` till `claude/tender-sagan-ew7glv` och pusha en gång. Det startar en ny CI-runda. Då krävs nytt godkännande från två oberoende granskare, eftersom godkännandet bara gäller `0bd13e3b06`.
2. **Alternativt:** låt PR #1546 mergas på `0bd13e3b06` först och lägg `28ec453876` i nästa PR i spår A (steg 1b).
3. **Planfilerna** behöver ingen egen CI. Ta med dem i nästa PR som ändå skapas, eller låt dem stanna på den här grenen.

## Före nästa steg

- Läs `01-samlad-atgardsplan.md`, avsnittet om uppdelning och reglerna för alla spår.
- Kontrollera #840, #766, öppna PR:er och reservationer innan något skrivs.
- Codex Ediel-agent har prioritet i CI-kön.
