import test from "node:test";
import assert from "node:assert/strict";
import { executeApprovedMission } from "../tools/employee-worker.js";

function makeMission() {
  return {
    id: "mission-execution-test",
    status: "approved",
    plan: {
      tasks: [
        {
          taskId: "T1",
          title: "Write project brief",
          description: "Create a short project brief.",
          assignedRole: "Technical Writer",
          acceptanceCriteria: ["Clear summary"]
        }
      ]
    },
    assignments: [
      {
        taskId: "T1",
        assignedRole: "Technical Writer",
        employeeId: 27,
        employeeName: "Technical Writer",
        status: "proposed"
      }
    ]
  };
}

test("executes approved task and saves generated artifact through injected tools", async () => {
  const mission = makeMission();
  const writes = [];
  let workspaceCreated = false;

  const result = await executeApprovedMission(mission, {
    generateArtifact: async ({ task, employeeName }) => {
      assert.equal(task.taskId, "T1");
      assert.equal(employeeName, "Technical Writer");
      return "# Project brief\n\nA sample deliverable.";
    },
    workspaceFactory: id => {
      workspaceCreated = true;
      assert.equal(id, mission.id);
      return "/workspace/test";
    },
    writeArtifact: (employee, dir, file, content) => {
      writes.push({ employee, dir, file, content });
      return { ok: true, file, path: `${dir}/${file}` };
    }
  });

  assert.equal(workspaceCreated, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].employee, "Technical Writer");
  assert.equal(writes[0].dir, "/workspace/test");
  assert.match(writes[0].file, /^T001-Technical-Writer\.md$/);
  assert.match(writes[0].content, /Project brief/);
  assert.equal(result.status, "completed");
  assert.equal(result.codeExecuted, false);
  assert.equal(result.results[0].status, "artifact_created");
});

test("rejects unapproved mission without creating workspace", async () => {
  const mission = makeMission();
  mission.status = "awaiting-approval";
  let created = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      workspaceFactory: () => {
        created = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "MISSION_NOT_APPROVED"
  );

  assert.equal(created, false);
});

test("rejects invalid assignments before workspace creation", async () => {
  const mission = makeMission();
  mission.assignments[0].assignedRole = "Other";
  let created = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      workspaceFactory: () => {
        created = true;
        return "/workspace/test";
      }
    })
  );

  assert.equal(created, false);
});

test("rejects oversized generated artifact", async () => {
  const mission = makeMission();

  await assert.rejects(
    executeApprovedMission(mission, {
      generateArtifact: async () => "x".repeat(20001),
      workspaceFactory: () => "/workspace/test",
      writeArtifact: () => {
        throw new Error("Must not write invalid content");
      }
    }),
    /failed validation/i
  );
});

test("rejects employees without workspace permission before workspace creation or Gemini call", async () => {
  const mission = makeMission();
  mission.assignments[0].employeeName = "Unknown Employee";

  let workspaceCreated = false;
  let generationCalled = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      generateArtifact: async () => {
        generationCalled = true;
        return "artifact";
      },
      workspaceFactory: () => {
        workspaceCreated = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "EMPLOYEE_PERMISSION_DENIED"
  );

  assert.equal(workspaceCreated, false);
  assert.equal(generationCalled, false);
});


test("rejects an employee ID that does not match the official directory before side effects", async () => {
  const mission = makeMission();
  mission.assignments[0].employeeId = 999;

  let workspaceCreated = false;
  let generationCalled = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      generateArtifact: async () => {
        generationCalled = true;
        return "artifact";
      },
      workspaceFactory: () => {
        workspaceCreated = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "EMPLOYEE_PERMISSION_DENIED"
  );

  assert.equal(workspaceCreated, false);
  assert.equal(generationCalled, false);
});

test("rejects a role that does not match the official employee directory", async () => {
  const mission = makeMission();
  mission.plan.tasks[0].assignedRole = "Project Manager";
  mission.assignments[0].assignedRole = "Project Manager";

  let workspaceCreated = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      workspaceFactory: () => {
        workspaceCreated = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "EMPLOYEE_PERMISSION_DENIED"
  );

  assert.equal(workspaceCreated, false);
});

test("rejects generated employee profiles without workspace permission", async () => {
  const mission = makeMission();
  mission.assignments[0].employeeId = 503;
  mission.assignments[0].employeeName = "Technical Writer 01";

  let workspaceCreated = false;

  await assert.rejects(
    executeApprovedMission(mission, {
      workspaceFactory: () => {
        workspaceCreated = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "EMPLOYEE_PERMISSION_DENIED"
  );

  assert.equal(workspaceCreated, false);
});

test("blocks concurrent duplicate execution of the same mission", async () => {
  const mission = makeMission();

  let releaseGeneration;
  let markStarted;
  const started = new Promise(resolve => {
    markStarted = resolve;
  });
  const gate = new Promise(resolve => {
    releaseGeneration = resolve;
  });

  const first = executeApprovedMission(mission, {
    generateArtifact: async () => {
      markStarted();
      await gate;
      return "first artifact";
    },
    workspaceFactory: () => "/workspace/test",
    writeArtifact: (employee, dir, file, content) => ({
      ok: true,
      file,
      path: `${dir}/${file}`
    })
  });

  await started;

  await assert.rejects(
    executeApprovedMission(mission, {
      generateArtifact: async () => "duplicate",
      workspaceFactory: () => "/workspace/duplicate",
      writeArtifact: () => ({ ok: true })
    }),
    error => error.code === "MISSION_ALREADY_EXECUTING"
  );

  releaseGeneration();
  const result = await first;
  assert.equal(result.status, "completed");
});

test("reports already-created artifacts when a later task fails", async () => {
  const mission = makeMission();

  mission.plan.tasks.push({
    taskId: "T2",
    title: "Second task",
    description: "Create another artifact.",
    assignedRole: "Project Manager",
    acceptanceCriteria: ["Clear summary"]
  });

  mission.assignments.push({
    taskId: "T2",
    assignedRole: "Project Manager",
    employeeId: 2,
    employeeName: "Project Manager",
    status: "proposed"
  });

  let calls = 0;

  await assert.rejects(
    executeApprovedMission(mission, {
      generateArtifact: async () => {
        calls++;
        if (calls === 2) {
          const error = new Error("Second task failed");
          error.code = "TEST_GENERATION_FAILED";
          throw error;
        }
        return "First artifact";
      },
      workspaceFactory: () => "/workspace/test",
      writeArtifact: (employee, dir, file, content) => ({
        ok: true,
        file,
        path: `${dir}/${file}`
      })
    }),
    error => {
      assert.equal(error.execution.status, "partial_failed");
      assert.equal(error.execution.executionStarted, true);
      assert.equal(error.execution.codeExecuted, false);
      assert.equal(error.execution.results.length, 1);
      assert.equal(error.execution.results[0].taskId, "T1");
      return true;
    }
  );
});
