import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSelfAudit } from "./self-improvement-engine.js";
import { buildSelfImprovementPlan } from "./self-improvement-planner.js";
import { runTrustedTest } from "./trusted-test-runner.js";
import { createSelfImprovementCycleStore } from "./self-improvement-cycle-store.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function createSelfImprovementCycleService({
  store,
  runTest = () => runTrustedTest("project-regression"),
  audit = runSelfAudit,
  buildPlan = buildSelfImprovementPlan
}) {
  if (!store || typeof store.create !== "function" ||
      typeof store.list !== "function" ||
      typeof store.get !== "function" ||
      typeof store.attachTest !== "function") {
    throw new TypeError("A valid cycle store is required.");
  }
  if (typeof runTest !== "function") {
    throw new TypeError("runTest must be a function.");
  }

  const runningCycleTests = new Set();

  function startSelfImprovementCycle(goal) {
    if (typeof goal !== "string" || !goal.trim() || goal.trim().length > 500 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(goal)) {
      const err = new Error("Goal must be 1–500 characters without control characters.");
      err.code = "INVALID_GOAL";
      throw err;
    }

    const cycleAudit = audit();
    const plan = buildPlan();
    return store.create(goal.trim(), cycleAudit, plan);
  }

  function listSelfImprovementCycles() {
    return store.list();
  }

  function getSelfImprovementCycle(id) {
    return store.get(id);
  }

  async function runCycleTrustedTests(id) {
    const cycle = store.get(id);
    if (!cycle) return null;

    if (runningCycleTests.has(id)) {
      const err = new Error("Trusted tests are already running for this cycle.");
      err.code = "CYCLE_TEST_ALREADY_RUNNING";
      throw err;
    }

    runningCycleTests.add(id);
    try {
      const result = await runTest();
      const safeTest = {
        testId: "project-regression",
        exitCode: result.exitCode,
        timedOut: Boolean(result.timedOut),
        completedAt: new Date().toISOString()
      };
      return store.attachTest(id, safeTest);
    } finally {
      runningCycleTests.delete(id);
    }
  }

  return {
    startSelfImprovementCycle,
    listSelfImprovementCycles,
    getSelfImprovementCycle,
    runCycleTrustedTests
  };
}

const store = createSelfImprovementCycleStore(
  process.env.SELF_IMPROVEMENT_CYCLE_STORE_PATH ||
  path.join(root, "data", "self-improvement-cycles.json")
);

const service = createSelfImprovementCycleService({ store });

export const startSelfImprovementCycle = service.startSelfImprovementCycle;
export const listSelfImprovementCycles = service.listSelfImprovementCycles;
export const getSelfImprovementCycle = service.getSelfImprovementCycle;
export const runCycleTrustedTests = service.runCycleTrustedTests;
