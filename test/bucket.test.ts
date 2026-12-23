import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Redis } from "ioredis";
import Fastify from "fastify";
import { TokenBucket } from "../src/bucket.js";
import { naiveTake } from "../src/naive.js";
import { rateLimit } from "../src/hook.js";

const url = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const redis = new Redis(url);
beforeEach(async () => { await redis.flushdb(); });
after(async () => { await redis.quit(); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("100 parallel requests with capacity 10 let exactly 10 through", async () => {
  const b = new TokenBucket(redis, { capacity: 10, refillPerSec: 0.001 });
  const rs = await Promise.all(Array.from({ length: 100 }, () => b.take("u1")));
  assert.equal(rs.filter((r) => r.allowed).length, 10);
});

test("the naive read-then-write version lets MORE than the capacity through under the same load", async () => {
  const rs = await Promise.all(Array.from({ length: 100 }, () => naiveTake(redis, "naive", 10)));
  assert.ok(rs.filter(Boolean).length > 10, "if this ever fails, the naive version got lucky; rerun");
});

test("tokens come back over time", async () => {
  const b = new TokenBucket(redis, { capacity: 1, refillPerSec: 50 });
  assert.equal((await b.take("u2")).allowed, true);
  assert.equal((await b.take("u2")).allowed, false);
  await sleep(60);
  assert.equal((await b.take("u2")).allowed, true);
});

test("a refused request says how long to wait", async () => {
  const b = new TokenBucket(redis, { capacity: 1, refillPerSec: 2 });
  await b.take("u3");
  const d = await b.take("u3");
  assert.equal(d.allowed, false); assert.ok(d.retryAfterMs > 0 && d.retryAfterMs <= 500);
});

test("each key has its own bucket", async () => {
  const b = new TokenBucket(redis, { capacity: 1, refillPerSec: 0.001 });
  assert.equal((await b.take("a")).allowed, true);
  assert.equal((await b.take("a")).allowed, false);
  assert.equal((await b.take("b")).allowed, true);
});

test("two app instances sharing Redis share one limit", async () => {
  const r2 = new Redis(url);
  const a = new TokenBucket(redis, { capacity: 10, refillPerSec: 0.001 }), b = new TokenBucket(r2, { capacity: 10, refillPerSec: 0.001 });
  const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? a : b).take("shared")));
  assert.equal(rs.filter((r) => r.allowed).length, 10);
  await r2.quit();
});

test("Fastify hook answers 429 with Retry-After once the bucket is empty", async () => {
  const app = Fastify(); rateLimit(app, new TokenBucket(redis, { capacity: 2, refillPerSec: 0.5 }));
  app.get("/", async () => "ok"); 
  const codes = []; for (let i = 0; i < 4; i++) codes.push((await app.inject("/")).statusCode);
  assert.deepEqual(codes, [200, 200, 429, 429]);
  assert.ok(Number((await app.inject("/")).headers["retry-after"]) >= 1);
  await app.close();
});

test("Redis down: fail-open lets requests through, fail-closed blocks them, both say degraded", async () => {
  const dead = new Redis({ port: 1, lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, enableOfflineQueue: false });
  dead.on("error", () => {});
  const open = await new TokenBucket(dead, { capacity: 1, refillPerSec: 1, failOpen: true }).take("x");
  const closed = await new TokenBucket(dead, { capacity: 1, refillPerSec: 1, failOpen: false }).take("x");
  assert.deepEqual([open.allowed, open.degraded, closed.allowed, closed.degraded], [true, true, false, true]);
  dead.disconnect();
});
