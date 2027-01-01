import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const agtRuntime = readFileSync('lib/ediel/testing/agtRuntime.ts', 'utf8')
const agtActions = readFileSync('app/admin/ediel/agt/actions.ts', 'utf8')
const actorUi = readFileSync('components/admin/ediel/ActorTestingViews.tsx', 'utf8')
const systemTestSettings = readFileSync('lib/ediel/systemTestSettings.ts', 'utf8')
const migration = readFileSync('supabase/migrations/20260815002945_fix_actor_profile_hash_and_authoritative_projection.sql', 'utf8')

describe('Ediel E2E regression guards', () => {
  it('selects only supplier identities for supplier AGT', () => {
    expect(agtRuntime).toContain(".in('actor_role', ['supplier', 'electricity_supplier'])")
    expect(agtRuntime).toContain('agt_active_test_actor_ambiguous')
  })

  it('requires the supplier AGT identity explicitly instead of reviving legacy defaults', () => {
    expect(systemTestSettings).not.toContain('legacySupplierAgt')
    expect(systemTestSettings).toContain('if (!actorRole) return null;')
    expect(agtActions).toContain('actorRole: "supplier"')
    expect(agtActions).toContain('messageFamily: "PRODAT"')
    expect(agtActions).toContain('setupPackage: "agt_ddq_prodat_l"')
    expect(agtActions).toContain('environmentType: "agt_test"')
  })

  it('does not offer machine-authoritative passed as a manual status', () => {
    expect(actorUi).not.toContain('<option value="passed">Godkänd</option>')
    expect(actorUi).not.toMatch(/<option\b[^>]*value=["']passed["']/)
    expect(actorUi).toContain('Systemet har godkänt provet.')
    expect(actorUi).toContain('Du kan inte ändra resultatet här.')
    expect(actorUi).toContain("result?.status ?? 'manual_verified'")
  })

  it('keeps request hashes atomic and running projections non-destructive', () => {
    expect(migration).toContain('request_hash = v_hash')
    expect(migration).toContain("v_status='running'")
    expect(migration).toContain('EDIEL_TEST_PROJECTION_PRESERVED_AUTHORITATIVE')
    expect(migration).toContain("v_authoritative.status in ('passed','manual_verified')")
  })

  it('keeps the limited pilot single writer, and the pilot is no longer required (r4456 1.16e)', () => {
    const evidence = readFileSync('lib/ediel/certificationEvidence.ts', 'utf8')
    // Steg 4: pilotbeviset har en skrivare. Kravet på en verklig produktionssändning
    // prövas i databasen av ediel_record_limited_pilot_evidence_v1 (beteendetest i
    // ediel-s4-fingerprint-gates-sql); den allmänna skrivaren avvisar LIMITED_PILOT.
    expect(evidence).toContain('limited_pilot_single_writer')
    expect(readFileSync('supabase/migrations/20261208800000_ediel_capability_fingerprint_gates.sql', 'utf8')).toContain('ediel_limited_pilot_requires_real_production_send')
    expect(evidence).toMatch(/REQUIRED_PRODUCTION_EVIDENCE = \['TGT', 'RESTORE_REPLAY', 'AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY'\]/)
  })
})
