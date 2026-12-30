// Kör utvalda befintliga prov i simuleringens egen databas. Proven är oförändrade.
import sim from './sim.config'
const s = sim as { test: Record<string, unknown> }
export default { ...s, test: { ...s.test, include: ['scripts/**/*-native.test.ts'], setupFiles: [] } }
