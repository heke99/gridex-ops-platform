#!/usr/bin/env bash
# Bygger eller startar webbappen mot den lokala databasen, bakom spärren. webb.sh <arbetskopia> build|start
set -eu; D=$(cd "$(dirname "$0")" && pwd); cd "$1"; v() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" "$SIM_STATUS" "$1"; }
E=(NODE_ENV=production NEXT_PUBLIC_SUPABASE_URL="$(v API_URL)" NEXT_PUBLIC_SUPABASE_ANON_KEY="$(v ANON_KEY)" SUPABASE_SERVICE_ROLE_KEY="$(v SERVICE_ROLE_KEY)" NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000 NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000 CRON_SECRET=pahittad-cron-nyckel-sim SIGNATURE_EVIDENCE_SECRET=pahittad-signatur-nyckel-for-sim-0123456789 GRIDEX_EDIEL_ENVIRONMENT=test)
if [ "$2" = build ]; then exec bash "$D/sim-exec.sh" env "${E[@]}" node --max-old-space-size=${SIM_MINNE:-6144} node_modules/next/dist/bin/next build --webpack
else exec bash "$D/sim-exec.sh" env "${E[@]}" node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000; fi
