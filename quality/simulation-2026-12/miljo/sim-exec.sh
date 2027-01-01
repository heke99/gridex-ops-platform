#!/usr/bin/env bash
# Kör ett kommando bakom spärren, med tom miljö. Inga nycklar eller proxyadresser följer med.
# Kräver SIM_STATUS (supabase status -o json) och SIM_CA (lokal prov-CA).
exec setpriv --regid 4242 --clear-groups env -i HOME=/tmp/sim-home PATH=/usr/local/bin:/usr/bin:/bin:$(dirname "$(command -v node)") \
  LANG=C.UTF-8 TZ=UTC NEXT_TELEMETRY_DISABLED=1 GRIDEX_NATIVE_STATUS="${SIM_STATUS:?}" NODE_EXTRA_CA_CERTS="${SIM_CA:?}" \
  GRIDEX_MAIL_HOST=127.0.0.1 NODE_OPTIONS=--max-old-space-size=${SIM_MINNE:-6144} "$@"
