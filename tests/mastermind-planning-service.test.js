import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMissionStore } from "../tools/mission-store.js";
import { createMastermindPlanningService } from "../tools/mastermind-planning-service.js";

function fixture(t) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "mastermind-planning-service-")
  );

  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = createMissionStore(path.join(dir, "missions.json"));
  const mission = store.createMission("Build a student dashboard");

  return { store, mission };
}

function fakePlan() {
  return {
    summary: "Create a secure student dashboard",
    tasks: [{
      title: "Design dashboard",
      assignedRole: "UI Designer",
      description: "Prepare dashboard layout.",
      acceptanceCriteria: ["Layout is responsive"]
    }]
  };
}

test("planning service creates and persists a safe plan without execution", async t => {
  const { store, mission } = fixture(t);
  let plannerCalls = 0;

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async input => {
      plannerCalls++;
      assert.equal(input.mission, mission.mission);
      return fakePlan();
    },
    attachMissionPlan: (id, plan) =>
      store.attachMissionPlan(id, plan)
  });

  const result = await planMission({
    missionId: mission.id,
    employee: { name: "Project Manager" }
  });

  assert.equal(plannerCalls, 1);
  assert.equal(result.mission.plan.status, "planned");
  assert.equal(result.mission.plan.approvalRequired, true);
  assert.equal(result.mission.plan.executionStarted, false);
  assert.equal(result.mission.plan.tasks.length, 1);
  assert.equal(result.executionStarted, false);
  assert.equal(result.approvalRequired, true);

  const saved = store.getMission(mission.id);
  assert.equal(saved.plan.summary, "Create a secure student dashboard");
  assert.equal(saved.status, "planned");
  assert.equal(saved.executionStarted, false);
});

test("planning service rejects an unknown mission before calling AI", async t => {
  const { store } = fixture(t);
  let plannerCalls = 0;

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => {
      plannerCalls++;
      return fakePlan();
    },
    attachMissionPlan: (id, plan) =>
      store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({ missionId: "missing-mission" }),
    { code: "MISSION_NOT_FOUND" }
  );

  assert.equal(plannerCalls, 0);
});

test("planning service rejects an invalid AI plan without saving it", async t => {
  const { store, mission } = fixture(t);

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => ({
      summary: "Invalid plan",
      tasks: []
    }),
    attachMissionPlan: (id, plan) =>
      store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({ missionId: mission.id }),
    /between 1 and 8 tasks/
  );

  assert.equal(store.getMission(mission.id).plan, undefined);
});

test("planning service rejects a second plan attempt", async t => {
  const { store, mission } = fixture(t);
  let plannerCalls = 0;

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => {
      plannerCalls++;
      return fakePlan();
    },
    attachMissionPlan: (id, plan) =>
      store.attachMissionPlan(id, plan)
  });

  await planMission({ missionId: mission.id });

  await assert.rejects(
    () => planMission({ missionId: mission.id }),
    { code: "PLAN_ALREADY_ATTACHED" }
  );

  assert.equal(plannerCalls, 1);
});

test("planning service does not persist a plan when AI planning fails", async t => {
  const { store, mission } = fixture(t);

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => {
      throw new Error("Simulated AI failure");
    },
    attachMissionPlan: (id, plan) =>
      store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({ missionId: mission.id }),
    /Simulated AI failure/
  );

  assert.equal(store.getMission(mission.id).plan, undefined);
});

test("planning service rejects missing input cleanly", async () => {
  const planMission = createMastermindPlanningService({
    getMission: () => null,
    createAgentPlan: async () => fakePlan(),
    attachMissionPlan: () => {}
  });

  await assert.rejects(
    () => planMission(),
    { code: "INVALID_INPUT" }
  );
});

test("planning service rejects invalid context before calling AI", async t => {
  const { store, mission } = fixture(t);
  let plannerCalls = 0;

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => {
      plannerCalls++;
      return fakePlan();
    },
    attachMissionPlan: (id, plan) => store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({ missionId: mission.id, context: 123 }),
    { code: "INVALID_CONTEXT" }
  );

  await assert.rejects(
    () => planMission({ missionId: mission.id, context: "x".repeat(3001) }),
    { code: "INVALID_CONTEXT" }
  );

  assert.equal(plannerCalls, 0);
});


test("rejects duplicate assigned roles before saving the plan", async t => {
  const { store, mission } = fixture(t);
  const duplicatePlan = {
    summary: "Duplicate role plan",
    tasks: [
      fakePlan().tasks[0],
      {
        ...fakePlan().tasks[0],
        title: "Second task using same role"
      }
    ]
  };

  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => duplicatePlan,
    attachMissionPlan: (id, plan) => store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({
      missionId: mission.id,
      eligibleRoles: ["UI Designer", "Backend Developer"]
    }),
    { code: "INVALID_PLAN_ASSIGNMENTS" }
  );

  assert.equal(store.getMission(mission.id).plan, undefined);
});

test("rejects roles outside the eligible employee list before saving", async t => {
  const { store, mission } = fixture(t);
  const planMission = createMastermindPlanningService({
    getMission: id => store.getMission(id),
    createAgentPlan: async () => ({
      summary: "Unavailable role plan",
      tasks: [{
        ...fakePlan().tasks[0],
        assignedRole: "Invented Specialist"
      }]
    }),
    attachMissionPlan: (id, plan) => store.attachMissionPlan(id, plan)
  });

  await assert.rejects(
    () => planMission({
      missionId: mission.id,
      eligibleRoles: ["UI Designer", "Backend Developer"]
    }),
    { code: "INVALID_PLAN_ASSIGNMENTS" }
  );

  assert.equal(store.getMission(mission.id).plan, undefined);
});
