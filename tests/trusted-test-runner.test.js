import test from "node:test";
import assert from "node:assert/strict";

import {
  getAllowedTestIds,
  getTestResult,
  runTrustedTest
} from "../tools/trusted-test-runner.js";

test("runner exposes only the predefined test groups", () => {
  assert.deepEqual(getAllowedTestIds(), [
    "project-regression",
    "mission-store",
    "workspace-safety",
    "capability-safety"
  ]);
});

test("runner rejects arbitrary test IDs", async () => {
  await assert.rejects(
    runTrustedTest("arbitrary-command"),
    /not allowlisted/
  );
});

test("runner rejects non-string IDs", async () => {
  await assert.rejects(
    runTrustedTest({ command: "node" }),
    /not allowlisted/
  );
});

test("mission-store result comes from an actual Node test process", async () => {
  const result = await runTrustedTest("mission-store");

  assert.equal(result.testId, "mission-store");
  assert.equal(result.exitCode, 0);
  assert.equal(result.status, "passed");
  assert.equal(result.timedOut, false);
  assert.equal(typeof result.timestamp, "string");
  assert.match(result.output, /tests\s+\d+/);

  const stored = getTestResult("mission-store");
  assert.equal(stored.status, "passed");
  assert.equal(stored.exitCode, 0);
});
