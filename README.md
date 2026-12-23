# redis-token-bucket

A token bucket rate limiter on Redis that stays correct when many app servers share it, plus a Fastify hook that answers
`429 Too Many Requests` with a `Retry-After` header.

Node.js, TypeScript, ioredis, Redis (Lua script), Fastify.

## Why a Lua script

A limiter has to do three things in a row: read the bucket, add the tokens earned since last time, take one token.
If the app does these as separate Redis calls, two requests can read the same value at once and both be let through.

`src/naive.ts` is that version, kept on purpose. Under the same load (100 parallel requests, capacity 10), measured
over 5 runs:

| version | requests let through (capacity 10) |
|---|---|
| naive read, compute, write | 100, 100, 100, 100, 100 |
| Lua script (`src/bucket.lua`) | 10 every time (a test asserts this) |

The Lua script runs inside Redis as one step, so nothing can slip in between the read and the write.
It also reads time from Redis (`TIME`), not from the app server, so servers with different clocks cannot disagree.

## Use it

```ts
const bucket = new TokenBucket(redis, { capacity: 10, refillPerSec: 5, failOpen: true });
const { allowed, retryAfterMs } = await bucket.take(userId);

rateLimit(fastifyApp, bucket, (req) => req.headers["x-api-key"] ?? req.ip);   // or use the hook
```

`capacity` is the largest burst. `refillPerSec` is the steady rate.

## Run the tests

```bash
docker compose up -d     # Redis on :6379
npm install && npm test  # REDIS_URL=redis://host:port to point elsewhere
```

8 tests: exactly 10 of 100 parallel requests, the naive bug shown, refill over time, `Retry-After` value, separate keys,
two app instances sharing one limit, the Fastify 429 response, and Redis being down.

## Decision you have to make: Redis is down

`failOpen: true` lets traffic through when Redis is unreachable (the site stays up, the limit is off).
`failOpen: false` blocks it (the limit holds, the site is down). Pick per route: fail open for ordinary reads,
fail closed for something expensive or abusable like login or password reset. Either way the result has `degraded: true`
so you can log and alert on it.

## Limits

- One Redis node. With Redis Cluster the key must live on one shard (it does here: one key per bucket).
- Token bucket allows bursts up to `capacity` by design. If you need a strictly even rate, use a leaky bucket.
- No metrics yet. You would want counters for allowed, blocked and degraded.
