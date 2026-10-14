import fs from "node:fs";

const file = "scripts/generate-employees.js";
const source = fs.readFileSync(file, "utf8");
const lines = source.split("\n");
const index = lines.findIndex(line => line.includes("const name ="));

if (index === -1) {
console.error("ERROR: const name line not found.");
process.exit(1);
}

lines[index] = '        const name = "${role} ${String(specialtyIndex).padStart(2, "0")}";';
fs.writeFileSync(file, lines.join("\n"));
console.log("Fixed line:", lines[index]);
