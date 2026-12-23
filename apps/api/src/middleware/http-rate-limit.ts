import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { sha256 } from '@neqtra/shared';
import { getRedisCommandClient } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

const LUA_FIXED_WINDOW = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
return { current, pttl }
`;

export interface HttpRateLimitOptions {
  /** Short name, used in the Redis key and logs. */
  name: string;
  max: number;
  windowMs: number;
  /** Who is being counted. Defaults to the client IP. */
  keyBy?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

interface WindowCount {
  current: number;
  resetInMs: number;
}

/** In-process counters, used when Redis is down so limits still apply per instance. */
const localWindows = new Map<string, { count: number; resetAt: number }>();

function countLocally(key: string, windowMs: number): WindowCount {
  const now = Date.now();
  const entry = localWindows.get(key);
  if (!entry || entry.resetAt <= now) {
    localWindows.set(key, { count: 1, resetAt: now + windowMs });
    if (localWindows.size > 50_000) {
      for (const [k, v] of localWindows) if (v.resetAt <= now) localWindows.delete(k);
    }
    return { current: 1, resetInMs: windowMs };
  }
  entry.count += 1;
  return { current: entry.count, resetInMs: entry.resetAt - now };
}

async function countInRedis(key: string, windowMs: number): Promise<WindowCount | null> {
  try {
    const client = await getRedisCommandClient();
    if (!client) return null;
    const raw = (await client.eval(LUA_FIXED_WINDOW, 1, key, String(windowMs))) as [number, number];
    return { current: Number(raw?.[0] ?? 1), resetInMs: Math.max(0, Number(raw?.[1] ?? windowMs)) };
  } catch {
    return null;
  }
}

/** Counts by API key when one is sent (hashed, never stored raw), otherwise by IP. */
export function keyByApiKeyOrIp(req: Request): string {
  const header = req.headers['x-api-key'];
  const auth = req.headers.authorization;
  const raw =
    typeof header === 'string' && header.trim()
      ? header.trim()
      : typeof auth === 'string' && auth.startsWith('Bearer ')
        ? auth.slice(7).trim()
        : '';
  return raw ? `key:${sha256(raw).slice(0, 32)}` : `ip:${req.ip ?? 'unknown'}`;
}

/**
 * Fixed-window rate limit shared across API instances through Redis.
 * Falls back to per-instance memory counters when Redis is unavailable.
 */
export function httpRateLimit(options: HttpRateLimitOptions): RequestHandler {
  const keyBy = options.keyBy ?? ((req: Request) => `ip:${req.ip ?? 'unknown'}`);

  return async (req: Request, res: Response, next: NextFunction) => {
    if (options.skip?.(req)) {
      next();
      return;
    }
    const key = `neqtra:http-ratelimit:${options.name}:${keyBy(req)}`;
    const counted =
      (await countInRedis(key, options.windowMs)) ?? countLocally(key, options.windowMs);
    const remaining = Math.max(0, options.max - counted.current);
    const resetSec = Math.ceil(counted.resetInMs / 1000);

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSec));

    if (counted.current > options.max) {
      logger.warn({ limiter: options.name, path: req.path }, 'HTTP rate limit exceeded');
      res.setHeader('Retry-After', String(Math.max(1, resetSec)));
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: `Too many requests. Try again in ${Math.max(1, resetSec)} seconds.`,
        },
      });
      return;
    }
    next();
  };
}

/** Test helper: clears the in-memory fallback counters. */
export function resetLocalRateLimitWindows(): void {
  localWindows.clear();
}
