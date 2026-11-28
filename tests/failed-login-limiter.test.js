import test from "node:test";
import assert from "node:assert/strict";
import { createFailedLoginLimiter } from "../tools/failed-login-limiter.js";

test("allows 30 failures and blocks the 31st attempt", () => {
  const limiter = createFailedLoginLimiter();
  for (let i = 0; i < 30; i++) {
    assert.equal(limiter.recordFailure("test-ip", 1000).allowed, true);
  }
  const blocked = limiter.recordFailure("test-ip", 1000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 900);
});

test("allows attempts again after the 15-minute window expires", () => {
  const limiter = createFailedLoginLimiter();
  for (let i = 0; i < 30; i++) limiter.recordFailure("test-ip", 1000);
  assert.equal(limiter.recordFailure("test-ip", 901000).allowed, true);
});

test("reset clears the failure counter for one IP", () => {
  const limiter = createFailedLoginLimiter();
  for (let i = 0; i < 30; i++) limiter.recordFailure("test-ip", 1000);
  limiter.reset("test-ip");
  assert.equal(limiter.recordFailure("test-ip", 1000).allowed, true);
});

test("keeps separate counters for different IP addresses", () => {
  const limiter = createFailedLoginLimiter();
  for (let i = 0; i < 30; i++) limiter.recordFailure("ip-a", 1000);
  assert.equal(limiter.recordFailure("ip-a", 1000).allowed, false);
  assert.equal(limiter.recordFailure("ip-b", 1000).allowed, true);
});

test("bounds the number of tracked IP addresses", () => {
  const limiter = createFailedLoginLimiter({ maxKeys: 2 });
  limiter.recordFailure("ip-a", 1000);
  limiter.recordFailure("ip-b", 1000);
  assert.equal(limiter.recordFailure("ip-c", 1000).allowed, true);
});


test("does not reset an existing IP counter when the map is full", () => {
  const limiter = createFailedLoginLimiter({ maxKeys: 2 });
  for (let i = 0; i < 20; i++) limiter.recordFailure("ip-a", 1000);
  limiter.recordFailure("ip-b", 1000);
  for (let i = 0; i < 10; i++) limiter.recordFailure("ip-a", 1000);
  assert.equal(limiter.recordFailure("ip-a", 1000).allowed, false);
});
