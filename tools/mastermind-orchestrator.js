import { randomUUID } from "node:crypto";

const MAX_TASKS = 8;
const MAX_TEXT = 3000;

function cleanText(value, field, maxLength = MAX_TEXT) {
  if (typeof value !== "string") {
    throw new Error(`${field} must be text.`);
  }

  const clean = value.trim();

  if (
    !clean ||
    clean.length > maxLength ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(clean)
  ) {
    throw new Error(`${field} is invalid.`);
  }

  return clean;
}

export function prepareMastermindTasks(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Mission input is required.");
  }

  const { missionId, plan } = input;
  const id = cleanText(missionId, "Mission ID", 100);

  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new Error("A valid AI plan is required.");
  }

  const summary = cleanText(plan.summary, "Plan summary");

  if (
    !Array.isArray(plan.tasks) ||
    plan.tasks.length < 1 ||
    plan.tasks.length > MAX_TASKS
  ) {
    throw new Error(`Plan must contain between 1 and ${MAX_TASKS} tasks.`);
  }

  const tasks = Array.from(plan.tasks, (task, index) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) {
      throw new Error(`Task ${index + 1} is invalid.`);
    }

    if (
      !Array.isArray(task.acceptanceCriteria) ||
      task.acceptanceCriteria.length < 1 ||
      task.acceptanceCriteria.length > 10
    ) {
      throw new Error(`Task ${index + 1} needs acceptance criteria.`);
    }

    const acceptanceCriteria = Array.from(
      task.acceptanceCriteria,
      (item, criterionIndex) =>
        cleanText(
          item,
          `Task ${index + 1} acceptance criterion ${criterionIndex + 1}`,
          500
        )
    );

    return {
      taskId: randomUUID(),
      missionId: id,
      title: cleanText(task.title, `Task ${index + 1} title`, 200),
      assignedRole: cleanText(task.assignedRole, `Task ${index + 1} role`, 100),
      description: cleanText(
        task.description,
        `Task ${index + 1} description`
      ),
      acceptanceCriteria,
      status: "planned",
      requiresApproval: true,
      executionStarted: false
    };
  });

  return {
    missionId: id,
    summary,
    status: "planned",
    approvalRequired: true,
    executionStarted: false,
    tasks
  };
}
