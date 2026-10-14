import fs from "fs";
import path from "path";
import { canUseTool } from "./permissions.js";

export function writeWorkspaceFile(employeeName, workspaceDir, fileName, content) {
  if (!canUseTool(employeeName, "workspace.write")) {
    throw new Error(`Permission denied: ${employeeName} cannot use workspace.write`);
  }

  const safeName = path.basename(String(fileName));

  if (!safeName || safeName === "." || safeName === "..") {
    throw new Error("Invalid workspace filename.");
  }

  const filePath = path.join(workspaceDir, safeName);

  fs.writeFileSync(filePath, String(content), "utf8");

  return {
    ok: true,
    employee: employeeName,
    tool: "workspace.write",
    file: safeName,
    path: filePath
  };
}
