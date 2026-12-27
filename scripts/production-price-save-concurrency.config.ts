import base from './r4456-concurrency.config'

// Same disposable PostgreSQL cluster and pg@8 as docs/ediel/samtidighetsprov.md.
const config = {
  ...base,
  test: { ...base.test, include: ['scripts/production-price-save-concurrency.test.ts'] },
}

export default config
