import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validA4Receipt } from './lib/staging-draft-safety.mjs'

const { RUNNER_TEMP, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, A4_APPROVED_SHA } = process.env
if (!RUNNER_TEMP || GITHUB_SHA !== A4_APPROVED_SHA || GITHUB_RUN_ATTEMPT !== '1') throw Error('A4_RECEIPT_CONTEXT')
const path = join(RUNNER_TEMP, 'a4-receipt.json')
const info = lstatSync(path)
if (!info.isFile() || info.size > 2048 ||
    !validA4Receipt(readFileSync(path, 'utf8'), GITHUB_SHA, GITHUB_RUN_ID)) throw Error('A4_RECEIPT_INVALID')
