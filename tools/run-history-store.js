import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = new Set(["running", "completed", "failed", "interrupted"]);
const MODES = new Set(["demo", "live"]);

export function createRunHistoryStore(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("A run history file path is required.");
  }

  const target = path.resolve(filePath);

  function read() {
    let stat;

    try {
      stat = fs.lstatSync(target);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;

      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });

      try {
        const fd = fs.openSync(target, "wx", 0o600);
        try {
          fs.writeFileSync(fd, "[]\n", "utf8");
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
      } catch (createErr) {
        if (createErr.code !== "EEXIST") throw createErr;
      }

      stat = fs.lstatSync(target);
    }

    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error("Run history store must be a regular file.");
    }

    const records = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!Array.isArray(records)) {
      throw new Error("Invalid run history store format.");
    }

    return records;
  }

  function write(records) {
    const temp = target + ".tmp-" + process.pid + "-" +
      randomBytes(12).toString("hex");
    let fd;

    try {
      fd = fs.openSync(temp, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(records, null, 2) + "\n", "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temp, target);
    } catch (err) {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }
      try { fs.unlinkSync(temp); } catch {}
      throw err;
    }
  }

  function validate(record) {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        typeof record.id !== "string" || !UUID.test(record.id) ||
        !MODES.has(record.mode) || !STATUSES.has(record.status) ||
        typeof record.mission !== "string" ||
        !record.mission.trim() || record.mission.length > 5000 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(record.mission) ||
        !Array.isArray(record.events) || !Array.isArray(record.artifacts) ||
        !Number.isInteger(record.completedTasks) || record.completedTasks < 0 ||
        !Number.isInteger(record.totalTasks) || record.totalTasks < 1 ||
        record.completedTasks > record.totalTasks ||
        typeof record.createdAt !== "string" ||
        typeof record.updatedAt !== "string") {
      const err = new Error("Invalid run history record.");
      err.code = "INVALID_RUN_RECORD";
      throw err;
    }

    for (const artifact of record.artifacts) {
      if (typeof artifact !== "string" ||
          artifact.length > 180 ||
          !/^T\d{3}-[a-z0-9-]+\.json$|^FINAL-REPORT\.json$/i.test(artifact)) {
        const err = new Error("Invalid run history artifact.");
        err.code = "INVALID_RUN_RECORD";
        throw err;
      }
    }

    for (const event of record.events) {
      if (!event || typeof event !== "object" ||
          typeof event.time !== "string" ||
          typeof event.employee !== "string" ||
          typeof event.status !== "string") {
        const err = new Error("Invalid run history event.");
        err.code = "INVALID_RUN_RECORD";
        throw err;
      }
    }

    return structuredClone(record);
  }

  return {
    list() {
      return read().map(item => structuredClone(item)).reverse();
    },

    get(id) {
      if (typeof id !== "string" || !UUID.test(id)) return null;
      const item = read().find(record => record.id === id);
      return item ? structuredClone(item) : null;
    },

    create(record) {
      const safe = validate(record);
      const records = read();

      if (records.some(item => item.id === safe.id)) {
        const err = new Error("Run history record already exists.");
        err.code = "RUN_ALREADY_EXISTS";
        throw err;
      }

      records.push(safe);
      write(records);
      return structuredClone(safe);
    },

    update(id, record) {
      if (typeof id !== "string" || !UUID.test(id)) return null;

      const records = read();
      const index = records.findIndex(item => item.id === id);
      if (index < 0) return null;

      const safe = validate(record);
      if (safe.id !== id) {
        const err = new Error("Run history ID mismatch.");
        err.code = "RUN_ID_MISMATCH";
        throw err;
      }

      records[index] = safe;
      write(records);
      return structuredClone(safe);
    }
  };
}
