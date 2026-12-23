import { readFileSync } from "node:fs";
import { Redis } from "ioredis";

const script = readFileSync(new URL("./bucket.lua", import.meta.url), "utf8");

export interface Decision { allowed: boolean; retryAfterMs: number; degraded?: boolean; }

export class TokenBucket {
  /** failOpen: what to do if Redis is unreachable. true = let requests through (availability), false = block (protection). */
  constructor(private redis: Redis, private opts: { capacity: number; refillPerSec: number; failOpen?: boolean }) {
    redis.defineCommand("takeToken", { numberOfKeys: 1, lua: script });
  }

  async take(key: string): Promise<Decision> {
    try {
      const [ok, retry] = (await (this.redis as any).takeToken(`bucket:${key}`, this.opts.capacity, this.opts.refillPerSec)) as [number, number];
      return { allowed: ok === 1, retryAfterMs: retry };
    } catch {
      return { allowed: this.opts.failOpen ?? true, retryAfterMs: 1000, degraded: true };
    }
  }
}
