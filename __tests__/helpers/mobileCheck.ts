import { readFile } from 'node:fs/promises'
import { compile } from '@tailwindcss/node'
import { expect } from 'vitest'
import { offlineAdmin, origin } from './adminWorkflowBrowser'

export async function mobileCheck(html: string, admin = true) {
  const styles = await compile(await readFile('app/globals.css', 'utf8'), { base: process.cwd(), onDependency() {} })
  const classes = [...html.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].split(/\s+/))
  const css = styles.build(classes)
  await offlineAdmin(async () => `<style>${css}</style><main class="${admin ? 'admin-saas-shell admin-saas-content' : ''}">${html}</main>`, async page => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(origin)
    await page.addStyleTag({ content: 'html { scroll-behavior: auto !important }' })
    const layout = await page.evaluate(() => {
      const shown = (el: HTMLElement) => el.checkVisibility() && el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
      const available = Array.from(document.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,summary,[tabindex]'))
        .filter(el => shown(el) && el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]'))
      const controls = available.filter(el => {
        if (!(el instanceof HTMLInputElement && el.type === 'radio' && el.name)) return true
        const group = available.filter((other): other is HTMLInputElement => other instanceof HTMLInputElement
          && other.type === 'radio' && other.name === el.name && other.form === el.form)
        return (group.find(other => other.checked) ?? group[0]) === el
      })
      controls.forEach((el, i) => { el.dataset.mobileOrder = String(i) })
      return {
        count: controls.length,
        width: document.documentElement.scrollWidth,
        unnamed: controls.filter(el => !(el.innerText.trim() || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')
          || el.title || ('labels' in el && (el as HTMLInputElement).labels?.length))).map(el => el.tagName + ':' + el.getAttribute('name')),
      }
    })
    expect(layout.count).toBeGreaterThan(0)
    expect.soft(layout.width).toBe(375)
    expect.soft(layout.unnamed).toEqual([])
    const seen = new Set<string>()
    for (let n = 0; n < layout.count * 6 + 1; n++) {
      await page.keyboard.press('Tab')
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return { order: el.dataset.mobileOrder, left: rect.left, right: rect.right,
          marked: parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none' }
      })
      if (focus.order === undefined) continue
      expect.soft(focus.marked, 'Fokus ' + focus.order).toBe(true)
      expect.soft(focus.left).toBeGreaterThanOrEqual(-1)
      expect.soft(focus.right).toBeLessThanOrEqual(376)
      seen.add(focus.order)
      if (seen.size === layout.count) break
    }
    expect(seen.size).toBe(layout.count)
    await page.keyboard.press('Shift+Tab')
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  })
}
