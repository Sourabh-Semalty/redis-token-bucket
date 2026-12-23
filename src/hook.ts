import type { FastifyInstance } from "fastify";
import type { TokenBucket } from "./bucket.js";

/** Rate limit every route by client key (default: IP). Sends 429 with Retry-After when the bucket is empty. */
export function rateLimit(app: FastifyInstance, bucket: TokenBucket, keyOf: (req: any) => string = (r) => r.ip) {
  app.addHook("onRequest", async (req, reply) => {
    const d = await bucket.take(keyOf(req));
    if (!d.allowed) {
      reply.header("Retry-After", Math.ceil(d.retryAfterMs / 1000));
      return reply.code(429).send({ error: "rate limit exceeded" });
    }
  });
}
