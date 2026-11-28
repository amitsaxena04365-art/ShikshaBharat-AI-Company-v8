import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createServer } from "node:http";
import { createPreviewApp } from "../tools/project-preview-server.js";
import { validateProjectWorkspace } from "../tools/project-validator.js";

async function makePreview(status = "approved") {
  const root = path.resolve("workspace");
  const missionId = randomUUID();
  const workspace = path.join(root, missionId);
  fs.mkdirSync(workspace);

  fs.writeFileSync(
    path.join(workspace, "index.html"),
    '<!doctype html><html><head><title>Preview</title></head><body><h1>Hello</h1><script src="app.js"></script></body></html>'
  );
  fs.writeFileSync(
    path.join(workspace, "app.js"),
    "console.log('preview');"
  );

  const validation = validateProjectWorkspace(workspace);

  const mission = {
    id: missionId,
    status,
    projectResult: {
      status: "project_created",
      workspaceId: missionId,
      files: [{ file: "index.html" }, { file: "app.js" }]
    },
    projectValidation: {
      status: validation.status,
      ok: validation.ok,
      files: validation.files,
      fileHashes: validation.fileHashes
    }
  };

  const app = createPreviewApp({
    getMission: id => id === missionId ? mission : null,
    validateProjectWorkspace,
    workspaceRoot: root
  });

  const server = createServer(app);

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;

  return {
    root,
    workspace,
    mission,
    server,
    base,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  };
}

test("serves an approved and validated project index", async () => {
  const preview = await makePreview();

  try {
    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/`
    );

    assert.equal(response.status, 200);
    assert.match(await response.text(), /Hello/);
    const csp = response.headers.get("content-security-policy");
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /sandbox allow-scripts/);
    assert.doesNotMatch(csp, /sandbox[^;]*allow-same-origin/);
    assert.match(csp, /frame-src 'none'/);
    assert.match(csp, /worker-src 'none'/);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    await preview.close();
  }
});

test("serves only files recorded in the saved project", async () => {
  const preview = await makePreview();

  try {
    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/app.js`
    );

    assert.equal(response.status, 200);
    assert.match(await response.text(), /preview/);
  } finally {
    await preview.close();
  }
});

test("does not serve projects without approval", async () => {
  const preview = await makePreview("planned");

  try {
    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("does not serve a project without successful saved validation", async () => {
  const preview = await makePreview();
  preview.mission.projectValidation.status = "failed";
  preview.mission.projectValidation.ok = false;

  try {
    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("does not serve files absent from the saved project list", async () => {
  const preview = await makePreview();

  try {
    fs.writeFileSync(
      path.join(preview.workspace, "secret.txt"),
      "not in saved file list"
    );

    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/secret.txt`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("does not serve symlinked project files", async () => {
  const preview = await makePreview();

  try {
    const outside = path.join(preview.root, "outside.txt");
    fs.writeFileSync(outside, "outside");
    fs.symlinkSync(outside, path.join(preview.workspace, "linked.txt"));

    preview.mission.projectResult.files.push({ file: "linked.txt" });
    preview.mission.projectValidation.files.push("linked.txt");

    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/linked.txt`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("rejects a project when saved validation hashes are changed", async () => {
  const preview = await makePreview();

  try {
    preview.mission.projectValidation.fileHashes["index.html"] =
      "0".repeat(64);

    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("rejects same-size file content changes using SHA-256", async () => {
  const preview = await makePreview();

  try {
    const file = path.join(preview.workspace, "index.html");
    const original = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, original.replace("Hello", "Hallo"));

    const response = await fetch(
      `${preview.base}/preview/${preview.mission.id}/`
    );

    assert.equal(response.status, 404);
  } finally {
    await preview.close();
  }
});

test("does not expose unknown routes or unsupported file types", async () => {
  const preview = await makePreview();

  try {
    const unknown = await fetch(`${preview.base}/unknown`);
    const unsupported = await fetch(
      `${preview.base}/preview/${preview.mission.id}/run.sh`
    );

    assert.equal(unknown.status, 404);
    assert.equal(unsupported.status, 404);
  } finally {
    await preview.close();
  }
});
