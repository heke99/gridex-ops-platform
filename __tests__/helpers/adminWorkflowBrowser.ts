// r4456: PM.02, PM.08, NY.68 (17.4)
import { resolve } from 'node:path'
import { chromium, type Page } from '@playwright/test'
import { rolldown } from 'rolldown'
import { expect } from 'vitest'

export const origin = 'https://offline.invalid'
export const localChromium = process.env.GRIDEX_LOCAL_CHROMIUM
export async function offlineAdmin(
  content: (url: URL) => Promise<string>,
  run: (page: Page) => Promise<void>,
) {
  const browser = await chromium.launch({ executablePath: localChromium,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  try {
    const context = await browser.newContext({ locale: 'sv-SE', offline: true, serviceWorkers: 'block' })
    const errors: string[] = []
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', error => errors.push(error.message))
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin || request.method() !== 'GET' || !request.isNavigationRequest()) {
        errors.push(request.resourceType())
        return route.abort()
      }
      try {
        const html = await content(url)
        await route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html lang="sv"><body>' + html + '</body></html>' })
      } catch (e) {
        errors.push(String(e))
        await route.abort()
      }
    })
    try { await run(page) } finally { expect(errors).toEqual([]) }
  } finally { await browser.close() }
}

// Compile the real React form in memory. Server actions cross a Playwright binding,
// never HTTP. Internal links are ordinary browser navigations so Back is genuine.
export async function clientScript(panel: 'proposal' | 'approval' | 'registry' | 'recipients' | 'issuer') {
  const root = resolve('components/admin')
  const entry = resolve(root, 'offline-admin-entry.tsx')
  const sources: Record<string, string> = {
    [entry]: `import {createRoot} from 'react-dom/client'
      import ${{ proposal: "Panel from './production/ProductionProposal'", approval: "{ProductionApprovalPanel as Panel} from './go-live/ProductionApprovalPanel'", registry: "{ElectricityChangesPreview as Panel} from '../../app/admin/ediel/actors/review/ElectricityChangesPreview'", recipients: "Panel from '../../app/admin/ediel/certificate-trust/platform/RecipientCheckPanel'", issuer: "Review from '../../app/admin/ediel/certificate-trust/platform/IssuerReview'; const Panel=props=><Review {...props} revokeAction={input=>window.revoke(input)}/>" }[panel]}
      createRoot(document.querySelector('main')).render(<Panel {...window.props}/>)`,
    'next/link': "import { createElement } from 'react'; export default function Link({prefetch,...props}){return createElement('a',props)}",
    './proposalActions': 'export const reviewProductionProposal=(target,previous,form)=>window.proposal(target,previous,[...form])',
    './previewChangesAction': 'export const previewChangesAction=form=>window.compare([...form])',
    './confirmChangesAction': 'export const confirmChangesAction=form=>window.confirmChanges([...form])',
    './recipient-actions': `
      export const prepareRecipientStepsAction=()=>window.prepareList()
      export const runRecipientStepAction=item=>window.runStep(item)
      export const readRecipientReceiptAction=id=>window.readReceipt(id)`,
    '@/app/admin/platform/go-live/approval-actions': `
      export const approveCompanyProductionAction=async form=>{location.assign(await window.approve([...form]))}
      export const completeCompanyProductionApprovalAction=()=>{throw Error('unexpected_completion')}
      export const resumeCompanyProductionAction=()=>{throw Error('unexpected_resume')}`,
    '@/lib/supabase/service': 'export const supabaseService={}',
    '@/lib/ediel/capabilityFingerprint': 'export const currentEdielCapabilityFingerprint=()=>{throw Error("server_only")}',
    // The real approval action runs on the server through the binding above.
    // Its lazy attestation reader must never run in the browser bundle.
    './productionAttestation': `
      export const pendingMeteringAccess=()=>{throw Error('server_only')}
      export const readProductionAttestation=()=>{throw Error('server_only')}`,
    '@/lib/ediel/verifiedGridOwnerRoutes': 'export const syncVerifiedGridOwnerRoutes=()=>{throw Error("server_only")}',
  }
  const build = await rolldown({
    input: entry, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': '"production"' } },
    plugins: [{
      name: 'local-action-bindings',
      resolveId(source) {
        if (Object.hasOwn(sources, source)) return source
        if (source.startsWith('@/')) return resolve(source.slice(2) + '.ts')
      },
      load(id) { return sources[id] },
    }],
  })
  try {
    const { output } = await build.generate({ format: 'iife' })
    return output[0].code
  } finally { await build.close() }
}

export function clientPage(props: unknown, script: string) {
  return '<main></main><script>window.props=' + JSON.stringify(props).replaceAll('<', '\\u003c') +
    ';' + script.replaceAll('</script>', '<\\/script>') + '</script>'
}
