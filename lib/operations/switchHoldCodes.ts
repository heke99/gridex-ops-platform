/** The request itself is on hold. The reason is its own and says nothing about an answer from the grid owner. */
export const SWITCH_ON_HOLD_CODE = 'supplier_switch_on_hold'

/** A hold that staff have released: every other reason is still evaluated before the switch continues. */
export const STAFF_HOLD_RELEASED_SOURCE = 'staff_hold_released'

/** The first day to send has not come yet: the switch waits in the queue and is sent when the window opens. */
const SEND_WINDOW_NOT_OPEN_CODES = new Set(['supplier_switch_send_window_too_early', 'supplier_switch_send_window_not_open'])
export function isSendWindowNotOpen(code: string): boolean {
  return SEND_WINDOW_NOT_OPEN_CODES.has(code)
}
