import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canUseTool } from "./permissions.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const workspaceRoot = path.join(projectRoot, "workspace");

const MAX_FILES = 12;
const MAX_FILE_LENGTH = 20000;
const MAX_TOTAL_LENGTH = 100000;

const ALLOWED_EXTENSIONS = new Set([
  ".html", ".css", ".js", ".json", ".md", ".txt", ".svg"
]);

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative === "" ||
    (relative !== ".." &&
     !relative.startsWith(".." + path.sep) &&
     !path.isAbsolute(relative));
}

function validateWorkspace(workspaceDir) {
  const rootStat = fs.lstatSync(workspaceRoot);

  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("Workspace root must be a real directory");
  }

  const rootReal = fs.realpathSync(workspaceRoot);
  const requested = path.resolve(workspaceDir);
  const targetStat = fs.lstatSync(requested);

  if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
    throw new Error("Workspace directory must be a real directory");
  }

  const targetReal = fs.realpathSync(requested);

  if (!isInside(rootReal, targetReal)) {
    throw new Error("Workspace directory is outside the allowed workspace directory");
  }

  return targetReal;
}

function validateFiles(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) {
    throw new Error("Project must contain between 1 and 12 files");
  }

  const seen = new Set();
  let totalLength = 0;

  return files.map((file) => {
    if (!file || typeof file !== "object" || Array.isArray(file)) {
      throw new Error("Each project file must be an object");
    }

    const name = file.path;
    const content = file.content;

    if (
      typeof name !== "string" ||
      name.length > 80 ||
      name === "." ||
      name === ".." ||
      path.basename(name) !== name ||
      name.includes("/") ||
      name.includes("\\") ||
      name.includes("\0") ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name)
    ) {
      throw new Error("Invalid project filename");
    }

    if (!ALLOWED_EXTENSIONS.has(path.extname(name).toLowerCase())) {
      throw new Error("Unsupported project file extension");
    }

    if (seen.has(name)) {
      throw new Error("Duplicate project filename");
    }
    seen.add(name);

    if (typeof content !== "string" || content.length > MAX_FILE_LENGTH) {
      throw new Error("Project file content must be text up to 20000 characters");
    }

    totalLength += content.length;

    if (totalLength > MAX_TOTAL_LENGTH) {
      throw new Error("Project exceeds the 100000 character total limit");
    }

    return { name, content };
  });
}

export function validateProjectFiles(files) {
  validateFiles(files);
  return true;
}

export function writeProjectFiles(employeeName, workspaceDir, files) {
  if (!canUseTool(employeeName, "workspace.write")) {
    throw new Error(`Permission denied: ${employeeName} cannot use workspace.write`);
  }

  const directory = validateWorkspace(workspaceDir);
  const validatedFiles = validateFiles(files);
  const created = [];

  try {
    for (const file of validatedFiles) {
      const destination = path.join(directory, file.name);
      const flags =
        fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        (fs.constants.O_NOFOLLOW || 0);

      let descriptor;

      try {
        descriptor = fs.openSync(destination, flags, 0o600);
        const stat = fs.fstatSync(descriptor);

        created.push({
          destination,
          dev: stat.dev,
          ino: stat.ino
        });

        fs.writeFileSync(descriptor, file.content, "utf8");
        fs.fsyncSync(descriptor);
      } finally {
        if (descriptor !== undefined) {
          fs.closeSync(descriptor);
        }
      }
    }
  } catch (error) {
    for (const item of created.reverse()) {
      try {
        const current = fs.lstatSync(item.destination);

        if (
          current.isFile() &&
          !current.isSymbolicLink() &&
          current.dev === item.dev &&
          current.ino === item.ino
        ) {
          fs.unlinkSync(item.destination);
        }
      } catch {
        // Original write error is preserved.
      }
    }

    if (error?.code === "EEXIST" || error?.code === "ELOOP") {
      throw new Error("File already exists or is a symbolic link; overwrite is blocked");
    }

    throw error;
  }

  return {
    ok: true,
    employee: employeeName,
    tool: "workspace.write",
    files: created.map((item) => ({
      file: path.basename(item.destination),
      path: item.destination
    }))
  };
}
