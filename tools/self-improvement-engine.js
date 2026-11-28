import { getCapabilities } from "./capability-registry.js";
import { getCandidates } from "./capability-candidates.js";
import { validateAuditData } from "./self-audit-validation.js";

export function runSelfAudit() {
  const rawCapabilities = getCapabilities();
  const rawCandidates = getCandidates();

  const integrityFindings = validateAuditData(
    rawCapabilities,
    rawCandidates
  );

  const isRecord = item =>
    item !== null &&
    typeof item === "object" &&
    !Array.isArray(item);

  // Keep malformed records in the findings, but never process them
  // as normal records in filters or summary mappings.
  const capabilities = Array.isArray(rawCapabilities)
    ? rawCapabilities.filter(isRecord)
    : [];

  const candidates = Array.isArray(rawCandidates)
    ? rawCandidates.filter(isRecord)
    : [];

  const available = capabilities.filter(
    item => item.status === "available"
  );

  const planned = capabilities.filter(
    item => item.status === "planned"
  );

  const configuredDependent = capabilities.filter(
    item => item.status === "configured-dependent"
  );

  const notInstalledCandidates = candidates.filter(
    item => item.installed !== true
  );

  const uncheckedCandidates = candidates.filter(
    item => item.sourceChecked !== true
  );

  const gaps = [];

  if (integrityFindings.length > 0) {
    gaps.push({
      area: "data-integrity",
      finding: `${integrityFindings.length} data-integrity issue(s) require review.`,
      nextStep: "Inspect the integrity findings and repair records only after review."
    });
  }

  if (planned.length > 0) {
    gaps.push({
      area: "capability-implementation",
      finding: `${planned.length} capability entries are still planned.`,
      nextStep: "Review and implement planned capabilities one at a time."
    });
  }

  if (configuredDependent.length > 0) {
    gaps.push({
      area: "configuration",
      finding: `${configuredDependent.length} capabilities depend on configuration.`,
      nextStep: "Verify required configuration without exposing secrets."
    });
  }

  if (uncheckedCandidates.length > 0) {
    gaps.push({
      area: "source-verification",
      finding: `${uncheckedCandidates.length} candidates have not passed a source check.`,
      nextStep: "Check approved official sources before considering integration."
    });
  }

  if (notInstalledCandidates.length > 0) {
    gaps.push({
      area: "tool-integration",
      finding: `${notInstalledCandidates.length} candidates are not marked installed.`,
      nextStep: "Review usefulness, security, compatibility and approval requirements."
    });
  }

  gaps.push({
    area: "automated-testing",
    finding: "The audit does not verify that feature code has passed tests.",
    nextStep: "Add isolated build-and-test workflows before enabling code changes."
  });

  gaps.push({
    area: "deployment-safety",
    finding: "This audit does not deploy or modify production files.",
    nextStep: "Keep human approval and rollback protection for production changes."
  });

  return {
    ok: true,
    mode: "read-only-audit",
    generatedAt: new Date().toISOString(),
    summary: {
      totalCapabilities: capabilities.length,
      available: available.length,
      planned: planned.length,
      configuredDependent: configuredDependent.length,
      totalCandidates: candidates.length,
      notInstalledCandidates: notInstalledCandidates.length,
      uncheckedCandidates: uncheckedCandidates.length
    },
    capabilities,
    integrityFindings,
    candidateSummary: candidates.map(item => ({
      id: item.id,
      name: item.name,
      category: item.category,
      status: item.status,
      sourceChecked: item.sourceChecked === true,
      installed: item.installed === true,
      requiresApproval: item.requiresApproval !== false
    })),
    gaps
  };
}
