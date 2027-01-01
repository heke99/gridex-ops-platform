import { relative } from 'node:path'
import { BaseSequencer, type TestSpecification } from 'vitest/node'
import timing from './native-proofs-ci-times.json'

// Disjoint partitions of the long H suite. The receipt validates the entire
// collected name set in each partition and requires exactly one pass per case.
const first = 'actual H08 original|public H08'
const second = 'public H05 (refuses|without)'
export const patterns = [
  new RegExp(first),
  new RegExp(`^(?!.*(?:${first})).*(?:${second})`),
  new RegExp(`^(?!.*(?:${first}|${second}))`),
]

export function allocate(files: string[], count: number) {
  const weights: Record<string, number> = timing.seconds
  const bins = Array.from({ length: count }, () => ({ seconds: 0, files: [] as string[] }))
  if (files.includes(timing.split)) {
    if (count < timing.parts || timing.parts !== patterns.length) throw Error('native_split_count')
    for (const [index, bin] of bins.slice(0, timing.parts).entries()) {
      bin.files.push(timing.split)
      bin.seconds = timing.partSeconds[index]
    }
  }
  const weight = (file: string) => weights[file] ?? 60
  for (const file of files.filter(f => f !== timing.split).sort().sort((a,b) => weight(b) - weight(a))) {
    const bin = bins.reduce((a,b) => a.seconds <= b.seconds ? a : b)
    bin.files.push(file)
    bin.seconds += weight(file)
  }
  return bins
}

export class NativeSequencer extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const shard = this.ctx.config.shard
    if (!shard || shard.count !== 8) return super.shard(specs)
    const file = (spec: TestSpecification) => relative(this.ctx.config.root, spec.moduleId).replaceAll('\\', '/')
    const bin = allocate(specs.map(file), shard.count)[shard.index - 1]
    return specs.filter(spec => {
      if (!bin.files.includes(file(spec))) return false
      if (file(spec) === timing.split) spec.testNamePattern = patterns[shard.index - 1]
      return true
    })
  }
}
