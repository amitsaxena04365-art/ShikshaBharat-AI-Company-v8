import test from "node:test";
import assert from "node:assert/strict";
import { proposeEmployeeAssignments } from "../tools/employee-task-dispatcher.js";

const employees = [
  { id: 53, name: "Strategy Planner 01", role: "Strategy Planner" },
  { id: 54, name: "Strategy Planner 02", role: "Strategy Planner" },
  { id: 7, name: "UI Designer" },
  { id: 12, name: "Backend Developer" }
];

function tasks() {
  return [
    { taskId: "t1", assignedRole: "Strategy Planner" },
    { taskId: "t2", assignedRole: "Strategy Planner" },
    { taskId: "t3", assignedRole: "UI Designer" },
    { taskId: "t4", assignedRole: "Backend Developer" }
  ];
}

test("matches generated roles and original employee names exactly", () => {
  const result = proposeEmployeeAssignments({ tasks: tasks(), employees });

  assert.deepEqual(
    result.map(item => item.employeeId),
    [53, 54, 7, 12]
  );
});

test("unmatched roles remain unassigned", () => {
  const result = proposeEmployeeAssignments({
    tasks: [{ taskId: "t1", assignedRole: "Unknown Role" }],
    employees
  });

  assert.equal(result[0].status, "unassigned");
  assert.equal(result[0].employeeId, null);
});

test("every assignment requires approval and never starts execution", () => {
  const result = proposeEmployeeAssignments({ tasks: tasks(), employees });

  for (const item of result) {
    assert.equal(item.requiresApproval, true);
    assert.equal(item.executionStarted, false);
    assert.ok(["proposed", "unassigned"].includes(item.status));
  }
});

test("ignores untrusted task execution flags", () => {
  const input = [{
    taskId: "t1",
    assignedRole: "UI Designer",
    requiresApproval: false,
    executionStarted: true,
    status: "completed"
  }];

  const result = proposeEmployeeAssignments({ tasks: input, employees });

  assert.equal(result[0].requiresApproval, true);
  assert.equal(result[0].executionStarted, false);
  assert.equal(result[0].status, "proposed");
});

test("rejects invalid task and employee collections", () => {
  assert.throws(() => proposeEmployeeAssignments({ tasks: [], employees }));
  assert.throws(() => proposeEmployeeAssignments({ tasks: tasks(), employees: [] }));
  assert.throws(() => proposeEmployeeAssignments({
    tasks: [{ taskId: "", assignedRole: "UI Designer" }],
    employees
  }));
});

test("rejects duplicate employee IDs", () => {
  assert.throws(() => proposeEmployeeAssignments({
    tasks: tasks(),
    employees: [...employees, { id: 53, name: "Duplicate", role: "Other" }]
  }), /duplicated/);
});

test("does not mutate input data", () => {
  const inputTasks = tasks();
  const inputEmployees = structuredClone(employees);
  const beforeTasks = structuredClone(inputTasks);
  const beforeEmployees = structuredClone(inputEmployees);

  proposeEmployeeAssignments({
    tasks: inputTasks,
    employees: inputEmployees
  });

  assert.deepEqual(inputTasks, beforeTasks);
  assert.deepEqual(inputEmployees, beforeEmployees);
});


test("rejects duplicate task IDs", () => {
  assert.throws(() => proposeEmployeeAssignments({
    tasks: [
      { taskId: "same-id", assignedRole: "UI Designer" },
      { taskId: "same-id", assignedRole: "Backend Developer" }
    ],
    employees
  }), /Task 2 ID is duplicated/);
});

test("leaves a second role alias unassigned when employee is already used", () => {
  const aliasedEmployees = [
    { id: 99, name: "UI Designer", role: "Backend Developer" }
  ];

  const result = proposeEmployeeAssignments({
    tasks: [
      { taskId: "t-ui", assignedRole: "UI Designer" },
      { taskId: "t-backend", assignedRole: "Backend Developer" }
    ],
    employees: aliasedEmployees
  });

  assert.equal(result[0].status, "proposed");
  assert.equal(result[1].status, "unassigned");
  assert.equal(result[1].employeeId, null);
});

test("marks extra same-role tasks unassigned when employees run out", () => {
  const result = proposeEmployeeAssignments({
    tasks: [
      { taskId: "t1", assignedRole: "Strategy Planner" },
      { taskId: "t2", assignedRole: "Strategy Planner" },
      { taskId: "t3", assignedRole: "Strategy Planner" }
    ],
    employees: employees.slice(0, 2)
  });

  assert.deepEqual(result.map(item => item.status), [
    "proposed", "proposed", "unassigned"
  ]);
  assert.equal(result[2].employeeId, null);
  assert.equal(result[2].employeeName, null);
  assert.equal(result[2].requiresApproval, true);
  assert.equal(result[2].executionStarted, false);
});
