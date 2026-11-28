import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const TEST_GROUPS = Object.freeze({
  "project-regression": Object.freeze([
    "api-security.test.js",
    "approval-workspace-safety.test.js",
    "capability-discovery.test.js",
    "capability-safety.test.js",
    "mission-store.test.js",
    "self-audit-validation.test.js",
    "self-improvement.test.js",
    "test-result-registry.test.js",
    "trusted-test-runner.test.js"
  ]),
  "mission-store": Object.freeze([
    "mission-store.test.js"
  ]),
  "workspace-safety": Object.freeze([
    "approval-workspace-safety.test.js"
  ]),
  "capability-safety": Object.freeze([
    "capability-discovery.test.js",
    "capability-safety.test.js",
    "self-audit-validation.test.js",
    "self-improvement.test.js",
    "test-result-registry.test.js"
  ])
});

const records = new Map();
const running = new Set();
const TIMEOUT_MS = 120_000;
const MAX_OUTPUT_CHARS = 32_000;

function saveResult(testId, exitCode) {
  const result = Object.freeze({
    testId,
    status: exitCode === 0 ? "passed" : "failed",
    exitCode,
    timestamp: new Date().toISOString()
  });

  records.set(testId, result);
  return { ...result };
}

function limitedEnvironment() {
  const allowed = [
    "PATH", "HOME", "TMPDIR", "TMP", "TEMP",
    "LANG", "LC_ALL", "TZ", "ANDROID_ROOT",
    "ANDROID_DATA"
  ];

  const env = {};
  for (const key of allowed) {
    if (typeof process.env[key] === "string") {
      env[key] = process.env[key];
    }
  }
  // Pass Termux's preload only when every entry is a real file
  // located inside the active Termux PREFIX/lib directory.
  const preload = process.env.LD_PRELOAD;
  const prefix = process.env.PREFIX;

  if (typeof preload === "string" && preload.length > 0 &&
      typeof prefix === "string" && path.isAbsolute(prefix)) {
    const libDir = path.resolve(prefix, "lib");
    const entries = preload.split(":");

    const safePreload = entries.length > 0 && entries.every(entry => {
      if (!entry || !path.isAbsolute(entry)) return false;

      const resolved = path.resolve(entry);
      if (resolved === libDir || !resolved.startsWith(libDir + path.sep)) {
        return false;
      }

      try {
        return fs.statSync(resolved).isFile();
      } catch {
        return false;
      }
    });

    if (safePreload) env.LD_PRELOAD = preload;
  }

  return env;
}

export function getAllowedTestIds() {
  return Object.keys(TEST_GROUPS);
}

export function getTestResult(testId) {
  const result = records.get(testId);
  return result ? { ...result } : null;
}

export function listTestResults() {
  return [...records.values()].map(result => ({ ...result }));
}

function runOneFile(file, appendOutput) {
  const absoluteFile = path.join(PROJECT_ROOT, "tests", file);

  return new Promise(resolve => {
    let settled = false;
    let timedOut = false;
    let spawnError = null;
    let forceKillTimer;

    let child;

    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      resolve({ file, ...result });
    };

    const timeout = setTimeout(() => {
      timedOut = true;
      child?.kill("SIGTERM");

      forceKillTimer = setTimeout(() => {
        child?.kill("SIGKILL");
      }, 3000);

      forceKillTimer.unref?.();
    }, TIMEOUT_MS);

    try {
      child = spawn(process.execPath, [absoluteFile], {
        cwd: PROJECT_ROOT,
        env: limitedEnvironment(),
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });

      child.stdout.on("data", chunk => appendOutput(file, chunk));
      child.stderr.on("data", chunk => appendOutput(file, chunk));

      child.once("error", error => {
        spawnError = error.message;
      });

      child.once("close", (code, signal) => {
        let exitCode;

        if (timedOut) {
          exitCode = 124;
        } else if (spawnError) {
          exitCode = 125;
        } else if (Number.isInteger(code)) {
          exitCode = code;
        } else {
          exitCode = 126;
        }

        finish({
          exitCode,
          timedOut,
          signal: signal ?? null,
          spawnError
        });
      });
    } catch (error) {
      finish({
        exitCode: 125,
        timedOut: false,
        signal: null,
        spawnError: error.message
      });
    }
  });
}

export async function runTrustedTest(testId) {
  if (
    typeof testId !== "string" ||
    !Object.hasOwn(TEST_GROUPS, testId)
  ) {
    throw new Error("Test ID is not allowlisted.");
  }

  if (running.has(testId)) {
    throw new Error("This test ID is already running.");
  }

  running.add(testId);

  let output = "";
  let truncated = false;

  const appendOutput = (file, chunk) => {
    const value = String(chunk);
    const labelled = `[${file}] ${value}`;
    const remaining = MAX_OUTPUT_CHARS - output.length;

    if (remaining > 0) {
      output += labelled.slice(0, remaining);
    }
    if (labelled.length > remaining) {
      truncated = true;
    }
  };

  try {
    const fileResults = [];

    for (const file of TEST_GROUPS[testId]) {
      const result = await runOneFile(file, appendOutput);
      fileResults.push(result);
    }

    const failed = fileResults.find(result => result.exitCode !== 0);
    const exitCode = failed ? failed.exitCode : 0;
    const saved = saveResult(testId, exitCode);

    return {
      ...saved,
      timedOut: fileResults.some(result => result.timedOut),
      output,
      truncated,
      files: fileResults
    };
  } finally {
    running.delete(testId);
  }
}
