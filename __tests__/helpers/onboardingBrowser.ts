// Endast lokal provserver. React återger sidorna, webbläsaren skickar deras
// formulär och samma serveråtgärder som i Next arbetar mot den lokala databasen.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { renderToReadableStream } from 'react-dom/server'
import { compile } from '@tailwindcss/node'
import { io } from './onboardingJourney'

export const guidePath = '/admin/ediel/ny-elhandlare'
export async function serveGuide(companyId: string) {
  const guide = (await import('@/app/admin/ediel/ny-elhandlare/page')).default
  const mandate = (await import('@/app/admin/ediel/ombud/page')).default
  const { ProductionApprovalPanel } = await import('@/components/admin/go-live/ProductionApprovalPanel')
  const { readProductionBlock, readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
  const { getCompanyProductionReadiness } = await import('@/lib/ediel/productionReadiness')
  const { default:CompanyBrpRegister,companyBrpFeedback,companyBrpDefaults } = await import('@/app/admin/ediel/signed-brp-declarations/company-register')
  const { listCompanyBrp } = await import('@/lib/ediel/production/brpRegister')
  const actions = [
    ...Object.values(await import('@/app/admin/ediel/signed-brp-declarations/actions')),
    ...Object.values(await import('@/app/admin/ediel/ny-elhandlare/actions')),
    ...Object.values(await import('@/app/admin/ediel/ny-elhandlare/area-actions')),
    ...Object.values(await import('@/app/admin/ediel/ombud/actions')),
    (await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')).createProductionRouteFromWizardAction,
    (await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction,
  ]
  // Samma formulärgränssnitt som React använder utan klientskript.
  actions.forEach((action,i) => Object.defineProperty(action, '$$FORM_ACTION', {
    configurable: true, value: () => ({ name:'onb', action:'/submit/'+i, method:'post', encType:'multipart/form-data' }),
  }))
  const compiler = await compile(readFileSync('app/globals.css','utf8'), { base:resolve('app'), onDependency() {} })
  const server = createServer(async (req,res) => {
    try {
      const url = new URL(req.url!, 'http://127.0.0.1')
      const params = Object.fromEntries(url.searchParams)
      const searchParams = Promise.resolve(params)
      if (req.method==='POST' && /^\/submit\/\d+$/.test(url.pathname)) {
        const chunks: Buffer[]=[]
        for await (const chunk of req) chunks.push(chunk)
        const form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':req.headers['content-type']!}}).formData()
        await actions[Number(url.pathname.slice(8))](form)
        throw Error('Omdirigeringen saknas')
      }
      const node = url.pathname===guidePath ? await guide({searchParams})
        : url.pathname==='/admin/ediel/signed-brp-declarations' ? CompanyBrpRegister({
          companyId,userId:io.user,canWrite:true,canReview:true,feedback:companyBrpFeedback(params),
          defaults:companyBrpDefaults(companyId,params),
          rows:await listCompanyBrp({companyId,actorUserId:io.user}),
        })
        : url.pathname==='/admin/ediel/ombud' ? await mandate({searchParams})
        : url.pathname==='/admin/platform/go-live/'+companyId ? ProductionApprovalPanel({
          companyId, readiness:await getCompanyProductionReadiness(companyId), block:await readProductionBlock(companyId),
          options:await readProductionActivationOptions(companyId,io.user),
        }) : null
      if (!node) {res.writeHead(404).end(); return}
      const stream = await renderToReadableStream(node)
      await stream.allReady
      const html = await new Response(stream).text()
      const css = compiler.build([...html.matchAll(/class="([^"]+)"/g)].flatMap(m=>m[1].split(/\s+/)))
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
      res.end('<!doctype html><html lang="sv"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style><body>'+html+'</body></html>')
    } catch (error) {
      const path=(error as {url?:string}).url
      if (path?.startsWith('/admin/')) res.writeHead(303,{Location:path}).end()
      else {console.error(error);res.writeHead(500).end('Provservern kunde inte visa sidan')}
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address = server.address()
  if (!address || typeof address==='string') throw Error('Ingen lokal port')
  return { origin:'http://127.0.0.1:'+address.port, close() {server.close();server.closeAllConnections()} }
}
