#!/usr/bin/env bash
# Read-only customer identity reports (samlad åtgärdsplan 2026-12-19, plan 4.3
# punkt 4.2 and 4.5). Runs both SQL reports in READ ONLY transactions; the
# session itself is also read-only, so nothing can be written.
#
#   DATABASE_URL=postgres://... scripts/customer-identity-readonly-report.sh [external-id|legal-identity|all]
#
# Output: ids, counts and reasons only (no names or identity numbers). The
# exact-duplicate section lists the external ids that block migration
# 20261219452000; it must be empty before that migration is applied.
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required (a read-only role is enough)." >&2
  exit 2
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
which="${1:-all}"
files=()
case "$which" in
  external-id) files=("$here/sql/customer-external-id-duplicates.sql") ;;
  legal-identity) files=("$here/sql/customer-legal-identity-key-report.sql") ;;
  all) files=("$here/sql/customer-external-id-duplicates.sql" "$here/sql/customer-legal-identity-key-report.sql") ;;
  *) echo "usage: $0 [external-id|legal-identity|all]" >&2; exit 2 ;;
esac

for file in "${files[@]}"; do
  echo "== $(basename "$file")"
  PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -P pager=off -f "$file"
done
