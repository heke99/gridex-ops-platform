import { expect, it } from 'vitest'
import nextConfig from '../next.config'

type Context = Parameters<NonNullable<typeof nextConfig.webpack>>[1]

function configure(dev: boolean, isServer: boolean, parallelism?: number) {
  const input = {
    cache: { type: 'filesystem' },
    parallelism,
    optimization: { splitChunks: { cacheGroups: { framework: { priority: 40 } } } },
  }
  const expected = structuredClone(input)
  const output = nextConfig.webpack!(input, { dev, isServer } as Context)
  return { expected, output }
}

it.each([false, true])('lämnar utvecklingsbygget oförändrat, isServer=%s', isServer => {
  const { expected, output } = configure(true, isServer, 100)
  expect(output).toEqual(expected)
})

it.each([false, true])('begränsar produktionsbygget utan att höja en lägre gräns, isServer=%s', isServer => {
  for (const [current, limit] of [[undefined, 4], [100, 4], [2, 2]] as const) {
    const { expected, output } = configure(false, isServer, current)
    expect(output.cache).toBe(false)
    expect(output.parallelism).toBe(limit)
    const groups = output.optimization.splitChunks.cacheGroups
    expect(groups.framework).toEqual(expected.optimization.splitChunks.cacheGroups.framework)
    if (isServer) expect(groups).not.toHaveProperty('gridexNavigationCache')
    else expect(groups.gridexNavigationCache).toMatchObject({ name: 'gridex-navigation-cache', chunks: 'all' })
  }
})
