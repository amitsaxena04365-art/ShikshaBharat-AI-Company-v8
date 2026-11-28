import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMissionStore } from "../tools/mission-store.js";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mastermind-missions-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createMissionStore(path.join(dir, "missions.json"));
}

test("mission store creates and persists a planned mission", t => {
  const store = fixture(t);
  const created = store.createMission("Add a login feature");

  assert.ok(created.id);
  assert.equal(created.mission, "Add a login feature");
  assert.equal(created.status, "planned");
  assert.equal(created.approvalRequired, true);
  assert.equal(created.executionStarted, false);
  assert.equal(store.getMission(created.id).mission, created.mission);
  assert.equal(store.listMissions().length, 1);
});

test("mission store rejects empty, oversized and control-character input", t => {
  const store = fixture(t);

  for (const value of ["", "   ", "x".repeat(5001), "bad\u0000mission"]) {
    assert.throws(() => store.createMission(value), {
      code: "INVALID_MISSION"
    });
  }

  assert.equal(store.listMissions().length, 0);
});

test("mission results are independent snapshots", t => {
  const store = fixture(t);
  const created = store.createMission("Build a dashboard");

  created.status = "approved";
  const listed = store.listMissions();
  listed[0].mission = "tampered";

  assert.equal(store.getMission(created.id).status, "planned");
  assert.equal(store.getMission(created.id).mission, "Build a dashboard");
});

test("mission status transitions are checked", t => {
  const store = fixture(t);
  const created = store.createMission("Improve testing");

  assert.throws(
    () => store.updateMissionStatus(created.id, "completed"),
    { code: "INVALID_TRANSITION" }
  );

  const testing = store.updateMissionStatus(created.id, "testing");
  assert.equal(testing.status, "testing");

  const review = store.updateMissionStatus(
    created.id, "awaiting-approval", "Tests passed"
  );
  assert.equal(review.status, "awaiting-approval");
  assert.equal(review.lastNote, "Tests passed");
});

test("mission store refuses to read a symlink as its data file", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mastermind-symlink-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const realFile = path.join(dir, "real.json");
  const linkFile = path.join(dir, "missions.json");
  fs.writeFileSync(realFile, "[]\n");
  fs.symlinkSync(realFile, linkFile);

  const store = createMissionStore(linkFile);
  assert.throws(() => store.listMissions(), /regular file/);
});

test("mission store attaches a valid approval and returns independent snapshots", t => {
  const store = fixture(t);
  const created = store.createMission("Build a dashboard");

  const attached = store.attachApproval(
    created.id, "approval-test-123"
  );

  assert.equal(attached.approvalId, "approval-test-123");
  assert.equal(store.getMission(created.id).approvalId, "approval-test-123");

  attached.approvalId = "tampered";
  assert.equal(
    store.getMission(created.id).approvalId,
    "approval-test-123"
  );
});

test("mission store rejects invalid approval IDs and unknown missions", t => {
  const store = fixture(t);
  const created = store.createMission("Add validation");

  assert.throws(
    () => store.attachApproval(created.id, "bad/id"),
    { code: "INVALID_APPROVAL_ID" }
  );

  assert.throws(
    () => store.attachApproval("missing-mission", "approval-test-123"),
    { code: "MISSION_NOT_FOUND" }
  );

  assert.equal(store.getMission(created.id).approvalId, undefined);
});

test("mission store prevents duplicate approval links and links after review starts", t => {
  const store = fixture(t);
  const created = store.createMission("Add safe review");

  store.attachApproval(created.id, "approval-first-123");

  assert.throws(
    () => store.attachApproval(created.id, "approval-second-456"),
    { code: "APPROVAL_ALREADY_ATTACHED" }
  );

  const other = store.createMission("Test a separate feature");
  store.updateMissionStatus(other.id, "testing");
  store.updateMissionStatus(other.id, "awaiting-approval");

  assert.throws(
    () => store.attachApproval(other.id, "approval-third-789"),
    { code: "INVALID_TRANSITION" }
  );
});

test("mission review links approval and changes status in one store operation", t => {
  const store = fixture(t);
  const created = store.createMission("Review an education app");

  const updated = store.attachApprovalAndRequestReview(
    created.id, "approval-review-123"
  );

  assert.equal(updated.approvalId, "approval-review-123");
  assert.equal(updated.status, "awaiting-approval");
  assert.equal(updated.executionStarted, false);

  const persisted = store.getMission(created.id);
  assert.equal(persisted.approvalId, "approval-review-123");
  assert.equal(persisted.status, "awaiting-approval");
  assert.equal(persisted.executionStarted, false);
});

test("mission review operation rejects invalid or duplicate requests", t => {
  const store = fixture(t);
  const created = store.createMission("Review safely");

  assert.throws(
    () => store.attachApprovalAndRequestReview(created.id, "not-valid"),
    { code: "INVALID_APPROVAL_ID" }
  );

  assert.throws(
    () => store.attachApprovalAndRequestReview("missing-mission", "approval-review-123"),
    { code: "MISSION_NOT_FOUND" }
  );

  store.attachApprovalAndRequestReview(created.id, "approval-review-123");

  assert.throws(
    () => store.attachApprovalAndRequestReview(created.id, "approval-review-456"),
    { code: "INVALID_TRANSITION" }
  );

  assert.equal(store.getMission(created.id).approvalId, "approval-review-123");
});

function validStoredPlan(missionId) {
  return {
    missionId,
    summary: "Build a secure student dashboard",
    status: "planned",
    approvalRequired: true,
    executionStarted: false,
    tasks: [{
      taskId: "task-test-001",
      missionId,
      title: "Design dashboard",
      assignedRole: "UI Designer",
      description: "Prepare dashboard layout.",
      acceptanceCriteria: ["Layout is responsive"],
      status: "planned",
      requiresApproval: true,
      executionStarted: false
    }]
  };
}

function validAssignments() {
  return [{
    taskId: "task-test-001",
    assignedRole: "UI Designer",
    employeeId: 7,
    employeeName: "UI Designer",
    department: "Product & UX",
    specialty: "Dashboard design",
    status: "proposed"
  }];
}

test("mission store attaches safe assignments to a planned mission", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));

  const updated = store.attachMissionAssignments(
    mission.id, validAssignments()
  );

  assert.equal(updated.assignments.length, 1);
  assert.equal(updated.assignments[0].taskId, "task-test-001");
  assert.equal(updated.assignments[0].employeeId, 7);
  assert.equal(updated.assignments[0].requiresApproval, true);
  assert.equal(updated.assignments[0].executionStarted, false);
  assert.equal(store.getMission(mission.id).assignments[0].status, "proposed");
});

test("mission store rejects duplicate assignment attachment", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));
  store.attachMissionAssignments(mission.id, validAssignments());

  assert.throws(
    () => store.attachMissionAssignments(mission.id, validAssignments()),
    { code: "ASSIGNMENTS_ALREADY_ATTACHED" }
  );
});

test("mission store rejects missing, duplicate, or mismatched task assignments", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));

  assert.throws(
    () => store.attachMissionAssignments(mission.id, []),
    { code: "INVALID_ASSIGNMENTS" }
  );

  const wrongRole = validAssignments();
  wrongRole[0].assignedRole = "Backend Developer";
  assert.throws(
    () => store.attachMissionAssignments(mission.id, wrongRole),
    { code: "INVALID_ASSIGNMENTS" }
  );

  const duplicateTask = validAssignments();
  duplicateTask.push({ ...duplicateTask[0] });
  assert.throws(
    () => store.attachMissionAssignments(mission.id, duplicateTask),
    { code: "INVALID_ASSIGNMENTS" }
  );
});

test("mission store rejects duplicate employees and malformed unassigned records", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  const plan = validStoredPlan(mission.id);
  plan.tasks.push({
    ...plan.tasks[0],
    taskId: "task-test-002",
    title: "Second task"
  });
  store.attachMissionPlan(mission.id, plan);

  const duplicateEmployee = validAssignments();
  duplicateEmployee.push({
    ...duplicateEmployee[0],
    taskId: "task-test-002"
  });
  assert.throws(
    () => store.attachMissionAssignments(mission.id, duplicateEmployee),
    { code: "INVALID_ASSIGNMENTS" }
  );

  const malformedUnassigned = [
    validAssignments()[0],
    {
      taskId: "task-test-002",
      assignedRole: "UI Designer",
      employeeId: 9,
      employeeName: "Should be null",
      status: "unassigned"
    }
  ];
  assert.throws(
    () => store.attachMissionAssignments(mission.id, malformedUnassigned),
    { code: "INVALID_ASSIGNMENTS" }
  );
});

test("mission store forces safe flags and returns independent assignment snapshots", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));

  const input = validAssignments();
  input[0].requiresApproval = false;
  input[0].executionStarted = true;
  input[0].untrustedExtra = "discard";

  const attached = store.attachMissionAssignments(mission.id, input);
  attached.assignments[0].employeeName = "Tampered";
  attached.assignments[0].executionStarted = true;

  const saved = store.getMission(mission.id).assignments[0];
  assert.equal(saved.employeeName, "UI Designer");
  assert.equal(saved.requiresApproval, true);
  assert.equal(saved.executionStarted, false);
  assert.equal("untrustedExtra" in saved, false);
});

test("mission store rejects assignments without a planned mission plan", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");

  assert.throws(
    () => store.attachMissionAssignments(mission.id, validAssignments()),
    { code: "INVALID_TRANSITION" }
  );
});

test("mission store persists a planned Mastermind plan", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");
  const plan = validStoredPlan(mission.id);

  const updated = store.attachMissionPlan(mission.id, plan);

  assert.equal(updated.plan.missionId, mission.id);
  assert.equal(updated.plan.status, "planned");
  assert.equal(updated.plan.executionStarted, false);
  assert.equal(updated.plan.tasks.length, 1);
  assert.equal(store.getMission(mission.id).plan.summary, plan.summary);
});

test("mission store returns independent plan snapshots", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");

  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));

  const result = store.getMission(mission.id);
  result.plan.summary = "Tampered";
  result.plan.tasks[0].title = "Tampered";

  const saved = store.getMission(mission.id);
  assert.equal(saved.plan.summary, "Build a secure student dashboard");
  assert.equal(saved.plan.tasks[0].title, "Design dashboard");
});

test("mission store rejects duplicate or mismatched plans", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");

  store.attachMissionPlan(mission.id, validStoredPlan(mission.id));

  assert.throws(
    () => store.attachMissionPlan(mission.id, validStoredPlan(mission.id)),
    { code: "PLAN_ALREADY_ATTACHED" }
  );

  assert.throws(
    () => store.attachMissionPlan(
      mission.id,
      validStoredPlan("another-mission")
    ),
    { code: "INVALID_PLAN" }
  );
});

test("mission store rejects duplicate task IDs after normalization", t => {
  const store = fixture(t);

  for (const duplicateId of ["task-test-001", " task-test-001 "]) {
    const mission = store.createMission("Build a dashboard");
    const plan = validStoredPlan(mission.id);
    plan.tasks.push({
      ...plan.tasks[0],
      taskId: duplicateId,
      title: "Second task"
    });

    assert.throws(
      () => store.attachMissionPlan(mission.id, plan),
      { code: "INVALID_PLAN" }
    );
    assert.equal(store.getMission(mission.id).plan, undefined);
  }
});

test("mission store rejects plans for unknown or non-planned missions", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a dashboard");

  assert.throws(
    () => store.attachMissionPlan(
      "missing-mission",
      validStoredPlan("missing-mission")
    ),
    { code: "MISSION_NOT_FOUND" }
  );

  store.updateMissionStatus(mission.id, "testing");

  assert.throws(
    () => store.attachMissionPlan(
      mission.id,
      validStoredPlan(mission.id)
    ),
    { code: "INVALID_TRANSITION" }
  );
});

test("mission store overrides untrusted plan flags and strips extra fields", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a secure dashboard");
  const plan = validStoredPlan(mission.id);

  plan.status = "completed";
  plan.approvalRequired = false;
  plan.executionStarted = true;
  plan.untrustedExtra = "must not persist";

  plan.tasks[0].status = "completed";
  plan.tasks[0].requiresApproval = false;
  plan.tasks[0].executionStarted = true;
  plan.tasks[0].untrustedExtra = "must not persist";

  const updated = store.attachMissionPlan(mission.id, plan);
  const saved = store.getMission(mission.id);

  for (const result of [updated.plan, saved.plan]) {
    assert.equal(result.status, "planned");
    assert.equal(result.approvalRequired, true);
    assert.equal(result.executionStarted, false);
    assert.equal("untrustedExtra" in result, false);

    assert.equal(result.tasks[0].status, "planned");
    assert.equal(result.tasks[0].requiresApproval, true);
    assert.equal(result.tasks[0].executionStarted, false);
    assert.equal("untrustedExtra" in result.tasks[0], false);
  }
});

test("mission store rejects malformed JSON without overwriting the file", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mastermind-corrupt-json-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const file = path.join(dir, "missions.json");
  const corruptContent = '{"broken": invalid json}\n';
  fs.writeFileSync(file, corruptContent, { mode: 0o600 });

  const store = createMissionStore(file);

  assert.throws(() => store.listMissions(), SyntaxError);
  assert.equal(fs.readFileSync(file, "utf8"), corruptContent);
});

test("mission store rejects non-object records in valid JSON", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mastermind-invalid-record-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const file = path.join(dir, "missions.json");
  fs.writeFileSync(file, '[null]\n', { mode: 0o600 });

  const store = createMissionStore(file);

  assert.throws(() => store.listMissions(), /invalid mission record/i);
});

function makeApprovedMission(store) {
  const mission = store.createMission("Build a test web application");
  store.updateMissionStatus(mission.id, "testing");
  store.updateMissionStatus(mission.id, "awaiting-approval");
  store.updateMissionStatus(mission.id, "approved");
  return mission;
}

function makeProjectResult(mission, filenames = ["index.html", "style.css"]) {
  const workspace = path.resolve("workspace", mission.id);

  return {
    missionId: mission.id,
    status: "project_created",
    executionStarted: true,
    codeExecuted: false,
    tested: false,
    deployed: false,
    workspace,
    files: filenames.map(file => ({
      file,
      path: path.join(workspace, file)
    }))
  };
}

test("mission store attaches a sanitized project result only to an approved mission", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);
  const result = makeProjectResult(mission);

  result.untrustedExtra = "must not persist";

  const updated = store.attachProjectResult(mission.id, result);
  const saved = store.getMission(mission.id);

  assert.equal(updated.status, "approved");
  assert.equal(saved.status, "approved");
  assert.equal(saved.projectResult.status, "project_created");
  assert.equal(saved.projectResult.workspaceId, mission.id);
  assert.deepEqual(
    saved.projectResult.files,
    [{ file: "index.html" }, { file: "style.css" }]
  );
  assert.equal(saved.projectResult.executionStarted, true);
  assert.equal(saved.projectResult.codeExecuted, false);
  assert.equal(saved.projectResult.tested, false);
  assert.equal(saved.projectResult.deployed, false);
  assert.equal("workspace" in saved.projectResult, false);
  assert.equal("path" in saved.projectResult.files[0], false);
  assert.equal("untrustedExtra" in saved.projectResult, false);
  assert.ok(saved.projectResult.createdAt);

  updated.projectResult.files[0].file = "tampered.html";
  assert.equal(
    store.getMission(mission.id).projectResult.files[0].file,
    "index.html"
  );
});

test("mission store refuses project results for unapproved missions", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a web application");

  assert.throws(
    () => store.attachProjectResult(
      mission.id,
      makeProjectResult(mission)
    ),
    { code: "INVALID_TRANSITION" }
  );

  assert.equal(store.getMission(mission.id).projectResult, undefined);
});

test("mission store rejects malformed or mismatched project results", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  assert.throws(
    () => store.attachProjectResult(mission.id, null),
    { code: "INVALID_PROJECT_RESULT" }
  );

  const wrongMission = makeProjectResult(mission);
  wrongMission.missionId = "00000000-0000-4000-8000-000000000000";

  assert.throws(
    () => store.attachProjectResult(mission.id, wrongMission),
    { code: "INVALID_PROJECT_RESULT" }
  );

  const wrongWorkspace = makeProjectResult(mission);
  wrongWorkspace.workspace = "/tmp/untrusted";

  assert.throws(
    () => store.attachProjectResult(mission.id, wrongWorkspace),
    { code: "INVALID_PROJECT_RESULT" }
  );

  const wrongFlags = makeProjectResult(mission);
  wrongFlags.codeExecuted = true;

  assert.throws(
    () => store.attachProjectResult(mission.id, wrongFlags),
    { code: "INVALID_PROJECT_RESULT" }
  );

  assert.equal(store.getMission(mission.id).projectResult, undefined);
});

test("mission store rejects unsafe, duplicate and unsupported project filenames", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  for (const filenames of [
    ["../escape.js"],
    ["index.html", "index.html"],
    ["run.sh"],
    ["bad name.html"],
    ["folder/app.js"]
  ]) {
    assert.throws(
      () => store.attachProjectResult(
        mission.id,
        makeProjectResult(mission, filenames)
      ),
      { code: "INVALID_PROJECT_RESULT" }
    );
  }

  assert.equal(store.getMission(mission.id).projectResult, undefined);
});

test("mission store rejects empty, oversized and duplicate project results", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  assert.throws(
    () => store.attachProjectResult(
      mission.id,
      makeProjectResult(mission, [])
    ),
    { code: "INVALID_PROJECT_RESULT" }
  );

  assert.throws(
    () => store.attachProjectResult(
      mission.id,
      makeProjectResult(mission, Array.from(
        { length: 13 },
        (_, index) => `file-${index}.txt`
      ))
    ),
    { code: "INVALID_PROJECT_RESULT" }
  );

  store.attachProjectResult(
    mission.id,
    makeProjectResult(mission)
  );

  assert.throws(
    () => store.attachProjectResult(
      mission.id,
      makeProjectResult(mission)
    ),
    { code: "PROJECT_RESULT_ALREADY_ATTACHED" }
  );
});

test("mission store rejects project results for unknown missions", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);
  const unknownId = "00000000-0000-4000-8000-000000000000";
  const result = makeProjectResult(mission);
  result.missionId = unknownId;
  result.workspace = path.resolve("workspace", unknownId);
  result.files = [{
    file: "index.html",
    path: path.join(result.workspace, "index.html")
  }];

  assert.throws(
    () => store.attachProjectResult(unknownId, result),
    { code: "MISSION_NOT_FOUND" }
  );
});

function makeProjectValidation(overrides = {}) {
  return {
    ok: true,
    status: "passed",
    filesChecked: 2,
    totalBytes: 100,
    files: ["index.html", "style.css"],
    fileHashes: {
      "index.html": "a".repeat(64),
      "style.css": "b".repeat(64)
    },
    errors: [],
    warnings: [],
    codeExecuted: false,
    deployed: false,
    ...overrides
  };
}

test("mission store persists project validation results safely", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));

  const updated = store.attachProjectValidation(
    mission.id,
    makeProjectValidation()
  );

  const saved = store.getMission(mission.id);

  assert.equal(saved.status, "approved");
  assert.equal(saved.projectValidation.status, "passed");
  assert.equal(saved.projectValidation.ok, true);
  assert.equal(saved.projectValidation.filesChecked, 2);
  assert.equal(saved.projectValidation.totalBytes, 100);
  assert.deepEqual(saved.projectValidation.files, [
    "index.html",
    "style.css"
  ]);
  assert.deepEqual(saved.projectValidation.fileHashes, {
    "index.html": "a".repeat(64),
    "style.css": "b".repeat(64)
  });
  assert.deepEqual(saved.projectValidation.errors, []);
  assert.deepEqual(saved.projectValidation.warnings, []);
  assert.equal(saved.projectValidation.codeExecuted, false);
  assert.equal(saved.projectValidation.deployed, false);
  assert.ok(saved.projectValidation.validatedAt);
  assert.equal("workspace" in saved.projectValidation, false);

  updated.projectValidation.files[0] = "tampered.html";
  assert.equal(
    store.getMission(mission.id).projectValidation.files[0],
    "index.html"
  );
});

test("mission store rejects validation filenames that differ from saved project files", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));

  const invalidResults = [
    makeProjectValidation({ files: ["index.html", "other.css"] }),
    makeProjectValidation({ files: ["index.html"] }),
    makeProjectValidation({ files: ["index.html", "style.css", "extra.js"], filesChecked: 3 }),
    makeProjectValidation({ fileHashes: undefined }),
    makeProjectValidation({ fileHashes: { "index.html": "z".repeat(64), "style.css": "b".repeat(64) } }),
    makeProjectValidation({ fileHashes: { "index.html": "a".repeat(64) } }),
    makeProjectValidation({ fileHashes: { "index.html": "a".repeat(64), "style.css": "b".repeat(64), "extra.js": "c".repeat(64) } }),
    makeProjectValidation({ fileHashes: [] })
  ];

  for (const result of invalidResults) {
    assert.throws(
      () => store.attachProjectValidation(mission.id, result),
      { code: "INVALID_PROJECT_VALIDATION" }
    );
  }

  assert.equal(store.getMission(mission.id).projectValidation, undefined);
});

test("mission store accepts partial hashes for failed project validation", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));

  store.attachProjectValidation(
    mission.id,
    makeProjectValidation({
      ok: false,
      status: "failed",
      filesChecked: 1,
      fileHashes: {
        "index.html": "a".repeat(64)
      },
      errors: ["A saved project file is missing."]
    })
  );

  const saved = store.getMission(mission.id);

  assert.equal(saved.projectValidation.status, "failed");
  assert.deepEqual(saved.projectValidation.files, [
    "index.html",
    "style.css"
  ]);
  assert.deepEqual(saved.projectValidation.fileHashes, {
    "index.html": "a".repeat(64)
  });
});

test("mission store rejects empty project validation file lists", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));

  assert.throws(
    () => store.attachProjectValidation(
      mission.id,
      makeProjectValidation({ files: [], filesChecked: 0 })
    ),
    { code: "INVALID_PROJECT_VALIDATION" }
  );

  assert.equal(store.getMission(mission.id).projectValidation, undefined);
});

test("mission store replaces an older project validation result", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));
  store.attachProjectValidation(mission.id, makeProjectValidation());

  const failed = makeProjectValidation({
    ok: false,
    status: "failed",
    errors: ["A referenced asset is missing."]
  });

  store.attachProjectValidation(mission.id, failed);

  const saved = store.getMission(mission.id);

  assert.equal(saved.projectValidation.status, "failed");
  assert.equal(saved.projectValidation.ok, false);
  assert.deepEqual(saved.projectValidation.errors, [
    "A referenced asset is missing."
  ]);
  assert.equal(saved.projectValidation.codeExecuted, false);
  assert.equal(saved.projectValidation.deployed, false);
});

test("mission store rejects malformed project validation results", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.attachProjectResult(mission.id, makeProjectResult(mission));

  const invalidResults = [
    null,
    makeProjectValidation({ ok: false }),
    makeProjectValidation({ status: "unknown" }),
    makeProjectValidation({ filesChecked: 0 }),
    makeProjectValidation({ totalBytes: 100001 }),
    makeProjectValidation({ codeExecuted: true }),
    makeProjectValidation({ deployed: true }),
    makeProjectValidation({ files: ["../escape.html", "style.css"] }),
    makeProjectValidation({ files: ["index.html", "index.html"] }),
    makeProjectValidation({ errors: ["x".repeat(301)] }),
    makeProjectValidation({ warnings: [""] }),
    makeProjectValidation({ errors: Array(31).fill("error") })
  ];

  for (const result of invalidResults) {
    assert.throws(
      () => store.attachProjectValidation(mission.id, result),
      { code: "INVALID_PROJECT_VALIDATION" }
    );
  }

  assert.equal(store.getMission(mission.id).projectValidation, undefined);
});

test("mission store requires an approved mission with a saved project before validation", t => {
  const store = fixture(t);
  const approved = makeApprovedMission(store);

  assert.throws(
    () => store.attachProjectValidation(
      approved.id,
      makeProjectValidation()
    ),
    { code: "INVALID_TRANSITION" }
  );

  const unapproved = store.createMission("Build another test application");

  assert.throws(
    () => store.attachProjectValidation(
      unapproved.id,
      makeProjectValidation()
    ),
    { code: "INVALID_TRANSITION" }
  );

  assert.equal(store.getMission(approved.id).projectValidation, undefined);
  assert.equal(store.getMission(unapproved.id).projectValidation, undefined);
});


test("project execution marker is durable and prevents a second start", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  const started = store.beginProjectExecution(mission.id);
  assert.equal(started.projectExecution.status, "started");
  assert.ok(started.projectExecution.startedAt);

  assert.equal(
    store.getMission(mission.id).projectExecution.status,
    "started"
  );

  assert.throws(
    () => store.beginProjectExecution(mission.id),
    { code: "PROJECT_EXECUTION_ALREADY_STARTED" }
  );
});

test("project execution marker can only begin for an approved mission", t => {
  const store = fixture(t);
  const mission = store.createMission("Build a web application");

  assert.throws(
    () => store.beginProjectExecution(mission.id),
    { code: "INVALID_TRANSITION" }
  );

  assert.equal(store.getMission(mission.id).projectExecution, undefined);
});

test("project execution marker release permits retry after a safe pre-workspace failure", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.beginProjectExecution(mission.id);
  const released = store.releaseProjectExecution(mission.id);

  assert.equal(released.projectExecution, undefined);
  assert.equal(store.getMission(mission.id).projectExecution, undefined);

  const retry = store.beginProjectExecution(mission.id);
  assert.equal(retry.projectExecution.status, "started");
});

test("project result completes an existing project execution marker", t => {
  const store = fixture(t);
  const mission = makeApprovedMission(store);

  store.beginProjectExecution(mission.id);
  const updated = store.attachProjectResult(
    mission.id,
    makeProjectResult(mission)
  );

  assert.equal(updated.projectExecution.status, "completed");
  assert.ok(updated.projectExecution.startedAt);
  assert.ok(updated.projectExecution.completedAt);
  assert.equal(
    store.getMission(mission.id).projectExecution.status,
    "completed"
  );

  assert.throws(
    () => store.releaseProjectExecution(mission.id),
    { code: "PROJECT_EXECUTION_NOT_RELEASABLE" }
  );
});
