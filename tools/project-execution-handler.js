import fs from "node:fs";
import path from "node:path";

export function createProjectExecutionHandler({
  getMission,
  beginProjectExecution,
  releaseProjectExecution,
  attachProjectResult,
  hasCompleteEligibleMissionAssignments,
  executeApprovedProjectMission,
  workspaceRoot
}) {
  const dependencies = {
    getMission,
    beginProjectExecution,
    releaseProjectExecution,
    attachProjectResult,
    hasCompleteEligibleMissionAssignments,
    executeApprovedProjectMission
  };

  for (const [name, fn] of Object.entries(dependencies)) {
    if (typeof fn !== "function") {
      throw new TypeError(`${name} must be a function.`);
    }
  }

  if (typeof workspaceRoot !== "string" || !path.isAbsolute(workspaceRoot)) {
    throw new TypeError("workspaceRoot must be an absolute path.");
  }

  return async function projectExecutionHandler(q, s) {
    let projectExecutionMarkerStarted = false;

    try {
      const mission = getMission(q.params.id);

      if (!mission) {
        return s.status(404).json({ error: "Mission not found." });
      }

      if (mission.status !== "approved") {
        return s.status(409).json({
          error: "Mission must be approved before project generation.",
          executionStarted: false
        });
      }

      if (mission.projectResult) {
        return s.status(409).json({
          error: "A project result is already saved. Review the existing project instead of generating again.",
          executionStarted: false,
          projectCreated: true,
          projectResultSaved: true,
          manualReviewRequired: true
        });
      }

      if (mission.projectExecution) {
        return s.status(409).json({
          error: "Project execution was already started or completed. Review the mission and workspace manually.",
          executionStarted: false,
          manualReviewRequired: true
        });
      }

      if (!hasCompleteEligibleMissionAssignments(mission)) {
        return s.status(409).json({
          error: "Mission assignments are incomplete or no longer eligible.",
          executionStarted: false
        });
      }

      let workspaceRootStat;
      try {
        workspaceRootStat = fs.lstatSync(workspaceRoot);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }

      if (
        workspaceRootStat &&
        (workspaceRootStat.isSymbolicLink() || !workspaceRootStat.isDirectory())
      ) {
        return s.status(409).json({
          error: "Workspace root needs manual safety review.",
          executionStarted: false,
          manualReviewRequired: true
        });
      }

      if (workspaceRootStat) {
        const existingWorkspace = path.join(workspaceRoot, mission.id);

        try {
          fs.lstatSync(existingWorkspace);
          return s.status(409).json({
            error: "A workspace entry already exists for this mission. Review it manually; no files were changed.",
            executionStarted: false,
            manualReviewRequired: true
          });
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }

      const executionMission = beginProjectExecution(mission.id);
      projectExecutionMarkerStarted = true;

      const result = await executeApprovedProjectMission(executionMission);

      try {
        attachProjectResult(mission.id, result);
      } catch (saveError) {
        console.error("Project result persistence failed:", saveError.message);
        s.set("Cache-Control", "no-store");
        return s.status(500).json({
          error: "Project files were created, but mission result could not be saved. Review the workspace before retrying.",
          projectCreated: true,
          projectResultSaved: false,
          codeExecuted: false,
          tested: false,
          deployed: false
        });
      }

      s.set("Cache-Control", "no-store");
      return s.json(result);
    } catch (err) {
      console.error("Mastermind project generation failed:", err.message);

      if (projectExecutionMarkerStarted && !err.execution) {
        const workspaceEntry = path.join(workspaceRoot, q.params.id);

        let workspaceEntryExists = false;
        try {
          fs.lstatSync(workspaceEntry);
          workspaceEntryExists = true;
        } catch (workspaceError) {
          if (workspaceError.code !== "ENOENT") {
            workspaceEntryExists = true;
          }
        }

        if (!workspaceEntryExists) {
          try {
            releaseProjectExecution(q.params.id);
          } catch (releaseError) {
            console.error(
              "Project execution marker release failed:",
              releaseError.message
            );
          }
        }
      }

      if (err.code === "GEMINI_NOT_CONFIGURED") {
        return s.status(503).json({
          error: "Gemini is not configured. No project was created."
        });
      }

      if (
        err.code === "MISSION_NOT_APPROVED" ||
        err.code === "MISSION_ALREADY_EXECUTING" ||
        err.code === "PROJECT_EXECUTION_ALREADY_STARTED"
      ) {
        return s.status(409).json({
          error: err.code === "MISSION_ALREADY_EXECUTING"
            ? "This mission is already executing."
            : err.code === "PROJECT_EXECUTION_ALREADY_STARTED"
              ? "Project execution was already started. Review it manually."
              : "Mission must be approved before project generation.",
          executionStarted: false,
          manualReviewRequired:
            err.code === "PROJECT_EXECUTION_ALREADY_STARTED"
        });
      }

      if (err.code === "EMPLOYEE_PERMISSION_DENIED") {
        return s.status(403).json({
          error: "An assigned employee does not have workspace write permission.",
          executionStarted: false
        });
      }

      if (err.execution) {
        return s.status(502).json({
          error: "Project generation stopped during saving. Review the workspace.",
          ...err.execution
        });
      }

      return s.status(400).json({
        error: "Project generation failed. Check the mission and employee permissions.",
        executionStarted: false
      });
    }
  };
}
