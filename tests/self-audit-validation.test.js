import test from "node:test";
import assert from "node:assert/strict";
import { validateAuditData } from "../tools/self-audit-validation.js";

const validCapabilities = [
  { id: "demo-capability", status: "available" },
  { id: "future-capability", status: "planned" },
  { id: "configured-capability", status: "configured-dependent" }
];

const validCandidates = [
  { id: "candidate-one", status: "pending-review", installed: false },
  { id: "candidate-two", status: "approved", installed: false },
  { id: "candidate-three", status: "rejected", installed: false }
];

test("valid capability and candidate records produce no integrity findings", () => {
  assert.deepEqual(
    validateAuditData(validCapabilities, validCandidates),
    []
  );
});

test("validator detects missing and duplicate IDs", () => {
  const findings = validateAuditData(
    [
      { status: "planned" },
      { id: "same-id", status: "available" },
      { id: "same-id", status: "planned" }
    ],
    []
  );

  const codes = findings.map(item => item.code);
  assert.ok(codes.includes("capability-missing-id"));
  assert.ok(codes.includes("capability-duplicate-id"));
});

test("validator detects unsupported statuses", () => {
  const findings = validateAuditData(
    [{ id: "bad-capability", status: "installed" }],
    [{ id: "bad-candidate", status: "installing", installed: false }]
  );

  const codes = findings.map(item => item.code);
  assert.ok(codes.includes("capability-invalid-status"));
  assert.ok(codes.includes("candidate-invalid-status"));
});

test("validator detects invalid records and non-array inputs", () => {
  const findings = validateAuditData(
    [null, { id: "ok-capability", status: "planned" }],
    null
  );

  const codes = findings.map(item => item.code);
  assert.ok(codes.includes("capability-invalid-record"));
  assert.ok(codes.includes("candidate-not-array"));
});

test("validator flags installation without approved status", () => {
  const findings = validateAuditData(
    [],
    [
      { id: "pending-install", status: "pending-review", installed: true },
      { id: "rejected-install", status: "rejected", installed: true }
    ]
  );

  assert.equal(
    findings.filter(
      item => item.code === "candidate-installed-without-approval"
    ).length,
    2
  );

  assert.ok(
    findings.some(item => item.code === "candidate-pending-but-installed")
  );
});

test("validator findings do not include raw record data", () => {
  const secret = "do-not-disclose-this-secret";
  const findings = validateAuditData(
    [{ id: secret, status: "unknown", secret }],
    []
  );

  assert.ok(findings.length > 0);
  assert.equal(JSON.stringify(findings).includes(secret), false);
});
