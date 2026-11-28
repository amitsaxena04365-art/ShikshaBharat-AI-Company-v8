import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const transitions = {
  planned: ["testing", "awaiting-approval", "rejected"],
  testing: ["awaiting-approval", "failed"],
  "awaiting-approval": ["approved", "rejected"],
  approved: ["completed", "failed"],
  rejected: [],
  completed: [],
  failed: []
};

export function createMissionStore(filePath) {
  const target = path.resolve(filePath);

  function readRecords() {
    let stat;

    try {
      stat = fs.lstatSync(target);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;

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
      throw new Error("Mission store must be a regular file.");
    }

    const records = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!Array.isArray(records)) {
      throw new Error("Mission store has an invalid format.");
    }

    if (records.some(record =>
      !record ||
      typeof record !== "object" ||
      Array.isArray(record)
    )) {
      throw new Error("Mission store contains an invalid mission record.");
    }

    return records;
  }

  function writeRecords(records) {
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

  function listMissions() {
    return readRecords().map(item => structuredClone(item));
  }

  function getMission(id) {
    const item = readRecords().find(record => record.id === id);
    return item ? structuredClone(item) : null;
  }

  function createMission(mission) {
    if (typeof mission !== "string" || !mission.trim()) {
      const err = new Error("Mission is required.");
      err.code = "INVALID_MISSION";
      throw err;
    }

    const clean = mission.trim();

    if (clean.length > 5000 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(clean)) {
      const err = new Error("Mission must be at most 5000 characters and contain no control characters.");
      err.code = "INVALID_MISSION";
      throw err;
    }

    const records = readRecords();
    const item = {
      id: randomUUID(),
      mission: clean,
      status: "planned",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      approvalRequired: true,
      executionStarted: false
    };

    records.push(item);
    writeRecords(records);
    return structuredClone(item);
  }


  function attachMissionPlan(id, plan) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    if (typeof id !== "string" || !id.trim()) {
      fail("Invalid mission ID.", "MISSION_NOT_FOUND");
    }

    if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
      fail("Invalid mission plan.", "INVALID_PLAN");
    }

    if (plan.missionId !== id ||
        typeof plan.summary !== "string" ||
        !plan.summary.trim() ||
        plan.summary.length > 3000 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(plan.summary)) {
      fail("Invalid mission plan.", "INVALID_PLAN");
    }

    if (!Array.isArray(plan.tasks) ||
        plan.tasks.length < 1 ||
        plan.tasks.length > 8) {
      fail("Invalid mission plan tasks.", "INVALID_PLAN");
    }

    const safeTasks = Array.from(plan.tasks, (task, index) => {
      if (!task || typeof task !== "object" || Array.isArray(task)) {
        fail(`Invalid plan task ${index + 1}.`, "INVALID_PLAN");
      }

      const textFields = [
        ["taskId", 100],
        ["title", 200],
        ["assignedRole", 100],
        ["description", 3000]
      ];

      const safe = {};

      for (const [field, max] of textFields) {
        const value = task[field];

        if (typeof value !== "string" ||
            !value.trim() ||
            value.length > max ||
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
          fail(`Invalid plan task ${index + 1}: ${field}.`, "INVALID_PLAN");
        }

        safe[field] = value.trim();
      }

      if (task.missionId !== id ||
          !Array.isArray(task.acceptanceCriteria) ||
          task.acceptanceCriteria.length < 1 ||
          task.acceptanceCriteria.length > 10) {
        fail(`Invalid plan task ${index + 1}.`, "INVALID_PLAN");
      }

      safe.acceptanceCriteria = Array.from(
        task.acceptanceCriteria,
        (item, criterionIndex) => {
          if (typeof item !== "string" ||
              !item.trim() ||
              item.length > 500 ||
              /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(item)) {
            fail(
              `Invalid acceptance criterion ${criterionIndex + 1}.`,
              "INVALID_PLAN"
            );
          }
          return item.trim();
        }
      );

      return {
        ...safe,
        missionId: id,
        status: "planned",
        requiresApproval: true,
        executionStarted: false
      };
    });

    const uniqueTaskIds = new Set(safeTasks.map(task => task.taskId));
    if (uniqueTaskIds.size !== safeTasks.length) {
      fail("Duplicate mission task IDs.", "INVALID_PLAN");
    }

    const safePlan = {
      missionId: id,
      summary: plan.summary.trim(),
      status: "planned",
      approvalRequired: true,
      executionStarted: false,
      tasks: safeTasks
    };

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      fail("Mission not found.", "MISSION_NOT_FOUND");
    }

    const current = records[index];

    if (current.status !== "planned") {
      fail("Mission is not eligible for plan attachment.", "INVALID_TRANSITION");
    }

    if (current.plan) {
      fail("Mission already has a plan.", "PLAN_ALREADY_ATTACHED");
    }

    const updated = {
      ...current,
      plan: safePlan,
      updatedAt: new Date().toISOString()
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function attachMissionAssignments(id, assignments) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    if (typeof id !== "string" || !id.trim()) {
      fail("Invalid mission ID.", "MISSION_NOT_FOUND");
    }

    if (!Array.isArray(assignments) || assignments.length < 1 ||
        assignments.length > 8) {
      fail("Invalid mission assignments.", "INVALID_ASSIGNMENTS");
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      fail("Mission not found.", "MISSION_NOT_FOUND");
    }

    const current = records[index];

    if (current.status !== "planned" || !current.plan ||
        !Array.isArray(current.plan.tasks)) {
      fail("Mission must be planned and have a plan.", "INVALID_TRANSITION");
    }

    if (current.assignments) {
      fail("Mission already has assignments.", "ASSIGNMENTS_ALREADY_ATTACHED");
    }

    const planTasks = current.plan.tasks;
    if (assignments.length !== planTasks.length) {
      fail("Assignments must cover every plan task.", "INVALID_ASSIGNMENTS");
    }

    const taskById = new Map(planTasks.map(task => [task.taskId, task]));
    const seenTasks = new Set();
    const seenEmployees = new Set();

    const safeAssignments = assignments.map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        fail(`Invalid assignment ${index + 1}.`, "INVALID_ASSIGNMENTS");
      }

      const { taskId, assignedRole, status } = item;

      if (typeof taskId !== "string" || !taskById.has(taskId) ||
          seenTasks.has(taskId)) {
        fail(`Invalid or duplicate task in assignment ${index + 1}.`,
          "INVALID_ASSIGNMENTS");
      }
      seenTasks.add(taskId);

      const planTask = taskById.get(taskId);
      if (assignedRole !== planTask.assignedRole) {
        fail(`Assignment role does not match task ${taskId}.`,
          "INVALID_ASSIGNMENTS");
      }

      if (status === "unassigned") {
        if (item.employeeId !== null || item.employeeName !== null) {
          fail("Unassigned tasks must have null employee fields.",
            "INVALID_ASSIGNMENTS");
        }

        return {
          taskId,
          assignedRole,
          employeeId: null,
          employeeName: null,
          department: null,
          specialty: null,
          status: "unassigned",
          requiresApproval: true,
          executionStarted: false
        };
      }

      if (status !== "proposed") {
        fail(`Invalid assignment status for ${taskId}.`,
          "INVALID_ASSIGNMENTS");
      }

      const employeeId = item.employeeId;
      const validEmployeeId =
        (typeof employeeId === "string" && employeeId.trim().length > 0 &&
          employeeId.length <= 100) ||
        (typeof employeeId === "number" &&
          Number.isSafeInteger(employeeId) && employeeId > 0);

      if (!validEmployeeId ||
          typeof item.employeeName !== "string" ||
          !item.employeeName.trim() || item.employeeName.length > 150 ||
          /[\u0000-\u001F\u007F]/.test(item.employeeName)) {
        fail(`Invalid employee details for ${taskId}.`,
          "INVALID_ASSIGNMENTS");
      }

      const employeeKey = `${typeof employeeId}:${employeeId}`;
      if (seenEmployees.has(employeeKey)) {
        fail("An employee cannot be assigned more than once.",
          "INVALID_ASSIGNMENTS");
      }
      seenEmployees.add(employeeKey);

      function optionalText(value, field) {
        if (value === undefined || value === null) return null;
        if (typeof value !== "string" || value.length > 150 ||
            /[\u0000-\u001F\u007F]/.test(value)) {
          fail(`Invalid ${field} for ${taskId}.`, "INVALID_ASSIGNMENTS");
        }
        return value.trim() || null;
      }

      return {
        taskId,
        assignedRole,
        employeeId,
        employeeName: item.employeeName.trim(),
        department: optionalText(item.department, "department"),
        specialty: optionalText(item.specialty, "specialty"),
        status: "proposed",
        requiresApproval: true,
        executionStarted: false
      };
    });

    if (seenTasks.size !== planTasks.length) {
      fail("Assignments must cover every plan task.", "INVALID_ASSIGNMENTS");
    }

    const updated = {
      ...current,
      assignments: safeAssignments,
      updatedAt: new Date().toISOString()
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function attachApproval(id, approvalId) {
    if (typeof approvalId !== "string" ||
        !/^approval-[A-Za-z0-9-]+$/.test(approvalId)) {
      const err = new Error("Invalid approval ID.");
      err.code = "INVALID_APPROVAL_ID";
      throw err;
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      const err = new Error("Mission not found.");
      err.code = "MISSION_NOT_FOUND";
      throw err;
    }

    const current = records[index];

    if (current.status !== "planned" && current.status !== "testing") {
      const err = new Error("Mission is not eligible for approval review.");
      err.code = "INVALID_TRANSITION";
      throw err;
    }

    if (current.approvalId) {
      const err = new Error("Mission already has an approval request.");
      err.code = "APPROVAL_ALREADY_ATTACHED";
      throw err;
    }

    const updated = {
      ...current,
      approvalId,
      updatedAt: new Date().toISOString()
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function attachApprovalAndRequestReview(id, approvalId) {
    if (typeof approvalId !== "string" ||
        !/^approval-[A-Za-z0-9-]+$/.test(approvalId)) {
      const err = new Error("Invalid approval ID.");
      err.code = "INVALID_APPROVAL_ID";
      throw err;
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      const err = new Error("Mission not found.");
      err.code = "MISSION_NOT_FOUND";
      throw err;
    }

    const current = records[index];

    if (current.status !== "planned" && current.status !== "testing") {
      const err = new Error("Mission is not eligible for approval review.");
      err.code = "INVALID_TRANSITION";
      throw err;
    }

    if (current.approvalId) {
      const err = new Error("Mission already has an approval request.");
      err.code = "APPROVAL_ALREADY_ATTACHED";
      throw err;
    }

    const updated = {
      ...current,
      approvalId,
      status: "awaiting-approval",
      updatedAt: new Date().toISOString(),
      lastNote: "Submitted for human review."
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }


  function beginProjectExecution(id) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (typeof id !== "string" || !uuidV4.test(id)) {
      fail("Invalid mission ID.", "MISSION_NOT_FOUND");
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      fail("Mission not found.", "MISSION_NOT_FOUND");
    }

    const current = records[index];

    if (current.status !== "approved") {
      fail("Mission must be approved first.", "INVALID_TRANSITION");
    }

    if (current.projectResult) {
      fail("Project result already exists.", "PROJECT_RESULT_ALREADY_ATTACHED");
    }

    if (current.projectExecution) {
      fail("Project execution already started or completed.",
        "PROJECT_EXECUTION_ALREADY_STARTED");
    }

    const now = new Date().toISOString();
    const updated = {
      ...current,
      projectExecution: {
        status: "started",
        startedAt: now
      },
      updatedAt: now
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function releaseProjectExecution(id) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      fail("Mission not found.", "MISSION_NOT_FOUND");
    }

    const current = records[index];

    if (current.status !== "approved" ||
        current.projectResult ||
        current.projectExecution?.status !== "started") {
      fail("Project execution marker cannot be released.",
        "PROJECT_EXECUTION_NOT_RELEASABLE");
    }

    const updated = { ...current, updatedAt: new Date().toISOString() };
    delete updated.projectExecution;

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function attachProjectResult(id, result) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (typeof id !== "string" || !uuidV4.test(id)) {
      fail("Invalid mission ID.", "MISSION_NOT_FOUND");
    }

    if (!result || typeof result !== "object" || Array.isArray(result) ||
        result.missionId !== id ||
        result.status !== "project_created" ||
        result.executionStarted !== true ||
        result.codeExecuted !== false ||
        result.tested !== false ||
        result.deployed !== false ||
        result.workspace !== path.join(root, "workspace", id) ||
        !Array.isArray(result.files) ||
        result.files.length < 1 || result.files.length > 12) {
      fail("Invalid project result.", "INVALID_PROJECT_RESULT");
    }

    const seen = new Set();
    const safeFiles = result.files.map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item) ||
          typeof item.file !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(item.file) ||
          ![".html", ".css", ".js", ".json", ".md", ".txt", ".svg"]
            .includes(path.extname(item.file).toLowerCase()) ||
          path.basename(item.file) !== item.file ||
          item.path !== path.join(root, "workspace", id, item.file) ||
          seen.has(item.file)) {
        fail("Invalid project result file " + (index + 1) + ".",
          "INVALID_PROJECT_RESULT");
      }

      seen.add(item.file);
      return { file: item.file };
    });

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      fail("Mission not found.", "MISSION_NOT_FOUND");
    }

    const current = records[index];

    if (current.status !== "approved") {
      fail("Mission must be approved first.", "INVALID_TRANSITION");
    }

    if (current.projectResult) {
      fail("Project result already exists.",
        "PROJECT_RESULT_ALREADY_ATTACHED");
    }

    const now = new Date().toISOString();
    const updated = {
      ...current,
      projectResult: {
        status: "project_created",
        workspaceId: id,
        files: safeFiles,
        executionStarted: true,
        codeExecuted: false,
        tested: false,
        deployed: false,
        createdAt: now
      },
      ...(current.projectExecution?.status === "started"
        ? {
            projectExecution: {
              status: "completed",
              startedAt: current.projectExecution.startedAt,
              completedAt: now
            }
          }
        : {}),
      updatedAt: now
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }


  function attachProjectValidation(id, result) {
    function fail(message, code) {
      const err = new Error(message);
      err.code = code;
      throw err;
    }

    const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (typeof id !== "string" || !uuidV4.test(id)) {
      fail("Invalid mission ID.", "MISSION_NOT_FOUND");
    }

    if (!result || typeof result !== "object" || Array.isArray(result) ||
        typeof result.ok !== "boolean" ||
        !["passed", "failed"].includes(result.status) ||
        result.ok !== (result.status === "passed") ||
        !Number.isInteger(result.filesChecked) ||
        result.filesChecked < 1 || result.filesChecked > 12 ||
        !Number.isInteger(result.totalBytes) ||
        result.totalBytes < 0 || result.totalBytes > 100000 ||
        result.codeExecuted !== false || result.deployed !== false ||
        !Array.isArray(result.files) ||
        result.files.length < 1 || result.files.length > 12 ||
        !Array.isArray(result.errors) || result.errors.length > 30 ||
        !Array.isArray(result.warnings) || result.warnings.length > 30) {
      fail("Invalid project validation result.", "INVALID_PROJECT_VALIDATION");
    }

    const allowed = [".html", ".css", ".js", ".json", ".md", ".txt", ".svg"];
    const seen = new Set();

    const safeFiles = result.files.map((name, index) => {
      if (typeof name !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name) ||
          path.basename(name) !== name ||
          !allowed.includes(path.extname(name).toLowerCase()) ||
          seen.has(name)) {
        fail("Invalid validation filename " + (index + 1) + ".",
          "INVALID_PROJECT_VALIDATION");
      }
      seen.add(name);
      return name;
    });

    const hashPrototype = result.fileHashes &&
      typeof result.fileHashes === "object" &&
      !Array.isArray(result.fileHashes)
      ? Object.getPrototypeOf(result.fileHashes)
      : undefined;

    if (
      !result.fileHashes ||
      typeof result.fileHashes !== "object" ||
      Array.isArray(result.fileHashes) ||
      (hashPrototype !== Object.prototype && hashPrototype !== null)
    ) {
      fail("Invalid project validation file hashes.",
        "INVALID_PROJECT_VALIDATION");
    }

    const hashNames = Object.keys(result.fileHashes).sort();
    const expectedHashNames = [...safeFiles].sort();

    const hashesAreNonEmptySubset =
      hashNames.length > 0 &&
      hashNames.every(name => expectedHashNames.includes(name));

    const completeHashesRequired = result.status === "passed";
    const hashesAreComplete =
      hashNames.length === expectedHashNames.length &&
      hashNames.every((name, index) => name === expectedHashNames[index]);

    if (
      !hashesAreNonEmptySubset ||
      (completeHashesRequired && !hashesAreComplete)
    ) {
      fail("Validation hashes do not match the validated filenames.",
        "INVALID_PROJECT_VALIDATION");
    }

    const safeFileHashes = Object.fromEntries(
      hashNames.map(name => {
        const digest = result.fileHashes[name];

        if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
          fail("Invalid SHA-256 hash for " + name + ".",
            "INVALID_PROJECT_VALIDATION");
        }

        return [name, digest];
      })
    );

    function safeMessages(items, field) {
      return items.map((item, index) => {
        if (typeof item !== "string" || !item.trim() || item.length > 300) {
          fail("Invalid validation " + field + " entry " + (index + 1) + ".",
            "INVALID_PROJECT_VALIDATION");
        }
        return item;
      });
    }

    const safeErrors = safeMessages(result.errors, "error");
    const safeWarnings = safeMessages(result.warnings, "warning");
    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) fail("Mission not found.", "MISSION_NOT_FOUND");

    const current = records[index];

    if (current.status !== "approved" ||
        !current.projectResult ||
        current.projectResult.status !== "project_created" ||
        current.projectResult.workspaceId !== id) {
      fail("A saved approved project is required.", "INVALID_TRANSITION");
    }

    const expectedFiles = current.projectResult.files
      .map(item => item.file)
      .sort();
    const actualFiles = [...safeFiles].sort();

    if (
      expectedFiles.length !== actualFiles.length ||
      expectedFiles.some((name, index) => name !== actualFiles[index])
    ) {
      fail(
        "Validation filenames do not match the saved project files.",
        "INVALID_PROJECT_VALIDATION"
      );
    }

    const now = new Date().toISOString();
    const updated = {
      ...current,
      projectValidation: {
        status: result.status,
        ok: result.ok,
        filesChecked: result.filesChecked,
        totalBytes: result.totalBytes,
        files: safeFiles,
        fileHashes: safeFileHashes,
        errors: safeErrors,
        warnings: safeWarnings,
        codeExecuted: false,
        deployed: false,
        validatedAt: now
      },
      updatedAt: now
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  function updateMissionStatus(id, status, note = "") {
    if (typeof status !== "string" ||
        !Object.hasOwn(transitions, status)) {
      const err = new Error("Invalid mission status.");
      err.code = "INVALID_STATUS";
      throw err;
    }

    if (typeof note !== "string" || note.length > 1000) {
      const err = new Error("Mission note must be a string of at most 1000 characters.");
      err.code = "INVALID_NOTE";
      throw err;
    }

    const records = readRecords();
    const index = records.findIndex(record => record.id === id);

    if (index < 0) {
      const err = new Error("Mission not found.");
      err.code = "MISSION_NOT_FOUND";
      throw err;
    }

    const current = records[index];

    if (!transitions[current.status]?.includes(status)) {
      const err = new Error("Mission status transition is not allowed.");
      err.code = "INVALID_TRANSITION";
      throw err;
    }

    const updated = {
      ...current,
      status,
      updatedAt: new Date().toISOString(),
      ...(note ? { lastNote: note } : {})
    };

    records[index] = updated;
    writeRecords(records);
    return structuredClone(updated);
  }

  return {
    listMissions,
    getMission,
    createMission,
    attachMissionPlan,
    attachMissionAssignments,
    attachApproval,
    attachApprovalAndRequestReview,
    updateMissionStatus,
    beginProjectExecution,
    releaseProjectExecution,
    attachProjectResult,
    attachProjectValidation
  };
}

const store = createMissionStore(path.resolve(process.env.MISSION_STORE_PATH || path.join(root, "data", "missions.json")));

export const listMissions = (...args) => store.listMissions(...args);
export const getMission = (...args) => store.getMission(...args);
export const createMission = (...args) => store.createMission(...args);
export const attachMissionPlan = (...args) => store.attachMissionPlan(...args);
export const attachMissionAssignments = (...args) =>
  store.attachMissionAssignments(...args);
export const attachApproval = (...args) => store.attachApproval(...args);
export const attachApprovalAndRequestReview = (...args) =>
  store.attachApprovalAndRequestReview(...args);
export const updateMissionStatus = (...args) =>
  store.updateMissionStatus(...args);
export const beginProjectExecution = (...args) =>
  store.beginProjectExecution(...args);
export const releaseProjectExecution = (...args) =>
  store.releaseProjectExecution(...args);
export const attachProjectResult = (...args) =>
  store.attachProjectResult(...args);
export const attachProjectValidation = (...args) =>
  store.attachProjectValidation(...args);
