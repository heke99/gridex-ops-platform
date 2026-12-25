import { readFile } from 'node:fs/promises'
import { compile } from '@tailwindcss/node'
import { chromium, type Page } from 'playwright'
import { expect } from 'vitest'

// Exercise browser-native navigation of rendered admin content without any server,
// hydration, external styles, requests or real submissions.
export async function checkAdminPages(executablePath: string, fixtures: { name: string; html: string }[]) {
  const styles = await compile(await readFile('app/globals.css', 'utf8'), { base: process.cwd(), onDependency() {} })
  const classes = fixtures.flatMap(({ html }) => [...html.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].split(/\s+/)))
  const css = styles.build(classes)
  const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  try {
    const context = await browser.newContext({ locale: 'sv-SE', reducedMotion: 'reduce', offline: true })
    await context.route('**/*', route => route.abort())
    for (const { name, html } of fixtures) {
      const page = await context.newPage()
      await page.setViewportSize({ width: 320, height: 640 })
      await page.setContent('<!doctype html><html lang="sv"><head><style>' + css +
        '</style></head><body class="admin-saas-shell"><main id="admin-main" tabindex="-1" class="admin-saas-content min-w-0 flex-1">' + html + '</main></body></html>')
      expect.soft(await page.getByRole('main').count(), name).toBe(1)
      await tabThrough(page, name)
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 640 })
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect.soft(overflow, name + ' vid ' + width).toBe(0)
      }
      await page.close()
    }
  } finally { await browser.close() }
}

async function tabThrough(page: Page, name: string) {
  const controls = 'a[href],summary,button:enabled,input:enabled:not([type=hidden]),select:enabled,textarea:enabled,[tabindex="0"]'
  const count = await page.locator(controls).evaluateAll(elements => {
    elements.forEach((element, index) => element.setAttribute('data-tab-test', String(index)))
    return elements.length
  })
  const reached = new Set<number>()
  for (let i = 0; i < count * 8 && reached.size < count; i++) {
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(() => {
      const current = document.activeElement as HTMLElement
      const style = getComputedStyle(current)
      return { id: current.dataset.tabTest, tag: current.tagName,
        outline: style.outlineStyle, label: current.closest('label')?.textContent?.trim() || current.getAttribute('aria-label') }
    })
    if (!focused.id || reached.has(Number(focused.id))) continue
    reached.add(Number(focused.id))
    await expect.poll(() => page.evaluate(() => {
      const current = document.activeElement as HTMLElement
      const rect = current.getBoundingClientRect()
      return current.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), { timeout: 1000, message: name + ' synligt fokus ' + focused.id }).toBe(true)
    expect.soft(focused.outline, name + ' ' + focused.id).not.toBe('none')
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(focused.tag)) expect.soft(focused.label, name).toBeTruthy()
    if (focused.tag === 'SUMMARY') await page.keyboard.press('Enter')
  }
  expect.soft(reached.size, name + ' med Tab').toBe(count)
  if (count > 1) {
    await page.keyboard.press('Shift+Tab')
    expect.soft(await page.evaluate(() => document.activeElement?.tagName), name).not.toBe('BODY')
  }
}
