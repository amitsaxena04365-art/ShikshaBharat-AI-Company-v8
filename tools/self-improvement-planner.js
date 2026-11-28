import { runSelfAudit } from "./self-improvement-engine.js";

const priorities = {
  "data-integrity": 1,
  "automated-testing": 1,
  "deployment-safety": 1,
  "source-verification": 2,
  "tool-integration": 2,
  "capability-implementation": 3,
  "configuration": 3
};

export function getPriorityForArea(area) {
  return priorities[area] ?? 4;
}

const testCriteria = {
  "automated-testing": [
    "Tests run in an isolated workspace.",
    "A failed test prevents promotion of the change."
  ],
  "deployment-safety": [
    "Existing project files have a recoverable backup.",
    "Production changes require explicit human approval."
  ],
  "source-verification": [
    "The source uses HTTPS and an approved official host.",
    "The source result is recorded without exposing secrets."
  ],
  "tool-integration": [
    "The candidate passes compatibility and security checks.",
    "Installation and activation require explicit approval."
  ],
  "capability-implementation": [
    "The capability has a documented acceptance test.",
    "Existing endpoints and employee records remain unchanged."
  ],
  "configuration": [
    "Configuration presence is checked without printing secret values.",
    "The feature reports a clear error when configuration is missing."
  ]
};

export function buildSelfImprovementPlan() {
  const audit = runSelfAudit();

  const tasks = audit.gaps
    .map((gap, index) => ({
      id: `improve-${String(index + 1).padStart(2, "0")}`,
      title: `Improve ${gap.area.replace(/-/g, " ")}`,
      area: gap.area,
      priority: getPriorityForArea(gap.area),
      description: gap.finding,
      proposedNextStep: gap.nextStep,
      acceptanceCriteria: testCriteria[gap.area] ?? [
        "The proposed change has a verifiable test.",
        "The change is reviewed before activation."
      ],
      requiresApproval: true,
      status: "planned",
      execution: "not-started"
    }))
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 8);

  return {
    ok: true,
    mode: "plan-only",
    generatedAt: new Date().toISOString(),
    source: "read-only-audit",
    summary: {
      tasks: tasks.length,
      highPriority: tasks.filter(t => t.priority === 1).length,
      approvalRequired: tasks.filter(t => t.requiresApproval).length,
      executed: 0
    },
    safety: {
      filesChanged: false,
      packagesInstalled: false,
      productionModified: false,
      humanApprovalRequired: true
    },
    tasks
  };
}
