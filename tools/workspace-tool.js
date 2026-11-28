import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canUseTool } from "./permissions.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

export function writeWorkspaceFile(employeeName, workspaceDir, fileName, content) {
  if (!canUseTool(employeeName, "workspace.write")) {
    throw new Error(`Permission denied: ${employeeName} cannot use workspace.write`);
  }

  const root = path.join(projectRoot, "workspace");

  let rootReal;
  try {
    const rootStat = fs.lstatSync(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new Error("Workspace root must be a real directory.");
    }
    rootReal = fs.realpathSync(root);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Workspace directory does not exist.");
    }
    throw error;
  }

  const targetDir = path.resolve(workspaceDir);

  if (targetDir !== root && !targetDir.startsWith(root + path.sep)) {
    throw new Error("Workspace path is outside the allowed workspace directory.");
  }

  let targetStat;
  let targetReal;
  try {
    targetStat = fs.lstatSync(targetDir);
    targetReal = fs.realpathSync(targetDir);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Workspace directory does not exist.");
    }
    throw error;
  }

  if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
    throw new Error("Workspace directory must not be a symbolic link.");
  }

  if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) {
    throw new Error("Workspace path is outside the allowed workspace directory.");
  }

  const safeName = String(fileName ?? "");
  if (
    !safeName ||
    safeName !== path.basename(safeName) ||
    safeName === "." ||
    safeName === ".." ||
    safeName.includes("\0") ||
    safeName.includes("/") ||
    safeName.includes("\\")
  ) {
    throw new Error("Invalid workspace filename.");
  }

  const filePath = path.join(targetReal, safeName);

  try {
    fs.lstatSync(filePath);
    throw new Error("File already exists; overwrite is blocked.");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  let fd;
  let createdFile = false;
  let createdStat;
  let primaryError;

  try {
    const flags =
      fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW || 0);

    fd = fs.openSync(filePath, flags, 0o600);
    createdFile = true;
    fs.writeFileSync(fd, String(content), { encoding: "utf8" });
    createdStat = fs.fstatSync(fd);
  } catch (error) {
    primaryError = error;

    if (createdFile && fd !== undefined) {
      try {
        const openedStat = fs.fstatSync(fd);
        const currentStat = fs.lstatSync(filePath);

        if (
          !currentStat.isSymbolicLink() &&
          openedStat.dev === currentStat.dev &&
          openedStat.ino === currentStat.ino
        ) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Preserve the original write error if cleanup is unavailable.
      }
    }

    if (error.code === "EEXIST" || error.code === "ELOOP") {
      primaryError = new Error(
        "File already exists or is a symbolic link; overwrite is blocked."
      );
      throw primaryError;
    }
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch (closeError) {
        if (!primaryError) {
          primaryError = closeError;

          if (createdFile && createdStat) {
            try {
              const currentStat = fs.lstatSync(filePath);

              if (
                !currentStat.isSymbolicLink() &&
                createdStat.dev === currentStat.dev &&
                createdStat.ino === currentStat.ino
              ) {
                fs.unlinkSync(filePath);
              }
            } catch {
              // Preserve the close error if cleanup is unavailable.
            }
          }

          throw closeError;
        }
      }
    }
  }

  return {
    ok: true,
    employee: employeeName,
    tool: "workspace.write",
    file: safeName,
    path: filePath
  };
}
