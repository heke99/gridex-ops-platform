import path from 'node:path'
import { createRequire } from 'node:module'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

const { balancedParts } = createRequire(import.meta.url)('./balanced-unit-parts.cjs') as {
  balancedParts: (files: readonly string[], count: number) => string[][]
}

/** --shard=n/m delar filerna efter uppmätt tid. Ordningen inom en del är Vitests egen. */
export class BalancedSequencer extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const { config } = this.ctx
    if (!config.shard) return specs
    const name = (spec: TestSpecification) => path.relative(config.root, spec.moduleId).split(path.sep).join('/')
    const chosen = new Set(balancedParts(specs.map(name), config.shard.count)[config.shard.index - 1])
    return specs.filter(spec => chosen.has(name(spec)))
  }
}
