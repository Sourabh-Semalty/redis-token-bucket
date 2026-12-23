import type { Redis } from "ioredis";

/** The version that looks right and is not: read, compute in JS, write back. Two requests can read the same
 *  value at the same time and both be let through. It exists only so the tests can show the bug. */
export async function naiveTake(redis: Redis, key: string, capacity: number): Promise<boolean> {
  const left = Number((await redis.get(key)) ?? capacity);
  if (left < 1) return false;
  await redis.set(key, left - 1);
  return true;
}
