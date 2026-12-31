import { execFileSync } from 'node:child_process'

/** DB01-arbetsflödet med den utflyttade kontrollen på sin plats. */
export const readDb01Workflow = () =>
  execFileSync('python3', ['scripts/ediel-db01/workflow_source.py'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
