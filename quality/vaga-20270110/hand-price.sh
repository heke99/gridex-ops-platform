#!/usr/bin/env bash
# Testa Claudes fristående ändring utan att ändra några filer i arbetsytan.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
base=4b448fd324be1bfbd5f11d9f424c2a674ecc5708
suite="$PWD/quality/vaga-20270110"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
git archive 1c50bfc10042519b375135b486c8e6666a6570e9 docs/openapi docs/fixtures vercel.json supabase/schema.fingerprint.json docs/ediel/masterplan-v2/registers app components lib scripts supabase/migrations supabase/schema.sql \
  __tests__ types package.json tsconfig.json vitest.config.ts config | tar -x -C "$tmp"
git archive "$base" lib/customer-contracts/{contractPriceArea,manualPricingBasis,signingRefusal}.ts \
  supabase/migrations/20270120680670_settle_registry_grid_owners.sql \
  supabase/migrations/20270120680671_recheck_registry_grid_owners.sql \
  supabase/migrations/20270120680673_supplier_metering_route_with_service_role.sql \
  quality/handpris-20270110/VANTAR-VAG.patch | tar -x -C "$tmp"
ln -s "$PWD/node_modules" "$tmp/node_modules"
cp "$suite/hand-price-path.ts" "$tmp/__tests__/hand-price-path.test.ts"
cp supabase/migrations/20270120680687_unsigned_manual_draft_basis.sql "$tmp/supabase/migrations/"
cd "$tmp"
# Utgå också från originalet när det äldre utkastet skapas.
sed 's@/intakePriceSnapshot@/beforeIntakePriceSnapshot@' app/admin/customers/actions.part-2.ts > app/admin/customers/before.part-2.ts
sed 's|\./actions.part-2|./before.part-2|g' app/admin/customers/actions.part-3.ts > app/admin/customers/before.part-3.ts
cp lib/customers/intakePriceSnapshot.ts lib/customers/beforeIntakePriceSnapshot.ts
git apply quality/handpris-20270110/VANTAR-VAG.patch
python3 "$suite/hand-fixture.py"
export TZ=UTC RAYON_NUM_THREADS=1 GOMAXPROCS=1 NODE_OPTIONS="--require=$tmp/scripts/lib/unit-loopback-network-boundary.cjs"
node_modules/.bin/vitest run --maxWorkers=1 __tests__/hand-price-path.test.ts
