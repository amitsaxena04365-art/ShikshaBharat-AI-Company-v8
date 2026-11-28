export function recoverApprovalDecisions({
  listApprovals,
  getMission,
  updateMissionStatus,
  completeApprovalDecision
}) {
  const result = { recovered: 0, unresolved: [] };

  for (const approval of listApprovals()) {
    const intent = approval.decisionIntent;
    if (!intent) continue;

    if (!["approved", "rejected"].includes(intent)) {
      result.unresolved.push({ id: approval.id, reason: "invalid_intent" });
      continue;
    }

    if (approval.action !== "mastermind.mission.review") {
      result.unresolved.push({ id: approval.id, reason: "unsupported_action" });
      continue;
    }

    const missionId = approval.details?.missionId;
    const mission = typeof missionId === "string" ? getMission(missionId) : null;

    if (!mission || mission.approvalId !== approval.id) {
      result.unresolved.push({ id: approval.id, reason: "mission_mismatch" });
      continue;
    }

    try {
      if (mission.status === "awaiting-approval") {
        updateMissionStatus(
          missionId,
          intent,
          `Recovered interrupted human ${intent} decision. No code was executed.`
        );
      } else if (mission.status !== intent) {
        result.unresolved.push({ id: approval.id, reason: "status_mismatch" });
        continue;
      }

      completeApprovalDecision(approval.id, intent);
      result.recovered += 1;
    } catch {
      result.unresolved.push({ id: approval.id, reason: "recovery_failed" });
    }
  }

  return result;
}
