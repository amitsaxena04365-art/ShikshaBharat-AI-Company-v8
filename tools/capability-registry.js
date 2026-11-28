import fs from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registryPath = path.join(root, "data", "capabilities.json");

export function getCapabilities() {
  const data = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  if (!Array.isArray(data)) {
    throw new Error("Capability registry must contain a JSON array.");
  }
  return data;
}

export function addPlannedCapability(input = {}) {
  const id = String(input.id || "").trim().toLowerCase();
  const name = String(input.name || "").trim();
  const category = String(input.category || "").trim();
  const description = String(input.description || "").trim();

  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(id)) {
    throw new Error("Invalid ID: use 3-80 lowercase letters, numbers, dots, underscores or hyphens.");
  }
  if (!name || name.length > 100) {
    throw new Error("Name is required and must be at most 100 characters.");
  }
  if (!category || category.length > 60) {
    throw new Error("Category is required and must be at most 60 characters.");
  }
  if (!description || description.length > 500) {
    throw new Error("Description is required and must be at most 500 characters.");
  }

  const items = getCapabilities();
  if (items.some(item => item.id === id)) {
    const error = new Error("Capability ID already exists.");
    error.code = "DUPLICATE_CAPABILITY";
    throw error;
  }

  const item = {
    id,
    name,
    category,
    description,
    status: "planned",
    requiresApproval: true,
    source: "admin-proposed",
    createdAt: new Date().toISOString()
  };

  const updated = [...items, item];
  const serialized = JSON.stringify(updated, null, 2) + "\n";
  let lastError;

  for (let attempt = 0; attempt < 5; attempt++) {
    const tempPath =
      registryPath + ".tmp-" + process.pid + "-" +
      randomBytes(12).toString("hex");
    let fd;

    try {
      fd = fs.openSync(tempPath, "wx", 0o600);
      fs.writeFileSync(fd, serialized, "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;

      fs.renameSync(tempPath, registryPath);
      return item;
    } catch (error) {
      lastError = error;

      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }

      try { fs.unlinkSync(tempPath); } catch {}

      if (error.code !== "EEXIST") {
        throw error;
      }
    }
  }

  throw lastError || new Error("Could not create a unique temporary registry file.");
}
