import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const workspaceRoot = path.join(projectRoot, "workspace");

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getWorkspaceRoot() {
  let stat;

  try {
    stat = fs.lstatSync(workspaceRoot);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Workspace directory does not exist.");
    }
    throw error;
  }

  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error("Workspace root must be a real directory.");
  }

  return fs.realpathSync(workspaceRoot);
}

function validateRunId(runId) {
  if (typeof runId !== "string" || !UUID_V4.test(runId)) {
    throw new Error("Invalid run ID.");
  }
}

function getRunDirectory(runId, runDir) {
  validateRunId(runId);

  const rootReal = getWorkspaceRoot();
  const expectedDir = path.join(workspaceRoot, runId);

  if (
    typeof runDir !== "string" ||
    path.resolve(runDir) !== expectedDir
  ) {
    throw new Error("Invalid run workspace path.");
  }

  let stat;
  let realDir;

  try {
    stat = fs.lstatSync(expectedDir);
    realDir = fs.realpathSync(expectedDir);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Run workspace does not exist.");
    }
    throw error;
  }

  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error("Run workspace must be a real directory.");
  }

  if (path.dirname(realDir) !== rootReal) {
    throw new Error("Run workspace is outside the allowed workspace.");
  }

  return realDir;
}

export function createRunWorkspace(runId) {
  validateRunId(runId);

  const rootReal = getWorkspaceRoot();
  const runDir = path.join(workspaceRoot, runId);

  fs.mkdirSync(runDir, { mode: 0o700 });

  const stat = fs.lstatSync(runDir);
  const realDir = fs.realpathSync(runDir);

  if (
    stat.isSymbolicLink() ||
    !stat.isDirectory() ||
    path.dirname(realDir) !== rootReal
  ) {
    throw new Error("Created run workspace failed safety validation.");
  }

  return realDir;
}

export function writeRunArtifact(runId, runDir, fileName, data) {
  const targetDir = getRunDirectory(runId, runDir);
  const safeName = String(fileName ?? "");

  if (
    safeName !== "FINAL-REPORT.json" &&
    !/^T\d{3}-[A-Za-z0-9-]{1,120}\.json$/.test(safeName)
  ) {
    throw new Error("Invalid run artifact filename.");
  }

  const content = JSON.stringify(data, null, 2);

  if (typeof content !== "string") {
    throw new Error("Invalid artifact content.");
  }

  const filePath = path.join(targetDir, safeName);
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

    fs.writeFileSync(fd, content, { encoding: "utf8" });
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
        // Preserve the original write error.
      }
    }

    if (error.code === "EEXIST" || error.code === "ELOOP") {
      throw new Error(
        "Artifact already exists or is a symbolic link; overwrite is blocked."
      );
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
              // Preserve the original close error.
            }
          }

          throw closeError;
        }
      }
    }
  }

  return {
    ok: true,
    runId,
    file: safeName,
    path: filePath
  };
}
