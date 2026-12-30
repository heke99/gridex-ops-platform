import base from '../../../scripts/ediel-source-owner-native.config'
export default { ...base, test: { ...(base as { test: object }).test, include: ['quality/simulation-2026-12/sim/**/*.sim.test.ts'], setupFiles: ['quality/simulation-2026-12/sim/inlogg.ts'], fileParallelism: false, testTimeout: 300000, hookTimeout: 120000 } }
