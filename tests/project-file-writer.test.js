import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeProjectFiles } from "../tools/project-file-writer.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const workspaceRoot = path.join(projectRoot, "workspace");

function makeWorkspace() {
  return fs.mkdtempSync(path.join(workspaceRoot, "project-writer-test-"));
}

test("writes a multi-file web project for an authorized employee", () => {
  const workspace = makeWorkspace();

  try {
    const result = writeProjectFiles("CEO Assistant", workspace, [
      { path: "index.html", content: "<h1>Hello</h1>" },
      { path: "style.css", content: "h1 { color: navy; }" },
      { path: "app.js", content: "console.log('ready');" },
      { path: "README.md", content: "# Demo" }
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.files.length, 4);
    assert.equal(
      fs.readFileSync(path.join(workspace, "index.html"), "utf8"),
      "<h1>Hello</h1>"
    );
    assert.equal(
      fs.readFileSync(path.join(workspace, "app.js"), "utf8"),
      "console.log('ready');"
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rejects employees without workspace permission", () => {
  const workspace = makeWorkspace();

  try {
    assert.throws(
      () => writeProjectFiles("Unknown Employee", workspace, [
        { path: "index.html", content: "no" }
      ]),
      /Permission denied/
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rejects traversal and nested filenames", () => {
  const workspace = makeWorkspace();

  try {
    for (const name of ["../escape.html", "sub/index.html", "bad\\name.js"]) {
      assert.throws(
        () => writeProjectFiles("CEO Assistant", workspace, [
          { path: name, content: "no" }
        ]),
        /Invalid project filename/
      );
    }
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rejects unsupported file extensions", () => {
  const workspace = makeWorkspace();

  try {
    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "run.sh", content: "echo unsafe" }
      ]),
      /Unsupported project file extension/
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rejects duplicate filenames before writing", () => {
  const workspace = makeWorkspace();

  try {
    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "index.html", content: "one" },
        { path: "index.html", content: "two" }
      ]),
      /Duplicate project filename/
    );

    assert.equal(fs.existsSync(path.join(workspace, "index.html")), false);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("blocks overwriting and preserves the existing file", () => {
  const workspace = makeWorkspace();
  const existing = path.join(workspace, "index.html");

  try {
    fs.writeFileSync(existing, "original");

    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "index.html", content: "replacement" }
      ]),
      /overwrite is blocked/
    );

    assert.equal(fs.readFileSync(existing, "utf8"), "original");
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rejects a workspace symlink pointing outside the project", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sb-project-outside-"));
  const link = path.join(workspaceRoot, `project-writer-link-${process.pid}`);

  try {
    fs.symlinkSync(outside, link, "dir");

    assert.throws(
      () => writeProjectFiles("CEO Assistant", link, [
        { path: "index.html", content: "blocked" }
      ]),
      /real directory|outside the allowed workspace/
    );

    assert.equal(fs.existsSync(path.join(outside, "index.html")), false);
  } finally {
    fs.rmSync(link, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("enforces per-file and total size limits", () => {
  const workspace = makeWorkspace();

  try {
    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "large.txt", content: "x".repeat(20001) }
      ]),
      /up to 20000 characters/
    );

    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "a.txt", content: "x".repeat(20000) },
        { path: "b.txt", content: "x".repeat(20000) },
        { path: "c.txt", content: "x".repeat(20000) },
        { path: "d.txt", content: "x".repeat(20000) },
        { path: "e.txt", content: "x".repeat(20000) },
        { path: "f.txt", content: "x" }
      ]),
      /100000 character total limit/
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("rolls back new files if a later file conflicts", () => {
  const workspace = makeWorkspace();

  try {
    fs.writeFileSync(path.join(workspace, "z-existing.txt"), "keep");

    assert.throws(
      () => writeProjectFiles("CEO Assistant", workspace, [
        { path: "a-new.html", content: "temporary" },
        { path: "z-existing.txt", content: "overwrite" }
      ]),
      /overwrite is blocked/
    );

    assert.equal(fs.existsSync(path.join(workspace, "a-new.html")), false);
    assert.equal(
      fs.readFileSync(path.join(workspace, "z-existing.txt"), "utf8"),
      "keep"
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
