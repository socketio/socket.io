import debugModule from "debug";

const debug = debugModule("socket.io:middleware");

/**
 * Runs a middleware registered with `io.use()` or `socket.use()`.
 *
 * Like the Engine.IO middlewares, the first outcome wins: a call to `next()`, a synchronous error or a rejected
 * promise. An error or a rejection is forwarded to `next(err)` (a failure without a reason is replaced by an error, so
 * that it is never taken for a success), and any later outcome is ignored.
 *
 * Unlike the Engine.IO middlewares, `next()` synchronously runs the rest of the chain, and the event listeners in the
 * case of `socket.use()`. An error thrown from within `next()` does not come from the middleware, so it is not
 * handled here and propagates as before, and so does any error the middleware throws after it (for example the same
 * error, wrapped).
 *
 * @private
 */
export function runMiddleware<T, E extends Error>(
  middleware: (arg: T, next: (err?: E) => void) => unknown,
  arg: T,
  next: (err?: E) => void,
): void {
  let settled = false;
  let nextHasThrown = false;

  const onNext = (err?: E) => {
    if (settled) {
      return debug("middleware already settled, ignoring next()");
    }
    settled = true;
    try {
      next(err);
    } catch (e) {
      nextHasThrown = true;
      throw e;
    }
  };

  const onError = (err: unknown) => {
    if (nextHasThrown) {
      throw err;
    }
    if (settled) {
      return debug("middleware already settled, ignoring error: %s", err);
    }
    settled = true;
    next((err || new Error("middleware failure")) as E);
  };

  try {
    const result = middleware(arg, onNext);
    if (typeof (result as PromiseLike<unknown>)?.then === "function") {
      Promise.resolve(result).then(undefined, onError);
    }
  } catch (err) {
    onError(err);
  }
}
