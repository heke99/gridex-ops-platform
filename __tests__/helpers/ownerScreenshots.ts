// Endast för den syntetiska resan i offlineAdmin. Skriv inte till Git.
import { compile } from '@tailwindcss/node'
import type { Locator, Page } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { origin } from './adminWorkflowBrowser'

export type Shot = (name: string, element?: Locator) => Promise<void>

export async function ownerScreenshots(page: Page): Promise<Shot> {
  const out = process.env.GRIDEX_OWNER_SHOTS
  if (!out) return async () => {}
  await mkdir(out, { recursive: true })
  const styles = await compile(await readFile('app/globals.css', 'utf8'), { base: resolve('app'), onDependency() {} })
  return async (name, element) => {
    if (new URL(page.url()).origin !== origin || !/^[0-9]{2}-[a-z-]+$/.test(name)) throw Error('Ogiltig provbild')
    const classes = await page.evaluate(() => Array.from(document.querySelectorAll('[class]')).flatMap(el => [...el.classList]))
    const style = await page.addStyleTag({ content: styles.build(classes) + '\nbody{padding:24px;min-height:auto}' })
    const viewport = page.viewportSize()
    try {
      // En hel formulärdel måste få plats över den fastnålade knappraden.
      if (element && viewport) await page.setViewportSize({ ...viewport, height: 1800 })
      const options = { path: resolve(out, name + '.png'), animations: 'disabled' } as const
      if (element) await element.screenshot(options)
      else await page.screenshot({ ...options, fullPage: true })
    } finally {
      await style.evaluate(el => { el.parentNode?.removeChild(el) })
      if (element && viewport) await page.setViewportSize(viewport)
    }
  }
}
