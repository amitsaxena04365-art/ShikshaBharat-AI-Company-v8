import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

async function isolatedModule(sourceRelativePath, dataFile, seed) {
  const tempRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "shiksha-capability-test-")
  );

  const toolsDir = path.join(tempRoot, "tools");
  const dataDir = path.join(tempRoot, "data");
  await fs.mkdir(toolsDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });

  const source = path.join(projectRoot, sourceRelativePath);
  const destination = path.join(toolsDir, path.basename(sourceRelativePath));

  await fs.copyFile(source, destination);

  const policySource = path.join(
    projectRoot,
    "tools",
    "official-source-policy.js"
  );

  if (path.basename(sourceRelativePath) === "capability-candidates.js") {
    await fs.copyFile(
      policySource,
      path.join(toolsDir, "official-source-policy.js")
    );
  }
  await fs.writeFile(
    path.join(dataDir, dataFile),
    JSON.stringify(seed, null, 2) + "\n"
  );

  const module = await import(
    pathToFileURL(destination).href + `?test=${Date.now()}-${Math.random()}`
  );

  return {
    module,
    tempRoot,
    readData: () =>
      fs.readFile(path.join(dataDir, dataFile), "utf8").then(JSON.parse),
    cleanup: () => fs.rm(tempRoot, { recursive: true, force: true })
  };
}

test("candidate manager rejects invalid input without touching stored data", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    assert.throws(
      () => fixture.module.addCandidate({
        name: "",
        category: "AI",
        sourceUrl: "https://ai.google.dev/",
        reason: "Test"
      }),
      /Name is required/
    );

    assert.deepEqual(await fixture.readData(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("candidate manager rejects sources outside the official allowlist", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    for (const sourceUrl of [
      "https://example.com/",
      "http://ai.google.dev/",
      "https://user:pass@ai.google.dev/",
      "https://ai.google.dev:8443/"
    ]) {
      assert.throws(
        () => fixture.module.addCandidate({
          name: "Rejected Source",
          category: "AI",
          sourceUrl,
          reason: "Must reject unapproved source"
        }),
        /allowlisted official domain/i
      );
    }

    assert.deepEqual(await fixture.readData(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("candidate manager stores candidates as pending review, not installed", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    const candidate = await fixture.module.addCandidate({
      name: "Isolated Test Candidate",
      category: "AI",
      sourceUrl: "https://ai.google.dev/",
      reason: "Temporary test only"
    });

    assert.equal(candidate.status, "pending-review");
    assert.equal(candidate.requiresApproval, true);
    assert.equal(candidate.sourceChecked, false);
    assert.equal(candidate.installed, false);

    const stored = await fixture.readData();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].installed, false);
  } finally {
    await fixture.cleanup();
  }
});

test("candidate manager preserves stored data when its temporary file already exists", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    const tempPath = path.join(
      fixture.tempRoot,
      "data",
      "capability-candidates.json.tmp"
    );
    await fs.writeFile(tempPath, "pre-existing temp file", { flag: "wx" });

    assert.doesNotThrow(() => fixture.module.addCandidate({
      name: "Temp Collision Test",
      category: "AI",
      sourceUrl: "https://ai.google.dev/",
      reason: "Isolated collision regression test"
    }));

    const saved = await fixture.readData();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, "Temp Collision Test");
    assert.equal(saved[0].status, "pending-review");
    assert.equal(saved[0].installed, false);
    assert.equal(await fs.readFile(tempPath, "utf8"), "pre-existing temp file");
  } finally {
    await fixture.cleanup();
  }
});

test("candidate manager rejects duplicate candidate entries", async () => {
  const seed = [{
    id: "candidate-existing",
    name: "Existing Candidate",
    category: "AI",
    sourceUrl: "https://ai.google.dev/",
    reason: "Seed fixture",
    status: "pending-review",
    requiresApproval: true,
    sourceChecked: false,
    installed: false,
    createdAt: new Date(0).toISOString()
  }];

  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    seed
  );

  try {
    assert.throws(
      () => fixture.module.addCandidate({
        name: "Existing Candidate",
        category: "AI",
        sourceUrl: "https://ai.google.dev/",
        reason: "Duplicate test"
      }),
      error => error?.code === "DUPLICATE_CANDIDATE"
    );

    assert.equal((await fixture.readData()).length, 1);
  } finally {
    await fixture.cleanup();
  }
});

test("candidate review records approval without installing", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    const candidate = fixture.module.addCandidate({
      name: "Review Approval Test",
      category: "AI",
      sourceUrl: "https://ai.google.dev/",
      reason: "Temporary test only"
    });

    const reviewed = fixture.module.reviewCandidate(
      candidate.id,
      "approved",
      "Reviewed in an isolated test"
    );

    assert.equal(reviewed.status, "approved");
    assert.equal(reviewed.reviewReason, "Reviewed in an isolated test");
    assert.ok(reviewed.reviewedAt);
    assert.equal(reviewed.installed, false);

    const stored = await fixture.readData();
    assert.equal(stored[0].status, "approved");
    assert.equal(stored[0].installed, false);
  } finally {
    await fixture.cleanup();
  }
});

test("candidate review records rejection and prevents a second decision", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    const candidate = fixture.module.addCandidate({
      name: "Review Rejection Test",
      category: "AI",
      sourceUrl: "https://ai.google.dev/",
      reason: "Temporary test only"
    });

    const reviewed = fixture.module.reviewCandidate(
      candidate.id,
      "rejected",
      "Insufficient safety evidence"
    );

    assert.equal(reviewed.status, "rejected");
    assert.equal(reviewed.installed, false);

    assert.throws(
      () => fixture.module.reviewCandidate(
        candidate.id,
        "approved",
        "Attempt to change decision"
      ),
      error => error?.code === "CANDIDATE_ALREADY_REVIEWED"
    );
  } finally {
    await fixture.cleanup();
  }
});

test("candidate review rejects invalid decisions and empty reasons", async () => {
  const fixture = await isolatedModule(
    "tools/capability-candidates.js",
    "capability-candidates.json",
    []
  );

  try {
    const candidate = fixture.module.addCandidate({
      name: "Review Validation Test",
      category: "AI",
      sourceUrl: "https://ai.google.dev/",
      reason: "Temporary test only"
    });

    assert.throws(
      () => fixture.module.reviewCandidate(candidate.id, "install", "Not allowed"),
      error => error?.code === "INVALID_DECISION"
    );

    assert.throws(
      () => fixture.module.reviewCandidate(candidate.id, "approved", "   "),
      /Review reason is required/
    );

    assert.equal((await fixture.readData())[0].status, "pending-review");
  } finally {
    await fixture.cleanup();
  }
});

test("planned capability registration requires approval and does not install", async () => {
  const fixture = await isolatedModule(
    "tools/capability-registry.js",
    "capabilities.json",
    []
  );

  try {
    const capability = await fixture.module.addPlannedCapability({
      id: "isolated-test-capability",
      name: "Isolated Test Capability",
      category: "testing",
      description: "Temporary test only"
    });

    assert.equal(capability.status, "planned");
    assert.equal(capability.requiresApproval, true);

    const stored = await fixture.readData();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].status, "planned");
  } finally {
    await fixture.cleanup();
  }
});

test("capability registry tolerates a stale fixed-name temp file", async () => {
  const fixture = await isolatedModule(
    "tools/capability-registry.js",
    "capabilities.json",
    []
  );

  const stalePath = path.join(
    fixture.tempRoot,
    "data",
    "capabilities.json.tmp"
  );
  const staleContent = "preserve this stale temp file";

  try {
    await fs.writeFile(stalePath, staleContent, { flag: "wx" });

    const capability = fixture.module.addPlannedCapability({
      id: "atomic-temp-test",
      name: "Atomic Temp Test",
      category: "testing",
      description: "Verify stale temp file safety"
    });

    assert.equal(capability.status, "planned");
    assert.equal((await fixture.readData()).length, 1);
    assert.equal(await fs.readFile(stalePath, "utf8"), staleContent);
  } finally {
    await fixture.cleanup();
  }
});

test("capability registry rejects duplicate IDs", async () => {
  const seed = [{
    id: "isolated-test-capability",
    name: "Existing Test Capability",
    category: "testing",
    description: "Seed fixture",
    status: "planned",
    requiresApproval: true,
    source: "test"
  }];

  const fixture = await isolatedModule(
    "tools/capability-registry.js",
    "capabilities.json",
    seed
  );

  try {
    assert.throws(
      () => fixture.module.addPlannedCapability({
        id: "isolated-test-capability",
        name: "Duplicate",
        category: "testing",
        description: "Duplicate test"
      }),
      error => error?.code === "DUPLICATE_CAPABILITY"
    );

    assert.equal((await fixture.readData()).length, 1);
  } finally {
    await fixture.cleanup();
  }
});

test("shared official source policy accepts only allowlisted HTTPS hosts", async () => {
  const { isAllowedOfficialSource } = await import(
    "../tools/official-source-policy.js"
  );

  assert.equal(isAllowedOfficialSource("https://ai.google.dev/"), true);
  assert.equal(isAllowedOfficialSource("https://aistudio.google.com/"), true);
  assert.equal(isAllowedOfficialSource("https://docs.github.com/"), true);
  assert.equal(isAllowedOfficialSource("https://docs.expo.dev/"), true);
  assert.equal(isAllowedOfficialSource("https://example.com/"), false);
  assert.equal(isAllowedOfficialSource("http://ai.google.dev/"), false);
  assert.equal(isAllowedOfficialSource("https://user:pass@ai.google.dev/"), false);
  assert.equal(isAllowedOfficialSource("https://ai.google.dev:8443/"), false);
  assert.equal(isAllowedOfficialSource("not-a-url"), false);
});

test("official source checker rejects non-allowlisted hosts without fetching", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const result = await checkOfficialSource("https://example.com/");

  assert.equal(result.reachable, false);
  assert.match(result.note, /allowlist|allow-listed|approved|permitted/i);
});

test("official source checker rejects plain HTTP without fetching", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const result = await checkOfficialSource("http://ai.google.dev/");

  assert.equal(result.reachable, false);
});


test("official source checker blocks redirects without following them", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const originalFetch = globalThis.fetch;
  let calledUrl;
  let calledRedirect;

  globalThis.fetch = async (url, options) => {
    calledUrl = String(url);
    calledRedirect = options.redirect;
    return {
      status: 302,
      headers: { get: () => "text/html; charset=utf-8" },
      body: { cancel: async () => {} }
    };
  };

  try {
    const result = await checkOfficialSource("https://ai.google.dev/");

    assert.equal(calledUrl, "https://ai.google.dev/");
    assert.equal(calledRedirect, "manual");
    assert.equal(result.reachable, false);
    assert.match(result.note, /redirect blocked/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("official source checker rejects lookalike domains without fetching", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error("Fetch should not run");
  };

  try {
    for (const url of [
      "https://ai.google.dev.evil.com/",
      "https://docs.github.com.example.com/",
      "https://notdocs.expo.dev/"
    ]) {
      const result = await checkOfficialSource(url);
      assert.equal(result.reachable, false, url);
    }

    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("official source checker rejects successful responses with wrong content type", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 200,
    headers: { get: () => "application/json" },
    body: { cancel: async () => {} }
  });

  try {
    const result = await checkOfficialSource("https://ai.google.dev/");

    assert.equal(result.reachable, false);
    assert.equal(result.httpStatus, 200);
    assert.equal(result.contentType, "application/json");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("official source checker safely reports network failures", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Simulated network failure");
  };

  try {
    const result = await checkOfficialSource("https://ai.google.dev/");

    assert.equal(result.reachable, false);
    assert.equal(result.httpStatus, null);
    assert.match(result.note, /failed|timed out/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("official source checker rejects malformed URLs safely", async () => {
  const { checkOfficialSource } = await import(
    "../tools/official-source-checker.js"
  );

  const result = await checkOfficialSource("not-a-url");

  assert.equal(result.reachable, false);
  assert.equal(result.httpStatus, null);
});
