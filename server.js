import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { createFailedLoginLimiter } from "./tools/failed-login-limiter.js";
import {fileURLToPath} from "url";
import {writeWorkspaceFile} from "./tools/workspace-tool.js";
import {createRunWorkspace, writeRunArtifact} from "./tools/system-artifact-writer.js";
import {canUseTool, getEmployeePermissions} from "./tools/permissions.js";
import {requestApproval, getApproval, listApprovals, approveAction, rejectAction, claimApproval, releaseApprovalClaim, beginApprovalDecision, completeApprovalDecision} from "./tools/approval.js";
import {createAgentPlan} from "./tools/agent-planner.js";
import {getCapabilities, addPlannedCapability} from "./tools/capability-registry.js";
import {runGeminiToolCall} from "./tools/gemini-tool-caller.js";
import {getCandidates, addCandidate, reviewCandidate} from "./tools/capability-candidates.js";
import {recordCandidateSourceCheck} from "./tools/capability-candidates.js";
import { runSelfAudit } from "./tools/self-improvement-engine.js";
import { buildSelfImprovementPlan } from "./tools/self-improvement-planner.js";
import {
  startSelfImprovementCycle,
  listSelfImprovementCycles,
  getSelfImprovementCycle,
  runCycleTrustedTests
} from "./tools/self-improvement-cycle.js";
import {
  listMissions,
  getMission,
  createMission,
  attachMissionPlan,
  attachMissionAssignments,
  attachApprovalAndRequestReview,
  attachProjectResult,
  beginProjectExecution,
  releaseProjectExecution,
  attachProjectValidation,
  updateMissionStatus
} from "./tools/mission-store.js";
import {
  createMastermindPlanningService,
  validateMastermindPlanningRequest
} from "./tools/mastermind-planning-service.js";
import {checkOfficialSource} from "./tools/official-source-checker.js";
import {searchGitHubRepositories} from "./tools/capability-discovery.js";
import {proposeEmployeeAssignments} from "./tools/employee-task-dispatcher.js";
import { simulateApprovedMission, executeApprovedMission, executeApprovedProjectMission } from "./tools/employee-worker.js";
import { createProjectExecutionHandler } from "./tools/project-execution-handler.js";
import { validateProjectWorkspace } from "./tools/project-validator.js";
import { createDemoDraft, extractDemoHandoff } from "./tools/demo-planner.js";
import { createRunHistoryStore } from "./tools/run-history-store.js";
import { recoverApprovalDecisions } from "./tools/approval-recovery.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable("x-powered-by");

// Baseline security headers for the local web interface and API.
app.use((q, s, next) => {
  s.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  });
  next();
});

// Keep retained backup files on disk, but never serve them from /public.
app.use((q, s, next) => {
  const backupFilePattern =
    /\.(?:backup(?:[-.]|$)|before-[^/]*|[a-z0-9_-]+-backup(?:[-.]|$))/i;

  if (q.path.split("/").some(segment => backupFilePattern.test(segment))) {
    return s.sendStatus(404);
  }
  next();
});

app.use(express.json({limit:"1mb"}));
app.use(express.static(path.join(__dirname, "public")));
function env(){const p=path.join(__dirname,".env");if(!fs.existsSync(p))return;for(const l of fs.readFileSync(p,"utf8").split(/\r?\n/)){const s=l.trim(),i=s.indexOf("=");if(i>0&&!s.startsWith("#")&&process.env[s.slice(0,i)]===undefined)process.env[s.slice(0,i)]=s.slice(i+1).trim().replace(/^["']|["']$/g,"")}} env();

const runHistoryStore = createRunHistoryStore(
  process.env.RUN_HISTORY_STORE_PATH || path.join(__dirname, "data", "run-history.json")
);

const failedLoginLimiter = createFailedLoginLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 30,
  maxKeys: 1000
});

function requireAdmin(q, s, next) {
  const expected = process.env.ADMIN_TOKEN;
  const header = q.get('authorization') || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!expected || !supplied) {
    return s.status(401).json({error:'Admin authentication required.'});
  }
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const result = failedLoginLimiter.recordFailure(
      q.socket?.remoteAddress || "unknown"
    );
    if (!result.allowed) {
      s.set("Retry-After", String(result.retryAfterSeconds));
      return s.status(429).json({error:"Too many failed authentication attempts. Try again later."});
    }
    return s.status(401).json({error:'Invalid admin token.'});
  }
  failedLoginLimiter.reset(q.socket?.remoteAddress || "unknown");
  next();
}

const employees=JSON.parse(fs.readFileSync(path.join(__dirname,"data/employees.json"),"utf8"));
const generatedEmployees=JSON.parse(fs.readFileSync(path.join(__dirname,"data/generated-employees.json"),"utf8"));
const allEmployees=[...employees,...generatedEmployees];

// Only employees with explicit workspace.write permission are eligible
// for Mastermind assignment and artifact creation.
const workspaceEmployees = allEmployees.filter(employee =>
  canUseTool(employee.name, "workspace.write")
);
const availableEmployeeRoles = [...new Set(
  workspaceEmployees.map(employee => employee.role || employee.name)
)];
const runs=new Map();
const planMastermindMission = createMastermindPlanningService({
  getMission,
  createAgentPlan,
  attachMissionPlan
});
function artifact(r,n,d){writeRunArtifact(r.id,r.dir,n,d)}
function ev(r,e,status,extra={}){r.events.push({time:new Date().toISOString(),employee:e,status,...extra})}
function runHistoryRecord(r) {
  return {
    id: r.id,
    mode: r.mode,
    status: r.status,
    mission: r.mission,
    createdAt: r.createdAt,
    updatedAt: new Date().toISOString(),
    completedTasks: r.artifacts.length,
    totalTasks: r.totalTasks,
    events: r.events.map(event => ({
      time: event.time,
      employee: event.employee,
      status: event.status,
      ...(typeof event.artifact === "string" ? {artifact: event.artifact} : {})
    })),
    artifacts: [...r.artifacts]
  };
}
function persistRunHistory(r) {
  runHistoryStore.update(r.id, runHistoryRecord(r));
}
for (const previous of runHistoryStore.list()) {
  if (previous.status === "running") {
    runHistoryStore.update(previous.id, {
      ...previous,
      status: "interrupted",
      updatedAt: new Date().toISOString(),
      events: [...previous.events, {
        time: new Date().toISOString(),
        employee: "system",
        status: "interrupted"
      }]
    });
  }
}
function compact(x,n=6000){return String(x||"").slice(-n)}
function handoff(x){
 const text=String(x||"");
 const previous=text.indexOf("\nPREVIOUS TEAM CONTEXT\n");
 const current=previous>=0?text.slice(0,previous):text;
 const picked=[];
 for(const section of ["SUMMARY","DECISIONS","DELIVERABLES"]){
  const marker=section+"\n";
  const start=current.indexOf(marker);
  if(start<0)continue;
  let end=current.length;
  for(const other of ["SUMMARY","DECISIONS","DELIVERABLES","CEO MISSION","ROLE TASK","RISKS","NEXT_HANDOFF"]){
   if(other===section)continue;
   const pos=current.indexOf("\n"+other+"\n",start+marker.length);
   if(pos>=0&&pos<end)end=pos;
  }
  picked.push(current.slice(start,end).trim());
 }
 return picked.join("\n\n").slice(0,3000);
}
function outputText(x){return x?.output_text||x?.output?.flatMap(a=>a?.content||[]).map(a=>a?.text||"").filter(Boolean).join("\n")||""}
async function live(e,m,p){
 if(!process.env.GEMINI_API_KEY)throw Error("LIVE needs GEMINI_API_KEY in local .env.");
 const model=process.env.GEMINI_MODEL||"gemini-flash-lite-latest";
 const instructions=`You are ${e.name}, a specialized AI employee in ShikshaBharat AI Company. ${e.mission} Work only within this role. Never claim an external action was completed when it was not. Never expose secrets. Return exactly: SUMMARY, DECISIONS, DELIVERABLES, RISKS, NEXT_HANDOFF.`;
 const input=`CEO MISSION:\n${m}\n\nPREVIOUS TEAM CONTEXT:\n${compact(p,5000)}`;
 const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent",{
  method:"POST",
  headers:{"Content-Type":"application/json","x-goog-api-key":process.env.GEMINI_API_KEY},
  body:JSON.stringify({contents:[{parts:[{text:instructions+"\n\n"+input}]}],generationConfig:{maxOutputTokens:1200}}),
  signal:AbortSignal.timeout(30000)
 });
 if(!r.ok)throw Error("Gemini request failed ("+r.status+"). Check API key, model availability, quota, and API access.");
 const data=await r.json();
 return data.candidates?.[0]?.content?.parts?.map(x=>x.text||"").join("\n")||"No text returned.";
}
async function runCompany(m,mode,limit){
 const id=crypto.randomUUID(),dir=createRunWorkspace(id);
 const totalTasks=mode==="live"?Math.max(1,Math.min(limit,1)):52;
 const now=new Date().toISOString();
 const r={id,dir,mode,mission:m,events:[],artifacts:[],status:"running",totalTasks,createdAt:now};
 runs.set(id,r);
 runHistoryStore.create(runHistoryRecord(r));
 let prev="";
 for(const e of employees.slice(0,totalTasks)){
  ev(r,e.name,"started");
  persistRunHistory(r);
  try{
   const out=mode==="live"?await live(e,m,prev):createDemoDraft(e,m,prev);
   const f=`T${String(e.id).padStart(3,"0")}-${e.name.replace(/[^a-z0-9]+/gi,"-")}.json`;
   artifact(r,f,{taskId:e.id,employee:e.name,role:e.mission,output:out,mode});
   r.artifacts.push(f);
   prev=mode==="live"?handoff(out):extractDemoHandoff(out);
   ev(r,e.name,"completed",{artifact:f});
   persistRunHistory(r);
  }catch(x){
   console.error("Company employee task failed:", e.name, x?.message || "Unknown error");
   ev(r,e.name,"failed",{error:"Employee task failed. Check server logs for details."});
   r.status="failed";
   persistRunHistory(r);
   break;
  }
 }
 if(r.status!=="failed"){
  r.status="completed";
  artifact(r,"FINAL-REPORT.json",{runId:id,status:r.status,mode,completedTasks:r.artifacts.length,totalTasks:r.totalTasks,nextProductionStep:"Add permissioned tools and human approval gates before consequential external actions."});
  ev(r,"system","completed",{artifact:"FINAL-REPORT.json"});
 }
 persistRunHistory(r);
 return r;
}
app.get("/api/health",(q,s)=>s.json({ok:true,version:"8.0.0",liveConfigured:Boolean(process.env.GEMINI_API_KEY)}));
app.get("/api/runs", requireAdmin, (q,s) => {
  try {
    const records = runHistoryStore.list().map(record => ({
      runId: record.id,
      mode: record.mode,
      status: record.status,
      mission: record.mission,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      completedTasks: record.completedTasks,
      totalTasks: record.totalTasks
    }));
    s.set("Cache-Control", "no-store");
    return s.json({runs: records});
  } catch {
    return s.status(500).json({error: "Run history could not be read."});
  }
});
app.get("/api/runs/:id", requireAdmin, (q,s) => {
  try {
    const record = runHistoryStore.get(q.params.id);
    if (!record) return s.status(404).json({error: "Run not found."});
    s.set("Cache-Control", "no-store");
    return s.json({
      runId: record.id,
      mode: record.mode,
      status: record.status,
      mission: record.mission,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      completedTasks: record.completedTasks,
      totalTasks: record.totalTasks,
      events: record.events,
      artifacts: record.artifacts
    });
  } catch {
    return s.status(500).json({error: "Run history could not be read."});
  }
});
app.get("/api/employees",(q,s)=>s.json(employees));

app.get("/api/employees/all", (q, s) => {
  try {
    const generated = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, "data/generated-employees.json"),
        "utf8"
      )
    );

    if (!Array.isArray(generated)) {
      return s.status(500).json({ ok: false, error: "Generated profiles format invalid." });
    }

    s.set("Cache-Control", "no-store");
    return s.json({
      ok: true,
      originalCount: employees.length,
      generatedCount: generated.length,
      total: employees.length + generated.length,
      employees: [...employees, ...generated]
    });
  } catch {
    return s.status(500).json({
      ok: false,
      error: "Employee profiles load नहीं हो पाए।"
    });
  }
});


app.get("/api/services", (q, s) => {
  try {
    const services = JSON.parse(
      fs.readFileSync(path.join(__dirname, "data/services.json"), "utf8")
    );
    s.set("Cache-Control", "no-store");
    s.json({
      ok: true,
      total: services.length,
      categories: [...new Set(services.map(x => x.category))],
      services
    });
  } catch (err) {
    s.status(500).json({ ok: false, error: "Could not load services list." });
  }
});


const wikipediaRateLimits = new Map();
const WIKIPEDIA_RATE_WINDOW_MS = 60_000;
const WIKIPEDIA_RATE_MAX_REQUESTS = 20;
const WIKIPEDIA_RATE_MAX_IPS = 1000;

function consumeWikipediaRateLimit(ip, now = Date.now()) {
  for (const [key, entry] of wikipediaRateLimits) {
    if (now - entry.windowStart >= WIKIPEDIA_RATE_WINDOW_MS) {
      wikipediaRateLimits.delete(key);
    }
  }

  let entry = wikipediaRateLimits.get(ip);

  if (!entry) {
    if (wikipediaRateLimits.size >= WIKIPEDIA_RATE_MAX_IPS) {
      return { allowed: false, retryAfter: 60 };
    }

    entry = { windowStart: now, count: 0 };
    wikipediaRateLimits.set(ip, entry);
  }

  if (entry.count >= WIKIPEDIA_RATE_MAX_REQUESTS) {
    const remaining = WIKIPEDIA_RATE_WINDOW_MS - (now - entry.windowStart);
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil(remaining / 1000))
    };
  }

  entry.count += 1;
  return { allowed: true, retryAfter: 0 };
}

app.get("/api/research/wikipedia", async (q, s) => {
  const rateLimit = consumeWikipediaRateLimit(q.socket.remoteAddress || "unknown");
  if (!rateLimit.allowed) {
    s.set("Retry-After", String(rateLimit.retryAfter));
    return s.status(429).json({
      ok: false,
      error: "बहुत अधिक search requests। कृपया थोड़ी देर बाद कोशिश करें।"
    });
  }

  const term = String(q.query.q || "").trim().slice(0, 120);

  if (!term) {
    return s.status(400).json({
      ok: false,
      error: "Search query q आवश्यक है।"
    });
  }

  try {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("list", "search");
    url.searchParams.set("srsearch", term);
    url.searchParams.set("srlimit", "5");
    url.searchParams.set("format", "json");

    const response = await fetch(url, {
      headers: {
        "User-Agent": "ShikshaBharatAI/1.0 (student project)"
      },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      return s.status(502).json({
        ok: false,
        error: "Wikipedia सेवा ने HTTP " + response.status + " लौटाया।"
      });
    }

    const data = await response.json();
    const results = (data.query?.search || []).map(item => ({
      title: item.title,
      snippet: String(item.snippet || "").replace(/<[^>]*>/g, ""),
      pageUrl: "https://en.wikipedia.org/?curid=" + item.pageid
    }));

    s.set("Cache-Control", "no-store");
    return s.json({ ok: true, query: term, total: results.length, results });
  } catch {
    return s.status(502).json({
      ok: false,
      error: "Wikipedia से संपर्क नहीं हो पाया। थोड़ी देर बाद कोशिश करें।"
    });
  }
});

app.get("/api/tools/permissions", requireAdmin, (q,s) => {
  const employee = String(q.query.employee || "");
  if (!employees.some(e => e.name === employee)) {
    return s.status(404).json({error:"Employee not found."});
  }
  s.json({
    employee,
    permissions: getEmployeePermissions(employee),
    canWriteWorkspace: canUseTool(employee, "workspace.write")
  });
});




app.post("/api/capability-discovery/search", requireAdmin, async (q, s) => {
  const query = typeof q.body?.query === "string" ? q.body.query.trim() : "";

  if (
    query.length < 3 ||
    query.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(query)
  ) {
    return s.status(400).json({
      error: "Search query must contain 3 to 100 valid characters."
    });
  }

  try {
    const result = await searchGitHubRepositories(query);
    return s.json({
      ...result,
      warning: "Discovery only: repositories are unverified. Nothing was downloaded, installed, or executed."
    });
  } catch (err) {
    const limited = /HTTP (403|429)/.test(String(err?.message || ""));
    console.error("Capability discovery failed:", err?.message || "Unknown error");
    return s.status(limited ? 503 : 502).json({
      error: limited
        ? "GitHub search is rate-limited or unavailable. Try again later."
        : "Public repository search failed. No code was installed or executed."
    });
  }
});

app.get("/api/self-improvement/plan", requireAdmin, (q, s) => {
  try {
    return s.json(buildSelfImprovementPlan());
  } catch (err) {
    console.error("Self-improvement planning failed:", err.message);
    return s.status(500).json({
      error: "Planning failed. No project files were changed."
    });
  }
});

app.get("/api/self-improvement/audit", requireAdmin, (q, s) => {
  try {
    return s.json(runSelfAudit());
  } catch (err) {
    console.error("Self-audit failed:", err.message);
    return s.status(500).json({
      error: "Self-audit failed. No project files were changed."
    });
  }
});


app.post("/api/self-improvement/cycles", requireAdmin, (q, s) => {
  try {
    const cycle = startSelfImprovementCycle(q.body?.goal);
    return s.status(201).json(cycle);
  } catch (err) {
    if (err.code === "INVALID_GOAL") {
      return s.status(400).json({ error: err.message });
    }
    console.error("Cycle start failed:", err.message);
    return s.status(500).json({ error: "Could not start self-improvement cycle." });
  }
});

app.get("/api/self-improvement/cycles", requireAdmin, (q, s) => {
  try {
    return s.json({ cycles: listSelfImprovementCycles() });
  } catch (err) {
    console.error("Cycle list failed:", err.message);
    return s.status(500).json({ error: "Could not read cycles." });
  }
});

app.get("/api/self-improvement/cycles/:id", requireAdmin, (q, s) => {
  try {
    const cycle = getSelfImprovementCycle(q.params.id);
    return cycle ? s.json(cycle) : s.status(404).json({ error: "Cycle not found." });
  } catch (err) {
    console.error("Cycle status failed:", err.message);
    return s.status(500).json({ error: "Could not read cycle status." });
  }
});

app.post("/api/self-improvement/cycles/:id/test", requireAdmin, async (q, s) => {
  try {
    const cycle = await runCycleTrustedTests(q.params.id);
    return cycle ? s.json(cycle) : s.status(404).json({ error: "Cycle not found." });
  } catch (err) {
    if (err.code === "CYCLE_TEST_ALREADY_RUNNING") {
      return s.status(409).json({ error: "Trusted tests are already running for this cycle." });
    }
    console.error("Cycle tests failed:", err.message);
    return s.status(500).json({ error: "Trusted tests could not be completed." });
  }
});

app.get("/api/mastermind/missions", requireAdmin, (q, s) => {
  try {
    return s.json({ missions: listMissions() });
  } catch (err) {
    console.error("Mission list failed:", err.message);
    return s.status(500).json({ error: "Could not read missions." });
  }
});

app.post("/api/mastermind/missions", requireAdmin, (q, s) => {
  try {
    const item = createMission(q.body?.mission);
    return s.status(201).json(item);
  } catch (err) {
    if (err.code === "INVALID_MISSION") {
      return s.status(400).json({ error: err.message });
    }
    console.error("Mission creation failed:", err.message);
    return s.status(500).json({ error: "Could not save mission." });
  }
});

app.post("/api/mastermind/missions/:id/plan", requireAdmin, async (q, s) => {
  try {
    validateMastermindPlanningRequest({
      missionId: q.params.id,
      context: q.body?.context === undefined ? "" : q.body.context
    }, getMission);

    if (!process.env.GEMINI_API_KEY) {
      return s.status(503).json({ error: "Gemini API is not configured." });
    }

    const employee =
      employees.find(e => e.name === "Project Manager") || employees[0];

    const planningEmployee = {
      ...employee,
      mission: [
        employee.mission || "",
        "ASSIGNMENT CONSTRAINT: assignedRole MUST be selected exactly from this eligible employee role list: " +
          availableEmployeeRoles.join(", ") +
          ". Do not invent or select any other role."
      ].filter(Boolean).join("\\n\\n")
    };

    const result = await planMastermindMission({
      missionId: q.params.id,
      employee: planningEmployee,
      eligibleRoles: availableEmployeeRoles,
      context: q.body?.context === undefined ? "" : q.body.context
    });

    return s.json(result);
  } catch (err) {
    if (err.code === "MISSION_NOT_FOUND") {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (err.code === "INVALID_MISSION_ID" ||
        err.code === "INVALID_INPUT" ||
        err.code === "INVALID_CONTEXT") {
      return s.status(400).json({ error: err.message });
    }

    if (err.code === "INVALID_TRANSITION" ||
        err.code === "PLAN_ALREADY_ATTACHED") {
      return s.status(409).json({ error: err.message });
    }

    console.error("Mastermind mission planning failed:", err.message);
    return s.status(502).json({
      error: "AI planning failed. No tasks were executed."
    });
  }
});

app.post("/api/mastermind/missions/:id/assign", requireAdmin, (q, s) => {
  try {
    const mission = getMission(q.params.id);

    if (!mission) {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (mission.status !== "planned" || !mission.plan ||
        !Array.isArray(mission.plan.tasks)) {
      return s.status(409).json({
        error: "Mission must have a saved plan before assignment."
      });
    }

    if (mission.assignments) {
      return s.status(409).json({
        error: "Mission already has assignment proposals."
      });
    }

    const assignments = proposeEmployeeAssignments({
      tasks: mission.plan.tasks.map(task => ({
        taskId: task.taskId,
        assignedRole: task.assignedRole
      })),
      employees: workspaceEmployees.map(employee => ({
        id: employee.id,
        name: employee.name,
        role: employee.role || employee.name,
        department: employee.department || null,
        specialty: employee.specialty || null
      }))
    });

    const updatedMission = attachMissionAssignments(
      mission.id,
      assignments
    );

    return s.status(201).json({
      mission: updatedMission,
      executionStarted: false,
      approvalRequired: true,
      message: "Assignment proposals saved. No tasks were executed."
    });
  } catch (err) {
    if (err.code === "MISSION_NOT_FOUND") {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (
      err.code === "INVALID_TRANSITION" ||
      err.code === "ASSIGNMENTS_ALREADY_ATTACHED"
    ) {
      return s.status(409).json({
        error: "Mission is no longer eligible for assignment."
      });
    }

    if (err.code === "INVALID_ASSIGNMENTS") {
      return s.status(400).json({ error: "Assignment proposals are invalid." });
    }

    console.error("Mastermind assignment failed:", err.message);
    return s.status(500).json({
      error: "Could not create assignment proposals. No tasks were executed."
    });
  }
});

app.post("/api/mastermind/missions/:id/execute", requireAdmin, async (q, s) => {
  try {
    const mission = getMission(q.params.id);

    if (!mission) {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (mission.status !== "approved") {
      return s.status(409).json({
        error: "Mission must be approved before execution.",
        executionStarted: false
      });
    }

    if (mission.projectExecution) {
      return s.status(409).json({
        error: "Project execution was already started or completed. Review the mission and workspace manually.",
        executionStarted: false,
        manualReviewRequired: true
      });
    }

    if (!hasCompleteEligibleMissionAssignments(mission)) {
      return s.status(409).json({
        error: "Mission assignments are incomplete or no longer eligible.",
        executionStarted: false
      });
    }

    const result = await executeApprovedMission(mission);
    s.set("Cache-Control", "no-store");
    return s.json(result);
  } catch (err) {
    console.error("Mastermind execution failed:", err.message);

    if (err.code === "GEMINI_NOT_CONFIGURED") {
      return s.status(503).json({
        error: "Gemini is not configured. No task was completed."
      });
    }

    if (err.code === "MISSION_NOT_APPROVED" ||
        err.code === "MISSION_ALREADY_EXECUTING" ||
        err.code === "PROJECT_EXECUTION_ALREADY_STARTED") {
      return s.status(409).json({
        error: err.code === "MISSION_ALREADY_EXECUTING"
          ? "This mission is already executing."
          : "Mission must be approved before execution.",
        executionStarted: false
      });
    }

    if (err.code === "EMPLOYEE_PERMISSION_DENIED") {
      return s.status(403).json({
        error: "An assigned employee does not have workspace write permission.",
        executionStarted: false
      });
    }

    if (err.execution) {
      return s.status(502).json({
        error: "Mission execution stopped after partial progress. Review the saved artifacts.",
        ...err.execution
      });
    }

    return s.status(400).json({
      error: "Mission execution failed. Check the mission and employee permissions.",
      executionStarted: false
    });
  }
});


const projectExecutionHandler = createProjectExecutionHandler({
  getMission,
  beginProjectExecution,
  releaseProjectExecution,
  attachProjectResult,
  hasCompleteEligibleMissionAssignments,
  executeApprovedProjectMission: mission => executeApprovedProjectMission(mission),
  workspaceRoot: path.join(__dirname, "workspace")
});

app.post(
  "/api/mastermind/missions/:id/execute-project",
  requireAdmin,
  projectExecutionHandler
);


app.post("/api/mastermind/missions/:id/validate-project", requireAdmin, (q, s) => {
  try {
    const mission = getMission(q.params.id);

    if (!mission) {
      return s.status(404).json({ error: "Mission not found." });
    }

    const saved = mission.projectResult;

    if (!saved ||
        saved.status !== "project_created" ||
        saved.workspaceId !== mission.id ||
        !Array.isArray(saved.files) ||
        saved.files.length < 1 ||
        saved.files.length > 12) {
      return s.status(409).json({
        error: "No valid saved project result is available for validation.",
        validationStarted: false
      });
    }

    // Workspace location comes only from the trusted mission ID.
    const workspaceDir = path.join(
      __dirname,
      "workspace",
      mission.id
    );

    const result = validateProjectWorkspace(workspaceDir);
    const expected = saved.files
      .map(item => item.file)
      .sort();
    const actual = [...result.files].sort();

    const sameFiles =
      expected.length === actual.length &&
      expected.every((name, index) => name === actual[index]);

    if (!sameFiles) {
      result.ok = false;
      result.status = "failed";
      result.errors.push(
        "Actual workspace files do not match the saved project file list."
      );
    }

    // Persist the complete saved manifest; filesChecked remains
    // the number of files the validator actually inspected.
    const persistedResult = {
      ...result,
      files: expected
    };

    try {
      attachProjectValidation(mission.id, persistedResult);
    } catch (saveError) {
      console.error(
        "Project validation result persistence failed:",
        saveError.message
      );
      s.set("Cache-Control", "no-store");
      return s.status(500).json({
        error: "Project was validated, but validation result could not be saved.",
        validationStarted: true,
        validationSaved: false,
        codeExecuted: false,
        deployed: false
      });
    }

    s.set("Cache-Control", "no-store");
    return s.status(200).json({
      ...result,
      validationStarted: true,
      validationSaved: true,
      codeExecuted: false,
      deployed: false
    });
  } catch (err) {
    console.error("Project validation failed:", err.message);
    s.set("Cache-Control", "no-store");
    return s.status(409).json({
      error: "Project workspace could not be validated. Check the saved project.",
      validationStarted: false,
      codeExecuted: false,
      deployed: false
    });
  }
});


app.post("/api/mastermind/missions/:id/simulate", requireAdmin, (q, s) => {
  try {
    const mission = getMission(q.params.id);

    if (!mission) {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (mission.status !== "approved") {
      return s.status(409).json({
        error: "Mission must be approved before simulation.",
        executionStarted: false
      });
    }

    if (!hasCompleteEligibleMissionAssignments(mission)) {
      return s.status(409).json({
        error: "Mission assignments are incomplete or no longer eligible.",
        executionStarted: false
      });
    }

    const result = simulateApprovedMission(mission);
    return s.json({ ...result, executionStarted: false });
  } catch (err) {
    console.error("Mastermind simulation failed:", err.message);
    return s.status(400).json({
      error: "Could not simulate mission. No tasks were executed.",
      executionStarted: false
    });
  }
});


function hasCompleteEligibleMissionAssignments(mission) {
  const tasks = mission?.plan?.tasks;
  const assignments = mission?.assignments;

  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 8 ||
      !Array.isArray(assignments) || assignments.length !== tasks.length) {
    return false;
  }

  const taskById = new Map();
  for (const task of tasks) {
    if (!task || typeof task.taskId !== "string" ||
        !task.taskId.trim() || taskById.has(task.taskId)) return false;
    taskById.set(task.taskId, task);
  }

  const seenTasks = new Set();
  const seenEmployees = new Set();

  for (const assignment of assignments) {
    if (!assignment || assignment.status !== "proposed" ||
        typeof assignment.taskId !== "string" ||
        seenTasks.has(assignment.taskId)) return false;

    const task = taskById.get(assignment.taskId);
    if (!task || assignment.assignedRole !== task.assignedRole) return false;

    const employee = workspaceEmployees.find(candidate =>
      typeof candidate.id === typeof assignment.employeeId &&
      candidate.id === assignment.employeeId &&
      candidate.name === assignment.employeeName &&
      (candidate.role || candidate.name) === task.assignedRole
    );

    if (!employee) return false;

    const employeeKey = `${typeof employee.id}:${employee.id}`;
    if (seenEmployees.has(employeeKey)) return false;

    seenTasks.add(assignment.taskId);
    seenEmployees.add(employeeKey);
  }

  return seenTasks.size === tasks.length;
}

app.post("/api/mastermind/missions/:id/request-approval", requireAdmin, (q, s) => {
  let approvalRecord;

  try {
    const mission = getMission(q.params.id);

    if (!mission) {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (mission.status !== "planned" && mission.status !== "testing") {
      return s.status(409).json({
        error: "Mission is not eligible for approval review."
      });
    }

    if (mission.approvalId) {
      return s.status(409).json({
        error: "Mission already has an approval request."
      });
    }

    if (!hasCompleteEligibleMissionAssignments(mission)) {
      return s.status(409).json({
        error: "Mission requires a complete plan and eligible employee assignments before approval review.",
        executionStarted: false
      });
    }

    approvalRecord = requestApproval(
      "CEO Assistant",
      "mastermind.mission.review",
      { missionId: mission.id }
    );

    const updatedMission = attachApprovalAndRequestReview(
      mission.id,
      approvalRecord.id
    );

    return s.status(201).json({
      approval: approvalRecord,
      mission: updatedMission,
      executionStarted: false,
      message: "Review requested. No code was executed."
    });
  } catch (err) {
    if (approvalRecord) {
      let cleanupClaimed = false;
      try {
        claimApproval(approvalRecord.id);
        cleanupClaimed = true;
        rejectAction(approvalRecord.id);
      } catch (cleanupError) {
        console.error("Review request cleanup failed:", cleanupError.message);
      } finally {
        if (cleanupClaimed) releaseApprovalClaim(approvalRecord.id);
      }
    }

    if (err.code === "MISSION_NOT_FOUND") {
      return s.status(404).json({ error: "Mission not found." });
    }

    if (
      err.code === "INVALID_TRANSITION" ||
      err.code === "APPROVAL_ALREADY_ATTACHED"
    ) {
      return s.status(409).json({
        error: "Mission is no longer eligible for approval review."
      });
    }

    console.error("Mission review request failed:", err.message);
    return s.status(500).json({
      error: "Could not request mission review."
    });
  }
});

app.get("/api/capabilities", (q, s) => {
  try {
    return s.json(getCapabilities());
  } catch (err) {
    console.error("Capability registry read failed:", err.message);
    return s.status(500).json({error: "Could not read capability registry."});
  }
});

app.post("/api/capabilities", requireAdmin, (q, s) => {
  try {
    const item = addPlannedCapability(q.body || {});
    return s.status(201).json({
      ok: true,
      message: "Capability registered as planned; it has not been installed or executed.",
      capability: item
    });
  } catch (err) {
    if (err.code === "DUPLICATE_CAPABILITY") {
      return s.status(409).json({error: err.message});
    }
    return s.status(400).json({error: err.message});
  }
});



app.post("/api/capability-candidates/:id/check-source", requireAdmin, async (q, s) => {
  try {
    const candidate = getCandidates().find(item => item.id === q.params.id);

    if (!candidate) {
      return s.status(404).json({error: "Candidate not found."});
    }

    const check = await checkOfficialSource(candidate.sourceUrl);
    const updated = recordCandidateSourceCheck(candidate.id, check);

    return s.json({
      ok: check.reachable,
      message: check.reachable
        ? "Official-domain reachability check passed; safety is not verified."
        : "Source check did not pass; candidate remains unverified.",
      candidate: updated
    });
  } catch (err) {
    console.error("Official source check failed:", err.message);
    return s.status(500).json({error: "Could not complete source check."});
  }
});

app.get("/api/capability-candidates", requireAdmin, (q, s) => {
  try {
    return s.json(getCandidates());
  } catch (err) {
    console.error("Candidate store read failed:", err.message);
    return s.status(500).json({error: "Could not read candidate store."});
  }
});

app.post("/api/capability-candidates", requireAdmin, (q, s) => {
  try {
    const candidate = addCandidate(q.body || {});
    return s.status(201).json({
      ok: true,
      message: "Candidate saved for review. Source not verified; nothing installed or executed.",
      candidate
    });
  } catch (err) {
    if (err.code === "DUPLICATE_CANDIDATE") {
      return s.status(409).json({error: err.message});
    }
    return s.status(400).json({error: err.message});
  }
});


app.post("/api/capability-candidates/:id/review", requireAdmin, (q, s) => {
  try {
    const candidate = reviewCandidate(
      q.params.id,
      q.body?.decision,
      q.body?.reason
    );

    return s.json({
      ok: true,
      message: "Candidate review recorded. No installation or execution occurred.",
      candidate
    });
  } catch (err) {
    if (err.code === "CANDIDATE_NOT_FOUND") {
      return s.status(404).json({error: err.message});
    }
    if (err.code === "CANDIDATE_ALREADY_REVIEWED") {
      return s.status(409).json({error: err.message});
    }
    if (err.code === "INVALID_DECISION") {
      return s.status(400).json({error: err.message});
    }
    if (err.message === "Review reason is required (maximum 500 characters).") {
      return s.status(400).json({error: err.message});
    }

    console.error("Candidate review failed:", err.message);
    return s.status(500).json({error: "Could not record candidate review."});
  }
});

app.post("/api/company/assist", requireAdmin, async (q, s) => {
  try {
    const result = await runGeminiToolCall({
      mission: q.body?.mission
    });
    return s.json(result);
  } catch (err) {
    console.error("Gemini assist failed:", err.message);
    return s.status(502).json({error: err.message});
  }
});

app.post("/api/approvals", requireAdmin, (q,s) => {
  const employeeName = String(q.body?.employeeName || "");
  const action = String(q.body?.action || "").trim();
  const details = q.body?.details || {};

  if (!employees.some(e => e.name === employeeName)) {
    return s.status(400).json({error:"Unknown employee."});
  }
  if (!action || action.length > 100) {
    return s.status(400).json({error:"A valid action is required."});
  }
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return s.status(400).json({error:"Details must be an object."});
  }

  const approval = requestApproval(employeeName, action, details);
  s.status(201).json(approval);
});

app.get("/api/approvals/:id", requireAdmin, (q,s) => {
  const approval = getApproval(q.params.id);
  if (!approval) return s.status(404).json({error:"Approval not found."});
  s.json(approval);
});

app.post("/api/approvals/:id/approve", requireAdmin, (q,s) => {
  let claimed = false;

  try {
    const pending = claimApproval(q.params.id);
    claimed = true;

    if (pending.action === "mastermind.mission.review") {
      const missionId = pending.details?.missionId;
      const mission = typeof missionId === "string" ? getMission(missionId) : null;

      if (!mission ||
          mission.status !== "awaiting-approval" ||
          mission.approvalId !== q.params.id) {
        return s.status(409).json({
          error:"Mission and approval do not match or are no longer awaiting review."
        });
      }

      beginApprovalDecision(q.params.id, "approved");
      const updatedMission = updateMissionStatus(
        missionId,
        "approved",
        "Human review approved. No code was executed."
      );
      const approval = completeApprovalDecision(q.params.id, "approved");

      return s.json({
        ...approval,
        mission: updatedMission,
        executionStarted: false,
        message: "Mission approved. No code was executed."
      });
    }

    if (pending.action === "workspace.write") {
      const details = pending.details || {};
      const fileName = String(details.fileName || "");
      const content = details.content;

      if (typeof content !== "string" || content.length > 100000) {
        return s.status(400).json({error:"File content must be text up to 100 KB."});
      }

      const output = writeWorkspaceFile(
        pending.employeeName,
        path.join(__dirname, "workspace"),
        fileName,
        content
      );

      const approval = approveAction(q.params.id);
      return s.json({...approval, execution: output});
    }

    return s.status(400).json({
      error:"This action type is not executable yet. No action was run."
    });
  } catch (err) {
    if (err.code === "APPROVAL_NOT_PENDING") {
      return s.status(409).json({error:err.message});
    }
    if (err.code === "APPROVAL_NOT_FOUND") {
      return s.status(404).json({error:err.message});
    }

    const status = /Permission denied|Invalid workspace filename|outside the allowed|already exists|does not exist/i.test(err.message) ? 400 : 500;
    return s.status(status).json({error:err.message});
  } finally {
    if (claimed) releaseApprovalClaim(q.params.id);
  }
});

app.post("/api/approvals/:id/reject", requireAdmin, (q,s) => {
  let claimed = false;

  try {
    claimApproval(q.params.id);
    claimed = true;

    const pending = getApproval(q.params.id);

    if (pending?.action === "mastermind.mission.review") {
      const missionId = pending.details?.missionId;
      const mission = typeof missionId === "string" ? getMission(missionId) : null;

      if (!mission ||
          mission.status !== "awaiting-approval" ||
          mission.approvalId !== q.params.id) {
        return s.status(409).json({
          error:"Mission and approval do not match or are no longer awaiting review."
        });
      }

      beginApprovalDecision(q.params.id, "rejected");
      const updatedMission = updateMissionStatus(
        missionId,
        "rejected",
        "Human review rejected. No code was executed."
      );
      const approval = completeApprovalDecision(q.params.id, "rejected");

      return s.json({
        ...approval,
        mission: updatedMission,
        executionStarted: false,
        message: "Mission rejected. No code was executed."
      });
    }

    const approval = rejectAction(q.params.id);
    return s.json(approval);
  } catch (err) {
    if (err.code === "APPROVAL_NOT_PENDING") {
      return s.status(409).json({error:err.message});
    }
    if (err.code === "APPROVAL_NOT_FOUND") {
      return s.status(404).json({error:err.message});
    }
    return s.status(500).json({error:err.message});
  } finally {
    if (claimed) releaseApprovalClaim(q.params.id);
  }
});


app.post("/api/company/plan", requireAdmin, async (q, s) => {
  const mission = String(q.body?.mission || "").trim();

  if (!mission) {
    return s.status(400).json({error: "CEO mission is required."});
  }
  if (mission.length > 5000) {
    return s.status(400).json({error: "CEO mission is too long (maximum 5000 characters)."});
  }

  try {
    if (!process.env.GEMINI_API_KEY) {
      return s.status(503).json({error: "Gemini API is not configured."});
    }

    const employee =
      employees.find(e => e.name === "Project Manager") || employees[0];

    const plan = await createAgentPlan({
      mission,
      employee,
      context: String(q.body?.context || "").slice(0, 3000)
    });

    return s.json({
      status: "planned",
      executionStarted: false,
      approvalRequired: true,
      plan
    });
  } catch (err) {
    console.error("Company planning failed:", err.message);
    return s.status(502).json({
      error: "AI planning failed. No tasks were executed."
    });
  }
});

app.post("/api/company/run", requireAdmin,async(q,s)=>{const m=String(q.body?.mission||"").trim(),requestedMode=q.body?.mode,mode=requestedMode===undefined?"demo":requestedMode;if(mode!=="demo"&&mode!=="live")return s.status(400).json({error:"Invalid mode. Use demo or live."});const limit=Math.max(1,Math.min(Number(q.body?.maxEmployees)||1,mode==="live"?1:52));if(!m)return s.status(400).json({error:"CEO mission is required."});if(mode==="live"&&(!process.env.GEMINI_API_KEY))return s.status(400).json({error:"LIVE is not configured. Set local .env values."});try{const r=await runCompany(m,mode,limit);s.json({runId:r.id,status:r.status,mode,completedTasks:r.artifacts.length,totalTasks:mode==="live"?limit:52,events:r.events,artifacts:r.artifacts})}catch(x){console.error("Company run failed:",x?.message||"Unknown error");s.status(500).json({error:"Company run failed. Check server logs for details."})}});
const approvalRecovery = recoverApprovalDecisions({
  listApprovals,
  getMission,
  updateMissionStatus,
  completeApprovalDecision
});

if (approvalRecovery.recovered || approvalRecovery.unresolved.length) {
  console.log("Approval recovery:", JSON.stringify(approvalRecovery));
}

app.listen(process.env.PORT || 3000,"0.0.0.0",()=>console.log("ShikshaBharat AI Company v8 running · DEMO/LIVE · http://localhost:3000"));
