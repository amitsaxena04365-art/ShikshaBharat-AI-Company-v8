import fs from "node:fs";
import path from "node:path";

const inputPath = "data/employees.json";
const outputPath = "data/generated-employees.json";

const departments = [
{ name: "Leadership & Planning", roles: ["Strategy Planner", "Project Coordinator", "Requirements Analyst", "Delivery Planner", "Risk Analyst"] },
{ name: "Product & UX", roles: ["Product Designer", "UX Researcher", "UI Designer", "Accessibility Analyst", "Design Systems Specialist"] },
{ name: "Frontend Engineering", roles: ["Frontend Engineer", "JavaScript Engineer", "CSS Specialist", "Dashboard Engineer", "Web Performance Analyst"] },
{ name: "Backend Engineering", roles: ["API Engineer", "Node.js Engineer", "Database Designer", "Integration Engineer", "Backend Reliability Analyst"] },
{ name: "AI & Machine Learning", roles: ["AI Integration Engineer", "Prompt Designer", "Evaluation Engineer", "Model Operations Analyst", "AI Safety Analyst"] },
{ name: "Mobile App Engineering", roles: ["Android Engineer", "Mobile UI Engineer", "App Integration Engineer", "Offline Experience Engineer", "Mobile Performance Analyst"] },
{ name: "QA & Testing", roles: ["Test Engineer", "Regression Tester", "API Test Engineer", "Accessibility Tester", "Release Quality Analyst"] },
{ name: "Security & Reliability", roles: ["Security Reviewer", "Dependency Auditor", "Privacy Analyst", "Reliability Engineer", "Threat Modeling Analyst"] },
{ name: "DevOps & Cloud", roles: ["Build Engineer", "Cloud Planner", "Deployment Engineer", "Monitoring Engineer", "Infrastructure Analyst"] },
{ name: "Research & Documentation", roles: ["Technical Writer", "Documentation Engineer", "Research Analyst", "Knowledge Curator", "Developer Educator"] }
];

function main() {
if (!fs.existsSync(inputPath)) throw new Error("Missing ${inputPath}");
if (fs.existsSync(outputPath)) throw new Error("${outputPath} already exists; refusing to overwrite it.");

const original = JSON.parse(fs.readFileSync(inputPath, "utf8"));
if (!Array.isArray(original) || original.length !== 52) {
throw new Error("Expected the original 52 employee records; no output written.");
}

const ids = original.map(e => e.id);
if (ids.some(id => !Number.isInteger(id)) || new Set(ids).size !== ids.length) {
throw new Error("Original employee IDs are invalid or duplicated.");
}

const existingNames = new Set(original.map(e => e.name));
const startId = Math.max(...ids) + 1;
const generated = [];
let id = startId;

for (const department of departments) {
for (const role of department.roles) {
for (let specialtyIndex = 1; specialtyIndex <= 10; specialtyIndex++) {
        const name = role + " " + String(specialtyIndex).padStart(2, "0");
if (existingNames.has(name)) throw new Error("Name collision: ${name}");
existingNames.add(name);

    generated.push({
      id: id++,
      name,
      mission: `Handle ${role.toLowerCase()} responsibilities in ${department.name}, produce reviewable work artifacts, document assumptions, and hand off results for human review.`,
      department: department.name,
      role,
      specialty: `${role} - specialization ${specialtyIndex}`,
      capabilities: ["planning", "documentation", "review"],
      version: 1,
      profileType: "template"
    });
  }
}

}

if (generated.length !== 500) throw new Error("Expected 500 generated profiles, got ${generated.length}");
if (new Set(generated.map(e => e.id)).size !== generated.length) throw new Error("Generated IDs are duplicated.");
if (generated.some(e => !e.name || !e.mission || !e.department || !e.role)) {
throw new Error("A generated profile is missing a required field.");
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(generated, null, 2) + "\n", { flag: "wx" });
console.log("Created ${outputPath}");
console.log("Original profiles preserved: ${original.length}");
console.log("Generated profiles: ${generated.length}");
console.log("Departments: ${departments.length}");
console.log("Generated ID range: ${generated[0].id}-${generated.at(-1).id}");
console.log("Note: these are profile templates, not 500 running AI models.");
}

main();
