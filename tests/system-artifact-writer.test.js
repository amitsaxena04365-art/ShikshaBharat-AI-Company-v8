import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

import {
  createRunWorkspace,
  writeRunArtifact
} from "../tools/system-artifact-writer.js";

const workspaceRoot = path.resolve("workspace");

function newId() {
  return crypto.randomUUID();
}

function withRunWorkspace(callback) {
  const id = newId();
  const dir = createRunWorkspace(id);

  try {
    callback(id, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("system artifact writer security", async (t) => {
  await t.test("creates a private run workspace", () => {
    withRunWorkspace((id, dir) => {
      assert.equal(path.dirname(dir), fs.realpathSync(workspaceRoot));
      assert.equal(fs.statSync(dir).isDirectory(), true);
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    });
  });

  await t.test("writes a valid employee artifact safely", () => {
    withRunWorkspace((id, dir) => {
      const data = { employee: "CEO Assistant", status: "draft" };

      const result = writeRunArtifact(
        id,
        dir,
        "T001-CEO-Assistant.json",
        data
      );

      const file = path.join(dir, "T001-CEO-Assistant.json");

      assert.equal(result.ok, true);
      assert.equal(result.runId, id);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), data);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    });
  });

  await t.test("allows the final report filename", () => {
    withRunWorkspace((id, dir) => {
      writeRunArtifact(id, dir, "FINAL-REPORT.json", { status: "complete" });

      const file = path.join(dir, "FINAL-REPORT.json");
      assert.deepEqual(
        JSON.parse(fs.readFileSync(file, "utf8")),
        { status: "complete" }
      );
    });
  });

  await t.test("blocks overwriting an existing artifact", () => {
    withRunWorkspace((id, dir) => {
      const file = path.join(dir, "T001-CEO-Assistant.json");
      const original = JSON.stringify({ original: true }, null, 2);

      writeRunArtifact(id, dir, "T001-CEO-Assistant.json", { original: true });

      assert.throws(
        () => writeRunArtifact(id, dir, "T001-CEO-Assistant.json", { changed: true }),
        /already exists|symbolic link/
      );

      assert.equal(fs.readFileSync(file, "utf8"), original);
    });
  });

  await t.test("rejects unsafe artifact filenames", () => {
    withRunWorkspace((id, dir) => {
      for (const name of [
        "../escape.json",
        "nested/file.json",
        "ordinary.txt",
        "T001-",
        "T001-bad_name.json",
        "T001-bad\\name.json",
        ""
      ]) {
        assert.throws(
          () => writeRunArtifact(id, dir, name, { test: true }),
          /Invalid run artifact filename/
        );
      }
    });
  });

  await t.test("rejects invalid run IDs", () => {
    assert.throws(
      () => createRunWorkspace("not-a-uuid"),
      /Invalid run ID/
    );

    assert.throws(
      () => writeRunArtifact("not-a-uuid", workspaceRoot, "T001-Test.json", {}),
      /Invalid run ID/
    );
  });

  await t.test("rejects a mismatched run directory", () => {
    withRunWorkspace((id, dir) => {
      assert.throws(
        () => writeRunArtifact(id, path.join(workspaceRoot, "different"), "T001-Test.json", {}),
        /Invalid run workspace path/
      );
    });
  });

  await t.test("rejects a missing run directory", () => {
    const id = newId();
    const dir = path.join(workspaceRoot, id);

    assert.throws(
      () => writeRunArtifact(id, dir, "T001-Test.json", {}),
      /Run workspace does not exist/
    );
  });

  await t.test("rejects a symlink used as a run directory", () => {
    const id = newId();
    const linkDir = path.join(workspaceRoot, id);
    const outsideDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "shiksha-artifact-test-")
    );

    try {
      fs.symlinkSync(outsideDir, linkDir, "dir");

      assert.throws(
        () => writeRunArtifact(id, linkDir, "T001-Test.json", {}),
        /real directory/
      );

      assert.equal(fs.readdirSync(outsideDir).length, 0);
    } finally {
      if (fs.existsSync(linkDir) || fs.lstatSync(linkDir, { throwIfNoEntry: false })) {
        try {
          fs.unlinkSync(linkDir);
        } catch {
          // The test cleanup must not hide the assertion result.
        }
      }

      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});
