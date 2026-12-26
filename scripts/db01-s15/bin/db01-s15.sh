#!/bin/bash
# db01-s15.sh <fångstkörning>  Körs i arbetskopians rot. Bygger DB01-bindningen för samling 15 och startar proven i kön. Checkar inte in något.
set -euo pipefail; P=/tmp/claude-0/s/331777612719/scratchpad
[[ "$1" =~ ^[0-9]+$ ]]; python3 $P/bin/db01-s15.py "$1"; python3 $P/bin/db01-s15-prov.py; git diff --check; git status --short
for t in reader-scope-pin forward-order native-source-basis current-write-api-observation; do
  setsid nohup bash $P/bin/prov.sh __tests__/ediel-db01-$t.test.ts --testTimeout=600000 > $P/sim15/$t.log 2>&1 < /dev/null &
done; echo "proven köade, loggar i $P/sim15"
