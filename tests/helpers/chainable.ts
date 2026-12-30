/**
 * Minimal stand-in for a Mongoose Query chain (`.select().lean()`,
 * `.sort()`, etc.) that resolves to `result` whenever it's awaited.
 * Covers only the chain shapes this codebase actually calls.
 */
export function chainable<T>(result: T) {
  const thenable: any = Promise.resolve(result);
  thenable.select = () => chainable(result);
  thenable.lean = () => chainable(result);
  thenable.sort = () => chainable(result);
  return thenable;
}
