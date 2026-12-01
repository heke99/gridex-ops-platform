# Owned native stack (offline, network none)

Everything runs in one container network namespace without external networking:
Postgres 17.6.1.084 (54322), PostgREST 14.10 (54320), GoTrue v2.188.1 (9999), storage-api v1.54.1 (5000),
a loopback gateway (54321: /rest/v1, /auth/v1, /storage/v1) and GreenMail 2.1.3 (SMTP 3025/SMTPS 3465, IMAP 3143/IMAPS 3993).

* The replayed database volume comes from the repo clean-replay script on a database that GoTrue and storage-api
  migrated first (authentic `auth`/`storage` surface), CLI 2.101.0 ledger markers, and the production role model
  (postgres: pg_read_all_data INHERIT, SET only on gridex_ediel_retention_owner).
* TLS: `gen-pki.sh <dir>` creates a throwaway CA; tests trust it only through NODE_EXTRA_CA_CERTS (run-native.sh).
  Product TLS checks (rejectUnauthorized) are never changed.
* GoTrue must be started with GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated or user tokens carry an empty role.
* `stack.sh <replayed-volume>` and `run-native.sh <label> scripts/native-proofs.config.ts <files>` expect the secret files
  (.dbpw, .jwtsec2, .svc, .anon) next to them; paths are scratch-local and must be adapted.
* Parameters (env.sh): NATIVE_PREFIX (container/volume prefix), NATIVE_STATE (secrets, pki/, harness/ with gateway.mjs as
  adapter2.mjs, evidence/), NATIVE_TREE, NATIVE_BIN, NATIVE_NODE_MODULES, NATIVE_RUNNER_IMAGE, NATIVE_PG_CONFIG_ARGS
  (set to "" to start the server without the image's supautils config). Defaults reproduce the original np-* stack.
