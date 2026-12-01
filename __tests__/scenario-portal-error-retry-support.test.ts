// scenario: UI01.04, P06, K25
// The portal error boundary must offer "Försök igen" that calls Next's
// retry() (re-fetch of the same segment, e.g. the invoice list) rather than
// reset(), and a direct customer-service contact when the tenant has one.
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const support = vi.hoisted(() => ({ href: null as string | null }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useEffect: () => undefined,
}))
vi.mock('@/app/portal/supportContact', () => ({ usePortalSupportHref: () => support.href }))

import PortalError from '@/app/portal/error'

type Props = { onClick?: () => void; children?: ReactNode; type?: string }
function findButton(node: ReactNode): ReactElement<Props> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child)
      if (found) return found
    }
    return null
  }
  if (!isValidElement<Props>(node)) return null
  if (node.type === 'button') return node
  return findButton(node.props.children)
}

function renderBoundary(href: string | null) {
  support.href = href
  const retry = vi.fn()
  const reset = vi.fn()
  const props = { error: Object.assign(new Error('synthetic'), { digest: 'd1' }), retry, reset }
  const tree = (PortalError as unknown as (p: typeof props) => ReactElement)(props)
  return { tree, retry, reset }
}

it('Försök igen calls retry() once so the same list is fetched again', () => {
  const { tree, retry, reset } = renderBoundary(null)
  const button = findButton(tree)
  expect(button?.props.children).toBe('Försök igen')
  button!.props.onClick!()
  expect(retry).toHaveBeenCalledTimes(1)
  expect(reset).not.toHaveBeenCalled()
})

it('offers the tenant customer-service contact and never the technical error', () => {
  const html = renderToStaticMarkup(renderBoundary('mailto:kundservice@elbolag.example').tree)
  expect(html).toContain('href="mailto:kundservice@elbolag.example"')
  expect(html).toContain('kundservice')
  expect(html).not.toContain('synthetic')
  expect(html).not.toContain('d1')
})

it('shows no dead contact link when no verified contact exists', () => {
  expect(renderToStaticMarkup(renderBoundary(null).tree)).not.toContain('mailto:')
})
