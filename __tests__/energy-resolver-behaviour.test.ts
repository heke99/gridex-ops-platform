import { expect, it, vi } from 'vitest'
import { runEnergyResolution } from '@/lib/website/customerApplicationCore'
import { processWebsiteApplicationIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'
import { safeSvkServiceUrl, DEFAULT_SVK_GRID_AREA_LAYER_ID } from '@/lib/energy/svkGeometryImport'

const { context, resolve, lookup, check, save } = vi.hoisted(() => ({
  context: vi.fn(), resolve: vi.fn(), lookup: vi.fn(), check: vi.fn(), save: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-operations/customerSiteProcessContext', () => ({ resolveCustomerSiteProcessContext: context }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformation', () => ({ requestMissingFacilityInformation: lookup }))
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ checkSupplierSwitchReadiness: check }))
vi.mock('@/lib/energy/resolver', () => ({ resolveEnergyContext: resolve, normaliseGridAreaCode: (code:string) => code ?? null }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId:null,warnings:[] }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{
  rpc: async () => ({error:null}),
  from: () => ({
    select(){return this},eq(){return this},in(){return this},order(){return this},limit(){return this},or(){return this},
    maybeSingle:async () => ({data:null}), update(value:unknown){save(value);return this},
  }),
} }))
const scope = {companyId:'company',customerId:'customer',siteId:'site'}
it('webbansökan skickar rätt adress och för nätägare och elområde vidare till anläggningen', async () => {
  resolve.mockResolvedValueOnce({gridAreaCode:'ABC',gridOwnerId:'owner',priceArea:'SE3',resolutionStatus:'facility_verified',
    automationAllowed:true, warnings:[],sourceChain:[],gridOwnerVerificationStatus:'verified'})
  const result = await runEnergyResolution({companyId:scope.companyId, customerId:scope.customerId, customerSiteId:scope.siteId,
    client:{} as never, body:{ site:{street:'Testvägen 2',postal_code:'11122',city:'Testby'} } as never })
  expect(resolve).toHaveBeenCalledWith(expect.objectContaining({companyId:'company', customerSiteId:'site',street:'Testvägen 2',postalCode:'11122'}))
  expect(result.body.site).toMatchObject({grid_owner_id:'owner',price_area_code:'SE3',grid_area_code:'ABC'})
})
it('väljer rätt kartlager och avslår en annan karttjänst', () => {
  expect(new URL(safeSvkServiceUrl(undefined)).pathname).toBe('/L8WLzcxhwLqd80Jx/ArcGIS/rest/services/Natomraden_250526/FeatureServer')
  expect(DEFAULT_SVK_GRID_AREA_LAYER_ID).toBe(3)
  expect(() => safeSvkServiceUrl('https://example.invalid/FeatureServer')).toThrow()
})
it.each([['sent',false],['not_needed',false],['not_needed',true]] as const)('preliminär nätägare får aldrig utlösa byte, %s och komplett anläggning %s', async (status,facilityReady) => {
  lookup.mockClear()
  context.mockResolvedValueOnce({contractReady:true,authorizationReady:true,gridOwnerId:'owner',gridOwnerReady:false,facilityReady,blockers:[],warnings:[]})
  if (!facilityReady && status === 'not_needed') {
    context.mockResolvedValueOnce({contractReady:true,authorizationReady:true,gridOwnerId:'owner',gridOwnerReady:false,facilityReady:true,blockers:[],warnings:[]})
  }
  lookup.mockResolvedValue({status,requestId:'request',blockers:[],nextAction:{message:'Handläggning'}})
  const result = await processWebsiteApplicationIntake(scope)
  expect(lookup).toHaveBeenCalledTimes(facilityReady ? 0 : 1)
  expect(result.nextAction).toBe(status === 'sent' ? 'wait_for_grid_owner' : 'review_blocker')
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({next_action:result.nextAction}))
  expect(check).not.toHaveBeenCalled()
})
