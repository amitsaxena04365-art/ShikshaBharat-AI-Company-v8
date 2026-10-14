const pendingApprovals = new Map();

export function requestApproval(employeeName, action, details = {}) {
  const id = `approval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  pendingApprovals.set(id, {
    id,
    employeeName,
    action,
    details,
    status: "pending",
    createdAt: new Date().toISOString()
  });

  return pendingApprovals.get(id);
}

export function getApproval(id) {
  return pendingApprovals.get(id) || null;
}

export function approveAction(id) {
  const approval = pendingApprovals.get(id);

  if (!approval) {
    throw new Error("Approval request not found.");
  }

  approval.status = "approved";
  approval.approvedAt = new Date().toISOString();

  return approval;
}

export function rejectAction(id) {
  const approval = pendingApprovals.get(id);

  if (!approval) {
    throw new Error("Approval request not found.");
  }

  approval.status = "rejected";
  approval.rejectedAt = new Date().toISOString();

  return approval;
}
