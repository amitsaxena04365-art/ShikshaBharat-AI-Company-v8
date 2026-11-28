import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import express from "express";

import { createMissionStore } from "../tools/mission-store.js";
import { createApprovalStore } from "../tools/approval.js";
import { createMastermindPlanningService } from "../tools/mastermind-planning-service.js";
import { recoverApprovalDecisions } from "../tools/approval-recovery.js";
import { executeApprovedProjectMission } from "../tools/employee-worker.js";
import { createProjectExecutionHandler } from "../tools/project-execution-handler.js";
import { canUseTool } from "../tools/permissions.js";

const originalEmployees = JSON.parse(
  fs.readFileSync("data/employees.json", "utf8")
);
const generatedEmployees = JSON.parse(
  fs.readFileSync("data/generated-employees.json", "utf8")
);

const workspaceEmployees = [
  ...originalEmployees,
  ...generatedEmployees
].filter(employee => canUseTool(employee.name, "workspace.write"));

function hasCompleteEligibleMissionAssignments(mission) {
  const tasks = mission?.plan?.tasks;
  const assignments = mission?.assignments;

  if (
    !Array.isArray(tasks) || tasks.length < 1 || tasks.length > 8 ||
    !Array.isArray(assignments) || assignments.length !== tasks.length
  ) return false;

  const taskById = new Map();

  for (const task of tasks) {
    if (
      !task ||
      typeof task.taskId !== "string" ||
      !task.taskId.trim() ||
      taskById.has(task.taskId)
    ) return false;

    taskById.set(task.taskId, task);
  }

  const seenTasks = new Set();
  const seenEmployees = new Set();

  for (const assignment of assignments) {
    if (
      !assignment ||
      assignment.status !== "proposed" ||
      typeof assignment.taskId !== "string" ||
      seenTasks.has(assignment.taskId)
    ) return false;

    const task = taskById.get(assignment.taskId);
    if (!task || assignment.assignedRole !== task.assignedRole) {
      return false;
    }

    const employee = workspaceEmployees.find(candidate =>
      typeof candidate.id === typeof assignment.employeeId &&
      candidate.id === assignment.employeeId &&
      candidate.name === assignment.employeeName &&
      (candidate.role || candidate.name) === task.assignedRole
    );

    if (!employee) return false;

    const employeeKey = `${typeof employee.id}:${employee.id}`;
    if (seenEmployees.has(employeeKey)) return false;

    seenTasks.add(assignment.taskId);
    seenEmployees.add(employeeKey);
  }

  return seenTasks.size === tasks.length;
}

test("HTTP project execution: authenticated approved mission builds once", async t => {
  const projectRoot = path.resolve(".");
  const workspaceRoot = path.join(projectRoot, "workspace");
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "shikshabharat-http-build-")
  );

  const workspaceStat = fs.lstatSync(workspaceRoot);
  assert.equal(workspaceStat.isSymbolicLink(), false);
  assert.equal(workspaceStat.isDirectory(), true);

  let missionId;
  let server;
  let generatorCalls = 0;

  const missionStore = createMissionStore(
    path.join(tempRoot, "missions.json")
  );
  const approvalStore = createApprovalStore(
    path.join(tempRoot, "approvals.json")
  );

  t.after(async () => {
    if (server?.listening) {
      await new Promise(resolve => server.close(resolve));
    }

    if (missionId) {
      fs.rmSync(path.join(workspaceRoot, missionId), {
        recursive: true,
        force: true
      });
    }

    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  // Create an isolated mission.
  const created = missionStore.createMission(
    "Build a simple student study dashboard."
  );
  missionId = created.id;

  // Plan using a deterministic test planner.
  const planMission = createMastermindPlanningService({
    getMission: missionStore.getMission,
    attachMissionPlan: missionStore.attachMissionPlan,
    createAgentPlan: async () => ({
      summary: "Build a student study dashboard.",
      tasks: [{
        title: "Build dashboard",
        description: "Create a basic student dashboard.",
        assignedRole: "Technical Writer",
        acceptanceCriteria: ["Show a dashboard heading"]
      }]
    })
  });

  const planned = await planMission({
    missionId,
    employee: { id: 27, name: "Technical Writer" },
    eligibleRoles: ["Technical Writer"]
  });

  const task = planned.mission.plan.tasks[0];

  // Verify the official employee and permission.
  assert.equal(
    workspaceEmployees.some(employee =>
      employee.id === 27 &&
      employee.name === "Technical Writer"
    ),
    true
  );
  assert.equal(canUseTool("Technical Writer", "workspace.write"), true);

  missionStore.attachMissionAssignments(missionId, [{
    taskId: task.taskId,
    assignedRole: "Technical Writer",
    employeeId: 27,
    employeeName: "Technical Writer",
    status: "proposed"
  }]);

  // Request and record human approval in isolated stores.
  const approval = approvalStore.requestApproval(
    "Technical Writer",
    "mastermind.mission.review",
    { missionId }
  );

  missionStore.attachApprovalAndRequestReview(missionId, approval.id);

  approvalStore.claimApproval(approval.id);
  approvalStore.beginApprovalDecision(approval.id, "approved");

  const recovery = recoverApprovalDecisions({
    listApprovals: approvalStore.listApprovals,
    getMission: missionStore.getMission,
    updateMissionStatus: missionStore.updateMissionStatus,
    completeApprovalDecision: approvalStore.completeApprovalDecision
  });

  assert.equal(recovery.recovered, 1);
  assert.deepEqual(recovery.unresolved, []);
  assert.equal(missionStore.getMission(missionId).status, "approved");

  // The HTTP handler receives dependencies internally.
  // The request body cannot replace the fake generator or workspace root.
  const handler = createProjectExecutionHandler({
    getMission: missionStore.getMission,
    beginProjectExecution: missionStore.beginProjectExecution,
    releaseProjectExecution: missionStore.releaseProjectExecution,
    attachProjectResult: missionStore.attachProjectResult,
    hasCompleteEligibleMissionAssignments,
    executeApprovedProjectMission: mission =>
      executeApprovedProjectMission(mission, {
        generateProject: async () => {
          generatorCalls++;
          return [
            {
              path: "index.html",
              content: [
                "<!doctype html>",
                "<html><head>",
                "<title>Student Dashboard</title>",
                '<link rel="stylesheet" href="style.css">',
                "</head><body>",
                "<h1>Student Dashboard</h1>",
                '<script src="app.js"></script>',
                "</body></html>"
              ].join("")
            },
            {
              path: "style.css",
              content: "body { font-family: sans-serif; }"
            },
            {
              path: "app.js",
              content: 'console.log("Dashboard loaded");'
            }
          ];
        }
      }),
    workspaceRoot
  });

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());

  const testToken = "test-only-http-handler-token";

  function testAuth(req, res, next) {
    if (req.get("authorization") !== `Bearer ${testToken}`) {
      return res.sendStatus(401);
    }
    next();
  }

  app.post(
    "/api/mastermind/missions/:id/execute-project",
    testAuth,
    handler
  );

  server = createServer(app);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const endpoint =
    `http://127.0.0.1:${address.port}/api/mastermind/missions/${missionId}/execute-project`;

  // Unauthenticated request must not run the generator.
  const unauthorized = await fetch(endpoint, { method: "POST" });
  assert.equal(unauthorized.status, 401);
  assert.equal(generatorCalls, 0);

  // Authenticated request: body cannot inject dependencies.
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${testToken}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      workspaceRoot: "/tmp/untrusted",
      generateProject: "untrusted-client-value"
    })
  });

  const result = await response.json();

  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.status, "project_created");
  assert.equal(result.executionStarted, true);
  assert.equal(result.codeExecuted, false);
  assert.equal(result.tested, false);
  assert.equal(result.deployed, false);
  assert.equal(result.files.length, 3);
  assert.equal(generatorCalls, 1);

  const savedMission = missionStore.getMission(missionId);
  assert.equal(savedMission.status, "approved");
  assert.equal(savedMission.projectResult.status, "project_created");
  assert.equal(savedMission.projectResult.codeExecuted, false);

  // A second request must not create another project.
  const duplicate = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${testToken}`,
      "content-type": "application/json"
    },
    body: "{}"
  });

  assert.equal(duplicate.status, 409);
  assert.equal(generatorCalls, 1);
});

// Isolated failure-path HTTP tests. No production stores or real Gemini calls.
async function runProjectExecutionFailureScenario(t, scenario) {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), `shiksha-failure-${scenario}-`)
  );
  const workspaceRoot = path.join(tempRoot, "workspace");
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const ids = {
    gemini: "00000000-0000-4000-8000-000000000001",
    partial: "00000000-0000-4000-8000-000000000002",
    persistence: "00000000-0000-4000-8000-000000000003",
    existing: "00000000-0000-4000-8000-000000000004"
  };

  const missionId = ids[scenario];
  const mission = {
    id: missionId,
    status: "approved",
    projectResult: null,
    projectExecution: null
  };

  let markerStarted = false;
  let markerReleased = 0;
  let workerCalls = 0;
  let server;

  if (scenario === "existing") {
    fs.mkdirSync(path.join(workspaceRoot, missionId));
  }

  const handler = createProjectExecutionHandler({
    getMission: id => id === missionId ? mission : null,

    beginProjectExecution: () => {
      markerStarted = true;
      mission.projectExecution = { status: "started" };
      return mission;
    },

    releaseProjectExecution: () => {
      markerReleased++;
      markerStarted = false;
      delete mission.projectExecution;
    },

    attachProjectResult: () => {
      if (scenario === "persistence") {
        throw new Error("Simulated result persistence failure.");
      }
      throw new Error("Unexpected result persistence call.");
    },

    hasCompleteEligibleMissionAssignments: () => true,

    executeApprovedProjectMission: async () => {
      workerCalls++;

      if (scenario === "gemini") {
        const error = new Error("Simulated Gemini configuration failure.");
        error.code = "GEMINI_NOT_CONFIGURED";
        throw error;
      }

      if (scenario === "partial") {
        fs.mkdirSync(path.join(workspaceRoot, missionId));
        const error = new Error("Simulated partial write failure.");
        error.execution = {
          missionId,
          status: "project_save_failed",
          executionStarted: true,
          codeExecuted: false,
          tested: false,
          deployed: false
        };
        throw error;
      }

      if (scenario === "persistence") {
        fs.mkdirSync(path.join(workspaceRoot, missionId));
        return {
          missionId,
          status: "project_created",
          executionStarted: true,
          codeExecuted: false,
          tested: false,
          deployed: false,
          workspace: path.join(workspaceRoot, missionId),
          files: [{ file: "index.html" }]
        };
      }

      throw new Error("Worker must not run for an existing workspace.");
    },

    workspaceRoot
  });

  const app = express();
  app.use(express.json());
  app.post("/execute/:id", handler);

  server = createServer(app);

  t.after(async () => {
    if (server?.listening) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const response = await fetch(
    `http://127.0.0.1:${address.port}/execute/${missionId}`,
    { method: "POST" }
  );
  const body = await response.json();

  return {
    response,
    body,
    markerStarted,
    markerReleased,
    workerCalls,
    mission,
    workspaceRoot,
    missionId
  };
}

test("HTTP failure: Gemini failure releases marker when no workspace exists", async t => {
  const result = await runProjectExecutionFailureScenario(t, "gemini");

  assert.equal(result.response.status, 503);
  assert.equal(result.markerStarted, false);
  assert.equal(result.markerReleased, 1);
  assert.equal(result.workerCalls, 1);
  assert.equal(result.mission.projectExecution, undefined);
  assert.equal(
    fs.existsSync(path.join(result.workspaceRoot, result.missionId)),
    false
  );
});

test("HTTP failure: partial workspace keeps execution marker for manual review", async t => {
  const result = await runProjectExecutionFailureScenario(t, "partial");

  assert.equal(result.response.status, 502);
  assert.equal(result.body.status, "project_save_failed");
  assert.equal(result.markerStarted, true);
  assert.equal(result.markerReleased, 0);
  assert.equal(result.workerCalls, 1);
  assert.equal(result.mission.projectExecution.status, "started");
  assert.equal(
    fs.existsSync(path.join(result.workspaceRoot, result.missionId)),
    true
  );
});

test("HTTP failure: result persistence failure keeps marker and blocks retry", async t => {
  const result = await runProjectExecutionFailureScenario(t, "persistence");

  assert.equal(result.response.status, 500);
  assert.equal(result.body.projectCreated, true);
  assert.equal(result.body.projectResultSaved, false);
  assert.equal(result.markerStarted, true);
  assert.equal(result.markerReleased, 0);
  assert.equal(result.workerCalls, 1);
  assert.equal(result.mission.projectExecution.status, "started");
  assert.equal(
    fs.existsSync(path.join(result.workspaceRoot, result.missionId)),
    true
  );
});

test("HTTP failure: existing workspace blocks generation before marker starts", async t => {
  const result = await runProjectExecutionFailureScenario(t, "existing");

  assert.equal(result.response.status, 409);
  assert.equal(result.body.manualReviewRequired, true);
  assert.equal(result.markerStarted, false);
  assert.equal(result.markerReleased, 0);
  assert.equal(result.workerCalls, 0);
  assert.equal(result.mission.projectExecution, null);
});
