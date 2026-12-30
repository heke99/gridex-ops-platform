// Körs av AT-41 i en egen process: tömmer utkorgen som arbetaren gör efter en omstart.
import { it } from 'vitest'
import { readFileSync } from 'node:fs'
import { tom } from './miljo'
it.skipIf(!process.env.AT41)('omstart', async () => { const { b } = JSON.parse(readFileSync('/tmp/sim-home/at41.json', 'utf8')); console.log(JSON.stringify((await tom(b)).results)) })
