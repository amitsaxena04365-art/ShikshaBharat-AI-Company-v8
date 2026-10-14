const TOOL_PERMISSIONS = {
  "CEO Assistant": ["workspace.write"],
  "Project Manager": ["workspace.write"],
  "Product Manager": ["workspace.write"],
  "Research AI": ["workspace.write"],
  "UI Designer": ["workspace.write"],
  "UX Designer": ["workspace.write"],
  "Frontend Developer": ["workspace.write"],
  "Mobile Developer": ["workspace.write"],
  "Backend Developer": ["workspace.write"],
  "Database Engineer": ["workspace.write"],
  "AI Engineer": ["workspace.write"],
  "AI Agent Engineer": ["workspace.write"],
  "Prompt Engineer": ["workspace.write"],
  "API Engineer": ["workspace.write"],
  "Security Engineer": ["workspace.write"],
  "QA Engineer": ["workspace.write"],
  "Code Reviewer": ["workspace.write"],
  "Technical Writer": ["workspace.write"],
  "Education Specialist": ["workspace.write"],
  "Teaching Specialist": ["workspace.write"],
  "Strategy Director": ["workspace.write"]
};

export function canUseTool(employeeName, toolName) {
  return (TOOL_PERMISSIONS[employeeName] || []).includes(toolName);
}

export function getEmployeePermissions(employeeName) {
  return TOOL_PERMISSIONS[employeeName] || [];
}
