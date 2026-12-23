// Ellagen (1997:857) upphör 2027-01-01 (SFS 2026:1282 2 §). Texter till kund och personal får inte
// peka på den ensam; samma regler står i elmarknadslagen (2026:1281) 12 kap. 8, 15, 28 och 30 §§.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { AgreementSummarySection } from '@/components/customer-contracts/AgreementSummaryView'
import { breakFeeProblem } from '@/lib/pricing/breakFeePolicy'

/** Files whose texts choose the law by date, or whose value is a stored legal basis. */
const DATE_CONTROLLED = new Set(['lib/customer-legal/records.ts', 'lib/customer-legal/complaintBlock.ts', 'lib/billing/invoiceLegalInformation.ts'])

it('ingen text i appen pekar bara på ellagen', () => {
  const files = execFileSync('git', ['grep', '-liE', 'ellagen|1997:857', '--', 'app', 'lib', 'components'], { encoding: 'utf8' })
    .split('\n').filter((file) => /\.tsx?$/.test(file) && !file.startsWith('lib/ediel/') && !DATE_CONTROLLED.has(file))
  const found: string[] = []
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
        if (/ellagen|1997:857/i.test(node.text) && !/elmarknadslagen/i.test(node.text)) found.push(`${file}: ${node.text.trim()}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  expect(found).toEqual([])
})

it('avtalssammanfattningen till kunden säger enligt lag', () => {
  const html = renderToStaticMarkup(createElement(AgreementSummarySection, { summary: { items: [], rights: ['Du har rätt att byta elleverantör.'] } as never }))
  expect(html).toContain('Dina rättigheter enligt lag</h3>')
  expect(html).not.toContain('ellagen')
})

it('brytavgiftens stopp är kvar utan paragraf', () => {
  expect(breakFeeProblem({ breakFeeSek: 100, contractType: 'variable_monthly', bindingMonths: 12 })).toMatch(/^Enligt lag får brytavgift bara finnas i avtal där elen helt eller delvis har fast pris\./)
  expect(breakFeeProblem({ breakFeeSek: 100, contractType: 'fixed', bindingMonths: null })).toMatch(/^Enligt lag får brytavgift bara finnas i tidsbestämda avtal\./)
})

it('webbplatsens API-beskrivning och driftstoppet nämner ingen upphävd lag', async () => {
  expect(readFileSync('docs/openapi/website-integration-v1.json', 'utf8')).not.toMatch(/ellagen/i)
  const db = new PGlite()
  await db.exec(`create table public.companies(id uuid); create table public.company_payment_method_settings(company_id uuid, methods text[]);`)
  await db.exec(readFileSync('supabase/migrations/20261231991600_company_activation_message_neutral_law.sql', 'utf8'))
  await db.exec('create trigger t before insert on public.companies for each row execute function public.gridex_company_activation_payment_methods_v1()')
  await expect(db.query('insert into public.companies values (gen_random_uuid())')).rejects.toThrow(/minst två betalsätt under Bolagsinställningar, Betalsätt\. Lagen kräver att/)
  await db.close()
})
