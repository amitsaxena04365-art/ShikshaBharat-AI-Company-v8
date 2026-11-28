import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SAFE_FILE =
  /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8"
};

const ALLOWED_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

function sameNames(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;

  const left = [...a].sort();
  const right = [...b].sort();

  return left.length === right.length &&
    left.every((name, index) => name === right[index]);
}

function sameHashes(a, b, names) {
  if (!a || !b ||
      typeof a !== "object" || typeof b !== "object" ||
      Array.isArray(a) || Array.isArray(b)) return false;

  const expected = [...names].sort();
  const keys = Object.keys(a).sort();

  if (keys.length !== expected.length ||
      keys.some((name, index) => name !== expected[index])) {
    return false;
  }

  for (const name of expected) {
    if (typeof a[name] !== "string" ||
        !/^[a-f0-9]{64}$/.test(a[name]) ||
        a[name] !== b[name]) return false;
  }

  return true;
}

function sendDenied(res) {
  return res.status(404).type("text/plain").send("Preview unavailable.");
}

export function createPreviewApp({
  getMission,
  validateProjectWorkspace,
  workspaceRoot
}) {
  if (typeof getMission !== "function" ||
      typeof validateProjectWorkspace !== "function" ||
      typeof workspaceRoot !== "string") {
    throw new TypeError("Preview server dependencies are required.");
  }

  const root = path.resolve(workspaceRoot);
  const app = express();

  app.disable("x-powered-by");

  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self' data: blob:; " +
        "script-src 'self' 'unsafe-inline'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "font-src 'self' data:; " +
        "connect-src 'none'; " +
        "object-src 'none'; " +
        "base-uri 'none'; " +
        "form-action 'none'; " +
        "frame-ancestors 'none'; " +
        "sandbox allow-scripts; " +
        "frame-src 'none'; " +
        "worker-src 'none'"
    });
    next();
  });

  app.get(
    /^\/preview\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/(.*))?$/i,
    (req, res) => {
      let fd;

      try {
        const missionId = req.params[0];
        const requestedFile = req.params[1] || "index.html";

        if (!UUID_V4.test(missionId) ||
            !SAFE_FILE.test(requestedFile) ||
            requestedFile.includes("..") ||
            requestedFile.includes("/") ||
            requestedFile.includes("\\")) {
          return sendDenied(res);
        }

        const extension = path.extname(requestedFile).toLowerCase();

        if (!ALLOWED_EXTENSIONS.has(extension)) {
          return sendDenied(res);
        }

        const mission = getMission(missionId);

        if (!mission ||
            mission.id !== missionId ||
            mission.status !== "approved" ||
            !mission.projectResult ||
            mission.projectResult.status !== "project_created" ||
            mission.projectResult.workspaceId !== missionId ||
            !mission.projectValidation ||
            mission.projectValidation.status !== "passed" ||
            mission.projectValidation.ok !== true) {
          return sendDenied(res);
        }

        const expectedFiles = mission.projectResult.files
          ?.map(item => item?.file);

        const validatedFiles = mission.projectValidation.files;
        const savedHashes = mission.projectValidation.fileHashes;

        if (!sameNames(expectedFiles, validatedFiles) ||
            !expectedFiles?.includes(requestedFile) ||
            !sameHashes(savedHashes, savedHashes, validatedFiles)) {
          return sendDenied(res);
        }

        const rootStat = fs.lstatSync(root);
        if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
          return sendDenied(res);
        }

        const workspace = path.join(root, missionId);
        const workspaceStat = fs.lstatSync(workspace);

        if (!workspaceStat.isDirectory() ||
            workspaceStat.isSymbolicLink()) {
          return sendDenied(res);
        }

        const realRoot = fs.realpathSync(root);
        const realWorkspace = fs.realpathSync(workspace);

        if (path.dirname(realWorkspace) !== realRoot) {
          return sendDenied(res);
        }

        // Revalidate the complete project before every file response.
        const validation = validateProjectWorkspace(workspace);

        if (!validation.ok ||
            validation.status !== "passed" ||
            validation.codeExecuted !== false ||
            !sameNames(expectedFiles, validation.files) ||
            !sameHashes(savedHashes, validation.fileHashes, validatedFiles)) {
          return sendDenied(res);
        }

        const filePath = path.join(workspace, requestedFile);
        const fileStat = fs.lstatSync(filePath);

        if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
          return sendDenied(res);
        }

        // Do not follow a symlink if the file changes between checks.
        fd = fs.openSync(
          filePath,
          fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
        );

        const openedStat = fs.fstatSync(fd);

        if (!openedStat.isFile() ||
            openedStat.dev !== fileStat.dev ||
            openedStat.ino !== fileStat.ino ||
            openedStat.size !== fileStat.size ||
            openedStat.size > 20000) {
          fs.closeSync(fd);
          fd = undefined;
          return sendDenied(res);
        }

        const content = fs.readFileSync(fd);
        const afterReadStat = fs.fstatSync(fd);

        fs.closeSync(fd);
        fd = undefined;

        if (
          content.length !== openedStat.size ||
          afterReadStat.dev !== openedStat.dev ||
          afterReadStat.ino !== openedStat.ino ||
          afterReadStat.size !== openedStat.size ||
          afterReadStat.mtimeMs !== openedStat.mtimeMs ||
          afterReadStat.ctimeMs !== openedStat.ctimeMs
        ) {
          return sendDenied(res);
        }

        const actualHash = crypto
          .createHash("sha256")
          .update(content)
          .digest("hex");

        if (actualHash !== savedHashes[requestedFile]) {
          return sendDenied(res);
        }

        res.set("Content-Type", MIME_TYPES[extension]);
        return res.status(200).send(content);
      } catch {
        if (fd !== undefined) {
          try { fs.closeSync(fd); } catch {}
        }
        return sendDenied(res);
      }
    }
  );

  app.use((req, res) => sendDenied(res));

  return app;
}
