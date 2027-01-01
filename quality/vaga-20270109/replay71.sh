#!/usr/bin/env bash
# Run from the repository root. All transports are simulated and network access is limited to loopback.
set -euo pipefail
export NODE_OPTIONS="--max-old-space-size=1024 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
files=(
  __tests__/signature-email-dispatch.test.ts
  __tests__/email-outbox-late-result.test.ts
  __tests__/online-signature-poa-capture-sql.test.ts
  __tests__/signed-contract-receipt-continuation.test.ts
  __tests__/r4456-import-replay.test.ts
  __tests__/r4456-manual-underlay-transfer.test.ts
  __tests__/r4456-batch-invoice-retry.test.ts
  __tests__/billing-underlay-receipt-recovery.test.ts
)
for file in "${files[@]}"; do test -f "$file"; done
# The large import has its own six-minute test budget. Release the database
# and module cache between files, and still report every failing suite.
rc=0
for file in "${files[@]}"; do
  node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=90000 --hookTimeout=180000 --reporter=verbose "$file" || rc=1
done
exit "$rc"
