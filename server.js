import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {fileURLToPath} from "url";
import {writeWorkspaceFile} from "./tools/workspace-tool.js";
import {canUseTool, getEmployeePermissions} from "./tools/permissions.js";
import {requestApproval, getApproval, approveAction, rejectAction} from "./tools/approval.js";
const __dirname=path.dirname(fileURLToPath(import.meta.url)), app=express();
app.use(express.json({limit:"1mb"})); app.use(express.static(path.join(__dirname,"public")));
function env(){const p=path.join(__dirname,".env");if(!fs.existsSync(p))return;for(const l of fs.readFileSync(p,"utf8").split(/\r?\n/)){const s=l.trim(),i=s.indexOf("=");if(i>0&&!s.startsWith("#")&&process.env[s.slice(0,i)]===undefined)process.env[s.slice(0,i)]=s.slice(i+1).trim().replace(/^["']|["']$/g,"")}} env();
const employees=JSON.parse(fs.readFileSync(path.join(__dirname,"data/employees.json"),"utf8")), runs=new Map();
function artifact(r,n,d){fs.writeFileSync(path.join(r.dir,n),JSON.stringify(d,null,2))}
function ev(r,e,status,extra={}){r.events.push({time:new Date().toISOString(),employee:e,status,...extra})}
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
function demo(e,m,p){
 const role=e.name;
 const mission=String(m||"").trim();
 const task={
 "CEO Assistant":"Summarize the CEO mission, define success criteria, list priorities, and prepare a decision brief.",
 "Project Manager":"Break the mission into phases, tasks, dependencies, milestones, and acceptance criteria.",
 "Product Manager":"Define target users, user problems, MVP scope, core features, and measurable product outcomes.",
 "Business Analyst":"List requirements, assumptions, user stories, constraints, and open questions.",
 "Research AI":"Create a research checklist, identify claims that need sources, and distinguish unknowns from facts.",
 "Solution Architect":"Propose system components, data flow, integration boundaries, and architecture trade-offs.",
 "UI Designer":"Specify page layout, visual hierarchy, component states, and responsive design requirements.",
 "UX Designer":"Map user journeys, navigation, accessibility needs, and usability checks.",
 "Brand Designer":"Define brand tone, naming consistency, visual principles, and brand assets needed.",
 "Frontend Developer":"Create an implementation plan for pages, reusable components, state, loading/error states, and responsive behavior.",
 "Mobile Developer":"Plan mobile layouts, touch interactions, device testing, and app-specific requirements.",
 "Backend Developer":"Define API endpoints, validation, error handling, and service responsibilities.",
 "Database Engineer":"Propose entities, relationships, indexes, validation rules, and data-retention needs.",
 "AI Engineer":"Define AI use cases, model inputs/outputs, evaluation criteria, and fallback behavior.",
 "AI Agent Engineer":"Define agent responsibilities, handoffs, tool boundaries, and failure recovery.",
 "Prompt Engineer":"Draft role-specific prompt requirements, output format, and prompt evaluation cases.",
 "API Engineer":"List API contracts, request/response shapes, authentication needs, and integration tests.",
 "Security Engineer":"Review trust boundaries, secrets handling, input validation, and security tests.",
 "QA Engineer":"Create functional test cases, expected results, and regression checks.",
 "Bug Hunter":"List likely failure cases and reproducible tests; do not claim bugs were executed or found.",
 "Code Reviewer":"Define review checklist for correctness, maintainability, security, and test coverage.",
 "Technical Writer":"Outline setup instructions, user documentation, and troubleshooting guidance.",
 "Education Specialist":"Define learner groups, curriculum areas, learning goals, and content quality checks.",
 "Teaching Specialist":"Plan lessons, examples, practice questions, feedback, and learning-progress checks.",
 "Strategy Director":"Prioritize outcomes, dependencies, risks, and the next three actionable steps."
 };
 const deliverable=task[role]||`Define the ${role} team's responsibilities, concrete deliverables, dependencies, and review checklist.`;
 return `SUMMARY\n${role} prepared a role-specific planning draft for the CEO mission.\nCEO MISSION\n${mission}\nROLE TASK\n${deliverable}\nDECISIONS\nTreat this as a proposal; verify assumptions before implementation.\nDELIVERABLES\n1. Role-specific plan: ${deliverable}\n2. Required input: current project files and acceptance criteria.\n3. Handoff: provide findings, unresolved questions, and a review checklist to the next role.\nPREVIOUS TEAM CONTEXT\n${String(p||"No previous handoff supplied.").slice(-800)}\nRISKS\nDEMO only: no AI model call, external research, code execution, file modification, or publishing occurred. Validate the plan against the real project.\nNEXT_HANDOFF\nPass the plan, dependencies, open questions, and acceptance criteria to the next employee.`;
}
async function live(e,m,p){
 if(!process.env.OPENAI_API_KEY)throw Error("LIVE needs OPENAI_API_KEY in local .env.");
 if(!process.env.OPENAI_MODEL)throw Error("LIVE needs OPENAI_MODEL set to a model available to your API account.");
 const instructions=`You are ${e.name}, a specialized AI employee in ShikshaBharat AI Company. ${e.mission} Work only within this role. Never claim an external action was completed when it was not. Never expose secrets. Return exactly: SUMMARY, DECISIONS, DELIVERABLES, RISKS, NEXT_HANDOFF.`;
 const input=`CEO MISSION:\n${m}\n\nPREVIOUS TEAM CONTEXT:\n${compact(p,5000)}`;
 const r=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${process.env.OPENAI_API_KEY}`},body:JSON.stringify({model:process.env.OPENAI_MODEL,instructions,input})});
 const b=await r.text(); if(!r.ok)throw Error(`Model request failed (${r.status}): ${b.slice(0,400)}`); return outputText(JSON.parse(b))||"No text returned.";
}
async function runCompany(m,mode,limit){
 const id=crypto.randomUUID(),dir=path.join(__dirname,"workspace",id);fs.mkdirSync(dir,{recursive:true});
 const r={id,dir,mode,mission:m,events:[],artifacts:[],status:"running"};runs.set(id,r);let prev="";
 for(const e of employees.slice(0,mode==="live"?Math.max(1,Math.min(limit,52)):52)){ev(r,e.name,"started");try{const out=mode==="live"?await live(e,m,prev):demo(e,m,prev);const f=`T${String(e.id).padStart(3,"0")}-${e.name.replace(/[^a-z0-9]+/gi,"-")}.json`;artifact(r,f,{taskId:e.id,employee:e.name,role:e.mission,output:out,mode});r.artifacts.push(f);prev=handoff(out);ev(r,e.name,"completed",{artifact:f})}catch(x){ev(r,e.name,"failed",{error:x.message});r.status="failed";break}}
 if(r.status!=="failed"){r.status="completed";artifact(r,"FINAL-REPORT.json",{runId:id,status:r.status,mode,completedTasks:r.artifacts.length,totalTasks:mode==="live"?limit:52,nextProductionStep:"Add permissioned tools and human approval gates before consequential external actions."});ev(r,"system","completed",{artifact:"FINAL-REPORT.json"})}
 return r
}
app.get("/api/health",(q,s)=>s.json({ok:true,version:"8.0.0",liveConfigured:Boolean(process.env.OPENAI_API_KEY&&process.env.OPENAI_MODEL)}));
app.get("/api/employees",(q,s)=>s.json(employees));

app.get("/api/tools/permissions", (q,s) => {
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

app.post("/api/approvals", (q,s) => {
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

app.get("/api/approvals/:id", (q,s) => {
  const approval = getApproval(q.params.id);
  if (!approval) return s.status(404).json({error:"Approval not found."});
  s.json(approval);
});

app.post("/api/approvals/:id/approve", (q,s) => {
  try {
    const approval = approveAction(q.params.id);
    s.json(approval);
  } catch (err) {
    s.status(404).json({error: err.message});
  }
});

app.post("/api/approvals/:id/reject", (q,s) => {
  try {
    const approval = rejectAction(q.params.id);
    s.json(approval);
  } catch (err) {
    s.status(404).json({error: err.message});
  }
});

app.post("/api/company/run",async(q,s)=>{const m=String(q.body?.mission||"").trim(),mode=q.body?.mode==="live"?"live":"demo",limit=Math.max(1,Math.min(Number(q.body?.maxEmployees)||5,52));if(!m)return s.status(400).json({error:"CEO mission is required."});if(mode==="live"&&(!process.env.OPENAI_API_KEY||!process.env.OPENAI_MODEL))return s.status(400).json({error:"LIVE is not configured. Set local .env values."});try{const r=await runCompany(m,mode,limit);s.json({runId:r.id,status:r.status,mode,completedTasks:r.artifacts.length,totalTasks:mode==="live"?limit:52,events:r.events,artifacts:r.artifacts})}catch(x){s.status(500).json({error:x.message})}});
app.listen(process.env.PORT || 3000,"0.0.0.0",()=>console.log("ShikshaBharat AI Company v8 running · DEMO/LIVE · http://localhost:3000"));
