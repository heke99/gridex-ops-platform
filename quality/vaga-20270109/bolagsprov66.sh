#!/usr/bin/env bash
# Från repots rot. Använd en lokal Chromium och en ny isolerad provdatabas per svit.
set -euo pipefail
test -x "${GRIDEX_LOCAL_CHROMIUM:?Ange sökvägen till Chromium}"
export GRIDEX_COMPANY_SCREENS=1 GRIDEX_E2E_ALLOW_OUTBOUND=NO
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
export RAYON_NUM_THREADS=1 GOMAXPROCS=1
node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=90000 __tests__/new-company-screen-start.test.ts
node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=90000 __tests__/r4456-new-principal-lifecycle.test.ts \
  -t '^(tar emot första|registrerar egen|visar vald filpartner|sparar primär|bjuder in|registrerar balansansvar|registrerar plattformens|sparar och granskar bolagets|visar verifierad avsändar|registrerar giltiga|aktiverar verifierat ombud|skapar separata testprofiler|registrerar och låter annan superadmin|visar nästa steg för sparad|väljer diagnostik|publicerar ett fast|aktiverar bolaget genom|kontrollerar webbplatsens avtal|kräver två superadmin|förbereder kvittensrutter|prövar rutt och|prövar de fasta)'
