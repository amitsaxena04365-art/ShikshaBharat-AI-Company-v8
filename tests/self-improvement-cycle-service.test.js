import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "sb-cycle-service-test-")
);

process.env.SELF_IMPROVEMENT_CYCLE_STORE_PATH =
  path.join(tempDir, "cycles.json");

const serviceUrl = pathToFileURL(
  path.resolve("tools/self-improvement-cycle.js")
).href;

const service = await import(serviceUrl);
const testStore = (await import(
  pathToFileURL(path.resolve("tools/self-improvement-cycle-store.js")).href
)).createSelfImprovementCycleStore(path.join(tempDir, "cycles.json"));
const testedService = service.createSelfImprovementCycleService({
  store: testStore
});

test("rejects invalid cycle goals", () => {
  for (const goal of [
    "",
    "   ",
    null,
    123,
    "x".repeat(501),
    "bad\u0000goal"
  ]) {
    assert.throws(
      () => testedService.startSelfImprovementCycle(goal),
      error => error.code === "INVALID_GOAL"
    );
  }
});

test("trims and persists a valid cycle goal", () => {
  const cycle = testedService.startSelfImprovementCycle(
    "  Review safety and reliability  "
  );

  assert.equal(cycle.goal, "Review safety and reliability");
  assert.equal(cycle.status, "planned");
  assert.equal(cycle.approvalRequired, true);
  assert.equal(cycle.executionStarted, false);
  assert.equal(cycle.test, null);

  const saved = JSON.parse(
    fs.readFileSync(path.join(tempDir, "cycles.json"), "utf8")
  );

  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, cycle.id);
  assert.equal(saved[0].goal, cycle.goal);
});

test("lists and retrieves cycles; unknown IDs return null", () => {
  const cycle = testedService.startSelfImprovementCycle("Check project safety");

  assert.ok(testedService.listSelfImprovementCycles().some(
    item => item.id === cycle.id
  ));
  assert.equal(testedService.getSelfImprovementCycle(cycle.id).id, cycle.id);
  assert.equal(testedService.getSelfImprovementCycle("missing-cycle"), null);
});


test("prevents concurrent trusted tests for the same cycle and releases lock", async () => {
  let releaseRunner;
  let runnerCalls = 0;
  const fakeCycle = { id: "cycle-lock-test" };
  const attached = [];

  const fakeStore = {
    create: () => fakeCycle,
    list: () => [fakeCycle],
    get: id => id === fakeCycle.id ? fakeCycle : null,
    attachTest: (id, result) => {
      attached.push({ id, result });
      return { ...fakeCycle, test: result };
    }
  };

  const injected = service.createSelfImprovementCycleService({
    store: fakeStore,
    runTest: () => {
      runnerCalls += 1;
      return new Promise(resolve => {
        releaseRunner = resolve;
      });
    }
  });

  const firstRun = injected.runCycleTrustedTests(fakeCycle.id);

  await assert.rejects(
    injected.runCycleTrustedTests(fakeCycle.id),
    error => error.code === "CYCLE_TEST_ALREADY_RUNNING"
  );

  assert.equal(runnerCalls, 1);

  releaseRunner({ exitCode: 0, timedOut: false });
  const firstResult = await firstRun;

  assert.equal(firstResult.test.testId, "project-regression");
  assert.equal(attached.length, 1);

  const secondRun = injected.runCycleTrustedTests(fakeCycle.id);
  assert.equal(runnerCalls, 2);
  releaseRunner({ exitCode: 0, timedOut: false });
  await secondRun;
});

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});
