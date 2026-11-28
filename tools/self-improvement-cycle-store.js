import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";

export function createSelfImprovementCycleStore(filePath) {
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
      throw new Error("Cycle store must be a regular file.");
    }

    const records = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!Array.isArray(records)) throw new Error("Invalid cycle store format.");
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

  return {
    list() {
      return read().map(item => structuredClone(item)).reverse();
    },
    get(id) {
      const item = read().find(record => record.id === id);
      return item ? structuredClone(item) : null;
    },
    create(goal, audit, plan) {
      const now = new Date().toISOString();
      const item = {
        id: randomUUID(),
        goal,
        status: "planned",
        createdAt: now,
        updatedAt: now,
        audit,
        plan,
        test: null,
        approvalRequired: true,
        executionStarted: false
      };
      const records = read();
      records.push(item);
      write(records);
      return structuredClone(item);
    },
    attachTest(id, test) {
      const records = read();
      const index = records.findIndex(record => record.id === id);
      if (index < 0) return null;
      records[index].test = test;
      records[index].status = test.exitCode === 0 ? "tested" : "test-failed";
      records[index].updatedAt = new Date().toISOString();
      write(records);
      return structuredClone(records[index]);
    }
  };
}
