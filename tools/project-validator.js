import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const workspaceRoot = path.join(projectRoot, "workspace");

const ALLOWED_EXTENSIONS = new Set([
  ".html", ".css", ".js", ".json", ".md", ".txt", ".svg"
]);

const MAX_FILES = 12;
const MAX_FILE_SIZE = 20000;
const MAX_TOTAL_SIZE = 100000;

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative === "" ||
    (relative !== ".." &&
     !relative.startsWith(".." + path.sep) &&
     !path.isAbsolute(relative));
}

function validateDirectory(workspaceDir) {
  const rootStat = fs.lstatSync(workspaceRoot);

  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("Workspace root must be a real directory");
  }

  const rootReal = fs.realpathSync(workspaceRoot);
  const requested = path.resolve(workspaceDir);
  const targetStat = fs.lstatSync(requested);

  if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
    throw new Error("Workspace must be a real directory");
  }

  const targetReal = fs.realpathSync(requested);

  if (!isInside(rootReal, targetReal) || targetReal === rootReal) {
    throw new Error("Workspace directory is outside the allowed workspace");
  }

  return targetReal;
}

function readRegularFileNoFollow(fullPath, expectedStat) {
  const noFollow = fs.constants.O_NOFOLLOW;

  if (typeof noFollow !== "number") {
    throw new Error("Safe file opening is not supported on this platform");
  }

  const descriptor = fs.openSync(
    fullPath,
    fs.constants.O_RDONLY | noFollow
  );

  try {
    const opened = fs.fstatSync(descriptor);

    if (
      !opened.isFile() ||
      opened.dev !== expectedStat.dev ||
      opened.ino !== expectedStat.ino
    ) {
      throw new Error("File changed during validation");
    }

    if (opened.size > MAX_FILE_SIZE) {
      throw new Error("File exceeds size limit");
    }

    const content = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);

    if (
      !after.isFile() ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs ||
      content.length !== after.size
    ) {
      throw new Error("File changed while being validated");
    }

    return {
      content: content.toString("utf8"),
      sha256: crypto.createHash("sha256").update(content).digest("hex")
    };
  } finally {
    fs.closeSync(descriptor);
  }
}

function localReference(value) {
  const ref = value.trim();

  if (/^javascript\s*:/i.test(ref)) {
    return { invalid: true, name: ref };
  }

  if (
    !ref ||
    ref.startsWith("#") ||
    ref.startsWith("//") ||
    /^(https?:|data:|mailto:|tel:)/i.test(ref)
  ) {
    return null;
  }

  const clean = ref.split(/[?#]/, 1)[0];

  if (!clean || clean.startsWith("/") || clean.includes("\\")) {
    return null;
  }

  if (path.basename(clean) !== clean || clean === "." || clean === "..") {
    return { invalid: true, name: clean };
  }

  return { name: clean };
}

export function validateProjectWorkspace(workspaceDir) {
  const directory = validateDirectory(workspaceDir);
  const entries = fs.readdirSync(directory, { withFileTypes: true });

  const errors = [];
  const warnings = [];
  const files = [];
  let totalSize = 0;

  if (entries.length > MAX_FILES) {
    errors.push(`Project contains more than ${MAX_FILES} files.`);
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile()) {
      errors.push(`Unsupported directory entry: ${entry.name}`);
      continue;
    }

    const extension = path.extname(entry.name).toLowerCase();

    if (!ALLOWED_EXTENSIONS.has(extension)) {
      errors.push(`Unsupported file type: ${entry.name}`);
      continue;
    }

    const fullPath = path.join(directory, entry.name);
    const stat = fs.lstatSync(fullPath);

    if (!stat.isFile() || stat.isSymbolicLink()) {
      errors.push(`Not a regular file: ${entry.name}`);
      continue;
    }

    if (stat.size > MAX_FILE_SIZE) {
      errors.push(`File exceeds size limit: ${entry.name}`);
      continue;
    }

    totalSize += stat.size;

    if (totalSize > MAX_TOTAL_SIZE) {
      errors.push("Project exceeds the 100000 byte total limit.");
      break;
    }

    const readResult = readRegularFileNoFollow(fullPath, stat);

    files.push({
      name: entry.name,
      content: readResult.content,
      sha256: readResult.sha256
    });
  }

  if (files.length > MAX_FILES) {
    errors.push(`Project contains more than ${MAX_FILES} supported files.`);
  }

  const names = new Set(files.map(file => file.name));
  const html = files.find(file => file.name === "index.html");

  if (!html) {
    errors.push("Required entry file index.html is missing.");
  } else {
    if (!/<html(?:\s|>)/i.test(html.content)) {
      errors.push("index.html is missing the html element.");
    }

    if (!/<body(?:\s|>)/i.test(html.content)) {
      errors.push("index.html is missing the body element.");
    }

    if (!/<title(?:\s|>)/i.test(html.content)) {
      warnings.push("index.html does not contain a title element.");
    }

    const references = [
      ...html.content.matchAll(
        /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi
      ),
      ...html.content.matchAll(
        /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi
      )
    ];

    for (const match of references) {
      const ref = localReference(match[1]);

      if (!ref) continue;

      if (ref.invalid) {
        errors.push(`Unsafe local asset reference: ${match[1]}`);
      } else if (!names.has(ref.name)) {
        errors.push(`Referenced local file is missing: ${ref.name}`);
      }
    }
  }


  // Parse JSON files without executing project code.
  for (const file of files) {
    if (path.extname(file.name).toLowerCase() !== ".json") continue;

    try {
      JSON.parse(file.content);
    } catch {
      errors.push(`Invalid JSON file: ${file.name}`);
    }
  }

  // Check local CSS url() and @import references without loading assets.
  for (const file of files) {
    if (path.extname(file.name).toLowerCase() !== ".css") continue;

    const references = new Set();

    for (const match of file.content.matchAll(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
    )) {
      references.add(match[2].trim());
    }

    for (const match of file.content.matchAll(
      /@import\s+["']([^"']+)["']/gi
    )) {
      references.add(match[1].trim());
    }

    for (const value of references) {
      const ref = localReference(value);

      if (!ref) continue;

      if (ref.invalid) {
        errors.push(`Unsafe CSS asset reference in ${file.name}: ${value}`);
      } else if (!names.has(ref.name)) {
        errors.push(`Referenced CSS asset is missing: ${ref.name}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    status: errors.length === 0 ? "passed" : "failed",
    filesChecked: files.length,
    totalBytes: totalSize,
    codeExecuted: false,
    deployed: false,
    errors,
    warnings,
    files: files.map(file => file.name),
    fileHashes: Object.fromEntries(
      files.map(file => [file.name, file.sha256])
    )
  };
}
