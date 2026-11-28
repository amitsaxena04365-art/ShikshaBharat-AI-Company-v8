import test from "node:test";
import assert from "node:assert/strict";

import {
  getAllowedTestIds,
  getTestResult,
  listTestResults
} from "../tools/test-result-registry.js";

test("only the four predefined test IDs are exposed", () => {
  assert.deepEqual(getAllowedTestIds(), [
    "project-regression",
    "mission-store",
    "workspace-safety",
    "capability-safety"
  ]);
});

test("result registry does not expose a result-forging function", async () => {
  const registry = await import("../tools/test-result-registry.js");

  assert.equal("recordTestResult" in registry, false);
});

test("unknown test IDs have no result", () => {
  assert.equal(getTestResult("unknown"), null);
});

test("result listing returns an independent array", () => {
  const first = listTestResults();
  first.push({ testId: "forged", status: "passed" });

  assert.equal(
    listTestResults().some(item => item.testId === "forged"),
    false
  );
});
