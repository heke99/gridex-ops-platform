/// <reference types="vite/client" />
import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ComponentType } from 'react'

const loading = import.meta.glob<{default:ComponentType}>('../app/admin/**/loading.tsx')
it('har en synlig väntetext även när en underliggande sida har eget laddningstillstånd',async()=>{
  expect(loading).toHaveProperty(['../app/admin/loading.tsx'])
  for (const [file, load] of Object.entries(loading)) {
    const html = renderToStaticMarkup(createElement((await load()).default))
    expect(html,file).toMatch(/role="status"[^>]*>Hämtar [^<]+/)
  }
})
