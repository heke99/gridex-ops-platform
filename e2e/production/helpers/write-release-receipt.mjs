import { deployedCommit } from './chain.mjs'
import { productionRunId, requireEnv, safeUrlOrigin, writeEvidence } from './evidence.mjs'

const baseUrl = requireEnv('GRIDEX_E2E_PROD_BASE_URL').replace(/\/$/, '')
writeEvidence('gridex-production-release.json', {
  run_id: productionRunId(), build_commit: await deployedCommit(baseUrl), ops_origin: safeUrlOrigin(baseUrl), pii_written_to_artifact: false,
})
