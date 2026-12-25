// r4456: 18.1
// A running local clock per isolated worker. Explicit instants and timers retain
// their normal semantics. Individual tests can still supply their own clocks.
const NativeDate = globalThis.Date
const start = new NativeDate(process.env.MARKET_DAY + 'T00:15:00')
const offset = start.getTime() - NativeDate.now()
const now = () => NativeDate.now() + offset
globalThis.Date = new Proxy(NativeDate, {
  get(target, prop, receiver) {
    return prop === 'now' ? now : Reflect.get(target, prop, receiver)
  },
  apply() {
    return new NativeDate(now()).toString()
  },
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length ? args : [now()], newTarget)
  },
})
if (new Date().toLocaleDateString('sv-SE') !== process.env.MARKET_DAY ||
    new Date(Date.now()).getHours() !== 0) {
  throw new Error('Fel provdygn i svensk tid')
}
