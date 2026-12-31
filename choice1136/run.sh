#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'SOURCES'
dbad16ef7e56051c443dd4c2c501bd5f633eb7ea6e8b3d4ab1a1b176c90a3498  ../session1098/test.cjs
4a925bd9c69a467c957df76038fc6ed39516b8cac595b51baec5db27a9d0992a  ../session1098/selection.ts
6efa8bd30c24823bb3ce606ae148e9b774abfdf081a05438d87c60c9cfafacc9  ../chain1086/v2.sql
7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py
59705c17a21b15070f68a10d76720f318b317ad27e2638aaa31ec8c82b033b9f  ../test1012/lib/admin/guards.ts
b640c64e6311bdba63871e960ed44b45976e31cd6dc833ec111cd6f7df017cf5  ../test1012/lib/admin/accessModel.ts
4e0f037208cdd7a9e2c296f5bce3d8235427f8839ce2fd6eb05bba7e6c296a23  ../test1012/lib/admin/navigationPreferences.ts
d16005d099f972f0ef9cb2ddc5df7b20d63866ff55788b800e0edff2d572edea  ../test1012/lib/rbac/roleKeys.ts
078a208032232fcedaa17a3471421688e4be15f5cb71cb1f189d0514b393ed94  ../test1012/node_modules/next/dist/compiled/@edge-runtime/cookies/index.js
SOURCES
exec env -i GIT_OPTIONAL_LOCKS=0 GIT_ALLOW_PROTOCOL= GIT_NO_LAZY_FETCH=1 HOME="$PWD" TMPDIR="$PWD" TZ=UTC NODE_DISABLE_COMPILE_CACHE=1 PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py node --max-old-space-size=160 test.cjs
