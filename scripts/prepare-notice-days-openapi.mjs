#!/usr/bin/env node
// Förbered avtalsvillkoren för nästa samordnade API-version. Läs bara källdokumenten.
// Utdata är ett provunderlag. Versionsnummer och releasefiler ändras först vid publicering.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function addNoticeDays(schema, name) {
  if (schema?.additionalProperties !== false || !schema.properties?.notice_months ||
      Object.hasOwn(schema.properties, 'notice_days')) {
    throw new Error('Unexpected notice period schema: ' + name)
  }
  schema.properties.notice_days = {
    type: 'integer', minimum: 1, maximum: 365,
    description: 'Notice in whole calendar days. Show this value as days when present. Do not convert it to months.',
  }
  // Ett prisalternativ har redan ett obligatoriskt heltal för månader. Äldre
  // erbjudanden, prisbilder och kundavtal kan också ha null.
  schema.allOf = [...(schema.allOf ?? []), {
    if: { required: ['notice_days'] },
    then: { properties: { notice_months: { enum: name === 'ContractPriceOption' ? [0] : [0, null] } } },
  }]
}

export function prepareNoticeDays(website, portal) {
  const { PublicContract, ContractPriceOption } = website.components.schemas
  addNoticeDays(ContractPriceOption, 'ContractPriceOption')
  addNoticeDays(PublicContract, 'PublicContract')
  addNoticeDays(PublicContract.properties.pricing_snapshot, 'pricing_snapshot')
  addNoticeDays(portal.components.schemas.CustomerContract, 'CustomerContract')
}


if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const output = process.argv[2]
  if (!output) throw new Error('Ange en ny katalog för lokala provfiler')
  const input = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/openapi/releases/2027-01-01.1')
  const files = ['website-integration-v1.json', 'customer-portal-v1.json']
  const documents = files.map(file => JSON.parse(fs.readFileSync(path.join(input, file), 'utf8')))
  prepareNoticeDays(...documents)
  fs.mkdirSync(output, { recursive: false })
  for (const [i, file] of files.entries()) {
    fs.writeFileSync(path.join(output, file), JSON.stringify(documents[i], null, 2) + '\n', { flag: 'wx' })
  }
}
