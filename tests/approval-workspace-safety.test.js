import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createApprovalStore } from "../tools/approval.js";

const approvalTestDir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-approval-store-tests-"));
const approvalTestStore = createApprovalStore(path.join(approvalTestDir, "approvals.json"));
const {
  requestApproval,
  getApproval,
  approveAction,
  rejectAction,
  claimApproval,
  releaseApprovalClaim
} = approvalTestStore;

test.after(() => {
  fs.rmSync(approvalTestDir, { recursive: true, force: true });
});

import { writeWorkspaceFile } from "../tools/workspace-tool.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

test("approval lifecycle records pending, approved and rejected states", () => {
  const pending = requestApproval("CEO Assistant", "test.review", {});
  assert.equal(pending.status, "pending");
  assert.equal(getApproval(pending.id).status, "pending");

  claimApproval(pending.id);
  let approved;
  try {
    approved = approveAction(pending.id);
  } finally {
    releaseApprovalClaim(pending.id);
  }
  assert.equal(approved.status, "approved");
  assert.ok(approved.approvedAt);

  const rejectedRequest = requestApproval("CEO Assistant", "test.review", {});
  claimApproval(rejectedRequest.id);
  let rejected;
  try {
    rejected = rejectAction(rejectedRequest.id);
  } finally {
    releaseApprovalClaim(rejectedRequest.id);
  }
  assert.equal(rejected.status, "rejected");
  assert.ok(rejected.rejectedAt);
});

test("workspace writer rejects employees without permission", () => {
  const result = fs.mkdtempSync(path.join(os.tmpdir(), "sb-permission-"));
  const workspace = path.join(projectRoot, "workspace");
  try {
    assert.throws(
      () => writeWorkspaceFile("Unknown Employee", workspace, "test.txt", "no"),
      /Permission denied/
    );
  } finally {
    fs.rmSync(result, { recursive: true, force: true });
  }
});

test("workspace writer rejects paths outside project workspace", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sb-outside-"));
  try {
    assert.throws(
      () => writeWorkspaceFile("CEO Assistant", outside, "test.txt", "no"),
      /outside the allowed workspace directory/
    );
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("workspace writer rejects traversal filenames", () => {
  const workspace = path.join(projectRoot, "workspace");
  assert.throws(
    () => writeWorkspaceFile("CEO Assistant", workspace, "../escape.txt", "no"),
    /Invalid workspace filename/
  );
});

test("workspace writer blocks overwriting an existing file", () => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-test-")
  );
  const file = path.join(workspace, "existing.txt");
  fs.writeFileSync(file, "original content", "utf8");

  try {
    assert.throws(
      () => writeWorkspaceFile("CEO Assistant", workspace, "existing.txt", "changed"),
      /File already exists; overwrite is blocked/
    );
    assert.equal(fs.readFileSync(file, "utf8"), "original content");
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("workspace writer creates a new file for an authorized employee", () => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-test-")
  );
  try {
    const result = writeWorkspaceFile(
      "CEO Assistant",
      workspace,
      "new-file.txt",
      "safe test content"
    );
    assert.equal(result.ok, true);
    assert.equal(
      fs.readFileSync(path.join(workspace, "new-file.txt"), "utf8"),
      "safe test content"
    );
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("workspace writer uses the project root when cwd changes", () => {
  const originalCwd = process.cwd();
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-cwd-root-")
  );

  try {
    process.chdir(os.tmpdir());

    const result = writeWorkspaceFile(
      "CEO Assistant",
      workspace,
      "cwd-root-check.txt",
      "cwd-independent content"
    );

    assert.equal(result.ok, true);
    assert.equal(
      fs.readFileSync(path.join(workspace, "cwd-root-check.txt"), "utf8"),
      "cwd-independent content"
    );
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test("workspace writer rejects a symlink directory pointing outside workspace", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sb-link-outside-"));
  const link = path.join(projectRoot, "workspace", `safety-link-${process.pid}`);
  try {
    fs.symlinkSync(outside, link, "dir");
    assert.throws(
      () => writeWorkspaceFile("CEO Assistant", link, "blocked.txt", "no"),
      /outside the allowed workspace directory|symbolic link/
    );
    assert.equal(fs.existsSync(path.join(outside, "blocked.txt")), false);
  } finally {
    fs.rmSync(link, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("workspace writer rejects a symlink filename without changing its target", () => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-test-")
  );
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sb-link-file-"));
  const target = path.join(outside, "target.txt");
  try {
    fs.writeFileSync(target, "original", "utf8");
    fs.symlinkSync(target, path.join(workspace, "linked.txt"));

    assert.throws(
      () => writeWorkspaceFile("CEO Assistant", workspace, "linked.txt", "changed"),
      /File already exists|symbolic link/
    );
    assert.equal(fs.readFileSync(target, "utf8"), "original");
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("workspace writer rejects a nested symlink in the requested directory path", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sb-nested-outside-"));
  const link = path.join(projectRoot, "workspace", `safety-nested-${process.pid}`);
  try {
    fs.symlinkSync(outside, link, "dir");
    assert.throws(
      () => writeWorkspaceFile("CEO Assistant", path.join(link, "child"), "x.txt", "no"),
      /outside the allowed workspace directory|Workspace directory does not exist|symbolic link/
    );
    assert.equal(fs.existsSync(path.join(outside, "child", "x.txt")), false);
  } finally {
    fs.rmSync(link, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("approval decisions require an active claim", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});

  assert.throws(
    () => approveAction(approval.id),
    (error) => error.code === "APPROVAL_NOT_CLAIMED"
  );
  assert.throws(
    () => rejectAction(approval.id),
    (error) => error.code === "APPROVAL_NOT_CLAIMED"
  );

  assert.equal(getApproval(approval.id).status, "pending");
});

test("approval decisions cannot be changed after approval", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});
  claimApproval(approval.id);
  try {
    approveAction(approval.id);
  } finally {
    releaseApprovalClaim(approval.id);
  }

  assert.throws(
    () => rejectAction(approval.id),
    (error) => error.code === "APPROVAL_NOT_PENDING"
  );
  assert.equal(getApproval(approval.id).status, "approved");
});

test("approval decisions cannot be changed after rejection", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});
  claimApproval(approval.id);
  try {
    rejectAction(approval.id);
  } finally {
    releaseApprovalClaim(approval.id);
  }

  assert.throws(
    () => approveAction(approval.id),
    (error) => error.code === "APPROVAL_NOT_PENDING"
  );
  assert.equal(getApproval(approval.id).status, "rejected");
});

test("unknown approval IDs cannot be approved or rejected", () => {
  assert.throws(
    () => approveAction("missing-approval-id"),
    /Approval request not found/
  );
  assert.throws(
    () => rejectAction("missing-approval-id"),
    /Approval request not found/
  );
});


test("approval claim prevents duplicate reservations", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});

  assert.equal(claimApproval(approval.id).id, approval.id);

  assert.throws(
    () => claimApproval(approval.id),
    (error) => error.code === "APPROVAL_NOT_PENDING"
  );

  assert.equal(getApproval(approval.id).status, "pending");
  releaseApprovalClaim(approval.id);
});

test("released approval claim can be reserved again", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});

  claimApproval(approval.id);
  assert.equal(releaseApprovalClaim(approval.id), true);
  assert.equal(claimApproval(approval.id).id, approval.id);

  releaseApprovalClaim(approval.id);
});

test("claiming an unknown approval fails safely", () => {
  assert.throws(
    () => claimApproval("missing-approval-id"),
    (error) => error.code === "APPROVAL_NOT_FOUND"
  );
});

test("approval details are isolated from the caller's original object", () => {
  const details = { fileName: "safe.txt", content: "original" };
  const approval = requestApproval("CEO Assistant", "workspace.write", details);

  details.content = "changed outside";
  details.fileName = "../outside.txt";

  assert.equal(approval.details.content, "original");
  assert.equal(approval.details.fileName, "safe.txt");
});

test("approval details returned by getApproval are isolated snapshots", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {
    nested: { value: "original" }
  });

  const snapshot = getApproval(approval.id);
  snapshot.status = "approved";
  snapshot.details.nested.value = "tampered";

  const stored = getApproval(approval.id);
  assert.equal(stored.status, "pending");
  assert.equal(stored.details.nested.value, "original");
});

test("approval details returned by claimApproval are isolated snapshots", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {
    nested: { value: "original" }
  });

  try {
    const claimed = claimApproval(approval.id);
    claimed.status = "approved";
    claimed.details.nested.value = "tampered";

    const stored = getApproval(approval.id);
    assert.equal(stored.status, "pending");
    assert.equal(stored.details.nested.value, "original");
  } finally {
    releaseApprovalClaim(approval.id);
  }
});

test("approval status cannot be changed through the returned creation object", () => {
  const approval = requestApproval("CEO Assistant", "test.review", {});

  approval.status = "approved";

  assert.equal(getApproval(approval.id).status, "pending");
});

test("workspace writer removes a partial file after a write failure", (t) => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-write-failure-")
  );
  const fileName = "partial-write.txt";
  const filePath = path.join(workspace, fileName);
  const originalWriteFileSync = fs.writeFileSync;

  t.after(() => {
    fs.writeFileSync = originalWriteFileSync;
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  fs.writeFileSync = function (target, ...args) {
    if (target === undefined || target === null) {
      return originalWriteFileSync.call(this, target, ...args);
    }

    if (typeof target === "number") {
      originalWriteFileSync.call(this, target, "partial content", "utf8");
      throw new Error("SIMULATED_WRITE_FAILURE");
    }

    return originalWriteFileSync.call(this, target, ...args);
  };

  assert.throws(
    () => writeWorkspaceFile("CEO Assistant", workspace, fileName, "complete content"),
    /SIMULATED_WRITE_FAILURE/
  );

  assert.equal(
    fs.existsSync(filePath),
    false,
    "failed write should not leave a partial file behind"
  );
});

test("workspace writer preserves the original write error if closing also fails", (t) => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-close-failure-")
  );
  const fileName = "close-failure.txt";
  const filePath = path.join(workspace, fileName);
  const originalWriteFileSync = fs.writeFileSync;
  const originalCloseSync = fs.closeSync;

  t.after(() => {
    fs.writeFileSync = originalWriteFileSync;
    fs.closeSync = originalCloseSync;
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  fs.writeFileSync = function (target, ...args) {
    if (typeof target === "number") {
      originalWriteFileSync.call(this, target, "partial content", "utf8");
      throw new Error("SIMULATED_WRITE_FAILURE");
    }

    return originalWriteFileSync.call(this, target, ...args);
  };

  fs.closeSync = function (fd) {
    originalCloseSync.call(this, fd);
    throw new Error("SIMULATED_CLOSE_FAILURE");
  };

  assert.throws(
    () => writeWorkspaceFile("CEO Assistant", workspace, fileName, "complete content"),
    /SIMULATED_WRITE_FAILURE/
  );

  assert.equal(
    fs.existsSync(filePath),
    false,
    "failed write should not leave a partial file behind"
  );
});

test("workspace writer removes a newly written file when close reports an error", (t) => {
  const workspace = fs.mkdtempSync(
    path.join(projectRoot, "workspace", "safety-success-close-failure-")
  );
  const fileName = "written-before-close-error.txt";
  const filePath = path.join(workspace, fileName);
  const originalCloseSync = fs.closeSync;

  t.after(() => {
    fs.closeSync = originalCloseSync;
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  fs.closeSync = function (fd) {
    originalCloseSync.call(this, fd);
    throw new Error("SIMULATED_CLOSE_FAILURE_AFTER_WRITE");
  };

  assert.throws(
    () => writeWorkspaceFile(
      "CEO Assistant",
      workspace,
      fileName,
      "complete content"
    ),
    /SIMULATED_CLOSE_FAILURE_AFTER_WRITE/
  );

  assert.equal(
    fs.existsSync(filePath),
    false,
    "failed operation should not leave a newly written file behind"
  );
});

test("approval records survive store recreation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-approval-restart-"));
  const file = path.join(dir, "approvals.json");

  try {
    const firstStore = createApprovalStore(file);

    const pending = firstStore.requestApproval("CEO Assistant", "restart.pending", {});
    const approved = firstStore.requestApproval("CEO Assistant", "restart.approved", {});
    const rejected = firstStore.requestApproval("CEO Assistant", "restart.rejected", {});

    firstStore.claimApproval(approved.id);
    firstStore.approveAction(approved.id);
    firstStore.releaseApprovalClaim(approved.id);

    firstStore.claimApproval(rejected.id);
    firstStore.rejectAction(rejected.id);
    firstStore.releaseApprovalClaim(rejected.id);

    const restartedStore = createApprovalStore(file);

    assert.equal(restartedStore.getApproval(pending.id).status, "pending");
    assert.equal(restartedStore.getApproval(approved.id).status, "approved");
    assert.equal(restartedStore.getApproval(rejected.id).status, "rejected");

    assert.equal(restartedStore.claimApproval(pending.id).status, "pending");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
