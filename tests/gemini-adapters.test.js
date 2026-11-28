import test from "node:test";
import assert from "node:assert/strict";

import { createAgentPlan } from "../tools/agent-planner.js";
import { runGeminiToolCall } from "../tools/gemini-tool-caller.js";

function mockResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    }
  };
}

function plannerResponse(plan) {
  return mockResponse({
    candidates: [{
      content: {
        parts: [{ text: JSON.stringify(plan) }]
      }
    }]
  });
}

function validPlan() {
  return {
    summary: "Build and test the requested feature.",
    tasks: [{
      id: "model-controlled-id",
      title: "Create feature",
      assignedRole: "Frontend Developer",
      description: "Create the feature interface.",
      acceptanceCriteria: ["The interface loads correctly."],
      requiresApproval: false
    }],
    risks: ["Input validation required."],
    needsHumanInput: []
  };
}

test("planner rejects missing API key without making a request", async () => {
  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: ""
    }),
    /API key is not configured/
  );
});

test("planner rejects an empty mission", async () => {
  await assert.rejects(
    createAgentPlan({
      mission: " ",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /CEO mission is required/
  );
});

test("planner rejects a mission exceeding its length limit", async () => {
  await assert.rejects(
    createAgentPlan({
      mission: "x".repeat(5001),
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /mission is too long/
  );
});

test("planner sends an authenticated request and forces approval", async t => {
  let requestOptions;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    requestOptions = { url, options };
    return plannerResponse(validPlan());
  });

  const result = await createAgentPlan({
    mission: "Build a task app",
    employee: {
      name: "Project Manager",
      mission: "Prepare a safe project plan."
    },
    apiKey: "test-key"
  });

  assert.equal(requestOptions.options.method, "POST");
  assert.equal(requestOptions.options.headers["x-goog-api-key"], "test-key");
  assert.match(requestOptions.url, /gemini-flash-lite-latest:generateContent$/);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].id, "task-1");
  assert.equal(result.tasks[0].requiresApproval, true);
  assert.equal(result.tasks[0].status, "planned");
});

test("planner accepts JSON wrapped in code fences", async t => {
  const plan = validPlan();

  t.mock.method(globalThis, "fetch", async () => mockResponse({
    candidates: [{
      content: {
        parts: [{ text: "```json\n" + JSON.stringify(plan) + "\n```" }]
      }
    }]
  }));

  const result = await createAgentPlan({
    mission: "Build a task app",
    employee: { name: "Planner" },
    apiKey: "test-key"
  });

  assert.equal(result.summary, plan.summary);
});

test("planner rejects an HTTP error without exposing response details", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({ error: "private response details" }, 400)
  );

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    error =>
      error.message.includes("HTTP 400") &&
      !error.message.includes("private response details")
  );
});

test("planner rejects invalid JSON", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({
      candidates: [{
        content: { parts: [{ text: "not valid JSON" }] }
      }]
    })
  );

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /invalid JSON/
  );
});

test("planner rejects an invalid plan schema", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    plannerResponse({ summary: "Missing tasks array." })
  );

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /schema validation/
  );
});

test("planner rejects more than eight tasks", async t => {
  const plan = validPlan();
  plan.tasks = Array.from({ length: 9 }, () => ({
    title: "Task",
    assignedRole: "Developer",
    description: "Work",
    acceptanceCriteria: ["Test"]
  }));

  t.mock.method(globalThis, "fetch", async () => plannerResponse(plan));

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /schema validation/
  );
});

test("planner rejects a malformed task", async t => {
  const plan = validPlan();
  plan.tasks[0].title = 42;

  t.mock.method(globalThis, "fetch", async () => plannerResponse(plan));

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /invalid structure/
  );
});

test("tool caller rejects missing API key without making a request", async () => {
  await assert.rejects(
    runGeminiToolCall({
      mission: "List capabilities",
      apiKey: ""
    }),
    /API key is not configured/
  );
});

test("tool caller rejects an empty or oversized mission", async () => {
  await assert.rejects(
    runGeminiToolCall({ mission: "", apiKey: "test-key" }),
    /between 1 and 3000/
  );

  await assert.rejects(
    runGeminiToolCall({
      mission: "x".repeat(3001),
      apiKey: "test-key"
    }),
    /between 1 and 3000/
  );
});

test("tool caller returns a normal text response", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({
      candidates: [{
        content: {
          parts: [{ text: "The registry contains review candidates." }]
        }
      }]
    })
  );

  const result = await runGeminiToolCall({
    mission: "Explain the registry",
    apiKey: "test-key"
  });

  assert.equal(result.ok, true);
  assert.equal(result.mode, "text");
  assert.match(result.response, /review candidates/);
});

test("tool caller executes only the supported read-only capability lookup", async t => {
  let requestOptions;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    requestOptions = options;
    return mockResponse({
      candidates: [{
        content: {
          parts: [{
            functionCall: {
              name: "list_capabilities",
              args: {}
            }
          }]
        }
      }]
    });
  });

  const result = await runGeminiToolCall({
    mission: "List registered capabilities",
    apiKey: "test-key"
  });

  const body = JSON.parse(requestOptions.body);

  assert.equal(requestOptions.headers["x-goog-api-key"], "test-key");
  assert.equal(body.tools[0].functionDeclarations.length, 1);
  assert.equal(
    body.tools[0].functionDeclarations[0].name,
    "list_capabilities"
  );
  assert.equal(result.ok, true);
  assert.equal(result.mode, "tool_call");
  assert.equal(result.tool, "list_capabilities");
  assert.ok(Array.isArray(result.result));
});

test("tool caller blocks an unknown function without executing it", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({
      candidates: [{
        content: {
          parts: [{
            functionCall: {
              name: "delete_project_files",
              args: {}
            }
          }]
        }
      }]
    })
  );

  const result = await runGeminiToolCall({
    mission: "Check project capabilities",
    apiKey: "test-key"
  });

  assert.equal(result.ok, false);
  assert.equal(result.mode, "blocked");
  assert.match(result.message, /Nothing was executed/);
});

test("tool caller reports HTTP errors without exposing response details", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({ error: "private response details" }, 403)
  );

  await assert.rejects(
    runGeminiToolCall({
      mission: "List capabilities",
      apiKey: "test-key"
    }),
    error =>
      error.message.includes("HTTP 403") &&
      !error.message.includes("private response details")
  );
});

test("tool caller rejects an empty model response", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    mockResponse({ candidates: [{ content: { parts: [] } }] })
  );

  await assert.rejects(
    runGeminiToolCall({
      mission: "List capabilities",
      apiKey: "test-key"
    }),
    /neither text nor a supported tool call/
  );
});

test("planner retries a temporary 429 response and then succeeds", async t => {
  let calls = 0;

  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) return mockResponse({}, 429);
    return plannerResponse(validPlan());
  });

  const result = await createAgentPlan({
    mission: "Build a task app",
    employee: { name: "Planner" },
    apiKey: "test-key"
  });

  assert.equal(calls, 2);
  assert.equal(result.tasks[0].requiresApproval, true);
});

test("planner stops after three temporary 503 responses", async t => {
  let calls = 0;

  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return mockResponse({}, 503);
  });

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /HTTP 503/
  );

  assert.equal(calls, 3);
});

test("planner retries one timeout and then succeeds", async t => {
  let calls = 0;

  t.mock.method(globalThis, "fetch", async () => {
    calls++;

    if (calls === 1) {
      const error = new Error("The operation was aborted due to timeout");
      error.name = "TimeoutError";
      throw error;
    }

    return plannerResponse(validPlan());
  });

  const result = await createAgentPlan({
    mission: "Build a task app",
    employee: { name: "Planner" },
    apiKey: "test-key"
  });

  assert.equal(calls, 2);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].requiresApproval, true);
});

test("planner propagates network failure without logging model content", async t => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("simulated network failure");
  });

  await assert.rejects(
    createAgentPlan({
      mission: "Build a task app",
      employee: { name: "Planner" },
      apiKey: "test-key"
    }),
    /simulated network failure/
  );
});

test("tool caller propagates network failure", async t => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("simulated network failure");
  });

  await assert.rejects(
    runGeminiToolCall({
      mission: "List capabilities",
      apiKey: "test-key"
    }),
    /simulated network failure/
  );
});
