import { NativeSequencer } from './native-proofs-ci-plan'
import base from './ediel-source-owner-native.config'

// Native proof suites that are not part of the fixed source-owner list. Same owned
// local stack contract (GRIDEX_NATIVE_STATUS), one worker, no hosted fallback.
export default {
  ...base,
  test: { ...base.test, sequence: { sequencer: NativeSequencer }, include: ['scripts/**/*native*.test.ts'], fileParallelism: false, testTimeout: 120000 },
}
