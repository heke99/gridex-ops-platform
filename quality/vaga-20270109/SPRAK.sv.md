# 48. Språkprov

[GitHub-körning 53188922393](https://github.com/heke99/gridex-ops-platform/actions/runs/53188922393) på `88d95e11232de86457801ad99dcbc21a618f5482` körde alla 160 filer i `sprakprov.txt`. Urvalet omfattar de tidigare språkändringarna, de äldre vyerna, dynamiska besked och de sex filer som pekades ut vid förgranskningen.

| Grupp | Filer | Godkända prov |
| --- | ---: | ---: |
| 1 | 40 | 689 |
| 2 | 40 | 621 |
| 3 | 40 | 544 |
| 4 | 40 | 583 |
| Totalt | 160 | 2 437 |

Varje grupp jämförde de körda filerna i provrapporten med listan och kontrollerade att ingen fil var tom och inget prov hoppades över. Provet i webbläsaren kördes med Chrome. Kontrollen av svar vid nekad åtkomst och andra fel finns kvar även när orden har bytts.

Efter den körningen förenklades även orden för inkommande mejl och bolagsöversikten i `223ddb7be`. De 19 filerna som hänvisar direkt till dessa tre sidor ingår i listan. De sju fristående kontrollskripten kördes separat.
