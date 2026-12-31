#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir -p tmp work/lib/ediel/rules
python3 -IB app.py
python3 -IB - <<'PY'
from pathlib import Path
import json, hashlib
shared=Path('../sign1054')
original=Path('/tmp/gridex-bild536')
for rel in ['app/sign/contract/[token]/actions.ts','app/sign/contract/[token]/page.tsx','lib/customer-contracts/signatureContact.ts']:
 f=next(f for f in json.loads((shared/'manifest.json').read_text())['files'] if f['path']==rel)
 data=(shared/'work'/rel).read_bytes()
 assert hashlib.sha256(data).hexdigest()==f['sha256']
 dest=Path('work')/rel;dest.parent.mkdir(parents=True,exist_ok=True)
 dest.write_bytes(data)
p=Path('work/lib/ediel/rules/generated')
if not p.exists(): p.symlink_to(original/'lib/ediel/rules/generated',target_is_directory=True)
v=(shared/'vitest.config.mjs').read_text().replace("root+'/../manifest.json'","root+'/../../sign1054/manifest.json'")
Path('vitest.config.mjs').write_text(v)
PY
test -L node_modules || ln -s /tmp/gridex-bild536/node_modules node_modules
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../../pilot701/offline.py node --max-old-space-size=440 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs __tests__/r4456-contract-early-start.test.ts
