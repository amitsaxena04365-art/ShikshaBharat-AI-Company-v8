const MAX_MISSION_LENGTH = 2000;
const MAX_HANDOFF_LENGTH = 3000;

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';

  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function roleDeliverables(role, mission) {
  const m = mission || 'the assigned project';

  const plans = {
    'CEO Assistant': [
      'Summarize the CEO mission and the current planning status.',
      'Collect decisions, deliverables, open questions and risks from employee handoffs.',
      'Prepare a concise executive handoff for the next review.'
    ],

    'Project Manager': [
      'Break the mission into ordered work packages and identify dependencies.',
      'Define milestones, owners, review points and completion criteria.',
      'Track unresolved questions and prepare a delivery checklist.'
    ],

    'Product Manager': [
      'Define target users, the core problem and the minimum viable product scope.',
      'For a To-Do app: include task creation, editing, completion, deletion and filtering.',
      'Acceptance criteria: each requested action has a clear expected outcome; invalid input is handled; empty and error states are defined.'
    ],

    'Business Analyst': [
      'Identify user needs, functional requirements and business rules.',
      'Separate essential requirements from optional improvements.',
      'Record assumptions, constraints and measurable acceptance criteria.'
    ],

    'Research AI': [
      'List the information required to evaluate the mission.',
      'Separate supplied facts from assumptions and items requiring external verification.',
      'Prepare research questions and a source-verification checklist; no external research is performed in Demo mode.'
    ],

    'Solution Architect': [
      'Propose a high-level frontend, backend and data architecture.',
      'Describe component boundaries, data flow and integration points.',
      'Identify security, reliability and scalability considerations.'
    ],

    'UI Designer': [
      'Define the main screens: task list, task editor and task details.',
      'Specify components: task item, input form, filter controls and action buttons.',
      'Describe loading, empty, success and error states, plus responsive layout requirements.'
    ],

    'UX Designer': [
      'Describe the user journey from opening the app to managing a task.',
      'Identify navigation, accessibility and usability requirements.',
      'Define helpful feedback for validation, completion and error states.'
    ],

    'Frontend Developer': [
      'Propose components for task list, task form, filters and task actions.',
      'Define UI state for tasks, active filters, loading and errors.',
      'Specify validation for empty titles, user feedback and handling of API failures.'
    ],

    'Mobile Developer': [
      'Define mobile screens, navigation and touch-friendly task actions.',
      'Specify form validation, loading indicators and offline/error states.',
      'Describe responsive behavior and accessibility requirements.'
    ],

    'Backend Developer': [
      'Propose API contracts: GET /api/tasks, POST /api/tasks, PATCH /api/tasks/:id and DELETE /api/tasks/:id.',
      'Define request validation, response shapes, status codes and error handling.',
      'Ensure task updates and deletions verify the target task and authorized user.'
    ],

    'Database Engineer': [
      'Propose a Task entity with id, title, description, completed, dueDate, createdAt and updatedAt fields.',
      'Define field types, required values, validation and indexes where appropriate.',
      'Describe the relationship between users and tasks, including ownership and access boundaries.'
    ],

    'QA Engineer': [
      'Test scenario: create a task with a valid title; expected result: the task appears in the list.',
      'Test scenario: submit an empty title; expected result: validation prevents invalid creation.',
      'Test scenario: complete, edit and delete a task; expected result: each action updates the displayed task correctly.',
      'Test scenario: apply a filter; expected result: only matching tasks are displayed.',
      'Test scenario: simulate an API error; expected result: a clear error state appears without losing unrelated task data.'
    ],

    'Code Reviewer': [
      'Review proposed changes for correctness, readability and maintainability.',
      'Check validation, error handling, authorization and regression risks.',
      'List review findings; do not modify source files in Demo mode.'
    ],

    'Security Engineer': [
      'Identify authentication, authorization, input-validation and data-exposure risks.',
      'Require task ownership checks for read, update and delete operations.',
      'Prepare security test cases and mitigation recommendations; no security testing is executed.'
    ],

    'Privacy Officer': [
      'Identify personal data collected by the application.',
      'Recommend data minimization, retention and user transparency requirements.',
      'Flag privacy questions requiring human review.'
    ],

    'Technical Writer': [
      'Outline setup instructions, user guidance and API documentation.',
      'Document task workflows, validation rules and common errors.',
      'List missing information that must be confirmed before publication.'
    ]
  };

  return plans[role] || [
    `Describe how the ${role} role contributes to: ${m}.`,
    'List role-specific deliverables, dependencies and acceptance criteria.',
    'Identify assumptions, risks and questions requiring human review.',
    'Prepare a structured handoff for the next employee.'
  ];
}

export function createDemoDraft(employee, mission, previousHandoff = '') {
  const name = cleanText(employee?.name, 120) || 'Unknown Specialist';
  const projectMission = cleanText(mission, MAX_MISSION_LENGTH);
  const previous = cleanText(previousHandoff, MAX_HANDOFF_LENGTH);

  const deliverables = roleDeliverables(name, projectMission);

  const sections = [
    `SUMMARY: ${name} prepared a role-specific planning draft for the CEO mission: ${projectMission || 'No mission details supplied.'}`,
    `DECISIONS: Planning suggestions only. Requirements and design choices must be reviewed by the project owner.`,
    `DELIVERABLES:\n${deliverables.map((item, index) => `${index + 1}. ${item}`).join('\n')}`,
    `DEPENDENCIES: Confirm project requirements, existing project files, ownership rules and acceptance criteria before implementation.`,
    `RISKS: This is a deterministic DEMO draft. No AI model call, external research, code execution, file modification or publishing occurred.`,
    `HANDOFF: Review these deliverables, resolve open questions and pass the approved requirements to the next responsible employee.`
  ];

  if (previous) {
    sections.push(`PREVIOUS EMPLOYEE HANDOFF:\n${previous}`);
  }

  sections.push(
    'DEMO NOTICE: No real project action was executed. Human review and approval are required before implementation.'
  );

  return sections.join('\n\n');
}

export function extractDemoHandoff(output) {
  const source = cleanText(output, 12000);
  if (!source) return '';

  const headings = [
    'SUMMARY',
    'DECISIONS',
    'DELIVERABLES',
    'DEPENDENCIES',
    'RISKS',
    'HANDOFF',
    'PREVIOUS EMPLOYEE HANDOFF'
  ];

  const escaped = headings.map(
    heading => heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  );

  const pattern = new RegExp(
    `(?:^|\\n)(${escaped.join('|')}):\\s*([\\s\\S]*?)(?=\\n(?:${escaped.join('|')}):|$)`,
    'gi'
  );

  const parts = [];
  let match;

  while ((match = pattern.exec(source)) !== null) {
    parts.push(`${match[1]}: ${match[2].trim()}`);
  }

  return parts.join('\n\n').slice(0, MAX_HANDOFF_LENGTH);
}
