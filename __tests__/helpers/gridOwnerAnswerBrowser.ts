import { resolve } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'
import { readAnswerPage, readAnswerView, searchAnswerPoints, sendAnswer, type AnswerInput } from '@/lib/ediel/answers/gridOwnerAnswer'

/** Kör det ordinarie formuläret mot samma PGlite-session som provets ägare.
 * Ersätter Next-transporten och visar en syntetisk mejllänk. Ingen server eller nätåtkomst. */
export async function answerInBrowser(executablePath: string, client: Parameters<typeof readAnswerView>[0], task: string, point: string, mobile: boolean) {
  const view = (await readAnswerView(client, task))!
  const reader = { isPlatformAdmin: false, canReadCustomer: true }
  const props = { view, page: await readAnswerPage(client, view, reader), isPlatformAdmin: false, now: new Date().toISOString() }
  const builds = await build({
    configFile: false, logLevel: 'error', resolve: { alias: { '@': resolve('.') } }, define: { 'process.env.NODE_ENV': '"development"' },
    build: { write: false, lib: { entry: 'browser-entry', formats: ['iife'], name: 'AnswerTest' } },
    plugins: [{
      name: 'answer-test', enforce: 'pre',
      resolveId: id => [resolve('browser-entry'), 'browser-entry', './answerActions', 'answer.css'].includes(id) ? resolve(id) : null,
      load: id => {
        if (id === resolve('browser-entry')) return `
          import 'answer.css'
          import React from 'react'
          import { createRoot } from 'react-dom/client'
          import AnswerForm from '@/app/admin/operations/tasks/AnswerForm'
          createRoot(document.querySelector('main')).render(React.createElement(AnswerForm, window.props))`
        if (id === resolve('answer.css')) return '@import "tailwindcss" source(none); @source "./app/admin/operations/tasks/AnswerForm.tsx";'
        if (id === resolve('./answerActions')) return `
          export const searchAnswerAction = window.search, sendAnswerAction = window.send,
            checkAgainAction = () => { throw Error() }, answeredElsewhereAction = () => { throw Error() }`
      },
    }],
  })
  const result = Array.isArray(builds) ? builds[0] : builds
  if (!result || !('output' in result)) throw new Error('Bygget av formuläret misslyckades')
  const browser = await chromium.launch({ executablePath })
  try {
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile })
    page.setDefaultTimeout(15000)
    const link = 'https://ops.example.invalid/admin/operations/tasks?taskId=' + task
    await page.route('**/*', route => {
      if (route.request().url() !== link) return route.abort()
      return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width, initial-scale=1"><main></main>' })
    })
    await page.exposeFunction('search', async (id: string, query: string) => {
      expect(id).toBe(task)
      return { ...await searchAnswerPoints(client, view, reader, query), message: 'Sökningen klar.' }
    })
    await page.exposeFunction('send', (id: string, choices: AnswerInput[]) => sendAnswer(client, id, choices))
    await page.setContent(`<a href="${link}">Svara nätägaren</a>`)
    await page.getByRole('link').click()
    await page.waitForURL(link)
    await page.evaluate(value => Object.assign(window, { props: value }) && true, props)
    for (const asset of result.output) {
      if (asset.type === 'asset' && asset.fileName.endsWith('.css')) await page.addStyleTag({ content: String(asset.source) })
      if (asset.type === 'chunk') await page.addScriptTag({ content: asset.code })
    }
    await page.getByRole('searchbox').fill(point)
    await page.getByRole('button', { name: 'Sök', exact: true }).click()
    await expect(page.getByText('Sökningen klar.')).toBeVisible()
    const manual = page.getByText('Visa bytet bland svaren')
    if (await manual.isVisible()) await manual.click()
    else await expect(page.getByText('Bytet visas bland svaren ovan.', { exact: false })).toBeVisible()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
    await page.getByRole('radio', { name: new RegExp('Koppla till bytet och godkänn Syntetisk Kund · ' + point + ' · start') }).check()
    await page.getByText('Granska svaret').click()
    await expect(page.getByRole('group', { name: 'Bekräfta svaret' })).toContainText('Ja, godkänt för')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByText('Skicka svaret').click()
    await expect(page.getByText('Svaret till nätägaren är klart och skickas via Ediel.')).toBeVisible({ timeout: 60_000 })
  } finally { await browser.close() }
}
