const CAPABILITY_STATUSES = new Set([
  "available",
  "planned",
  "configured-dependent"
]);

const CANDIDATE_STATUSES = new Set([
  "pending-review",
  "approved",
  "rejected"
]);

function checkRecords(records, label, allowedStatuses, findings) {
  if (!Array.isArray(records)) {
    findings.push({
      area: "data-integrity",
      code: `${label}-not-array`,
      finding: `${label} data is not an array.`
    });
    return;
  }

  const seenIds = new Set();

  for (let index = 0; index < records.length; index++) {
    const item = records[index];

    if (!item || typeof item !== "object" || Array.isArray(item)) {
      findings.push({
        area: "data-integrity",
        code: `${label}-invalid-record`,
        index,
        finding: `${label} contains an invalid record.`
      });
      continue;
    }

    if (typeof item.id !== "string" || !item.id.trim()) {
      findings.push({
        area: "data-integrity",
        code: `${label}-missing-id`,
        index,
        finding: `${label} contains a record without a valid ID.`
      });
    } else if (seenIds.has(item.id)) {
      findings.push({
        area: "data-integrity",
        code: `${label}-duplicate-id`,
        index,
        finding: `${label} contains a duplicate ID.`
      });
    } else {
      seenIds.add(item.id);
    }

    if (!allowedStatuses.has(item.status)) {
      findings.push({
        area: "data-integrity",
        code: `${label}-invalid-status`,
        index,
        finding: `${label} contains an unsupported status.`
      });
    }
  }
}

export function validateAuditData(capabilities, candidates) {
  const findings = [];

  checkRecords(
    capabilities,
    "capability",
    CAPABILITY_STATUSES,
    findings
  );

  checkRecords(
    candidates,
    "candidate",
    CANDIDATE_STATUSES,
    findings
  );

  if (Array.isArray(candidates)) {
    candidates.forEach((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return;
      }

      if (item.installed === true && item.status !== "approved") {
        findings.push({
          area: "data-integrity",
          code: "candidate-installed-without-approval",
          index,
          finding: "A candidate is marked installed without an approved status."
        });
      }

      if (item.status === "pending-review" && item.installed === true) {
        findings.push({
          area: "data-integrity",
          code: "candidate-pending-but-installed",
          index,
          finding: "A candidate is both pending review and marked installed."
        });
      }
    });
  }

  return findings;
}
