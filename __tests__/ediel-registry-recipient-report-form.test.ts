import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { rolldown } from 'rolldown'
import { expect, it } from 'vitest'
import ReportForm from '@/app/admin/ediel/certificate-trust/platform/recipients/ReportForm'
import { clientPage, localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'

const props = { action: '/rapport', label: 'Visa rapport' }
const waiting = 'Hämtar, det tar ungefär en minut.'

async function script() {
  const entry = resolve('components/admin/offline-report-entry.tsx')
  const source = `import {createRoot} from 'react-dom/client'
    import Form from '../../app/admin/ediel/certificate-trust/platform/recipients/ReportForm'
    createRoot(document.querySelector('main')).render(<Form {...window.props}/>)`
  const build = await rolldown({ input: entry,
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': '"production"' } },
    plugins: [{ name: 'entry', resolveId: id => id === entry ? id : undefined, load: id => id === entry ? source : undefined }] })
  try { return (await build.generate({ format: 'iife' })).output[0].code } finally { await build.close() }
}

it('is an ordinary read request that works before the script has loaded and shows no waiting text', () => {
  const html = renderToStaticMarkup(createElement(ReportForm, props))
  expect(html).toContain('method="get"')
  expect(html).toContain('<input type="hidden" name="visa" value="rapport"/>')
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).not.toContain(waiting)
  expect(html).not.toMatch(/ disabled/)
})

it.skipIf(!localChromium)('shows the waiting text and fetches the report once on a double click', async () => {
  const code = await script()
  const reads: string[] = []
  let release!: () => void
  const slow = new Promise<void>(done => { release = done })
  await offlineAdmin(async url => {
    if (url.pathname !== '/rapport') return clientPage(props, code)
    reads.push(url.search)
    await slow
    return '<p>Klar</p>'
  }, async page => {
    await page.goto(origin)
    await page.getByRole('button', { name: props.label }).waitFor()
    // Playwright väntar in sidbytet. Läs därför den gamla sidan inifrån under tiden.
    const shown = await page.evaluate(async () => {
      const button = document.querySelector('button')!
      const pause = () => new Promise(done => setTimeout(done, 200))
      let stopped = 0
      window.addEventListener('submit', event => { if (event.defaultPrevented) stopped += 1 })
      button.click()
      button.click()
      await pause()
      button.click()
      await pause()
      return { stopped, text: document.querySelector('[role=status]')!.textContent, disabled: button.getAttribute('aria-disabled') }
    })
    expect(shown).toEqual({ stopped: 2, text: waiting, disabled: 'true' })
    release()
    await page.getByText('Klar').waitFor()
    expect(reads).toEqual(['?visa=rapport'])
  })
}, 60_000)
