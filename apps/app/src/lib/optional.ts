/**
 * A copy of `object` with the optional `key` set to `value`, or left out
 * when `value` is undefined. With `exactOptionalPropertyTypes`, an absent
 * key and a key holding `undefined` differ, and the backend wants absent.
 */
export function withOptional<T extends object, K extends keyof T>(
  object: T,
  key: K,
  value: T[K] | undefined,
): T {
  const { [key]: _previous, ...rest } = object;
  // `rest` is `T` without `key`, which is optional, so it is still a `T`.
  return (value === undefined ? rest : { ...rest, [key]: value }) as T;
}
