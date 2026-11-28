import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isAllowedOfficialSource } from "./official-source-policy.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "data", "capability-candidates.json");

export function getCandidates() {
  const items = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(items)) {
    throw new Error("Candidate store must be a JSON array.");
  }
  return items;
}



function writeCandidatesAtomically(items) {
  const contents = JSON.stringify(items, null, 2) + "\n";
  let temp;
  let fd;

  for (let attempt = 0; attempt < 5; attempt++) {
    temp = file + ".tmp-" + process.pid + "-" +
      randomBytes(12).toString("hex");

    try {
      fd = fs.openSync(temp, "wx", 0o600);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      temp = undefined;
    }
  }

  if (fd === undefined || temp === undefined) {
    throw new Error("Could not allocate a unique candidate temporary file.");
  }

  try {
    fs.writeFileSync(fd, contents, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    fs.renameSync(temp, file);
    temp = undefined;
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
    if (temp !== undefined) {
      try { fs.unlinkSync(temp); } catch {}
    }
    throw error;
  }
}

export function recordCandidateSourceCheck(id, result = {}) {
  const items = getCandidates();
  const index = items.findIndex(item => item.id === id);

  if (index < 0) {
    const error = new Error("Candidate not found.");
    error.code = "CANDIDATE_NOT_FOUND";
    throw error;
  }

  const reachable = result.reachable === true;

  const updatedCandidate = {
    ...items[index],
    sourceChecked: reachable,
    sourceCheckStatus: reachable ? "reachable" : "failed",
    sourceCheckHttpStatus: Number.isInteger(result.httpStatus)
      ? result.httpStatus
      : null,
    sourceCheckContentType: String(result.contentType || "").slice(0, 100),
    sourceCheckNote: String(result.note || "").slice(0, 300),
    lastSourceCheckAt: new Date().toISOString()
  };

  const updatedItems = [...items];
  updatedItems[index] = updatedCandidate;

  writeCandidatesAtomically(updatedItems);

  return updatedCandidate;
}

export function reviewCandidate(id, decision, reason) {
  if (decision !== "approved" && decision !== "rejected") {
    const error = new Error("Decision must be approved or rejected.");
    error.code = "INVALID_DECISION";
    throw error;
  }

  const reviewReason = String(reason || "").trim();
  if (!reviewReason || reviewReason.length > 500) {
    throw new Error("Review reason is required (maximum 500 characters).");
  }

  const items = getCandidates();
  const index = items.findIndex(item => item.id === id);

  if (index < 0) {
    const error = new Error("Candidate not found.");
    error.code = "CANDIDATE_NOT_FOUND";
    throw error;
  }

  if (items[index].status !== "pending-review") {
    const error = new Error("Candidate has already been reviewed.");
    error.code = "CANDIDATE_ALREADY_REVIEWED";
    throw error;
  }

  const updatedCandidate = {
    ...items[index],
    status: decision,
    reviewReason,
    reviewedAt: new Date().toISOString(),
    installed: false
  };

  const updatedItems = [...items];
  updatedItems[index] = updatedCandidate;

  writeCandidatesAtomically(updatedItems);

  return updatedCandidate;
}

export function addCandidate(input = {}) {
  const name = String(input.name || "").trim();
  const category = String(input.category || "").trim();
  const sourceUrl = String(input.sourceUrl || "").trim();
  const reason = String(input.reason || "").trim();

  if (!name || name.length > 100) {
    throw new Error("Name is required (maximum 100 characters).");
  }
  if (!category || category.length > 60) {
    throw new Error("Category is required (maximum 60 characters).");
  }
  if (!reason || reason.length > 500) {
    throw new Error("Reason is required (maximum 500 characters).");
  }

  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    throw new Error("A valid HTTPS source URL is required.");
  }

  if (!isAllowedOfficialSource(url.href)) {
    throw new Error("Source URL must use HTTPS on an allowlisted official domain, without credentials or a custom port.");
  }

  const items = getCandidates();
  if (items.some(item => item.sourceUrl === url.href && item.name === name)) {
    const error = new Error("This candidate already exists.");
    error.code = "DUPLICATE_CANDIDATE";
    throw error;
  }

  const candidate = {
    id: `candidate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    category,
    sourceUrl: url.href,
    reason,
    status: "pending-review",
    requiresApproval: true,
    sourceChecked: false,
    installed: false,
    createdAt: new Date().toISOString()
  };

  writeCandidatesAtomically([...items, candidate]);

  return candidate;
}
