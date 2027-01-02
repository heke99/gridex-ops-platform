#!/usr/bin/env bash
# Mät kostnaden för isolerade arbetare. Inga delade kodfiler från andra jobb.
set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
export NODE_OPTIONS="--max-old-space-size=900 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
export RAYON_NUM_THREADS=1 GOMAXPROCS=1
files=(__tests__/{admin-format,customer-numbers,customer-portal-format-date-stockholm,ediel-ai-list-format,ediel-inbound-ack-timers,ediel-prodat-aperak-standard-time,ediel-env08-fixed-normal-time,ediel-envelope-service-syntax-repertoire,ediel-envelope-syntax-integrity,ediel-gov-04-send-time-guide,ediel-r443-a29-report-time,ediel-r443-r18-report-time}.test.ts)
for mode in A B B A; do
  unset NODE_COMPILE_CACHE
  if [[ "$mode" == B ]]; then export NODE_COMPILE_CACHE="$(mktemp -d "$tmp"/cache-XXXXXXXX)"; fi
  echo "$mode"
  node_modules/.bin/vitest run --maxWorkers=1 --reporter=default --reporter=json --outputFile.json="$tmp/result.json" "${files[@]}"
  node -e 'const r=require(process.argv[1]); const cases=r.testResults.flatMap(t=>t.assertionResults.map(a=>[t.name,a.fullName,a.status])).sort(); if(!r.success||r.numPassedTests!==r.numTotalTests||r.testResults.length!==12||!cases.length)process.exit(1); console.log(JSON.stringify(cases))' "$tmp/result.json" > "$tmp/result"
  if [[ -f "$tmp/reference" ]]; then cmp "$tmp/reference" "$tmp/result"; else cp "$tmp/result" "$tmp/reference"; fi
done
