import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSelfImprovementCycleStore } from "../tools/self-improvement-cycle-store.js";

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sbc-cycle-test-"));
  const store = createSelfImprovementCycleStore(path.join(dir, "cycles.json"));
  return {
    dir,
    store,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("creates and persists a planned cycle", () => {
  const f = fixture();
  try {
    const created = f.store.create("Check safety", { ok: true }, { tasks: [] });
    assert.match(created.id, /^[0-9a-f-]{36}$/);
    assert.equal(created.status, "planned");
    assert.equal(created.test, null);
    assert.equal(created.approvalRequired, true);
    assert.equal(created.executionStarted, false);
    assert.equal(f.store.get(created.id).goal, "Check safety");
    assert.equal(f.store.list().length, 1);
  } finally {
    f.cleanup();
  }
});

test("returns cloned records so callers cannot mutate stored data", () => {
  const f = fixture();
  try {
    const created = f.store.create("Clone check", { ok: true }, { tasks: [] });
    created.audit.ok = false;
    f.store.get(created.id).goal = "changed";
    f.store.list()[0].goal = "changed again";

    const saved = f.store.get(created.id);
    assert.equal(saved.audit.ok, true);
    assert.equal(saved.goal, "Clone check");
  } finally {
    f.cleanup();
  }
});

test("attaches successful and failed test results with matching statuses", () => {
  const f = fixture();
  try {
    const created = f.store.create("Test status", {}, {});
    const tested = f.store.attachTest(created.id, { exitCode: 0 });
    assert.equal(tested.status, "tested");
    assert.equal(tested.test.exitCode, 0);

    const failed = f.store.attachTest(created.id, { exitCode: 1 });
    assert.equal(failed.status, "test-failed");
    assert.equal(failed.test.exitCode, 1);
    assert.ok(failed.updatedAt >= created.updatedAt);
  } finally {
    f.cleanup();
  }
});

test("returns null for unknown cycle IDs", () => {
  const f = fixture();
  try {
    assert.equal(f.store.get("missing"), null);
    assert.equal(f.store.attachTest("missing", { exitCode: 0 }), null);
  } finally {
    f.cleanup();
  }
});

test("rejects a symlink as the cycle store", () => {
  const f = fixture();
  try {
    const actual = path.join(f.dir, "actual.json");
    const link = path.join(f.dir, "linked.json");
    fs.writeFileSync(actual, "[]\n");
    fs.symlinkSync(actual, link);
    const linkedStore = createSelfImprovementCycleStore(link);
    assert.throws(() => linkedStore.list(), /regular file/);
  } finally {
    f.cleanup();
  }
});
