/**
 * Minimal stand-in for a Mongoose Query chain (`.select().lean()`,
 * `.sort()`, etc.) that resolves to `result` whenever it's awaited.
 * Covers only the chain shapes this codebase actually calls.
 */
type MongooseQueryLike<T> = Promise<T> & {
  select: () => MongooseQueryLike<T>;
  lean: () => MongooseQueryLike<T>;
  sort: () => MongooseQueryLike<T>;
};

export function chainable<T>(result: T): MongooseQueryLike<T> {
  const thenable = Promise.resolve(result) as MongooseQueryLike<T>;
  thenable.select = () => chainable(result);
  thenable.lean = () => chainable(result);
  thenable.sort = () => chainable(result);
  return thenable;
}
