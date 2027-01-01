// Vitest IDs distinguish parameter rows even when their printed titles coincide.
import { writeFileSync } from 'node:fs'

export default class CaseIds {
  onTestRunEnd(modules, errors, reason) {
    if (reason !== 'passed' || errors.length) return
    const ids = []
    for (const suite of modules) {
      for (const test of suite.children.allTests()) {
        if (test.result().state !== 'passed') throw Error('case_not_passed')
        ids.push(test.id)
      }
    }
    writeFileSync(process.env.CASE_IDS, JSON.stringify(ids), {flag: 'wx'})
  }
}
