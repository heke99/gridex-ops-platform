# UI-paket för låsta filer

Alla patchar 01–36 är inlagda i `claude/qb24-sync-main` 2026-12-21 (commit `00d9a22689`) och borttagna härifrån. De finns i git-historiken.

Kvar är **05-personalmeny-teckna-elavtal**: "Signera avtal" i personalmenyn på kundkortet blir "Teckna elavtal". Filen `app/admin/customers/[id]/layout.tsx` ändras också av #1174, som är ett utkast från november. Patchen läggs in när #1174 är mergad eller stängd.

Låslistan från 2026-12-20 var fel. GitHub räknade med filer som #1489, #1522 och #1565 inte ändrar, eftersom PR:erna har gammal bas. Jämför alltid mot PR:ens egen bas (`git merge-base`) innan en fil räknas som låst.
