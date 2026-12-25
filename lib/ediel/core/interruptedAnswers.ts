import { AsyncLocalStorage } from "node:async_hooks";
import { EdielExecutionFailure } from "@/lib/ediel/core/failureDisposition";
import { PRODAT_MAX_BYTES } from "@/lib/ediel/prodat/prodatLargeMessage";

/** An answer that was stopped by a time limit or a lock is not a decision. The same message can be processed again: an
 * answer that already exists is kept, and only what is missing is made. */
export class InboundAnswerInterruptedError extends Error {
  constructor(cause: unknown) { super("inbound_answer_interrupted", { cause }); this.name = "InboundAnswerInterruptedError"; }
}

const CODES = new Set(["55P03", "57014", "40P01", "40001"]);
const TEXT = /(?:lock|statement) timeout|TimeoutError|AbortError|aborted due to timeout|fetch failed|(?:_validation_unconfirmed$)/;

export function isInterruption(error: unknown): boolean {
  let own = error;
  for (let depth = 0; own && depth < 6; depth += 1) {
    if (typeof own === "string") return TEXT.test(own);
    if (typeof own !== "object") return false;
    const { code, name, message, cause } = own as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (own instanceof InboundAnswerInterruptedError || CODES.has(String(code)) || TEXT.test(String(name)) || TEXT.test(String(message))) return true;
    own = cause;
  }
  return false;
}

const run = new AsyncLocalStorage<{ interrupted: unknown }>();

/** Called where an answer that failed only becomes an event on the message. */
export function noteFailedAnswer(error: unknown): void {
  const own = run.getStore();
  if (own && isInterruption(error)) own.interrupted ??= error;
}

/** Runs one processing and then the review that gives a person a task for what has no answer. An answer that was stopped
 * although the processing itself went through is an error of the call, so that nobody counts the message as done. */
export async function watchAnswers<T>(work: () => Promise<T>, review: (result: T | null) => Promise<void>): Promise<T> {
  const own = { interrupted: undefined as unknown };
  let result: T;
  try {
    result = await run.run(own, work);
  } catch (error) {
    // A security refusal writes nothing. Any other failure keeps its own error; a failed task is an event on the message.
    if (!(error instanceof EdielExecutionFailure)) await review(null).catch(() => undefined);
    throw error;
  }
  await review(result);
  if (own.interrupted) throw new InboundAnswerInterruptedError(own.interrupted);
  return result;
}

const LARGE = PRODAT_MAX_BYTES / 16;
let lastLarge: Promise<unknown> = Promise.resolve();
let largeWaiting = 0;
const small = new Set<Promise<unknown>>();

/** Reading a large message keeps the process busy for seconds, and the short time limits of the other messages run out
 * meanwhile. A large message is therefore processed alone in its process. `waited` tells that others went first. */
export function takeTurn<T>(raw: string | null | undefined, work: (waited: boolean) => Promise<T>): Promise<T> {
  const large = (raw?.length ?? 0) > LARGE, waited = largeWaiting > 0 || large && small.size > 0;
  const before = waited ? Promise.all(large ? [lastLarge, ...small] : [lastLarge]) : null;
  const own = before ? before.then(() => work(true)) : work(false);
  const done: Promise<unknown> = own.then(() => undefined, () => undefined).then(() => { if (large) largeWaiting -= 1; else small.delete(done); });
  if (large) { largeWaiting += 1; lastLarge = done; } else small.add(done);
  return own;
}

/** Reads one message and processes it when it is its turn. `beforeWait` comes first when that can take long, so that a
 * message whose processing is cut off has its task. What was read before a wait is read again after it. */
export async function readInTurn<M extends { raw_payload?: string | null } | null, T>(read: () => Promise<M>, beforeWait: (message: M) => Promise<void>, work: (message: M) => Promise<T>): Promise<T> {
  const message = await read();
  if ((message?.raw_payload?.length ?? 0) > LARGE || largeWaiting > 0) await beforeWait(message);
  return takeTurn(message?.raw_payload, async (waited) => work(waited ? await read() : message));
}
