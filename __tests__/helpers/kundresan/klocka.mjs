// En gående klocka som testet kan flytta framåt. Samma klocka i testet och i databastråden,
// så att now() i databasen och Date i serverkoden alltid visar samma tid.
const Real = globalThis.Date
let offset = 0

class JourneyDate extends Real {
  constructor(...args) {
    if (args.length === 0) super(Real.now() + offset)
    else super(...args)
  }
  static now() { return Real.now() + offset }
}

/** Ställer klockan (millisekunder sedan 1970). Den går därefter vidare i verklig takt. */
export function setJourneyClock(ms) {
  offset = ms - Real.now()
  globalThis.Date = JourneyDate
}
export function restoreClock() { offset = 0; globalThis.Date = Real }
