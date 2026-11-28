import test from "node:test";
import assert from "node:assert/strict";
import { simulateApprovedMission } from "../tools/employee-worker.js";

function makeMission() {
  return {
    id: "mission-test-1",
    status: "approved",
    plan: {
      tasks: [
        { taskId: "T1", assignedRole: "Developer" },
        { taskId: "T2", assignedRole: "Tester" }
      ]
    },
    assignments: [
      {
        taskId: "T1",
        assignedRole: "Developer",
        employeeId: "E1",
        employeeName: "Dev",
        status: "proposed"
      },
      {
        taskId: "T2",
        assignedRole: "Tester",
        employeeId: "E2",
        employeeName: "QA",
        status: "proposed"
      }
    ]
  };
}

test("approved mission simulates without executing or mutating", () => {
  const mission = makeMission();
  const before = structuredClone(mission);

  const result = simulateApprovedMission(mission);

  assert.equal(result.status, "simulated");
  assert.equal(result.executionStarted, false);
  assert.equal(result.results.length, 2);
  assert.ok(result.results.every(r => r.executionStarted === false));
  assert.deepEqual(mission, before);
});

test("rejects mission that is not approved", () => {
  const mission = makeMission();
  mission.status = "awaiting-approval";

  assert.throws(
    () => simulateApprovedMission(mission),
    error => error.code === "MISSION_NOT_APPROVED"
  );
});

test("rejects missing task assignment", () => {
  const mission = makeMission();
  mission.assignments.pop();

  assert.throws(() => simulateApprovedMission(mission));
});

test("rejects assignment with mismatched role", () => {
  const mission = makeMission();
  mission.assignments[0].assignedRole = "Tester";

  assert.throws(() => simulateApprovedMission(mission));
});

test("rejects duplicate task IDs in plan", () => {
  const mission = makeMission();
  mission.plan.tasks[1].taskId = "T1";

  assert.throws(() => simulateApprovedMission(mission));
});
