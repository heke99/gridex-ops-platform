import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('app/admin/platform/go-live/[companyId]/page.tsx', 'utf8')
const actorActions = readFileSync('app/admin/platform/actor-testing/actions.ts', 'utf8')
const goLiveActions = readFileSync('app/admin/platform/go-live/actions.ts', 'utf8')

describe('platform go-live admin flow', () => {
  it('evaluates production readiness with the authenticated platform-admin actor', () => {
    expect(page).toContain('getCompanyProductionReadiness(companyId, { checkedBy: admin.userId, readOnly: true })')
    expect(page).not.toContain('getCompanyProductionReadiness(companyId),')
  })

  it('fails closed in the UI instead of crashing the whole company go-live page', () => {
    expect(page).toContain('safeLoad<ProductionReadinessResult>')
    expect(page).toContain('Ingen produktionsändring har gjorts.')
    expect(page).toContain('Det gick inte att kontrollera om bolaget är redo')
    expect(page).toContain('Webb & Mina sidor kunde inte verifieras')
    expect(page).toContain('Det gick inte att hämta underlagen för drift')
  })

  it('keeps production mutation actions actor-bound and readiness-gated', () => {
    expect(actorActions).toContain('getCompanyProductionReadiness(companyId, { checkedBy: admin.userId, persist: true })')
    // Drift sätts bara från driftsidan (1.16e).
    expect(actorActions).not.toMatch(/targetState: 'live'|activateLive/)
    expect(actorActions).toContain('readiness.blockingIssues.length > 0')
  })

  it('keeps website verification and evidence writes platform-admin bound', () => {
    expect(goLiveActions).toContain('requirePlatformAdminActionAccess()')
    expect(goLiveActions).toContain('provisionTenantWebsiteIntegration')
    expect(goLiveActions).toContain("confirmation') !== 'APPROVE EVIDENCE'")
    expect(goLiveActions).toContain('logAdminActionAndUsage')
  })

  it('presents the dependency-safe repeatable operator path before advanced controls', () => {
    // Step labels were renamed in "Fix tenant sales gating and simplify
    // production approval"; the four-step path and both panels are unchanged.
    expect(page).toContain('1. Kontrollera bolaget')
    expect(page).toContain('2. Gör en provkörning')
    expect(page).toContain('3. Godkänn driftstart')
    expect(page).toContain('4. Kundintag är separat')
    expect(page).toContain('<CertificationEvidencePanel')
    expect(page).toContain('<TenantWebsiteGoLivePanel')
    expect(page).toContain('Felsökning, tidigare uppgifter och provresultat')
  })
})
