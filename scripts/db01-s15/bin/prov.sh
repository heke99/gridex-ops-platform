#!/bin/bash
# Delad provkö: högst 4 vitest samtidigt på datorn. Användning: bash prov.sh <vitest-argument>  (körs i aktuell katalog)
D=/tmp/claude-0/s/331777612719/scratchpad/locks/prov; mkdir -p "$D"
while :; do for i in 1 2 3 4 5; do exec 9>"$D/$i"; if flock -n 9; then npx vitest run --maxWorkers=1 "$@" 9>&-; r=$?; exit $r; fi; done; sleep 3; done
