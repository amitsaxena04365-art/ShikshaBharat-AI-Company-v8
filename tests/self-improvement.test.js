import test from "node:test";
import assert from "node:assert/strict";
import { runSelfAudit } from "../tools/self-improvement-engine.js";
import {
  buildSelfImprovementPlan,
  getPriorityForArea
} from "../tools/self-improvement-planner.js";

test("audit returns a successful read-only report", () => {
  const result = runSelfAudit();

  assert.equal(result.ok, true);
  assert.equal(result.mode, "read-only-audit");
  assert.ok(Array.isArray(result.capabilities));
  assert.ok(Array.isArray(result.candidateSummary));
  assert.ok(Array.isArray(result.gaps));
});

test("audit summary counts match returned records", () => {
  const result = runSelfAudit();

  assert.equal(result.summary.totalCapabilities, result.capabilities.length);
  assert.equal(result.summary.totalCandidates, result.candidateSummary.length);
  assert.ok(result.summary.available >= 0);
  assert.ok(result.summary.planned >= 0);
  assert.ok(result.summary.configuredDependent >= 0);
});

test("audit does not expose candidate installation as automatic", () => {
  const result = runSelfAudit();

  for (const candidate of result.candidateSummary) {
    assert.equal(typeof candidate.installed, "boolean");
    assert.equal(typeof candidate.sourceChecked, "boolean");
    assert.equal(typeof candidate.requiresApproval, "boolean");
  }
});

test("audit identifies testing and deployment safety gaps", () => {
  const result = runSelfAudit();
  const areas = result.gaps.map(gap => gap.area);

  assert.ok(areas.includes("automated-testing"));
  assert.ok(areas.includes("deployment-safety"));
});

test("planner returns plan-only mode", () => {
  const result = buildSelfImprovementPlan();

  assert.equal(result.ok, true);
  assert.equal(result.mode, "plan-only");
  assert.equal(result.source, "read-only-audit");
});

test("planner tasks require approval and are not executed", () => {
  const result = buildSelfImprovementPlan();

  assert.equal(result.summary.executed, 0);
  assert.ok(result.tasks.length <= 8);

  for (const task of result.tasks) {
    assert.equal(task.requiresApproval, true);
    assert.equal(task.status, "planned");
    assert.equal(task.execution, "not-started");
  }
});

test("planner declares that it changes no files or production", () => {
  const result = buildSelfImprovementPlan();

  assert.equal(result.safety.filesChanged, false);
  assert.equal(result.safety.packagesInstalled, false);
  assert.equal(result.safety.productionModified, false);
  assert.equal(result.safety.humanApprovalRequired, true);
});

test("planner orders higher-priority tasks first", () => {
  const result = buildSelfImprovementPlan();

  for (let i = 1; i < result.tasks.length; i++) {
    assert.ok(result.tasks[i - 1].priority <= result.tasks[i].priority);
  }
});

test("audit reports data-integrity findings separately", () => {
  const result = runSelfAudit();

  assert.ok(Array.isArray(result.integrityFindings));
  assert.deepEqual(result.integrityFindings, []);
});

test("planner priority lookup ranks data-integrity as high priority", () => {
  assert.equal(getPriorityForArea("data-integrity"), 1);
  assert.equal(getPriorityForArea("automated-testing"), 1);
  assert.equal(getPriorityForArea("deployment-safety"), 1);
  assert.equal(getPriorityForArea("unknown-area"), 4);
});
