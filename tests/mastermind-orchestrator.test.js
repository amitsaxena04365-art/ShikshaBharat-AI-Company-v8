import test from "node:test";
import assert from "node:assert/strict";
import { prepareMastermindTasks } from "../tools/mastermind-orchestrator.js";

function validPlan() {
  return {
    summary: "Build a secure student dashboard",
    tasks: [
      {
        title: "Design dashboard",
        assignedRole: "UI Designer",
        description: "Prepare dashboard layout and components.",
        acceptanceCriteria: [
          "Layout is responsive",
          "Navigation is documented"
        ]
      },
      {
        title: "Review API design",
        assignedRole: "Backend Developer",
        description: "Define safe API contracts.",
        acceptanceCriteria: [
          "Input validation is specified"
        ]
      }
    ]
  };
}

test("prepares valid tasks without starting execution", () => {
  const result = prepareMastermindTasks({
    missionId: "mission-test-001",
    plan: validPlan()
  });

  assert.equal(result.missionId, "mission-test-001");
  assert.equal(result.status, "planned");
  assert.equal(result.approvalRequired, true);
  assert.equal(result.executionStarted, false);
  assert.equal(result.tasks.length, 2);

  for (const task of result.tasks) {
    assert.ok(task.taskId);
    assert.equal(task.missionId, result.missionId);
    assert.equal(task.status, "planned");
    assert.equal(task.requiresApproval, true);
    assert.equal(task.executionStarted, false);
  }
});

test("generates unique task IDs", () => {
  const result = prepareMastermindTasks({
    missionId: "mission-unique",
    plan: validPlan()
  });

  const ids = result.tasks.map(task => task.taskId);
  assert.equal(new Set(ids).size, ids.length);
});

test("rejects missing mission ID and invalid plans", () => {
  assert.throws(() => prepareMastermindTasks({
    missionId: "",
    plan: validPlan()
  }));

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-1",
    plan: null
  }));

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-1",
    plan: { summary: "Missing tasks", tasks: [] }
  }));
});

test("rejects plans containing more than eight tasks", () => {
  const plan = validPlan();
  plan.tasks = Array.from({ length: 9 }, () => validPlan().tasks[0]);

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-limit",
    plan
  }), /between 1 and 8 tasks/);
});

test("rejects tasks with missing acceptance criteria", () => {
  const plan = validPlan();
  plan.tasks[0].acceptanceCriteria = [];

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-criteria",
    plan
  }), /acceptance criteria/);
});

test("rejects invalid task fields and control characters", () => {
  const plan = validPlan();
  plan.tasks[0].title = "Bad\u0000Title";

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-invalid",
    plan
  }), /invalid/);
});

test("rejects excessive acceptance criteria", () => {
  const plan = validPlan();
  plan.tasks[0].acceptanceCriteria = Array(11).fill("Criterion");

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-too-many",
    plan
  }), /acceptance criteria/);
});

test("does not trust AI-supplied execution or approval flags", () => {
  const plan = validPlan();
  plan.executionStarted = true;
  plan.approvalRequired = false;
  plan.tasks[0].status = "completed";
  plan.tasks[0].requiresApproval = false;
  plan.tasks[0].executionStarted = true;

  const result = prepareMastermindTasks({
    missionId: "mission-untrusted",
    plan
  });

  assert.equal(result.executionStarted, false);
  assert.equal(result.approvalRequired, true);
  assert.equal(result.tasks[0].status, "planned");
  assert.equal(result.tasks[0].requiresApproval, true);
  assert.equal(result.tasks[0].executionStarted, false);
});

test("rejects missing or null function arguments cleanly", () => {
  assert.throws(() => prepareMastermindTasks(), /Mission input/);
  assert.throws(() => prepareMastermindTasks(null), /Mission input/);
});

test("rejects non-string acceptance criteria", () => {
  const plan = validPlan();
  plan.tasks[0].acceptanceCriteria = ["Valid", 123];

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-bad-criteria",
    plan
  }), /must be text/);
});

test("rejects empty acceptance criteria items", () => {
  const plan = validPlan();
  plan.tasks[0].acceptanceCriteria = ["Valid", "   "];

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-empty-criteria",
    plan
  }), /invalid/);
});

test("rejects sparse acceptance criteria arrays", () => {
  const plan = validPlan();
  plan.tasks[0].acceptanceCriteria = Array(2);
  plan.tasks[0].acceptanceCriteria[0] = "Valid";

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-sparse",
    plan
  }));
});

test("rejects array-shaped task objects", () => {
  const plan = validPlan();
  plan.tasks[0] = [];

  assert.throws(() => prepareMastermindTasks({
    missionId: "mission-array-task",
    plan
  }), /Task 1 is invalid/);
});
