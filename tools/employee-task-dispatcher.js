const MAX_TASKS = 8;
const MAX_EMPLOYEES = 1000;

function validText(value, field, max = 3000) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)
  ) {
    throw new Error(`${field} is invalid.`);
  }
  return value.trim();
}

export function proposeEmployeeAssignments({ tasks, employees } = {}) {
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > MAX_TASKS) {
    throw new Error(`Tasks must contain 1 to ${MAX_TASKS} items.`);
  }

  if (
    !Array.isArray(employees) ||
    employees.length < 1 ||
    employees.length > MAX_EMPLOYEES
  ) {
    throw new Error("Employee list is invalid.");
  }

  const seenIds = new Set();

  const safeEmployees = employees.map((employee, index) => {
    if (!employee || typeof employee !== "object" || Array.isArray(employee)) {
      throw new Error(`Employee ${index + 1} is invalid.`);
    }

    const name = validText(employee.name, `Employee ${index + 1} name`, 150);
    const id = employee.id;

    if (
      !(typeof id === "string" || (Number.isSafeInteger(id) && id > 0)) ||
      seenIds.has(String(id))
    ) {
      throw new Error(`Employee ${index + 1} ID is invalid or duplicated.`);
    }

    seenIds.add(String(id));

    const role = employee.role === undefined
      ? name
      : validText(employee.role, `Employee ${index + 1} role`, 100);

    return {
      id,
      name,
      role,
      department: typeof employee.department === "string"
        ? employee.department.slice(0, 150)
        : null,
      specialty: typeof employee.specialty === "string"
        ? employee.specialty.slice(0, 200)
        : null
    };
  });

  const roleCounts = new Map();
  const seenTaskIds = new Set();
  const assignedEmployeeIds = new Set();

  return tasks.map((task, index) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) {
      throw new Error(`Task ${index + 1} is invalid.`);
    }

    const taskId = validText(task.taskId, `Task ${index + 1} ID`, 100);
    if (seenTaskIds.has(taskId)) {
      throw new Error(`Task ${index + 1} ID is duplicated.`);
    }
    seenTaskIds.add(taskId);

    const assignedRole = validText(
      task.assignedRole,
      `Task ${index + 1} role`,
      100
    );

    const candidates = safeEmployees.filter(employee =>
      employee.role === assignedRole || employee.name === assignedRole
    );

    const count = roleCounts.get(assignedRole) || 0;
    roleCounts.set(assignedRole, count + 1);

    let employee = null;

    if (candidates.length > 0) {
      employee = candidates.find((candidate, candidateIndex) =>
        !assignedEmployeeIds.has(String(candidate.id)) &&
        candidateIndex >= count % candidates.length
      );

      if (!employee) {
        employee = candidates.find(candidate =>
          !assignedEmployeeIds.has(String(candidate.id))
        );
      }

      if (employee) {
        assignedEmployeeIds.add(String(employee.id));
      }
    }

    return {
      taskId,
      assignedRole,
      employeeId: employee?.id ?? null,
      employeeName: employee?.name ?? null,
      department: employee?.department ?? null,
      specialty: employee?.specialty ?? null,
      status: employee ? "proposed" : "unassigned",
      requiresApproval: true,
      executionStarted: false
    };
  });
}
