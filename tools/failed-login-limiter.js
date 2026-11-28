export function createFailedLoginLimiter({
  windowMs = 15 * 60 * 1000,
  maxAttempts = 30,
  maxKeys = 1000
} = {}) {
  const failures = new Map();

  function prune(now) {
    for (const [ip, record] of failures) {
      if (now - record.windowStart >= windowMs) {
        failures.delete(ip);
      }
    }


  }

  return {
    recordFailure(ip, now = Date.now()) {
      if (typeof ip !== "string" || !ip) {
        return { allowed: false, retryAfterSeconds: Math.ceil(windowMs / 1000) };
      }

      prune(now);

      let record = failures.get(ip);

      if (!record || now - record.windowStart >= windowMs) {
        if (!record && failures.size >= maxKeys) {
          const oldestKey = failures.keys().next().value;
          if (oldestKey !== undefined) failures.delete(oldestKey);
        }
        record = { count: 0, windowStart: now };
        failures.set(ip, record);
      }

      if (record.count >= maxAttempts) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((record.windowStart + windowMs - now) / 1000)
          )
        };
      }

      record.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    },

    reset(ip) {
      failures.delete(ip);
    }
  };
}
