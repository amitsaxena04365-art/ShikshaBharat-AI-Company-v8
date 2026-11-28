import { prepareMastermindTasks } from "./mastermind-orchestrator.js";

export function validateMastermindPlanningRequest(input, getMission) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    const error = new Error("Planning input is required.");
    error.code = "INVALID_INPUT";
    throw error;
  }

  const { missionId, context = "" } = input;

  if (typeof missionId !== "string" || !missionId.trim() || missionId.length > 100) {
    const error = new Error("Mission ID is required.");
    error.code = "INVALID_MISSION_ID";
    throw error;
  }

  if (
    typeof context !== "string" ||
    context.length > 3000 ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(context)
  ) {
    const error = new Error("Planning context is invalid.");
    error.code = "INVALID_CONTEXT";
    throw error;
  }

  const mission = getMission(missionId.trim());

  if (!mission) {
    const error = new Error("Mission not found.");
    error.code = "MISSION_NOT_FOUND";
    throw error;
  }

  if (mission.status !== "planned") {
    const error = new Error("Mission is not available for planning.");
    error.code = "INVALID_TRANSITION";
    throw error;
  }

  if (mission.plan) {
    const error = new Error("Mission already has a plan.");
    error.code = "PLAN_ALREADY_ATTACHED";
    throw error;
  }

  return mission;
}

function validateUniqueEligibleRoles(plan, eligibleRoles) {
  if (!Array.isArray(plan?.tasks)) return;

  if (
    eligibleRoles !== undefined &&
    (!Array.isArray(eligibleRoles) ||
      eligibleRoles.some(role => typeof role !== "string" || !role.trim()))
  ) {
    const error = new Error("Eligible employee roles are invalid.");
    error.code = "INVALID_PLAN_ASSIGNMENTS";
    throw error;
  }

  const allowedRoles = eligibleRoles === undefined
    ? null
    : new Set(eligibleRoles);
  const usedRoles = new Set();

  for (let index = 0; index < plan.tasks.length; index++) {
    const role = plan.tasks[index]?.assignedRole;

    if (typeof role !== "string" || !role.trim()) {
      const error = new Error(`Task ${index + 1} has no valid assigned role.`);
      error.code = "INVALID_PLAN_ASSIGNMENTS";
      throw error;
    }

    const normalizedRole = role.trim().toLowerCase();

    if (usedRoles.has(normalizedRole)) {
      const error = new Error("Each task must use a different employee role.");
      error.code = "INVALID_PLAN_ASSIGNMENTS";
      throw error;
    }

    if (allowedRoles && !allowedRoles.has(role)) {
      const error = new Error("AI selected a role outside the eligible employee list.");
      error.code = "INVALID_PLAN_ASSIGNMENTS";
      throw error;
    }

    usedRoles.add(normalizedRole);
  }
}

export function createMastermindPlanningService({
  getMission,
  createAgentPlan,
  attachMissionPlan
}) {
  if (
    typeof getMission !== "function" ||
    typeof createAgentPlan !== "function" ||
    typeof attachMissionPlan !== "function"
  ) {
    throw new Error("Mastermind planning dependencies are required.");
  }

  return async function planMission(input) {
    const mission = validateMastermindPlanningRequest(input, getMission);
    const { employee, context = "", eligibleRoles } = input;

    const aiPlan = await createAgentPlan({
      mission: mission.mission,
      employee,
      context,
      eligibleRoles
    });

    validateUniqueEligibleRoles(aiPlan, eligibleRoles);

    const safePlan = prepareMastermindTasks({
      missionId: mission.id,
      plan: aiPlan
    });

    const updatedMission = attachMissionPlan(mission.id, safePlan);

    return {
      mission: updatedMission,
      executionStarted: false,
      approvalRequired: true
    };
  };
}
