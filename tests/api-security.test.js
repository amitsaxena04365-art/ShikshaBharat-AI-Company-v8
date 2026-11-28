import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMissionStore } from "../tools/mission-store.js";

const root = new URL("../", import.meta.url);
let server;
let baseURL;
let port;
const missionStoreTestFile = path.join(os.tmpdir(), `shiksha-missions-api-test-${process.pid}.json`);
const cycleStoreTestFile = path.join(os.tmpdir(), `shiksha-cycles-api-test-${process.pid}.json`);
const runHistoryTestFile = path.join(os.tmpdir(), `shiksha-run-history-api-test-${process.pid}.json`);
const approvalStoreTestFile = path.join(os.tmpdir(), `shiksha-approvals-api-test-${process.pid}.json`);

function prepareMissionForReview(missionId, options = {}) {
  const store = createMissionStore(missionStoreTestFile);
  const taskId = `review-task-${missionId}`;

  store.attachMissionPlan(missionId, {
    missionId,
    summary: "Test plan for human review",
    tasks: [{
      taskId,
      missionId,
      title: "Prepare UI design",
      assignedRole: "UI Designer",
      description: "Prepare a basic UI design.",
      acceptanceCriteria: ["A clear UI design is documented."]
    }]
  });

  if (options.attachAssignments === false) return;

  store.attachMissionAssignments(missionId, [{
    taskId,
    assignedRole: "UI Designer",
    employeeId: options.employeeId ?? 7,
    employeeName: options.employeeName ?? "UI Designer",
    status: "proposed"
  }]);
}

async function getFreePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  const selectedPort = address.port;
  await new Promise((resolve, reject) =>
    listener.close(error => error ? reject(error) : resolve())
  );
  return selectedPort;
}

async function waitForServer() {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Test server exited with code ${server.exitCode}`);
    }
    try {
      const response = await fetch(`${baseURL}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("Test server did not become ready within 10 seconds");
}

test("API security integration", async t => {
  port = await getFreePort();
  baseURL = `http://127.0.0.1:${port}`;

  // Empty values prevent server.js from importing credentials from .env.
  server = spawn(process.execPath, ["server.js"], {
    cwd: new URL(".", root).pathname,
    env: {
      ...process.env,
      PORT: String(port),
      ADMIN_TOKEN: "test-only-admin-token",
      GEMINI_API_KEY: "",
      MISSION_STORE_PATH: missionStoreTestFile,
      SELF_IMPROVEMENT_CYCLE_STORE_PATH: cycleStoreTestFile,
      RUN_HISTORY_STORE_PATH: runHistoryTestFile,
      APPROVAL_STORE_PATH: approvalStoreTestFile
    },
    stdio: "ignore"
  });

  try {
    await waitForServer();

    await t.test("health endpoint responds successfully", async () => {
      const r = await fetch(`${baseURL}/api/health`);
      assert.equal(r.status, 200);
      const data = await r.json();
      assert.equal(data.ok, true);
      assert.equal(data.version, "8.0.0");
    });

    await t.test("security headers are present on API and frontend", async () => {
      for (const url of ["/api/health", "/"]) {
        const response = await fetch(`${baseURL}${url}`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(response.headers.get("x-powered-by"), null);
        assert.equal(response.headers.get("x-frame-options"), "DENY");
        assert.equal(
          response.headers.get("referrer-policy"),
          "strict-origin-when-cross-origin"
        );
        assert.equal(
          response.headers.get("permissions-policy"),
          "camera=(), microphone=(), geolocation=()"
        );
        assert.equal(
          response.headers.get("cross-origin-resource-policy"),
          "same-origin"
        );
        assert.equal(
          response.headers.get("content-security-policy"),
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
        );
      }
    });

    await t.test("normal frontend assets remain accessible", async () => {
      for (const asset of ["/", "/app.js", "/headquarters.js"]) {
        const response = await fetch(`${baseURL}${asset}`);
        assert.equal(response.status, 200, `${asset} should remain accessible`);
      }
    });

    await t.test("retained public backup files are not served", async () => {
      for (const asset of [
        "/app.js.backup-mobile",
        "/index.html.token-backup",
        "/headquarters.js.before-552-20261016-201013"
      ]) {
        const response = await fetch(`${baseURL}${asset}`);
        assert.equal(response.status, 404, `${asset} must not be served`);
      }
    });

    await t.test("Wikipedia research endpoint rate-limits requests per client IP", async () => {
      const statuses = [];
      let limitedResponse;

      for (let i = 0; i < 21; i++) {
        const response = await fetch(`${baseURL}/api/research/wikipedia`);
        statuses.push(response.status);

        if (i === 20) {
          limitedResponse = response;
        } else {
          await response.text();
        }
      }

      assert.deepEqual(statuses.slice(0, 20), Array(20).fill(400));
      assert.equal(limitedResponse.status, 429);
      assert.match(limitedResponse.headers.get("retry-after") || "", /^\d+$/);

      const data = await limitedResponse.json();
      assert.equal(data.ok, false);
    });

    await t.test("existing employee records remain available", async () => {
      const r = await fetch(`${baseURL}/api/employees`);
      assert.equal(r.status, 200);
      const employees = await r.json();
      assert.equal(employees.length, 52);
    });

    await t.test("self-improvement cycles require authentication", async () => {
      const getResponse = await fetch(`${baseURL}/api/self-improvement/cycles`);
      assert.equal(getResponse.status, 401);

      const postResponse = await fetch(`${baseURL}/api/self-improvement/cycles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal: "Unauthenticated cycle" })
      });
      assert.equal(postResponse.status, 401);
    });

    await t.test("cycle trusted-test route requires authentication and returns 404 for unknown cycles", async () => {
      const url = `${baseURL}/api/self-improvement/cycles/missing-cycle/test`;

      const unauthenticated = await fetch(url, { method: "POST" });
      assert.equal(unauthenticated.status, 401);

      const authenticated = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer test-only-admin-token" }
      });
      assert.equal(authenticated.status, 404);
    });

    await t.test("cycle API validates, creates, lists and retrieves safely", async () => {
      const url = `${baseURL}/api/self-improvement/cycles`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const invalid = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ goal: "   " })
      });
      assert.equal(invalid.status, 400);

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          goal: "Review project safety and prepare a report"
        })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      assert.equal(created.goal, "Review project safety and prepare a report");
      assert.equal(created.status, "planned");
      assert.equal(created.approvalRequired, true);
      assert.equal(created.executionStarted, false);
      assert.equal(created.test, null);
      assert.ok(created.id);

      const listResponse = await fetch(url, { headers });
      assert.equal(listResponse.status, 200);
      const listed = await listResponse.json();
      assert.equal(listed.cycles.length, 1);
      assert.equal(listed.cycles[0].id, created.id);

      const detailResponse = await fetch(`${url}/${created.id}`, { headers });
      assert.equal(detailResponse.status, 200);
      const detail = await detailResponse.json();
      assert.equal(detail.id, created.id);

      const missingResponse = await fetch(`${url}/missing-cycle`, { headers });
      assert.equal(missingResponse.status, 404);
    });

    await t.test("Mastermind missions require authentication", async () => {
      const getResponse = await fetch(`${baseURL}/api/mastermind/missions`);
      assert.equal(getResponse.status, 401);

      const postResponse = await fetch(`${baseURL}/api/mastermind/missions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mission: "Unauthenticated test" })
      });
      assert.equal(postResponse.status, 401);
    });

    await t.test("Project execution route enforces authentication and approval", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const projectURL = `${url}/missing-project-mission/execute-project`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const unauthenticated = await fetch(projectURL, { method: "POST" });
      assert.equal(unauthenticated.status, 401);

      const invalidToken = await fetch(projectURL, {
        method: "POST",
        headers: {
          Authorization: "Bearer invalid-test-token",
          "Content-Type": "application/json"
        }
      });
      assert.equal(invalidToken.status, 401);

      const unknownMission = await fetch(projectURL, {
        method: "POST",
        headers
      });
      assert.equal(unknownMission.status, 404);

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Project execution approval gate test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      const notApproved = await fetch(
        `${url}/${created.id}/execute-project`,
        { method: "POST", headers }
      );
      assert.equal(notApproved.status, 409);

      const saved = createMissionStore(missionStoreTestFile).getMission(created.id);
      assert.equal(saved.status, "planned");
      assert.equal(saved.executionStarted, false);

      // A saved project result must block a second generation attempt.
      const savedResultResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Saved project retry guard test" })
      });
      assert.equal(savedResultResponse.status, 201);
      const savedResultMission = await savedResultResponse.json();

      const store = createMissionStore(missionStoreTestFile);
      store.updateMissionStatus(savedResultMission.id, "testing");
      store.updateMissionStatus(savedResultMission.id, "awaiting-approval");
      store.updateMissionStatus(savedResultMission.id, "approved");

      const projectRoot = new URL(".", root).pathname;
      const savedWorkspace = path.join(projectRoot, "workspace", savedResultMission.id);

      store.attachProjectResult(savedResultMission.id, {
        missionId: savedResultMission.id,
        status: "project_created",
        executionStarted: true,
        codeExecuted: false,
        tested: false,
        deployed: false,
        workspace: savedWorkspace,
        files: [{
          file: "index.html",
          path: path.join(savedWorkspace, "index.html")
        }]
      });

      const savedResultRetry = await fetch(
        `${url}/${savedResultMission.id}/execute-project`,
        { method: "POST", headers }
      );
      assert.equal(savedResultRetry.status, 409);
      const savedResultBody = await savedResultRetry.json();
      assert.equal(savedResultBody.executionStarted, false);
      assert.equal(savedResultBody.projectResultSaved, true);
      assert.equal(savedResultBody.manualReviewRequired, true);

      // An existing workspace entry must block generation without changing it.
      const workspaceMissionResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Existing workspace retry guard test" })
      });
      assert.equal(workspaceMissionResponse.status, 201);
      const workspaceMission = await workspaceMissionResponse.json();

      prepareMissionForReview(workspaceMission.id);
      store.updateMissionStatus(workspaceMission.id, "testing");
      store.updateMissionStatus(workspaceMission.id, "awaiting-approval");
      store.updateMissionStatus(workspaceMission.id, "approved");

      const workspaceRoot = path.join(projectRoot, "workspace");
      const existingWorkspace = path.join(workspaceRoot, workspaceMission.id);
      await fs.mkdir(existingWorkspace, { mode: 0o700 });

      try {
        const workspaceRetry = await fetch(
          `${url}/${workspaceMission.id}/execute-project`,
          { method: "POST", headers }
        );
        assert.equal(workspaceRetry.status, 409);
        const workspaceBody = await workspaceRetry.json();
        assert.equal(workspaceBody.executionStarted, false);
        assert.equal(workspaceBody.manualReviewRequired, true);
        assert.equal((await fs.stat(existingWorkspace)).isDirectory(), true);
      } finally {
        await fs.rm(existingWorkspace, { recursive: true, force: true });
      }

      // A durable started marker must block duplicate project execution.
      const markerMissionResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Existing execution marker guard test" })
      });
      assert.equal(markerMissionResponse.status, 201);
      const markerMission = await markerMissionResponse.json();

      prepareMissionForReview(markerMission.id);
      store.updateMissionStatus(markerMission.id, "testing");
      store.updateMissionStatus(markerMission.id, "awaiting-approval");
      store.updateMissionStatus(markerMission.id, "approved");

      const markedMission = store.beginProjectExecution(markerMission.id);
      assert.equal(markedMission.projectExecution.status, "started");

      const markerRetry = await fetch(
        `${url}/${markerMission.id}/execute-project`,
        { method: "POST", headers }
      );
      assert.equal(markerRetry.status, 409);

      const markerRetryBody = await markerRetry.json();
      assert.equal(markerRetryBody.executionStarted, false);
      assert.equal(markerRetryBody.manualReviewRequired, true);
      assert.equal(
        store.getMission(markerMission.id).projectExecution.status,
        "started"
      );

      // With Gemini unavailable, a pre-workspace failure should release the marker.
      const noGeminiMissionResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Safe marker release without Gemini test" })
      });
      assert.equal(noGeminiMissionResponse.status, 201);
      const noGeminiMission = await noGeminiMissionResponse.json();

      prepareMissionForReview(noGeminiMission.id);
      store.updateMissionStatus(noGeminiMission.id, "testing");
      store.updateMissionStatus(noGeminiMission.id, "awaiting-approval");
      store.updateMissionStatus(noGeminiMission.id, "approved");

      const noGeminiResponse = await fetch(
        `${url}/${noGeminiMission.id}/execute-project`,
        { method: "POST", headers }
      );

      assert.equal(noGeminiResponse.status, 503);
      assert.equal(
        store.getMission(noGeminiMission.id).projectExecution,
        undefined
      );
    });

    await t.test("Project validation route enforces authentication and validates saved workspace", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const unauthenticated = await fetch(
        `${url}/missing-validation-mission/validate-project`,
        { method: "POST" }
      );
      assert.equal(unauthenticated.status, 401);

      const invalidToken = await fetch(
        `${url}/missing-validation-mission/validate-project`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer invalid-test-token",
            "Content-Type": "application/json"
          }
        }
      );
      assert.equal(invalidToken.status, 401);

      const unknownMission = await fetch(
        `${url}/missing-validation-mission/validate-project`,
        { method: "POST", headers }
      );
      assert.equal(unknownMission.status, 404);

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Project validation integration test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      const validationURL = `${url}/${created.id}/validate-project`;

      const noSavedResult = await fetch(validationURL, {
        method: "POST",
        headers,
        body: JSON.stringify({ workspace: "/tmp" })
      });
      assert.equal(noSavedResult.status, 409);
      const noSavedBody = await noSavedResult.json();
      assert.equal(noSavedBody.validationStarted, false);

      const store = createMissionStore(missionStoreTestFile);
      store.updateMissionStatus(created.id, "testing");
      store.updateMissionStatus(created.id, "awaiting-approval");
      store.updateMissionStatus(created.id, "approved");

      const projectRoot = new URL(".", root).pathname;
      const workspaceDir = path.join(projectRoot, "workspace", created.id);

      try {
        await fs.mkdir(workspaceDir, { mode: 0o700 });

        const html = "<html><head><title>Validation Test</title></head><body>Test</body></html>";
        const css = "body { font-family: sans-serif; }";

        await fs.writeFile(path.join(workspaceDir, "index.html"), html, {
          encoding: "utf8",
          mode: 0o600
        });
        await fs.writeFile(path.join(workspaceDir, "style.css"), css, {
          encoding: "utf8",
          mode: 0o600
        });

        store.attachProjectResult(created.id, {
          missionId: created.id,
          status: "project_created",
          executionStarted: true,
          codeExecuted: false,
          tested: false,
          deployed: false,
          workspace: workspaceDir,
          files: [
            { file: "index.html", path: path.join(workspaceDir, "index.html") },
            { file: "style.css", path: path.join(workspaceDir, "style.css") }
          ]
        });

        const validResponse = await fetch(validationURL, {
          method: "POST",
          headers
        });

        assert.equal(validResponse.status, 200);
        const validBody = await validResponse.json();

        assert.equal(validBody.ok, true);
        assert.equal(validBody.validationStarted, true);
        assert.equal(validBody.filesChecked, 2);
        assert.equal(validBody.validationSaved, true);

        const passedMission = store.getMission(created.id);
        assert.equal(passedMission.projectValidation.status, "passed");
        assert.equal(passedMission.projectValidation.ok, true);
        assert.equal(passedMission.projectValidation.filesChecked, 2);

        assert.equal(validBody.codeExecuted, false);
        assert.equal(validBody.deployed, false);

        await fs.unlink(path.join(workspaceDir, "style.css"));

        const mismatchResponse = await fetch(validationURL, {
          method: "POST",
          headers
        });

        assert.equal(mismatchResponse.status, 200);
        const mismatchBody = await mismatchResponse.json();

        assert.equal(mismatchBody.ok, false);
        assert.equal(mismatchBody.status, "failed");
        assert.equal(mismatchBody.validationSaved, true);

        const failedMission = store.getMission(created.id);
        assert.equal(failedMission.projectValidation.status, "failed");
        assert.equal(failedMission.projectValidation.ok, false);
        assert.ok(failedMission.projectValidation.errors.length > 0);
        assert.equal(failedMission.projectValidation.filesChecked, 1);
        assert.deepEqual(
          failedMission.projectValidation.files,
          ["index.html", "style.css"]
        );

        assert.equal(mismatchBody.codeExecuted, false);
        assert.equal(mismatchBody.deployed, false);
      } finally {
        await fs.rm(workspaceDir, { recursive: true, force: true });
      }
    });

    await t.test("Mastermind missions validate, save and list without executing", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const invalid = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "   " })
      });
      assert.equal(invalid.status, 400);

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Plan a sample education app" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      assert.equal(created.mission, "Plan a sample education app");
      assert.equal(created.status, "planned");
      assert.equal(created.approvalRequired, true);
      assert.equal(created.executionStarted, false);
      assert.ok(created.id);

      const listResponse = await fetch(url, { headers });
      assert.equal(listResponse.status, 200);
      const result = await listResponse.json();
      const savedMission = result.missions.find(item => item.id === created.id);
      assert.ok(savedMission, "newly created mission should appear in the list");
      assert.equal(savedMission.executionStarted, false);
      assert.equal(savedMission.status, "planned");
    });

    await t.test("Mastermind assignment endpoint is authenticated and proposes safe assignments", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const unauthenticated = await fetch(
        `${url}/missing-mission/assign`,
        { method: "POST" }
      );
      assert.equal(unauthenticated.status, 401);

      const createWithoutPlan = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Assignment requires a plan" })
      });
      assert.equal(createWithoutPlan.status, 201);
      const noPlanMission = await createWithoutPlan.json();

      const noPlanResponse = await fetch(
        `${url}/${noPlanMission.id}/assign`,
        { method: "POST", headers }
      );
      assert.equal(noPlanResponse.status, 409);

      const createPlannedMission = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Test safe assignment proposals" })
      });
      assert.equal(createPlannedMission.status, 201);
      const mission = await createPlannedMission.json();

      const store = createMissionStore(missionStoreTestFile);
      store.attachMissionPlan(mission.id, {
        missionId: mission.id,
        summary: "A test plan for assignment proposals.",
        tasks: [{
          taskId: "assignment-api-task-1",
          missionId: mission.id,
          title: "Prepare a strategy outline",
          assignedRole: "Strategy Director",
          description: "Draft a short strategy outline.",
          acceptanceCriteria: ["The outline includes a goal and milestones."]
        }]
      });

      const assignmentResponse = await fetch(
        `${url}/${mission.id}/assign`,
        { method: "POST", headers }
      );
      assert.equal(assignmentResponse.status, 201);

      const assignmentResult = await assignmentResponse.json();
      assert.equal(assignmentResult.executionStarted, false);
      assert.equal(assignmentResult.approvalRequired, true);
      assert.equal(assignmentResult.mission.assignments.length, 1);

      const assignment = assignmentResult.mission.assignments[0];
      assert.equal(assignment.taskId, "assignment-api-task-1");
      assert.equal(assignment.employeeName, "Strategy Director");
      assert.equal(assignment.employeeId, 52);
      assert.equal(assignment.assignedRole, "Strategy Director");
      assert.equal(assignment.status, "proposed");
      assert.equal(assignment.requiresApproval, true);
      assert.equal(assignment.executionStarted, false);

      const duplicate = await fetch(
        `${url}/${mission.id}/assign`,
        { method: "POST", headers }
      );
      assert.equal(duplicate.status, 409);
    });

    await t.test("Mastermind planning endpoint requires authentication", async () => {
      const url = `${baseURL}/api/mastermind/missions/test-mission/plan`;

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });

      assert.equal(response.status, 401);
    });

    await t.test("Mastermind planning endpoint safely reports missing Gemini configuration", async () => {
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createResponse = await fetch(
        `${baseURL}/api/mastermind/missions`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ mission: "Test planning without Gemini" })
        }
      );

      assert.equal(createResponse.status, 201);
      const created = await createResponse.json();

      const response = await fetch(
        `${baseURL}/api/mastermind/missions/${created.id}/plan`,
        { method: "POST", headers, body: JSON.stringify({ context: "" }) }
      );

      assert.equal(response.status, 503);
      const result = await response.json();
      assert.match(result.error, /Gemini API is not configured/);

      const listResponse = await fetch(
        `${baseURL}/api/mastermind/missions`,
        { headers }
      );
      assert.equal(listResponse.status, 200);

      const list = await listResponse.json();
      const saved = list.missions.find(item => item.id === created.id);

      assert.ok(saved);
      assert.equal(saved.status, "planned");
      assert.equal(saved.plan, undefined);
      assert.equal(saved.executionStarted, false);
    });

    await t.test("Mastermind planning validates requests before checking Gemini configuration", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const unknown = await fetch(
        `${url}/mission-that-does-not-exist/plan`,
        { method: "POST", headers, body: JSON.stringify({ context: "" }) }
      );
      assert.equal(unknown.status, 404);

      const createInvalidContextMission = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Invalid context validation test" })
      });
      assert.equal(createInvalidContextMission.status, 201);
      const invalidContextMission = await createInvalidContextMission.json();

      const invalidContext = await fetch(
        `${url}/${invalidContextMission.id}/plan`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ context: "bad\u0001context" })
        }
      );
      assert.equal(invalidContext.status, 400);

      const createReviewMission = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Non-planned status validation test" })
      });
      assert.equal(createReviewMission.status, 201);
      const reviewMission = await createReviewMission.json();
      prepareMissionForReview(reviewMission.id);

      const reviewResponse = await fetch(
        `${url}/${reviewMission.id}/request-approval`,
        { method: "POST", headers }
      );
      assert.equal(reviewResponse.status, 201);

      const nonPlanned = await fetch(
        `${url}/${reviewMission.id}/plan`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ context: "" })
        }
      );
      assert.equal(nonPlanned.status, 409);
    });

    await t.test("Mastermind review rejects missing or ineligible assignments", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      for (const scenario of [
        { mission: "Review without assignments", options: { attachAssignments: false } },
        { mission: "Review with unknown employee", options: { employeeId: 999999 } }
      ]) {
        const createdResponse = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ mission: scenario.mission })
        });
        assert.equal(createdResponse.status, 201);
        const created = await createdResponse.json();

        prepareMissionForReview(created.id, scenario.options);

        const response = await fetch(
          `${url}/${created.id}/request-approval`,
          { method: "POST", headers }
        );
        assert.equal(response.status, 409);

        const result = await response.json();
        assert.equal(result.executionStarted, false);
        assert.match(result.error, /complete plan and eligible employee assignments/);

        const saved = createMissionStore(missionStoreTestFile).getMission(created.id);
        assert.equal(saved.approvalId, undefined);
        assert.equal(saved.status, "planned");
      }
    });

    await t.test("Mastermind review requests require authentication and never execute code", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Review endpoint integration test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();
      prepareMissionForReview(created.id);

      const reviewURL = `${url}/${created.id}/request-approval`;

      const unauthenticated = await fetch(reviewURL, { method: "POST" });
      assert.equal(unauthenticated.status, 401);

      const reviewResponse = await fetch(reviewURL, {
        method: "POST",
        headers
      });
      assert.equal(reviewResponse.status, 201);

      const result = await reviewResponse.json();
      assert.equal(result.mission.id, created.id);
      assert.equal(result.mission.status, "awaiting-approval");
      assert.ok(result.mission.approvalId);
      assert.equal(result.approval.id, result.mission.approvalId);
      assert.equal(result.approval.action, "mastermind.mission.review");
      assert.equal(result.approval.status, "pending");
      assert.equal(result.approval.details.missionId, created.id);
      assert.equal(result.executionStarted, false);
      assert.match(result.message, /No code was executed/);

      const duplicate = await fetch(reviewURL, {
        method: "POST",
        headers
      });
      assert.equal(duplicate.status, 409);
    });

    await t.test("approving a mission review changes status without executing code", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Approve-only integration test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();
      prepareMissionForReview(created.id);

      const reviewResponse = await fetch(`${url}/${created.id}/request-approval`, {
        method: "POST",
        headers
      });
      assert.equal(reviewResponse.status, 201);
      const review = await reviewResponse.json();

      assert.equal(review.mission.status, "awaiting-approval");
      assert.equal(review.approval.details.missionId, created.id);
      assert.equal(review.approval.id, review.mission.approvalId);

      const decisionResponse = await fetch(
        `${baseURL}/api/approvals/${review.approval.id}/approve`,
        { method: "POST", headers }
      );
      assert.equal(decisionResponse.status, 200);
      const decision = await decisionResponse.json();

      assert.equal(decision.status, "approved");
      assert.equal(decision.mission.id, created.id);
      assert.equal(decision.mission.status, "approved");
      assert.equal(decision.mission.approvalId, decision.id);
      assert.equal(decision.executionStarted, false);
      assert.match(decision.message, /No code was executed/);
    });

    await t.test("approved mission simulation is authenticated, dry-run only, and non-mutating", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Simulation API integration test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      const simulationURL = `${url}/${created.id}/simulate`;
      const unauthenticated = await fetch(simulationURL, { method: "POST" });
      assert.equal(unauthenticated.status, 401);

      const missing = await fetch(`${url}/missing-simulation-mission/simulate`, {
        method: "POST",
        headers
      });
      assert.equal(missing.status, 404);

      const notApproved = await fetch(simulationURL, {
        method: "POST",
        headers
      });
      assert.equal(notApproved.status, 409);
      assert.equal((await notApproved.json()).executionStarted, false);

      const store = createMissionStore(missionStoreTestFile);
      store.attachMissionPlan(created.id, {
        missionId: created.id,
        summary: "A safe simulation test plan.",
        tasks: [{
          taskId: "simulation-api-task-1",
          missionId: created.id,
          title: "Prepare a strategy outline",
          assignedRole: "Strategy Director",
          description: "Draft a short strategy outline.",
          acceptanceCriteria: ["The outline includes a goal."]
        }]
      });

      const assignmentResponse = await fetch(`${url}/${created.id}/assign`, {
        method: "POST",
        headers
      });
      assert.equal(assignmentResponse.status, 201);

      const reviewResponse = await fetch(`${url}/${created.id}/request-approval`, {
        method: "POST",
        headers
      });
      assert.equal(reviewResponse.status, 201);
      const review = await reviewResponse.json();

      const approvalResponse = await fetch(
        `${baseURL}/api/approvals/${review.approval.id}/approve`,
        { method: "POST", headers }
      );
      assert.equal(approvalResponse.status, 200);
      assert.equal((await approvalResponse.json()).mission.status, "approved");

      const before = store.getMission(created.id);
      const simulationResponse = await fetch(simulationURL, {
        method: "POST",
        headers
      });
      assert.equal(simulationResponse.status, 200);

      const simulation = await simulationResponse.json();
      assert.equal(simulation.status, "simulated");
      assert.equal(simulation.executionStarted, false);
      assert.equal(simulation.results.length, 1);
      assert.equal(simulation.results[0].status, "simulated");
      assert.equal(simulation.results[0].executionStarted, false);

      assert.deepEqual(store.getMission(created.id), before);
    });

    await t.test("execution and simulation reject employee identity changes after approval", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Assignment identity tampering test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();

      const store = createMissionStore(missionStoreTestFile);
      store.attachMissionPlan(created.id, {
        missionId: created.id,
        summary: "Test identity validation after approval.",
        tasks: [{
          taskId: "identity-check-task",
          missionId: created.id,
          title: "Prepare strategy",
          assignedRole: "Strategy Director",
          description: "Prepare a short strategy document.",
          acceptanceCriteria: ["A strategy document is prepared."]
        }]
      });

      const assignmentResponse = await fetch(`${url}/${created.id}/assign`, {
        method: "POST",
        headers
      });
      assert.equal(assignmentResponse.status, 201);

      const reviewResponse = await fetch(
        `${url}/${created.id}/request-approval`,
        { method: "POST", headers }
      );
      assert.equal(reviewResponse.status, 201);
      const review = await reviewResponse.json();

      const approvalResponse = await fetch(
        `${baseURL}/api/approvals/${review.approval.id}/approve`,
        { method: "POST", headers }
      );
      assert.equal(approvalResponse.status, 200);

      const records = JSON.parse(
        await fs.readFile(missionStoreTestFile, "utf8")
      );
      const saved = records.find(item => item.id === created.id);
      assert.ok(saved);
      assert.equal(saved.status, "approved");

      saved.assignments[0].employeeId = 999999;
      await fs.writeFile(
        missionStoreTestFile,
        JSON.stringify(records, null, 2) + "\n",
        "utf8"
      );

      for (const action of ["execute", "simulate"]) {
        const response = await fetch(`${url}/${created.id}/${action}`, {
          method: "POST",
          headers
        });
        assert.equal(response.status, 409, `${action} must reject changed identity`);

        const result = await response.json();
        assert.equal(result.executionStarted, false);
        assert.match(result.error, /assignments are incomplete or no longer eligible/i);
      }

      const finalMission = store.getMission(created.id);
      assert.equal(finalMission.status, "approved");
      assert.equal(finalMission.executionStarted, false);
      assert.equal(finalMission.assignments[0].employeeId, 999999);
    });

    await t.test("rejecting a mission review changes status without executing code", async () => {
      const url = `${baseURL}/api/mastermind/missions`;
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const createdResponse = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mission: "Reject-only integration test" })
      });
      assert.equal(createdResponse.status, 201);
      const created = await createdResponse.json();
      prepareMissionForReview(created.id);

      const reviewResponse = await fetch(`${url}/${created.id}/request-approval`, {
        method: "POST",
        headers
      });
      assert.equal(reviewResponse.status, 201);
      const review = await reviewResponse.json();

      assert.equal(review.mission.status, "awaiting-approval");
      assert.equal(review.approval.details.missionId, created.id);
      assert.equal(review.approval.id, review.mission.approvalId);

      const decisionResponse = await fetch(
        `${baseURL}/api/approvals/${review.approval.id}/reject`,
        { method: "POST", headers }
      );
      assert.equal(decisionResponse.status, 200);
      const decision = await decisionResponse.json();

      assert.equal(decision.status, "rejected");
      assert.equal(decision.mission.id, created.id);
      assert.equal(decision.mission.status, "rejected");
      assert.equal(decision.mission.approvalId, decision.id);
      assert.equal(decision.executionStarted, false);
      assert.match(decision.message, /No code was executed/);
    });

    await t.test("tools permissions endpoint requires valid admin authentication", async () => {
      const url = `${baseURL}/api/tools/permissions?employee=CEO%20Assistant`;

      const missingToken = await fetch(url);
      assert.equal(missingToken.status, 401);
      await missingToken.text();

      const invalidToken = await fetch(url, {
        headers: { Authorization: "Bearer deliberately-invalid-test-token" }
      });
      assert.equal(invalidToken.status, 401);
      await invalidToken.text();

      const validToken = await fetch(url, {
        headers: { Authorization: "Bearer test-only-admin-token" }
      });
      assert.equal(validToken.status, 200);

      const data = await validToken.json();
      assert.equal(data.employee, "CEO Assistant");
      assert.deepEqual(data.permissions, ["workspace.write"]);
      assert.equal(data.canWriteWorkspace, true);
    });

    for (const route of [
      "/api/self-improvement/plan",
      "/api/self-improvement/audit",
      "/api/capability-candidates"
    ]) {
      await t.test(`unauthenticated GET ${route} is denied`, async () => {
        const r = await fetch(`${baseURL}${route}`);
        assert.equal(r.status, 401);
      });
    }

    for (const route of [
      "/api/self-improvement/plan",
      "/api/self-improvement/audit",
      "/api/capability-candidates"
    ]) {
      await t.test(`invalid token GET ${route} is denied`, async () => {
        const r = await fetch(`${baseURL}${route}`, {
          headers: { Authorization: "Bearer deliberately-invalid-test-token" }
        });
        assert.equal(r.status, 401);
      });
    }

    for (const route of [
      "/api/capability-discovery/search",
      "/api/capability-candidates/test-candidate/check-source",
      "/api/capability-candidates/test-candidate/review",
      "/api/approvals/test-approval/approve",
      "/api/mastermind/missions/test-mission/request-approval",
      "/api/mastermind/missions/test-mission/plan",
      "/api/approvals/test-approval/reject"
    ]) {
      await t.test(`unauthenticated POST ${route} is denied`, async () => {
        const r = await fetch(`${baseURL}${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        });
        assert.equal(r.status, 401);
      });
    }



    await t.test("capability discovery requires authentication and validates queries before searching", async () => {
      const url = `${baseURL}/api/capability-discovery/search`;
      const body = JSON.stringify({ query: "AI agents" });

      for (const headers of [
        { "Content-Type": "application/json" },
        {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong-test-token"
        }
      ]) {
        const response = await fetch(url, {
          method: "POST",
          headers,
          body
        });
        assert.equal(response.status, 401);
      }

      const invalidQuery = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-only-admin-token"
        },
        body: JSON.stringify({ query: "AI" })
      });

      assert.equal(invalidQuery.status, 400);
      const result = await invalidQuery.json();
      assert.match(result.error, /3 to 100/);

      const controlCharacterQuery = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-only-admin-token"
        },
        body: JSON.stringify({ query: "AI\nagents" })
      });

      assert.equal(controlCharacterQuery.status, 400);
    });

    await t.test("candidate review route enforces authentication and safely handles a missing candidate", async () => {
      const url = `${baseURL}/api/capability-candidates/missing-test-candidate/review`;
      const body = JSON.stringify({
        decision: "approved",
        reason: "Automated security test only"
      });

      for (const headers of [
        { "Content-Type": "application/json" },
        {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong-test-token"
        }
      ]) {
        const response = await fetch(url, {
          method: "POST",
          headers,
          body
        });
        assert.equal(response.status, 401);
      }

      const authenticated = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-only-admin-token"
        },
        body
      });
      assert.equal(authenticated.status, 404);
    });

    await t.test("authenticated approval routes return safe status codes", async () => {
      const auth = { Authorization: "Bearer test-only-admin-token" };
      const jsonHeaders = {
        ...auth,
        "Content-Type": "application/json"
      };

      const invalidToken = await fetch(`${baseURL}/api/approvals/missing/approve`, {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong-test-token",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({})
      });
      assert.equal(invalidToken.status, 401);

      for (const action of ["approve", "reject"]) {
        const missing = await fetch(`${baseURL}/api/approvals/missing-approval-id/${action}`, {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify({})
        });
        assert.equal(missing.status, 404);
      }

      const created = await fetch(`${baseURL}/api/approvals`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          employeeName: "CEO Assistant",
          action: "test.review",
          details: {}
        })
      });
      assert.equal(created.status, 201);
      const approval = await created.json();

      const rejected = await fetch(`${baseURL}/api/approvals/${approval.id}/reject`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({})
      });
      assert.equal(rejected.status, 200);
      assert.equal((await rejected.json()).status, "rejected");

      const approveAfterReject = await fetch(`${baseURL}/api/approvals/${approval.id}/approve`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({})
      });
      assert.equal(approveAfterReject.status, 409);
    });

    await t.test("approval GET returns independent JSON snapshots", async () => {
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const created = await fetch(`${baseURL}/api/approvals`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          employeeName: "CEO Assistant",
          action: "test.review",
          details: { note: "original" }
        })
      });
      assert.equal(created.status, 201);
      const approval = await created.json();

      const firstResponse = await fetch(
        `${baseURL}/api/approvals/${approval.id}`,
        { headers }
      );
      assert.equal(firstResponse.status, 200);
      const firstSnapshot = await firstResponse.json();

      firstSnapshot.status = "approved";
      firstSnapshot.details.note = "tampered";

      const secondResponse = await fetch(
        `${baseURL}/api/approvals/${approval.id}`,
        { headers }
      );
      assert.equal(secondResponse.status, 200);
      const secondSnapshot = await secondResponse.json();

      assert.equal(secondSnapshot.status, "pending");
      assert.equal(secondSnapshot.details.note, "original");
    });

    await t.test("duplicate concurrent rejection allows only one decision", async () => {
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      const created = await fetch(`${baseURL}/api/approvals`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          employeeName: "CEO Assistant",
          action: "test.concurrent-review",
          details: {}
        })
      });

      assert.equal(created.status, 201);
      const approval = await created.json();

      const sendReject = () => fetch(
        `${baseURL}/api/approvals/${approval.id}/reject`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({})
        }
      );

      const responses = await Promise.all([sendReject(), sendReject()]);
      const statuses = responses.map(response => response.status).sort();

      assert.deepEqual(statuses, [200, 409]);

      const successful = responses.find(response => response.status === 200);
      assert.equal((await successful.json()).status, "rejected");
    });

    await t.test("approval creation rejects missing authentication", async () => {
      const r = await fetch(`${baseURL}/api/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeName: "CEO Assistant",
          action: "workspace.write",
          details: {}
        })
      });
      assert.equal(r.status, 401);
    });

    await t.test("capability creation rejects missing authentication", async () => {
      const r = await fetch(`${baseURL}/api/capabilities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      assert.equal(r.status, 401);
    });


    await t.test("workspace.write approval creates a file only after approval", async () => {
      const fs = await import("node:fs/promises");
      const fileName = "approval-http-" + process.pid + "-" + Date.now() + ".txt";
      const fileURL = new URL("../workspace/" + fileName, import.meta.url);
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      try {
        const created = await fetch(baseURL + "/api/approvals", {
          method: "POST",
          headers,
          body: JSON.stringify({
            employeeName: "CEO Assistant",
            action: "workspace.write",
            details: { fileName, content: "approved test content" }
          })
        });
        assert.equal(created.status, 201);
        const approval = await created.json();

        assert.equal(await fs.access(fileURL).then(() => true, () => false), false);

        const approved = await fetch(baseURL + "/api/approvals/" + approval.id + "/approve", {
          method: "POST",
          headers,
          body: JSON.stringify({})
        });
        assert.equal(approved.status, 200);
        assert.equal((await approved.json()).status, "approved");
        assert.equal(await fs.readFile(fileURL, "utf8"), "approved test content");

        const statusResponse = await fetch(baseURL + "/api/approvals/" + approval.id, {
          headers
        });
        assert.equal(statusResponse.status, 200);
        assert.equal((await statusResponse.json()).status, "approved");
      } finally {
        await fs.rm(fileURL, { force: true });
      }
    });

    await t.test("failed workspace.write approval preserves existing file and allows recovery with a new approval", async () => {
      const fs = await import("node:fs/promises");
      const suffix = process.pid + "-" + Date.now();
      const fileName = "approval-existing-" + suffix + ".txt";
      const retryFileName = "approval-recovery-" + suffix + ".txt";
      const fileURL = new URL("../workspace/" + fileName, import.meta.url);
      const retryURL = new URL("../workspace/" + retryFileName, import.meta.url);
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      try {
        await fs.writeFile(fileURL, "original content", { flag: "wx", mode: 0o600 });

        const created = await fetch(baseURL + "/api/approvals", {
          method: "POST",
          headers,
          body: JSON.stringify({
            employeeName: "CEO Assistant",
            action: "workspace.write",
            details: { fileName, content: "overwrite attempt" }
          })
        });
        assert.equal(created.status, 201);
        const approval = await created.json();

        const failed = await fetch(baseURL + "/api/approvals/" + approval.id + "/approve", {
          method: "POST",
          headers,
          body: JSON.stringify({})
        });
        assert.equal(failed.status, 400);
        assert.equal(await fs.readFile(fileURL, "utf8"), "original content");

        const retrySameApproval = await fetch(baseURL + "/api/approvals/" + approval.id + "/approve", {
          method: "POST",
          headers,
          body: JSON.stringify({})
        });
        assert.equal(retrySameApproval.status, 400);
        assert.equal(await fs.readFile(fileURL, "utf8"), "original content");

        const oldStatus = await fetch(baseURL + "/api/approvals/" + approval.id, { headers });
        assert.equal(oldStatus.status, 200);
        assert.equal((await oldStatus.json()).status, "pending");

        const recoveryCreated = await fetch(baseURL + "/api/approvals", {
          method: "POST",
          headers,
          body: JSON.stringify({
            employeeName: "CEO Assistant",
            action: "workspace.write",
            details: {
              fileName: retryFileName,
              content: "recovered content"
            }
          })
        });
        assert.equal(recoveryCreated.status, 201);
        const recoveryApproval = await recoveryCreated.json();

        const recoveryApproved = await fetch(
          baseURL + "/api/approvals/" + recoveryApproval.id + "/approve",
          {
            method: "POST",
            headers,
            body: JSON.stringify({})
          }
        );
        assert.equal(recoveryApproved.status, 200);
        assert.equal(await fs.readFile(retryURL, "utf8"), "recovered content");

        const recoveryStatus = await fetch(
          baseURL + "/api/approvals/" + recoveryApproval.id,
          { headers }
        );
        assert.equal(recoveryStatus.status, 200);
        assert.equal((await recoveryStatus.json()).status, "approved");

        // The failed approval stays pending; the separate approval succeeds.
        assert.equal((await (await fetch(
          baseURL + "/api/approvals/" + approval.id,
          { headers }
        )).json()).status, "pending");
      } finally {
        await fs.rm(fileURL, { force: true });
        await fs.rm(retryURL, { force: true });
      }
    });

    await t.test("concurrent approve and reject allows only one decision", async () => {
      const fs = await import("node:fs/promises");
      const fileName = "approval-race-" + process.pid + "-" + Date.now() + ".txt";
      const fileURL = new URL("../workspace/" + fileName, import.meta.url);
      const headers = {
        Authorization: "Bearer test-only-admin-token",
        "Content-Type": "application/json"
      };

      try {
        const created = await fetch(baseURL + "/api/approvals", {
          method: "POST",
          headers,
          body: JSON.stringify({
            employeeName: "CEO Assistant",
            action: "workspace.write",
            details: { fileName, content: "concurrent approval test" }
          })
        });
        assert.equal(created.status, 201);
        const approval = await created.json();
        const url = baseURL + "/api/approvals/" + approval.id;

        const [approveResponse, rejectResponse] = await Promise.all([
          fetch(url + "/approve", {
            method: "POST", headers, body: JSON.stringify({})
          }),
          fetch(url + "/reject", {
            method: "POST", headers, body: JSON.stringify({})
          })
        ]);

        const statuses = [approveResponse.status, rejectResponse.status].sort();
        assert.deepEqual(statuses, [200, 409]);

        const statusResponse = await fetch(url, { headers });
        assert.equal(statusResponse.status, 200);
        const finalApproval = await statusResponse.json();

        assert.ok(["approved", "rejected"].includes(finalApproval.status));

        const fileExists = await fs.access(fileURL)
          .then(() => true, () => false);

        if (finalApproval.status === "approved") {
          assert.equal(approveResponse.status, 200);
          assert.equal(await fs.readFile(fileURL, "utf8"), "concurrent approval test");
        } else {
          assert.equal(rejectResponse.status, 200);
          assert.equal(fileExists, false);
        }
      } finally {
        await fs.rm(fileURL, { force: true });
      }
    });

    await t.test("authenticated Demo company run uses role-specific planner and passes handoff", async () => {
      let runDir;

      try {
        const response = await fetch(`${baseURL}/api/company/run`, {
          method: "POST",
          headers: {
            Authorization: "Bearer test-only-admin-token",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            mission: "Plan a sample To-Do application",
            mode: "demo"
          })
        });

        assert.equal(response.status, 200);

        const result = await response.json();

        assert.match(result.runId, /^[a-f0-9-]{36}$/i);
        assert.equal(result.status, "completed");
        assert.equal(result.mode, "demo");
        assert.equal(result.completedTasks, 52);
        assert.equal(result.totalTasks, 52);
        assert.equal(result.artifacts.length, 52);

        runDir = path.join(
          new URL(".", root).pathname,
          "workspace",
          result.runId
        );

        const first = JSON.parse(
          await fs.readFile(path.join(runDir, result.artifacts[0]), "utf8")
        );

        const second = JSON.parse(
          await fs.readFile(path.join(runDir, result.artifacts[1]), "utf8")
        );

        assert.match(first.output, /DEMO NOTICE/);
        assert.match(first.output, /CEO Assistant/);
        assert.match(second.output, /PREVIOUS EMPLOYEE HANDOFF/);
        assert.match(second.output, /CEO Assistant/);
        assert.match(second.output, /To-Do/i);

        const finalReport = JSON.parse(
          await fs.readFile(path.join(runDir, "FINAL-REPORT.json"), "utf8")
        );

        assert.equal(finalReport.completedTasks, 52);
        assert.equal(finalReport.status, "completed");

        const historyListResponse = await fetch(`${baseURL}/api/runs`, {
          headers: { Authorization: "Bearer test-only-admin-token" }
        });
        assert.equal(historyListResponse.status, 200);
        const historyList = await historyListResponse.json();
        const savedRun = historyList.runs.find(item => item.runId === result.runId);
        assert.ok(savedRun);
        assert.equal(savedRun.status, "completed");
        assert.equal(savedRun.completedTasks, 52);
        assert.equal(savedRun.totalTasks, 52);

        const historyDetailResponse = await fetch(`${baseURL}/api/runs/${result.runId}`, {
          headers: { Authorization: "Bearer test-only-admin-token" }
        });
        assert.equal(historyDetailResponse.status, 200);
        const historyDetail = await historyDetailResponse.json();
        assert.equal(historyDetail.runId, result.runId);
        assert.equal(historyDetail.events.length, 105);
        assert.equal(historyDetail.artifacts.length, 52);
        assert.equal(historyDetail.mission, "Plan a sample To-Do application");

        const persistedHistory = JSON.parse(await fs.readFile(runHistoryTestFile, "utf8"));
        assert.equal(persistedHistory.length, 1);
        assert.equal(persistedHistory[0].status, "completed");
      } finally {
        if (runDir) {
          await fs.rm(runDir, { recursive: true, force: true });
        }
      }
    });

    await t.test("run history endpoints require authentication", async () => {
      const listResponse = await fetch(`${baseURL}/api/runs`);
      assert.equal(listResponse.status, 401);

      const detailResponse = await fetch(
        `${baseURL}/api/runs/123e4567-e89b-42d3-a456-426614174000`
      );
      assert.equal(detailResponse.status, 401);
    });

    await t.test("run history returns 404 for an unknown run", async () => {
      const response = await fetch(
        `${baseURL}/api/runs/123e4567-e89b-42d3-a456-426614174000`,
        { headers: { Authorization: "Bearer test-only-admin-token" } }
      );
      assert.equal(response.status, 404);
    });

    await t.test("company run rejects an unsupported mode", async () => {
      const response = await fetch(`${baseURL}/api/company/run`, {
        method: "POST",
        headers: {
          Authorization: "Bearer test-only-admin-token",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          mission: "Mode validation security test",
          mode: "production"
        })
      });

      assert.equal(response.status, 400);
      const result = await response.json();
      assert.match(result.error, /mode/i);
    });

    await t.test("company run rejects missing authentication", async () => {
      const r = await fetch(`${baseURL}/api/company/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mission: "Security test only", mode: "demo" })
      });
      assert.equal(r.status, 401);
    });

    await t.test("admin authentication rate-limits repeated invalid tokens", async () => {
      let blockedResponse = null;

      for (let i = 0; i < 31; i++) {
        const response = await fetch(`${baseURL}/api/runs`, {
          headers: {
            Authorization: `Bearer invalid-rate-limit-test-${i}`
          }
        });

        if (response.status === 429) {
          blockedResponse = response;
          break;
        }

        assert.equal(response.status, 401);
      }

      assert.ok(
        blockedResponse,
        "Repeated invalid tokens should eventually receive HTTP 429"
      );

      const retryAfter = Number(blockedResponse.headers.get("retry-after"));
      assert.ok(
        Number.isInteger(retryAfter) && retryAfter >= 1,
        "429 response should include a valid Retry-After header"
      );
    });
  } finally {
    if (server && server.exitCode === null) {
      server.kill("SIGTERM");
      await new Promise(resolve => {
        if (server.exitCode !== null) return resolve();
        server.once("exit", resolve);
        setTimeout(() => {
          if (server.exitCode === null) server.kill("SIGKILL");
        }, 1500).unref();
      });
    }
    await fs.rm(missionStoreTestFile, { force: true });
    await fs.rm(cycleStoreTestFile, { force: true });
    await fs.rm(runHistoryTestFile, { force: true });
    await fs.rm(approvalStoreTestFile, { force: true });
  }
});
