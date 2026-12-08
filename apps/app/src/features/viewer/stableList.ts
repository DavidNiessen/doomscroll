/**
 * Merges a fresh copy of a list into the one on screen without moving
 * anything the user can see: known entries keep their place (with fresh
 * data), entries that vanished stay, new ones are appended, and duplicate
 * keys are shown once.
 */
export function mergeStable<T>(
  current: readonly T[],
  incoming: readonly T[],
  keyOf: (entry: T) => string,
): T[] {
  const fresh = new Map<string, T>();
  for (const entry of incoming) {
    const key = keyOf(entry);
    if (!fresh.has(key)) fresh.set(key, entry);
  }
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const entry of current) {
    const key = keyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(fresh.get(key) ?? entry);
  }
  for (const [key, entry] of fresh) {
    if (!seen.has(key)) merged.push(entry);
  }
  return merged;
}
