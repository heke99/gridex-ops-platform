import { readFile } from 'node:fs/promises'
import { compile } from '@tailwindcss/node'
import type { Locator, Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { renderToReadableStream } from 'react-dom/server'
import { createElement, type ReactNode } from 'react'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { expect, vi } from 'vitest'
import { offlineAdmin, origin } from './adminWorkflowBrowser'

// Axe kan lämna färger utan bedömning, bland annat ledtexter och fältramar.
// Låt Chromium blanda även Tailwinds oklch-färger mot elementens bakgrunder.
async function checkContrast(page: Page) {
  const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
  expect(result.passes.some(rule => rule.id === 'color-contrast')).toBe(true)
  expect.soft(result.violations.flatMap(v => v.nodes.map(n => n.target))).toEqual([])
  const measured = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    function luminance() {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, value => {
        const c = value / 255
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
      })
      return .2126 * r + .7152 * g + .0722 * b
    }
    function paint(color: string, opacity = 1) {
      ctx.globalAlpha = opacity
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    const issues: string[] = []
    let fields = 0, texts = 0
    for (const el of document.querySelectorAll<HTMLElement>('main *')) {
      const field = el.matches('input:not([type="hidden"]),select')
      if (!field && !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent?.trim())) continue
      if (!el.checkVisibility({ visibilityProperty: true }) || el.getBoundingClientRect().height <= 1) continue
      const style = getComputedStyle(el)
      const layers: string[] = []
      for (let layer: HTMLElement | null = el; layer; layer = layer.parentElement) {
        layers.unshift(getComputedStyle(layer).backgroundColor)
      }
      function check(color: string, limit: number, kind: string, opacity = 1) {
        paint('white')
        for (const layer of layers) paint(layer)
        const background = luminance()
        paint(color, opacity)
        const value = luminance()
        const ratio = (Math.max(value, background) + .05) / (Math.min(value, background) + .05)
        if (ratio < limit) issues.push([kind, el.getAttribute('name') ?? el.innerText.slice(0, 40), ratio.toFixed(2)].join(' '))
      }
      const large = parseFloat(style.fontSize) >= (Number(style.fontWeight) >= 700 ? 18.67 : 24)
      check(style.color, large ? 3 : 4.5, 'Text')
      texts++
      if (field && el.matches('.case-filter-field')) {
        fields++
        check(style.borderTopColor, 3, 'Ram')
        if (el.hasAttribute('placeholder')) {
          const hint = getComputedStyle(el, '::placeholder')
          check(hint.color, 4.5, 'Ledtext', Number(hint.opacity))
        }
      }
    }
    return { fields, texts, issues }
  })
  console.log('Kontrast', page.viewportSize()!.width, measured.texts, 'texter,', measured.fields, 'fält')
  expect(measured.fields).toBeGreaterThanOrEqual(5)
  expect.soft(measured.issues).toEqual([])
}

async function checkForm(page: Page, form: Locator) {
  const controls = form.locator('input:not([type="hidden"]),select,button,a[href]')
  await controls.first().focus()
  await page.keyboard.press('Shift+Tab')
  const count = await controls.count()
  for (let i = 0; i < count; i++) {
    // T.ex. datum har flera interna tabbstopp.
    const control = controls.nth(i)
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press('Tab')
      if (await control.evaluate(el => document.activeElement === el)) break
    }
    expect(await control.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return document.activeElement === el && rect.left >= -1 && rect.right <= innerWidth + 1 &&
        parseFloat(style.outlineWidth) >= 2 && style.outlineStyle !== 'none'
    }), await control.evaluate(el => el.getAttribute('name') ?? el.textContent ?? '')).toBe(true)
  }
}

export async function checkCaseFilters(customer: string, grid: string,
  render: (isCard: boolean, query: Record<string, string>) => Promise<ReactNode>) {
  const styles = await compile(await readFile('app/globals.css', 'utf8'), { base: process.cwd(), onDependency() {} })
  const card = '/admin/customers/' + customer
  const router = { push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), bfcacheId: 'filter' }
  await offlineAdmin(async url => {
    expect([card, '/admin/arenden']).toContain(url.pathname)
    const page = await render(url.pathname === card, Object.fromEntries(url.searchParams))
    const stream = await renderToReadableStream(createElement(AppRouterContext.Provider, { value: router }, page))
    const html = await new Response(stream).text()
    const css = styles.build([...html.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].split(/\s+/)))
    return `<style>${css}html{scroll-behavior:auto !important}</style><main class="admin-saas-shell admin-saas-content">${html}</main>`
  }, async page => {
    page.setDefaultTimeout(15000)
    const check = async () => {
      const width = page.viewportSize()!.width
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await checkContrast(page)
    }
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 960 })
      await page.goto(origin + card + '?tab=cases')
      expect(await page.getByText('Visa alla 23 i Ärenden').count()).toBe(1)
      await check()
      const filter = page.getByRole('form', { name: 'Filtrera kundens ärenden' })
      await checkForm(page, filter)
      await filter.locator('[name=flik]').selectOption('atgard')
      await filter.locator('[name=typ]').selectOption('matvarden')
      await filter.locator('[name=sok]').fill('mätserie')
      await filter.locator('[name=natagare]').selectOption(grid)
      for (const name of ['fran', 'till']) await filter.locator('[name=' + name + ']').fill('2026-11-07')
      await filter.getByRole('button').press('Enter')
      await page.waitForURL(/sok=/)
      await check()
      expect(await page.getByText('Visa alla 21 i Ärenden').count()).toBe(1)
      await page.getByText('Visa och filtrera alla mätvärden').click()
      await page.waitForURL(/matsida=/)
      const values = page.locator('#matserier')
      await checkForm(page, values.locator('form'))
      await values.locator('[name=matmanad]').fill('2026-11')
      await values.locator('[name=matpunkt]').selectOption({ index: 1 })
      await values.locator('[name=matslag]').selectOption('production')
      await values.getByRole('button').press('Enter')
      await page.waitForURL(/matslag=production/)
      expect(await values.innerText()).toContain('Inga mätvärden på den här sidan.')
      await values.locator('[name=matslag]').selectOption('consumption')
      await values.getByRole('button').press('Enter')
      await page.waitForURL(/matslag=consumption/)
      await check()
      expect(await values.locator('tbody tr').count()).toBe(48)
      await values.getByText('Nästa').click()
      await page.waitForURL(/matsida=2/)
      expect(await values.locator('tbody tr').count()).toBe(1)
      expect(await values.locator('tbody tr').innerText()).toContain('1,25')
      expect(await filter.locator('[name=sok]').inputValue()).toBe('mätserie')
      await page.getByText('Visa alla 21 i Ärenden').click()
      await page.waitForURL(/admin\/arenden/)
      await check()
      const list = page.getByRole('form', { name: 'Filtrera ärenden' })
      await checkForm(page, list)
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
        kund: customer, typ: 'matvarden', sok: 'mätserie', natagare: grid, fran: '2026-11-07', till: '2026-11-07',
      })
      const matches = page.locator('li').filter({ hasText: 'Kontrollera mätserie' })
      expect(await matches.count()).toBe(21)
      await list.locator('[name=sok]').fill('mätserie 21')
      await list.getByRole('button').press('Enter')
      await page.waitForURL(url => url.searchParams.get('sok') === 'mätserie 21')
      await check()
      expect(await matches.count()).toBe(1)
      expect(await matches.innerText()).toContain('Kontrollera mätserie 21')
      expect(new URL(page.url()).searchParams.get('kund')).toBe(customer)
    }
  })
}
