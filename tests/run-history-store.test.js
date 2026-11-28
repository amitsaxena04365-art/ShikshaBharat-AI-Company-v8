import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRunHistoryStore } from "../tools/run-history-store.js";

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sbc-run-history-test-"));
  return {
    dir,
    store: createRunHistoryStore(path.join(dir, "runs.json")),
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

function record(overrides = {}) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    mode: "demo",
    mission: "Plan a sample application",
    status: "running",
    createdAt: now,
    updatedAt: now,
    completedTasks: 0,
    totalTasks: 52,
    events: [],
    artifacts: [],
    ...overrides
  };
}

test("creates and persists a run history record", () => {
  const f = fixture();
  try {
    const item = record();
    const saved = f.store.create(item);
    assert.equal(saved.id, item.id);
    assert.equal(f.store.get(item.id).mission, item.mission);
    assert.equal(f.store.list().length, 1);
    assert.equal(fs.statSync(path.join(f.dir, "runs.json")).mode & 0o777, 0o600);
  } finally {
    f.cleanup();
  }
});

test("returns newest runs first", () => {
  const f = fixture();
  try {
    const first = record();
    const second = record();
    f.store.create(first);
    f.store.create(second);
    assert.deepEqual(f.store.list().map(item => item.id), [second.id, first.id]);
  } finally {
    f.cleanup();
  }
});

test("returns cloned records so callers cannot mutate stored data", () => {
  const f = fixture();
  try {
    const item = record({ events: [{
      time: new Date().toISOString(),
      employee: "CEO Assistant",
      status: "started"
    }] });
    f.store.create(item);
    const copy = f.store.get(item.id);
    copy.events[0].status = "tampered";
    assert.equal(f.store.get(item.id).events[0].status, "started");
  } finally {
    f.cleanup();
  }
});

test("updates a run and preserves the updated record", () => {
  const f = fixture();
  try {
    const item = record();
    f.store.create(item);
    const updated = {
      ...item,
      status: "completed",
      completedTasks: 52,
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      artifacts: ["T001-CEO-Assistant.json", "FINAL-REPORT.json"]
    };
    assert.equal(f.store.update(item.id, updated).status, "completed");
    assert.equal(f.store.get(item.id).completedTasks, 52);
  } finally {
    f.cleanup();
  }
});

test("rejects duplicate IDs and mismatched update IDs", () => {
  const f = fixture();
  try {
    const item = record();
    f.store.create(item);
    assert.throws(() => f.store.create(item), { code: "RUN_ALREADY_EXISTS" });
    assert.throws(
      () => f.store.update(item.id, record()),
      { code: "RUN_ID_MISMATCH" }
    );
  } finally {
    f.cleanup();
  }
});

test("rejects invalid records and unsafe artifact names", () => {
  const f = fixture();
  try {
    assert.throws(
      () => f.store.create(record({ status: "unknown" })),
      { code: "INVALID_RUN_RECORD" }
    );
    assert.throws(
      () => f.store.create(record({ mission: "bad\u0000mission" })),
      { code: "INVALID_RUN_RECORD" }
    );
    assert.throws(
      () => f.store.create(record({ artifacts: ["../outside.json"] })),
      { code: "INVALID_RUN_RECORD" }
    );
  } finally {
    f.cleanup();
  }
});

test("returns null for unknown IDs", () => {
  const f = fixture();
  try {
    assert.equal(f.store.get(randomUUID()), null);
    assert.equal(f.store.update(randomUUID(), record()), null);
  } finally {
    f.cleanup();
  }
});

test("rejects a symlink as the run history store", () => {
  const f = fixture();
  try {
    const actual = path.join(f.dir, "actual.json");
    const link = path.join(f.dir, "linked.json");
    fs.writeFileSync(actual, "[]\n");
    fs.symlinkSync(actual, link);
    const linked = createRunHistoryStore(link);
    assert.throws(() => linked.list(), /regular file/);
  } finally {
    f.cleanup();
  }
});
