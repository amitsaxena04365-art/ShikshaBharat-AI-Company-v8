import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPreviewApp } from "./tools/project-preview-server.js";
import { getMission } from "./tools/mission-store.js";
import { validateProjectWorkspace } from "./tools/project-validator.js";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.join(projectRoot, "workspace");

export function createLocalPreviewServer() {
  const app = createPreviewApp({
    getMission,
    validateProjectWorkspace,
    workspaceRoot
  });

  const rawPort = process.env.PREVIEW_PORT || "3001";
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PREVIEW_PORT must be a valid port from 1 to 65535.");
  }

  return app.listen(port, "127.0.0.1", () => {
    console.log(`Local project preview: http://127.0.0.1:${port}`);
    console.log("Network binding: 127.0.0.1 only");
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const server = createLocalPreviewServer();

  server.on("error", error => {
    console.error("Preview server could not start:", error.message);
    process.exitCode = 1;
  });
}
