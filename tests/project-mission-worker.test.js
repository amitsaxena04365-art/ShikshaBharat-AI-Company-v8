import test from "node:test";
import assert from "node:assert/strict";
import { executeApprovedProjectMission } from "../tools/employee-worker.js";

function makeMission() {
  return {
    id: "project-builder-test",
    title: "Simple study planner",
    description: "Create a simple study planner web app.",
    status: "approved",
    plan: {
      tasks: [{
        taskId: "T1",
        title: "Build the web interface",
        description: "Create a responsive study planner.",
        assignedRole: "Technical Writer",
        acceptanceCriteria: ["Clear and usable interface"]
      }]
    },
    assignments: [{
      taskId: "T1",
      assignedRole: "Technical Writer",
      employeeId: 27,
      employeeName: "Technical Writer",
      status: "proposed"
    }]
  };
}

test("creates a project using injected generator, workspace and writer", async () => {
  const mission = makeMission();
  let workspaceCreated = false;
  let writeCall;

  const result = await executeApprovedProjectMission(mission, {
    generateProject: async ({ mission: supplied }) => {
      assert.equal(supplied.id, mission.id);
      return [
        { path: "index.html", content: "<h1>Study Planner</h1>" },
        { path: "style.css", content: "body { font-family: sans-serif; }" }
      ];
    },
    workspaceFactory: id => {
      workspaceCreated = true;
      assert.equal(id, mission.id);
      return "/workspace/project-test";
    },
    projectWriter: (employee, dir, files) => {
      writeCall = { employee, dir, files };
      return {
        ok: true,
        files: files.map(file => ({
          file: file.path,
          path: `${dir}/${file.path}`
        }))
      };
    }
  });

  assert.equal(workspaceCreated, true);
  assert.equal(writeCall.employee, "Technical Writer");
  assert.equal(writeCall.dir, "/workspace/project-test");
  assert.equal(result.status, "project_created");
  assert.equal(result.codeExecuted, false);
  assert.equal(result.tested, false);
  assert.equal(result.deployed, false);
  assert.equal(result.files.length, 2);
});

test("rejects unapproved mission before generation or workspace creation", async () => {
  const mission = makeMission();
  mission.status = "planned";
  let generated = false;
  let created = false;

  await assert.rejects(
    executeApprovedProjectMission(mission, {
      generateProject: async () => {
        generated = true;
        return [{ path: "index.html", content: "ok" }];
      },
      workspaceFactory: () => {
        created = true;
        return "/workspace/test";
      }
    }),
    error => error.code === "MISSION_NOT_APPROVED"
  );

  assert.equal(generated, false);
  assert.equal(created, false);
});

test("rejects invalid employee identity before generation", async () => {
  const mission = makeMission();
  mission.assignments[0].employeeId = 999;
  let generated = false;

  await assert.rejects(
    executeApprovedProjectMission(mission, {
      generateProject: async () => {
        generated = true;
        return [{ path: "index.html", content: "ok" }];
      }
    }),
    error => error.code === "EMPLOYEE_PERMISSION_DENIED"
  );

  assert.equal(generated, false);
});

test("rejects empty or oversized project file lists before workspace creation", async () => {
  for (const files of [[], Array.from({ length: 13 }, (_, i) => ({
    path: `file${i}.txt`,
    content: "x"
  }))]) {
    let created = false;

    await assert.rejects(
      executeApprovedProjectMission(makeMission(), {
        generateProject: async () => files,
        workspaceFactory: () => {
          created = true;
          return "/workspace/test";
        }
      }),
      error => error.code === "INVALID_GEMINI_OUTPUT"
    );

    assert.equal(created, false);
  }
});

test("rejects a duplicate concurrent project execution", async () => {
  const mission = makeMission();
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  let started;

  const first = executeApprovedProjectMission(mission, {
    generateProject: async () => {
      started?.();
      await wait;
      return [{ path: "index.html", content: "ok" }];
    },
    workspaceFactory: () => "/workspace/test",
    projectWriter: () => ({
      ok: true,
      files: [{ file: "index.html", path: "/workspace/test/index.html" }]
    })
  });

  await new Promise(resolve => {
    started = resolve;
    // The generator signals when the first execution owns the mission lock.
    setImmediate(resolve);
  });

  await assert.rejects(
    executeApprovedProjectMission(mission, {
      generateProject: async () => [{ path: "other.html", content: "no" }]
    }),
    error => error.code === "MISSION_ALREADY_EXECUTING"
  );

  release();
  const result = await first;
  assert.equal(result.status, "project_created");
});

test("does not create a workspace if project generation fails", async () => {
  let created = false;

  await assert.rejects(
    executeApprovedProjectMission(makeMission(), {
      generateProject: async () => {
        throw new Error("generation failed");
      },
      workspaceFactory: () => {
        created = true;
        return "/workspace/test";
      }
    }),
    /generation failed/
  );

  assert.equal(created, false);
});


test("rejects invalid project files before workspace creation", async () => {
  const invalidProjects = [
    [{ path: "../escape.html", content: "blocked" }],
    [{ path: "run.sh", content: "blocked" }],
    [
      { path: "index.html", content: "one" },
      { path: "index.html", content: "two" }
    ],
    [{ path: "large.txt", content: "x".repeat(20001) }],
    Array.from({ length: 6 }, (_, index) => ({
      path: `file${index}.txt`,
      content: "x".repeat(index === 5 ? 1 : 20000)
    }))
  ];

  for (const files of invalidProjects) {
    let workspaceCreated = false;

    await assert.rejects(
      executeApprovedProjectMission(makeMission(), {
        generateProject: async () => files,
        workspaceFactory: () => {
          workspaceCreated = true;
          return "/workspace/should-not-exist";
        }
      }),
      error => error.code === "INVALID_GEMINI_OUTPUT"
    );

    assert.equal(workspaceCreated, false);
  }
});


test("rejects unsuccessful or mismatched project writer results", async () => {
  const expectedFiles = [
    { path: "index.html", content: "<h1>Study Planner</h1>" },
    { path: "style.css", content: "body { color: black; }" }
  ];

  const invalidResults = [
    {
      ok: false,
      files: [
        { file: "index.html", path: "/workspace/test/index.html" },
        { file: "style.css", path: "/workspace/test/style.css" }
      ]
    },
    {
      files: [
        { file: "index.html", path: "/workspace/test/index.html" },
        { file: "style.css", path: "/workspace/test/style.css" }
      ]
    },
    {
      ok: true,
      files: [
        { file: "wrong.html", path: "/workspace/test/wrong.html" },
        { file: "style.css", path: "/workspace/test/style.css" }
      ]
    },
    {
      ok: true,
      files: [
        { file: "index.html", path: "/workspace/test/index.html" },
        { file: "index.html", path: "/workspace/test/index.html" }
      ]
    }
  ];

  for (const invalidResult of invalidResults) {
    await assert.rejects(
      executeApprovedProjectMission(makeMission(), {
        generateProject: async () => expectedFiles,
        workspaceFactory: () => "/workspace/test",
        projectWriter: () => invalidResult
      }),
      error =>
        error.code === "PROJECT_WRITE_FAILED" &&
        error.execution?.status === "project_save_failed"
    );
  }
});
