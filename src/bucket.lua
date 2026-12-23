-- KEYS[1] = bucket key
-- ARGV[1] = capacity (max tokens), ARGV[2] = refill rate (tokens per second)
-- Returns {allowed (1 or 0), retry_after_ms}
-- The whole read-refill-take sequence runs inside Redis as one step, so no other client can interleave.
local cap, rate = tonumber(ARGV[1]), tonumber(ARGV[2])
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)       -- Redis's own clock: servers with different clocks cannot disagree
local d = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(d[1]) or cap
local ts = tonumber(d[2]) or now
tokens = math.min(cap, tokens + math.max(0, now - ts) / 1000 * rate)
local allowed, retry = 0, 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil((1 - tokens) / rate * 1000)
end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(cap / rate * 1000) * 2)   -- idle buckets clean themselves up
return {allowed, retry}
