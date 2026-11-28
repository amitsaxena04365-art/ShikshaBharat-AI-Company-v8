import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";

import { createMissionStore } from "../tools/mission-store.js";
import { createApprovalStore } from "../tools/approval.js";
import { createMastermindPlanningService } from "../tools/mastermind-planning-service.js";
import { recoverApprovalDecisions } from "../tools/approval-recovery.js";
import { executeApprovedProjectMission } from "../tools/employee-worker.js";
import { writeProjectFiles } from "../tools/project-file-writer.js";
import { validateProjectWorkspace } from "../tools/project-validator.js";
import { createPreviewApp } from "../tools/project-preview-server.js";

test("isolated Mastermind workflow: mission to validated preview", async t => {
  const projectRoot = path.resolve(".");
  const workspaceRoot = path.join(projectRoot, "workspace");
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "shikshabharat-e2e-")
  );

  let missionId;
  let server;

  fs.mkdirSync(workspaceRoot, { recursive: true });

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

  // 1. Create mission in isolated store.
  const created = missionStore.createMission(
    "Build a simple student study dashboard."
  );
  missionId = created.id;

  assert.equal(created.status, "planned");
  assert.equal(created.executionStarted, false);

  // 2. Plan using a deterministic fake planner.
  const planMission = createMastermindPlanningService({
    getMission: missionStore.getMission,
    attachMissionPlan: missionStore.attachMissionPlan,
    createAgentPlan: async () => ({
      summary: "Create a simple student study dashboard.",
      tasks: [{
        title: "Build the dashboard",
        description: "Create a basic student dashboard interface.",
        assignedRole: "Technical Writer",
        acceptanceCriteria: [
          "Dashboard has a visible heading",
          "Local CSS and JavaScript files are linked"
        ]
      }]
    })
  });

  const planned = await planMission({
    missionId,
    employee: { id: 27, name: "Technical Writer" },
    eligibleRoles: ["Technical Writer"]
  });

  assert.equal(planned.mission.status, "planned");
  assert.equal(planned.approvalRequired, true);
  assert.equal(planned.executionStarted, false);
  assert.equal(planned.mission.plan.tasks.length, 1);

  // 3. Assign the official employee identity.
  const task = planned.mission.plan.tasks[0];

  const assigned = missionStore.attachMissionAssignments(missionId, [{
    taskId: task.taskId,
    assignedRole: "Technical Writer",
    employeeId: 27,
    employeeName: "Technical Writer",
    status: "proposed"
  }]);

  assert.equal(assigned.assignments.length, 1);
  assert.equal(assigned.assignments[0].status, "proposed");

  // 4. Request human approval in the isolated approval store.
  const approval = approvalStore.requestApproval(
    "Technical Writer",
    "mastermind.mission.review",
    { missionId }
  );

  missionStore.attachApprovalAndRequestReview(missionId, approval.id);

  assert.equal(
    missionStore.getMission(missionId).status,
    "awaiting-approval"
  );

  // 5. Verify build is blocked before approval.
  let generatorCalled = false;
  let workspaceCreated = false;

  await assert.rejects(
    executeApprovedProjectMission(
      missionStore.getMission(missionId),
      {
        generateProject: async () => {
          generatorCalled = true;
          return [];
        },
        workspaceFactory: () => {
          workspaceCreated = true;
          return path.join(workspaceRoot, missionId);
        }
      }
    ),
    error => error.code === "MISSION_NOT_APPROVED"
  );

  assert.equal(generatorCalled, false);
  assert.equal(workspaceCreated, false);

  // 6. Record a human approval decision and recover its transaction.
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
  assert.equal(approvalStore.getApproval(approval.id).status, "approved");

  // 7. Build using fake generated files and the real safe writer.
  const buildResult = await executeApprovedProjectMission(
    missionStore.getMission(missionId),
    {
      generateProject: async () => [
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
      ],
      workspaceFactory: id => {
        const directory = path.join(workspaceRoot, id);
        fs.mkdirSync(directory);
        return directory;
      },
      projectWriter: writeProjectFiles
    }
  );

  assert.equal(buildResult.status, "project_created");
  assert.equal(buildResult.executionStarted, true);
  assert.equal(buildResult.codeExecuted, false);
  assert.equal(buildResult.tested, false);
  assert.equal(buildResult.deployed, false);
  assert.equal(buildResult.files.length, 3);

  // 8. Persist the safe project result.
  const saved = missionStore.attachProjectResult(
    missionId,
    buildResult
  );

  assert.equal(saved.projectResult.status, "project_created");
  assert.equal(saved.projectResult.codeExecuted, false);

  // 9. Validate saved files and persist SHA-256 hashes.
  const validation = validateProjectWorkspace(buildResult.workspace);

  assert.equal(validation.ok, true, JSON.stringify(validation.errors));
  assert.equal(validation.status, "passed");
  assert.equal(validation.codeExecuted, false);
  assert.equal(validation.deployed, false);
  assert.equal(validation.filesChecked, 3);
  assert.equal(Object.keys(validation.fileHashes).length, 3);

  const validatedMission = missionStore.attachProjectValidation(
    missionId,
    validation
  );

  assert.equal(validatedMission.projectValidation.status, "passed");
  assert.equal(
    Object.keys(validatedMission.projectValidation.fileHashes).length,
    3
  );

  // 10. Start preview only on an ephemeral loopback port.
  const previewApp = createPreviewApp({
    getMission: missionStore.getMission,
    validateProjectWorkspace,
    workspaceRoot
  });

  server = createServer(previewApp);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  assert.ok(address && typeof address === "object");

  const response = await fetch(
    `http://127.0.0.1:${address.port}/preview/${missionId}/`
  );

  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /Student Dashboard/);

  const csp = response.headers.get("content-security-policy");
  assert.ok(csp);
  assert.match(csp, /sandbox allow-scripts/);

  // Final safety assertions.
  const finalMission = missionStore.getMission(missionId);

  assert.equal(finalMission.status, "approved");
  assert.equal(finalMission.executionStarted, false);
  assert.equal(finalMission.projectResult.codeExecuted, false);
  assert.equal(finalMission.projectResult.deployed, false);
  assert.equal(finalMission.projectValidation.codeExecuted, false);
  assert.equal(finalMission.projectValidation.deployed, false);
});
