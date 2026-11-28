import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function snapshot(value) {
  return structuredClone(value);
}

function validateApproval(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (typeof value.id !== "string" || !/^approval-[A-Za-z0-9-]+$/.test(value.id)) return false;
  if (typeof value.employeeName !== "string" || !value.employeeName.trim()) return false;
  if (typeof value.action !== "string" || !value.action.trim()) return false;
  if (!value.details || typeof value.details !== "object" || Array.isArray(value.details)) return false;
  if (!["pending", "approved", "rejected"].includes(value.status)) return false;
  if (typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))) return false;
  if (Object.hasOwn(value, "decisionIntent") &&
      (value.status !== "pending" ||
       !["approved", "rejected"].includes(value.decisionIntent) ||
       typeof value.decisionAt !== "string" ||
       !Number.isFinite(Date.parse(value.decisionAt)))) return false;
  if (value.status === "approved" &&
      (typeof value.approvedAt !== "string" || !Number.isFinite(Date.parse(value.approvedAt)))) return false;
  if (value.status === "rejected" &&
      (typeof value.rejectedAt !== "string" || !Number.isFinite(Date.parse(value.rejectedAt)))) return false;
  return true;
}

export function createApprovalStore(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("A valid approval store path is required.");
  }

  const storePath = path.resolve(filePath);
  const directory = path.dirname(storePath);
  const claims = new Set();
  let approvals = [];

  fs.mkdirSync(directory, { recursive: true });

  function atomicWrite(nextApprovals) {
    const tempPath = path.join(
      directory,
      `.${path.basename(storePath)}.${process.pid}.${randomUUID()}.tmp`
    );
    let fd;

    try {
      fd = fs.openSync(tempPath, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(nextApprovals, null, 2), "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(tempPath, storePath);

      try {
        const dirFd = fs.openSync(directory, "r");
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch {}
    } catch (error) {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }
      try { fs.unlinkSync(tempPath); } catch {}
      throw error;
    }
  }

  function load() {
    let stat;
    try {
      stat = fs.lstatSync(storePath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      approvals = [];
      atomicWrite(approvals);
      return;
    }

    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error("Approval store must be a regular file, not a symlink.");
    }

    const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
    if (!Array.isArray(parsed) || !parsed.every(validateApproval)) {
      throw new Error("Approval store contains invalid data; refusing to load it.");
    }

    const ids = new Set();
    for (const item of parsed) {
      if (ids.has(item.id)) throw new Error("Approval store contains duplicate IDs.");
      ids.add(item.id);
    }
    approvals = parsed;
  }

  function persist(nextApprovals) {
    atomicWrite(nextApprovals);
    approvals = nextApprovals;
  }

  load();

  function requestApproval(employeeName, action, details = {}) {
    if (typeof employeeName !== "string" || !employeeName.trim()) {
      throw new TypeError("employeeName must be a non-empty string.");
    }
    if (typeof action !== "string" || !action.trim()) {
      throw new TypeError("action must be a non-empty string.");
    }
    if (!details || typeof details !== "object" || Array.isArray(details)) {
      throw new TypeError("details must be an object.");
    }

    const safeDetails = snapshot(details);
    const serialized = JSON.stringify(safeDetails);
    if (serialized.length > 100000) {
      throw new Error("Approval details exceed the allowed size.");
    }

    const approval = {
      id: `approval-${randomUUID()}`,
      employeeName: employeeName.trim(),
      action: action.trim(),
      details: safeDetails,
      status: "pending",
      createdAt: new Date().toISOString()
    };

    persist([...approvals, approval]);
    return snapshot(approval);
  }

  function getApproval(id) {
    const approval = approvals.find(item => item.id === id);
    return approval ? snapshot(approval) : null;
  }

  function listApprovals() {
    return snapshot(approvals);
  }

  function claimApproval(id) {
    const approval = approvals.find(item => item.id === id);

    if (!approval) {
      throw makeError("Approval request not found.", "APPROVAL_NOT_FOUND");
    }
    if (approval.status !== "pending" ||
        approval.decisionIntent ||
        claims.has(id)) {
      throw makeError("Approval is no longer available.", "APPROVAL_NOT_PENDING");
    }

    claims.add(id);
    return snapshot(approval);
  }

  function releaseApprovalClaim(id) {
    return claims.delete(id);
  }

  function beginApprovalDecision(id, status) {
    const approval = approvals.find(item => item.id === id);

    if (!approval) {
      throw makeError("Approval request not found.", "APPROVAL_NOT_FOUND");
    }
    if (approval.status !== "pending" || approval.decisionIntent) {
      throw makeError("Approval is no longer pending.", "APPROVAL_NOT_PENDING");
    }
    if (!claims.has(id)) {
      throw makeError(
        "An active claim is required to begin this decision.",
        "APPROVAL_NOT_CLAIMED"
      );
    }
    if (!["approved", "rejected"].includes(status)) {
      throw new TypeError("Invalid approval decision.");
    }

    const updated = {
      ...approval,
      decisionIntent: status,
      decisionAt: new Date().toISOString()
    };

    persist(approvals.map(item => item.id === id ? updated : item));
    return snapshot(updated);
  }

  function completeApprovalDecision(id, status) {
    const approval = approvals.find(item => item.id === id);

    if (!approval) {
      throw makeError("Approval request not found.", "APPROVAL_NOT_FOUND");
    }
    if (approval.status !== "pending" || approval.decisionIntent !== status) {
      throw makeError(
        "Approval decision intent does not match.",
        "APPROVAL_DECISION_MISMATCH"
      );
    }

    const timestamp = approval.decisionAt;
    const updated = { ...approval, status };
    delete updated.decisionIntent;

    if (status === "approved") updated.approvedAt = timestamp;
    else if (status === "rejected") updated.rejectedAt = timestamp;
    else throw new TypeError("Invalid approval decision.");

    persist(approvals.map(item => item.id === id ? updated : item));
    return snapshot(updated);
  }

  function decide(id, status) {
    const approval = approvals.find(item => item.id === id);

    if (!approval) {
      throw makeError("Approval request not found.", "APPROVAL_NOT_FOUND");
    }
    if (approval.decisionIntent) {
      throw makeError(
        "Approval decision recovery is required.",
        "APPROVAL_DECISION_IN_PROGRESS"
      );
    }
    if (approval.status !== "pending") {
      throw makeError("Approval is no longer pending.", "APPROVAL_NOT_PENDING");
    }
    if (!claims.has(id)) {
      throw makeError(
        "An active claim is required to decide this approval.",
        "APPROVAL_NOT_CLAIMED"
      );
    }

    const timestamp = new Date().toISOString();
    const updated = {
      ...approval,
      status,
      ...(status === "approved" ? { approvedAt: timestamp } : { rejectedAt: timestamp })
    };

    persist(approvals.map(item => item.id === id ? updated : item));
    return snapshot(updated);
  }

  return {
    requestApproval,
    getApproval,
    listApprovals,
    claimApproval,
    releaseApprovalClaim,
    beginApprovalDecision,
    completeApprovalDecision,
    approveAction: id => decide(id, "approved"),
    rejectAction: id => decide(id, "rejected")
  };
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultStorePath = process.env.APPROVAL_STORE_PATH ||
  path.join(projectRoot, "data", "approvals.json");

const defaultStore = createApprovalStore(defaultStorePath);

export const requestApproval = (...args) => defaultStore.requestApproval(...args);
export const getApproval = (...args) => defaultStore.getApproval(...args);
export const listApprovals = (...args) => defaultStore.listApprovals(...args);
export const claimApproval = (...args) => defaultStore.claimApproval(...args);
export const releaseApprovalClaim = (...args) => defaultStore.releaseApprovalClaim(...args);
export const beginApprovalDecision = (...args) => defaultStore.beginApprovalDecision(...args);
export const completeApprovalDecision = (...args) => defaultStore.completeApprovalDecision(...args);
export const approveAction = (...args) => defaultStore.approveAction(...args);
export const rejectAction = (...args) => defaultStore.rejectAction(...args);
