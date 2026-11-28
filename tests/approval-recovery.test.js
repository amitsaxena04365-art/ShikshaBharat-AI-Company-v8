import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApprovalStore } from "../tools/approval.js";
import { createMissionStore } from "../tools/mission-store.js";
import { recoverApprovalDecisions } from "../tools/approval-recovery.js";

function makeScenario() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-approval-recovery-"));
  const approvalPath = path.join(dir, "approvals.json");
  const missionPath = path.join(dir, "missions.json");

  const approvals = createApprovalStore(approvalPath);
  const missions = createMissionStore(missionPath);

  const mission = missions.createMission("Test mission for approval recovery");
  const approval = approvals.requestApproval(
    "CEO Assistant",
    "mastermind.mission.review",
    { missionId: mission.id }
  );

  missions.attachApprovalAndRequestReview(mission.id, approval.id);
  approvals.claimApproval(approval.id);
  approvals.beginApprovalDecision(approval.id, "approved");

  return { dir, approvalPath, missionPath, missionId: mission.id, approvalId: approval.id };
}

function reopen(scenario) {
  return {
    approvals: createApprovalStore(scenario.approvalPath),
    missions: createMissionStore(scenario.missionPath)
  };
}

test("recovers an interrupted decision after journal intent was saved", t => {
  const scenario = makeScenario();
  t.after(() => fs.rmSync(scenario.dir, { recursive: true, force: true }));

  const { approvals, missions } = reopen(scenario);
  const result = recoverApprovalDecisions({
    listApprovals: approvals.listApprovals,
    getMission: missions.getMission,
    updateMissionStatus: missions.updateMissionStatus,
    completeApprovalDecision: approvals.completeApprovalDecision
  });

  assert.equal(result.recovered, 1);
  assert.deepEqual(result.unresolved, []);
  assert.equal(missions.getMission(scenario.missionId).status, "approved");

  const finalApproval = approvals.getApproval(scenario.approvalId);
  assert.equal(finalApproval.status, "approved");
  assert.equal(finalApproval.decisionIntent, undefined);
  assert.ok(finalApproval.approvedAt);
  assert.equal(missions.getMission(scenario.missionId).executionStarted, false);
  assert.equal(missions.getMission(scenario.missionId).projectExecution, undefined);
});

test("finalizes approval if mission status changed before interruption", t => {
  const scenario = makeScenario();
  t.after(() => fs.rmSync(scenario.dir, { recursive: true, force: true }));

  const beforeRestart = reopen(scenario);
  beforeRestart.missions.updateMissionStatus(
    scenario.missionId,
    "approved",
    "Human review approved. No code was executed."
  );

  const { approvals, missions } = reopen(scenario);
  const result = recoverApprovalDecisions({
    listApprovals: approvals.listApprovals,
    getMission: missions.getMission,
    updateMissionStatus: missions.updateMissionStatus,
    completeApprovalDecision: approvals.completeApprovalDecision
  });

  assert.equal(result.recovered, 1);
  assert.deepEqual(result.unresolved, []);
  assert.equal(missions.getMission(scenario.missionId).status, "approved");
  assert.equal(approvals.getApproval(scenario.approvalId).status, "approved");
  assert.equal(missions.getMission(scenario.missionId).executionStarted, false);
});

test("does not recover when mission and approval IDs do not match", t => {
  const scenario = makeScenario();
  t.after(() => fs.rmSync(scenario.dir, { recursive: true, force: true }));

  const { approvals, missions } = reopen(scenario);
  const originalGetMission = missions.getMission;

  const result = recoverApprovalDecisions({
    listApprovals: approvals.listApprovals,
    getMission: id => {
      const mission = originalGetMission(id);
      return mission ? { ...mission, approvalId: "approval-mismatch" } : null;
    },
    updateMissionStatus: missions.updateMissionStatus,
    completeApprovalDecision: approvals.completeApprovalDecision
  });

  assert.equal(result.recovered, 0);
  assert.deepEqual(result.unresolved, [
    { id: scenario.approvalId, reason: "mission_mismatch" }
  ]);
  assert.equal(approvals.getApproval(scenario.approvalId).status, "pending");
  assert.equal(missions.getMission(scenario.missionId).status, "awaiting-approval");
});
