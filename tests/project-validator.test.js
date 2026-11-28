import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateProjectWorkspace } from "../tools/project-validator.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const workspaceRoot = path.join(projectRoot, "workspace");

function makeWorkspace() {
  return fs.mkdtempSync(path.join(workspaceRoot, "validator-test-"));
}

function writeWebProject(directory) {
  fs.writeFileSync(
    path.join(directory, "index.html"),
    '<!doctype html><html><head><title>Test</title><link rel="stylesheet" href="style.css"><script src="app.js"></script></head><body><h1>Hello</h1></body></html>'
  );
  fs.writeFileSync(path.join(directory, "style.css"), "body { color: navy; }");
  fs.writeFileSync(path.join(directory, "app.js"), "console.log('not executed');");
}

test("validates a web project without executing JavaScript", () => {
  const directory = makeWorkspace();

  try {
    writeWebProject(directory);

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, true);
    assert.equal(result.status, "passed");
    assert.equal(result.filesChecked, 3);
    assert.equal(result.codeExecuted, false);
    assert.equal(result.deployed, false);
    assert.deepEqual(result.errors, []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("returns SHA-256 hashes matching every validated file", () => {
  const directory = makeWorkspace();

  try {
    writeWebProject(directory);

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, true);
    assert.deepEqual(
      Object.keys(result.fileHashes).sort(),
      ["app.js", "index.html", "style.css"]
    );

    for (const name of result.files) {
      const content = fs.readFileSync(path.join(directory, name));
      const expected = crypto.createHash("sha256").update(content).digest("hex");

      assert.match(result.fileHashes[name], /^[a-f0-9]{64}$/);
      assert.equal(result.fileHashes[name], expected);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reports a missing index.html", () => {
  const directory = makeWorkspace();

  try {
    fs.writeFileSync(path.join(directory, "style.css"), "body {}");

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("index.html")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reports missing local assets", () => {
  const directory = makeWorkspace();

  try {
    fs.writeFileSync(
      path.join(directory, "index.html"),
      '<html><body><script src="missing.js"></script></body></html>'
    );

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("missing.js")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects unsupported file extensions", () => {
  const directory = makeWorkspace();

  try {
    writeWebProject(directory);
    fs.writeFileSync(path.join(directory, "run.sh"), "echo unsafe");

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("run.sh")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects a workspace outside the project", () => {
  assert.throws(
    () => validateProjectWorkspace(osTmpDirectory()),
    /outside the allowed workspace/
  );
});

function osTmpDirectory() {
  return path.resolve("/tmp");
}

test("rejects a symbolic link inside the workspace", () => {
  const directory = makeWorkspace();
  const outside = path.join(directory, "outside.txt");
  const link = path.join(directory, "linked.txt");

  try {
    writeWebProject(directory);
    fs.writeFileSync(outside, "outside");
    fs.symlinkSync(outside, link);

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("linked.txt")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reports missing local assets referenced by CSS url()", () => {
  const directory = makeWorkspace();

  try {
    fs.writeFileSync(
      path.join(directory, "index.html"),
      '<html><head><link rel="stylesheet" href="style.css"></head><body></body></html>'
    );
    fs.writeFileSync(
      path.join(directory, "style.css"),
      'body { background-image: url("missing.svg"); }'
    );

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("missing.svg")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reports missing local assets referenced by CSS @import", () => {
  const directory = makeWorkspace();

  try {
    fs.writeFileSync(
      path.join(directory, "index.html"),
      '<html><head><link rel="stylesheet" href="style.css"></head><body></body></html>'
    );
    fs.writeFileSync(
      path.join(directory, "style.css"),
      '@import "missing.css";'
    );

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("missing.css")));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects a file replaced by a symbolic link before opening", () => {
  const directory = makeWorkspace();
  const target = path.join(directory, "app.js");
  const outside = path.join(directory, "outside.txt");
  const originalOpenSync = fs.openSync;
  let replaced = false;

  try {
    fs.writeFileSync(
      path.join(directory, "index.html"),
      "<html><body>Test</body></html>"
    );
    fs.writeFileSync(target, "safe content");
    fs.writeFileSync(outside, "outside content");

    fs.openSync = function (filePath, flags, ...args) {
      if (
        !replaced &&
        path.resolve(String(filePath)) === path.resolve(target)
      ) {
        replaced = true;
        fs.unlinkSync(target);
        fs.symlinkSync(outside, target);
      }

      return originalOpenSync.call(fs, filePath, flags, ...args);
    };

    assert.throws(
      () => validateProjectWorkspace(directory),
      /ELOOP|symbolic link|too many levels/i
    );

    assert.equal(replaced, true);
  } finally {
    fs.openSync = originalOpenSync;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reports malformed JSON without executing project code", () => {
  const directory = makeWorkspace();

  try {
    writeWebProject(directory);
    fs.writeFileSync(path.join(directory, "config.json"), '{"enabled": }');

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes("config.json")));
    assert.equal(result.codeExecuted, false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test("rejects javascript URLs in HTML asset references", () => {
  const directory = makeWorkspace();

  try {
    fs.writeFileSync(
      path.join(directory, "index.html"),
      '<html><head><link rel="stylesheet" href="javascript:alert(1)"></head><body>Test</body></html>'
    );

    const result = validateProjectWorkspace(directory);

    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some(error =>
        error.includes("Unsafe local asset reference")
      )
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
