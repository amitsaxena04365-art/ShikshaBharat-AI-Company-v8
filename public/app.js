/* ADMIN_TOKEN_PERSIST_V1 */
const $=x=>document.getElementById(x);
let all=[];async function init(){const r=await fetch("/api/employees/all");if(!r.ok)throw Error("Employee profiles load नहीं हुए");const d=await r.json();if(!d.ok||!Array.isArray(d.employees))throw Error("Employee data invalid");all=d.employees;const heading=document.querySelector("main section h2");const employeeHeading=[...document.querySelectorAll("main section h2")].find(h=>h.textContent.includes("AI Employees"));if(employeeHeading)employeeHeading.textContent="AI Employees ("+all.length+")";draw()}function draw(){let q=$("search").value.toLowerCase();const list=$("employees");list.replaceChildren();all.filter(e=>e.name.toLowerCase().includes(q)).forEach(e=>{const card=document.createElement("div");card.className="emp";const title=document.createElement("b");title.textContent=`${e.id}. ${e.name}`;const detail=document.createElement("small");detail.textContent="AI Employee · Role-ready";card.append(title,detail);list.appendChild(card)})}$("search").oninput=draw;$("mode").onchange=()=>{$("modeBadge").textContent=$("mode").value==="live"?"● LIVE MODE":"● DEMO MODE"};$("start").onclick=async()=>{let mission=$("mission").value.trim();if(!mission)return alert("पहले CEO आदेश लिखें।");$("start").disabled=true;$("status").textContent="running";try{let r=await fetch("/api/company/run",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+$("adminToken").value.trim()},body:JSON.stringify({mission,mode:$("mode").value,maxEmployees:Number($("limit").value)||5})}),d=await r.json();if(!r.ok)throw Error(d.error);$("status").textContent=d.status;$("count").textContent=`${d.completedTasks}/${d.totalTasks}`;$("artifacts").textContent=d.artifacts.length;const eventBox=$("events");eventBox.replaceChildren();d.events.slice().reverse().forEach(e=>{const row=document.createElement("div");row.textContent=`${new Date(e.time).toLocaleTimeString()} · ${e.employee} · ${e.status}${e.error?" · "+e.error:""}`;eventBox.appendChild(row)});window.dispatchEvent(new Event("run-history-refresh"))}catch(e){$("status").textContent="error";$("events").textContent=e.message}finally{$("start").disabled=false}};init();
// Service Hub: independent of the existing CEO and employee controls
(() => {
  const el = id => document.getElementById(id);
  const search = el("serviceSearch");
  const category = el("serviceCategory");
  const list = el("serviceList");
  const status = el("serviceStatus");
  const refresh = el("refreshServices");

  if (!search || !category || !list || !status || !refresh) return;

  let services = [];

  function renderServices() {
    const query = search.value.trim().toLowerCase();
    const selectedCategory = category.value;
    list.replaceChildren();

    const filtered = services.filter(service => {
      const text = [
        service.name, service.category, service.description, service.status
      ].filter(Boolean).join(" ").toLowerCase();

      return text.includes(query) &&
        (!selectedCategory || service.category === selectedCategory);
    });

    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.textContent = services.length
        ? "इस खोज से कोई सेवा नहीं मिली।"
        : "अभी कोई सेवा उपलब्ध नहीं है।";
      list.appendChild(empty);
      return;
    }

    filtered.forEach(service => {
      const card = document.createElement("article");
      card.className = "service-card";

      const title = document.createElement("h3");
      title.textContent = service.name || "Unnamed service";

      const cat = document.createElement("p");
      cat.textContent = "Category: " + (service.category || "Other");

      const state = document.createElement("p");
      state.textContent = "स्थिति: " + (service.status || "Unknown");

      const description = document.createElement("p");
      description.textContent = service.description || "विवरण उपलब्ध नहीं है।";

      const free = document.createElement("small");
      free.textContent = service.freeOnly
        ? "Free-only सूची"
        : "लागत/उपलब्धता जाँचें";

      card.append(title, cat, state, description, free);
      list.appendChild(card);
    });
  }

  async function loadServices() {
    refresh.disabled = true;
    status.textContent = "सेवाएँ लोड हो रही हैं…";

    try {
      const response = await fetch("/api/services", { cache: "no-store" });
      if (!response.ok) throw new Error("API ने HTTP " + response.status + " लौटाया");

      const data = await response.json();
      if (!data.ok || !Array.isArray(data.services)) {
        throw new Error("सेवाओं का डेटा सही प्रारूप में नहीं है।");
      }

      services = data.services;

      const previous = category.value;
      category.replaceChildren();

      const allOption = document.createElement("option");
      allOption.value = "";
      allOption.textContent = "सभी Categories";
      category.appendChild(allOption);

      const categories = [...new Set(
        services.map(service => service.category).filter(Boolean)
      )].sort();

      categories.forEach(name => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        category.appendChild(option);
      });

      if (categories.includes(previous)) category.value = previous;

      status.textContent = "कुल " + services.length + " सेवाएँ मिलीं।";
      renderServices();
    } catch (error) {
      status.textContent = "सेवाएँ लोड नहीं हुईं: " + error.message;
    } finally {
      refresh.disabled = false;
    }
  }

  search.addEventListener("input", renderServices);
  category.addEventListener("change", renderServices);
  refresh.addEventListener("click", loadServices);

  loadServices();
})();

// Wikipedia Research: safe rendering of public search results
(() => {
  const form = document.getElementById("wikiForm");
  const input = document.getElementById("wikiSearch");
  const button = document.getElementById("wikiButton");
  const status = document.getElementById("wikiStatus");
  const results = document.getElementById("wikiResults");

  if (!form || !input || !button || !status || !results) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = input.value.trim();

    if (!query) {
      status.textContent = "भाई, पहले कुछ लिखकर खोजो।";
      return;
    }

    button.disabled = true;
    status.textContent = "Wikipedia पर खोज रहे हैं…";
    results.replaceChildren();

    try {
      const response = await fetch(
        "/api/research/wikipedia?q=" + encodeURIComponent(query)
      );
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.error || "खोज पूरी नहीं हो सकी।");
      }

      status.textContent = "खोज: " + data.query +
        " · कुल परिणाम: " + data.total;

      if (!data.results.length) {
        results.textContent = "कोई परिणाम नहीं मिला। दूसरा शब्द आज़माओ।";
        return;
      }

      data.results.forEach((item) => {
        const card = document.createElement("article");
        card.className = "service-card";

        const title = document.createElement("h3");
        title.textContent = item.title || "शीर्षक उपलब्ध नहीं";

        const snippet = document.createElement("p");
        snippet.textContent = item.snippet || "विवरण उपलब्ध नहीं है।";

        card.append(title, snippet);

        try {
          const url = new URL(item.pageUrl);
          if (url.protocol === "https:" &&
              url.hostname === "en.wikipedia.org") {
            const link = document.createElement("a");
            link.href = url.href;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = "Wikipedia पर पूरा लेख पढ़ें ↗";
            card.appendChild(link);
          }
        } catch (_) {
          // गलत URL होने पर लिंक नहीं दिखाएँगे।
        }

        results.appendChild(card);
      });
    } catch (error) {
      status.textContent = "खोज में समस्या: " + error.message;
    } finally {
      button.disabled = false;
    }
  });
})();


// SELF_IMPROVEMENT_PLANNER_UI_V1
(() => {
  const button = document.getElementById("loadImprovementPlan");
  const status = document.getElementById("improvementPlanStatus");
  const summary = document.getElementById("improvementPlanSummary");
  const tasks = document.getElementById("improvementPlanTasks");
  const tokenInput = document.getElementById("adminToken");

  if (!button || !status || !summary || !tasks || !tokenInput) return;

  button.addEventListener("click", async () => {
    const token = tokenInput.value.trim();

    if (!token) {
      status.textContent = "पहले Admin Token फ़ील्ड भरें। Token निजी रखें।";
      return;
    }

    button.disabled = true;
    status.textContent = "सुधारों की योजना लोड हो रही है…";
    summary.replaceChildren();
    tasks.replaceChildren();

    try {
      const response = await fetch("/api/self-improvement/plan", {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store"
      });

      const data = await response.json();

      if (!response.ok || data.mode !== "plan-only") {
        throw new Error(data.error || "योजना लोड नहीं हो सकी।");
      }

      const summaryText = document.createElement("p");
      summaryText.textContent =
        "कुल टास्क: " + data.summary.tasks +
        " · उच्च प्राथमिकता: " + data.summary.highPriority +
        " · पूरे किए गए: " + data.summary.executed;
      summary.appendChild(summaryText);

      const safetyText = document.createElement("p");
      safetyText.textContent =
        "सुरक्षा: कोई फ़ाइल नहीं बदली गई। हर टास्क के लिए Admin की मंजूरी जरूरी है।";
      summary.appendChild(safetyText);

      data.tasks.forEach((task) => {
        const card = document.createElement("article");
        card.className = "improvement-task";

        const title = document.createElement("h3");
        title.textContent = "[P" + task.priority + "] " + task.title;

        const description = document.createElement("p");
        description.textContent = task.description;

        const next = document.createElement("p");
        next.textContent = "अगला कदम: " + task.proposedNextStep;

        const state = document.createElement("p");
        state.textContent =
          "स्थिति: " + task.status +
          " · मंजूरी जरूरी: " + (task.requiresApproval ? "हाँ" : "नहीं");

        const criteriaTitle = document.createElement("strong");
        criteriaTitle.textContent = "सफलता की जाँच:";

        const list = document.createElement("ul");
        task.acceptanceCriteria.forEach((criterion) => {
          const item = document.createElement("li");
          item.textContent = criterion;
          list.appendChild(item);
        });

        card.append(title, description, next, state, criteriaTitle, list);
        tasks.appendChild(card);
      });

      status.textContent = "योजना लोड हो गई। कोई टास्क execute नहीं हुआ।";
    } catch (error) {
      status.textContent = "समस्या: " + error.message;
    } finally {
      button.disabled = false;
    }
  });
})();

(() => {
  const goalInput = document.getElementById("improvementCycleGoal");
  const startButton = document.getElementById("startImprovementCycle");
  const testButton = document.getElementById("runImprovementCycleTests");
  const refreshButton = document.getElementById("refreshImprovementCycles");
  const status = document.getElementById("improvementCycleStatus");
  const list = document.getElementById("improvementCycleList");
  const tokenInput = document.getElementById("adminToken");

  if (!goalInput || !startButton || !testButton || !refreshButton ||
      !status || !list || !tokenInput) return;

  let selectedCycleId = null;
  let testRunning = false;

  function headers() {
    return {
      Authorization: "Bearer " + tokenInput.value.trim(),
      "Content-Type": "application/json"
    };
  }

  function showCycle(cycle) {
    selectedCycleId = cycle.id;
    testButton.disabled = testRunning;
    status.textContent =
      "Cycle: " + cycle.id + " · स्थिति: " + cycle.status +
      " · Tasks: " + (cycle.plan?.summary?.tasks ?? cycle.plan?.tasks?.length ?? "—") +
      " · Execution started: " + (cycle.executionStarted ? "हाँ" : "नहीं");
  }

  async function refreshCycles() {
    if (!tokenInput.value.trim()) {
      status.textContent = "पहले Admin Token भरें।";
      return;
    }

    const previousSelection = selectedCycleId;
    const response = await fetch("/api/self-improvement/cycles", {
      headers: headers(), cache: "no-store"
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Cycles नहीं पढ़ सके।");
    if (!Array.isArray(data.cycles)) throw new Error("Cycle data invalid.");

    list.replaceChildren();

    const groups = new Map();
    data.cycles.forEach(cycle => {
      const goal = cycle.goal || "Untitled cycle";
      if (!groups.has(goal)) groups.set(goal, []);
      groups.get(goal).push(cycle);
    });

    for (const [goal, cycles] of groups) {
      const heading = document.createElement("h4");
      heading.textContent = goal + " · " + cycles.length + " cycles";
      list.appendChild(heading);

      cycles.forEach(cycle => {
        const button = document.createElement("button");
        button.type = "button";
        const created = new Date(cycle.createdAt);
        const dateLabel = Number.isNaN(created.getTime())
          ? "Date unavailable"
          : created.toLocaleString();
        button.textContent =
          cycle.status + " · " + dateLabel + " · " + cycle.id.slice(0, 8);
        button.addEventListener("click", () => showCycle(cycle));
        list.appendChild(button);
      });
    }

    const selected = data.cycles.find(cycle => cycle.id === previousSelection)
      || data.cycles[0];

    if (selected) showCycle(selected);
    else {
      selectedCycleId = null;
      testButton.disabled = true;
      status.textContent = "अभी कोई cycle नहीं है।";
    }
  }

  startButton.addEventListener("click", async () => {
    if (!tokenInput.value.trim()) {
      status.textContent = "पहले Admin Token भरें।";
      return;
    }

    startButton.disabled = true;
    status.textContent = "Audit और plan बन रहा है…";
    try {
      const response = await fetch("/api/self-improvement/cycles", {
        method: "POST", headers: headers(),
        body: JSON.stringify({ goal: goalInput.value })
      });
      const cycle = await response.json();
      if (!response.ok) throw new Error(cycle.error || "Cycle शुरू नहीं हुआ।");

      showCycle(cycle);
      await refreshCycles();
      status.textContent = "Cycle save हो गया। कोई code execute या apply नहीं हुआ।";
    } catch (error) {
      status.textContent = "समस्या: " + error.message;
    } finally {
      startButton.disabled = false;
    }
  });

  testButton.addEventListener("click", async () => {
    const cycleId = selectedCycleId;
    if (!cycleId || testRunning) return;

    testRunning = true;
    testButton.disabled = true;
    status.textContent = "Allowlisted regression tests चल रहे हैं…";
    try {
      const response = await fetch(
        "/api/self-improvement/cycles/" + encodeURIComponent(cycleId) + "/test",
        { method: "POST", headers: headers() }
      );
      const cycle = await response.json();
      if (!response.ok) throw new Error(cycle.error || "Tests नहीं चले।");

      if (selectedCycleId === cycleId) {
        showCycle(cycle);
        status.textContent = "Trusted tests exit code: " +
          cycle.test.exitCode + " · Timeout: " + (cycle.test.timedOut ? "हाँ" : "नहीं");
      }
      await refreshCycles();
    } catch (error) {
      status.textContent = "समस्या: " + error.message;
    } finally {
      testRunning = false;
      testButton.disabled = !selectedCycleId;
    }
  });

  refreshButton.addEventListener("click", () => {
    refreshCycles().catch(error => {
      status.textContent = "समस्या: " + error.message;
    });
  });
})();


// Read-only Run History UI. All server-provided values are rendered as text.
(() => {
  const el = id => document.getElementById(id);
  const refresh = el("refreshRunHistory");
  const status = el("runHistoryStatus");
  const list = el("runHistoryList");
  const detail = el("runHistoryDetail");

  if (!refresh || !status || !list || !detail) return;

  function addText(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    parent.appendChild(node);
    return node;
  }

  function authHeaders() {
    const token = el("adminToken")?.value.trim();
    if (!token) throw new Error("पहले Admin Token डालें।");
    return { Authorization: "Bearer " + token };
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "तारीख उपलब्ध नहीं" : date.toLocaleString();
  }

  async function loadDetail(runId, button) {
    if (button) button.disabled = true;
    detail.replaceChildren();
    status.textContent = "Run details लोड हो रहे हैं…";

    try {
      const response = await fetch("/api/runs/" + encodeURIComponent(runId), {
        headers: authHeaders(),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Run details लोड नहीं हुए।");

      addText(detail, "h3", "Run Details");
      addText(detail, "p", "Mission: " + data.mission);
      addText(detail, "p", `Mode: ${data.mode} · Status: ${data.status}`);
      addText(detail, "p", `Tasks: ${data.completedTasks}/${data.totalTasks}`);
      addText(detail, "p", "Created: " + formatDate(data.createdAt));
      addText(detail, "p", "Updated: " + formatDate(data.updatedAt));

      const eventsSection = document.createElement("details");
      addText(eventsSection, "summary", `Events (${Array.isArray(data.events) ? data.events.length : 0})`);
      (Array.isArray(data.events) ? data.events : []).forEach(event => {
        addText(eventsSection, "p",
          `${formatDate(event.time)} · ${event.employee} · ${event.status}`);
      });
      detail.appendChild(eventsSection);

      const artifactsSection = document.createElement("details");
      addText(artifactsSection, "summary",
        `Artifacts (${Array.isArray(data.artifacts) ? data.artifacts.length : 0})`);
      const artifactList = document.createElement("ul");
      (Array.isArray(data.artifacts) ? data.artifacts : []).forEach(name => {
        addText(artifactList, "li", name);
      });
      artifactsSection.appendChild(artifactList);
      detail.appendChild(artifactsSection);

      status.textContent = "Run details लोड हो गए।";
    } catch (error) {
      status.textContent = error.message || "Run details उपलब्ध नहीं हैं।";
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadRuns() {
    refresh.disabled = true;
    status.textContent = "Run History लोड हो रही है…";
    list.replaceChildren();
    detail.replaceChildren();

    try {
      const response = await fetch("/api/runs", {
        headers: authHeaders(),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Run History लोड नहीं हुई।");

      const runs = Array.isArray(data.runs) ? data.runs : [];
      if (!runs.length) {
        addText(list, "p", "अभी कोई saved run उपलब्ध नहीं है।");
      }

      runs.forEach(run => {
        const card = document.createElement("article");
        card.className = "run-history-item";
        addText(card, "h3", `${run.mode} · ${run.status}`);
        addText(card, "p", run.mission);
        addText(card, "small",
          `${formatDate(run.createdAt)} · Tasks: ${run.completedTasks}/${run.totalTasks}`);

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "विवरण देखें";
        button.addEventListener("click", () => loadDetail(run.runId, button));
        card.appendChild(button);
        list.appendChild(card);
      });

      status.textContent = `${runs.length} saved run(s) मिले।`;
    } catch (error) {
      status.textContent = error.message || "Run History लोड नहीं हुई।";
    } finally {
      refresh.disabled = false;
    }
  }

  refresh.addEventListener("click", loadRuns);
  window.addEventListener("run-history-refresh", loadRuns);
})();


// MASTERmind_DASHBOARD_V1
// All mission mutations require a direct button/form interaction.
// Server-provided values are rendered only through textContent.
(() => {
  const $ = id => document.getElementById(id);
  const form = $("mastermindMissionForm");
  const refreshButton = $("mastermindRefresh");
  const status = $("mastermindStatus");
  const list = $("mastermindMissionList");
  const resultBox = $("mastermindProjectResult");

  if (!form || !refreshButton || !status || !list || !resultBox) return;

  let busy = false;

  function addText(parent, tag, value) {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    parent.appendChild(node);
    return node;
  }

  function authHeaders(json = false) {
    const token = $("adminToken")?.value.trim();
    if (!token) throw new Error("पहले Admin Token डालें।");
    const headers = { Authorization: "Bearer " + token };
    if (json) headers["Content-Type"] = "application/json";
    return headers;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...authHeaders(Boolean(options.body)),
        ...(options.headers || {})
      },
      cache: "no-store"
    });

    let data = {};
    try {
      data = await response.json();
    } catch {
      throw new Error("Server से valid response नहीं मिला।");
    }

    if (!response.ok) {
      throw new Error(data.error || `Request असफल (HTTP ${response.status})`);
    }
    return data;
  }

  function makeButton(parent, label, action, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      try {
        await action();
      } catch (error) {
        status.textContent = "समस्या: " + (error.message || "Request असफल।");
      } finally {
        busy = false;
        button.disabled = false;
      }
    });
    parent.appendChild(button);
    return button;
  }

  function showPlan(parent, mission) {
    const tasks = Array.isArray(mission.plan?.tasks) ? mission.plan.tasks : [];
    if (!tasks.length) return;

    const details = document.createElement("details");
    addText(details, "summary", `AI Plan · ${tasks.length} tasks`);
    tasks.forEach((task, index) => {
      const item = document.createElement("article");
      addText(item, "h4", `${index + 1}. ${task.title || task.task || task.name || "Task"}`);
      if (task.description) addText(item, "p", task.description);
      if (task.assignedRole) addText(item, "small", "Role: " + task.assignedRole);
      if (task.acceptanceCriteria) addText(item, "p", "Criteria: " + task.acceptanceCriteria);
      details.appendChild(item);
    });
    parent.appendChild(details);
  }

  function showAssignments(parent, mission) {
    const assignments = Array.isArray(mission.assignments) ? mission.assignments : [];
    if (!assignments.length) return;

    const details = document.createElement("details");
    addText(details, "summary", `Employee proposals · ${assignments.length}`);
    assignments.forEach(item => {
      addText(details, "p",
        `${item.assignedRole || "Role"} → ${item.employeeName || item.name || "Employee"} · ${item.status || "proposed"}`);
    });
    parent.appendChild(details);
  }

  function renderMission(mission) {
    const card = document.createElement("article");
    card.className = "mastermind-mission-item";

    addText(card, "h3", mission.mission || "Mission");
    addText(card, "p", `Status: ${mission.status || "unknown"}`);
    addText(card, "small", `ID: ${mission.id || "—"}`);
    addText(card, "p", `Approval required: ${mission.approvalRequired ? "हाँ" : "नहीं"} · Execution started: ${mission.executionStarted ? "हाँ" : "नहीं"}`);

    showPlan(card, mission);
    showAssignments(card, mission);

    if (mission.status === "planned" && !mission.plan) {
      makeButton(card, "1. Gemini AI Plan बनाएँ", async () => {
        status.textContent = "Gemini plan तैयार कर रहा है…";
        await api(`/api/mastermind/missions/${encodeURIComponent(mission.id)}/plan`, {
          method: "POST",
          body: JSON.stringify({ context: "" })
        });
        status.textContent = "AI plan save हो गया।";
        await loadMissions(true);
      });
    }

    if (mission.status === "planned" && mission.plan && !mission.assignments) {
      makeButton(card, "2. Employee Assignments प्रस्तावित करें", async () => {
        status.textContent = "Employee assignments तैयार हो रहे हैं…";
        await api(`/api/mastermind/missions/${encodeURIComponent(mission.id)}/assign`, {
          method: "POST"
        });
        status.textContent = "Assignment proposals save हो गए।";
        await loadMissions(true);
      });
    }

    if (mission.status === "planned" && mission.assignments && !mission.approvalId) {
      makeButton(card, "3. Human Approval माँगें", async () => {
        status.textContent = "Approval request बनाई जा रही है…";
        await api(`/api/mastermind/missions/${encodeURIComponent(mission.id)}/request-approval`, {
          method: "POST"
        });
        status.textContent = "Approval request बन गई। अब Admin review आवश्यक है।";
        await loadMissions(true);
      });
    }

    if (mission.status === "awaiting-approval" && mission.approvalId) {
      addText(card, "p", "यह mission Human Review की प्रतीक्षा में है।");

      makeButton(card, "Approve Mission", async () => {
        if (!window.confirm("क्या आप इस mission को approve करते हैं? Approval के बाद भी Project Builder अलग से चलाना होगा।")) return;
        status.textContent = "Approval दर्ज हो रहा है…";
        await api(`/api/approvals/${encodeURIComponent(mission.approvalId)}/approve`, {
          method: "POST"
        });
        status.textContent = "Mission approved। Project Builder अभी नहीं चला है।";
        await loadMissions(true);
      });

      makeButton(card, "Reject Mission", async () => {
        if (!window.confirm("क्या आप इस mission को reject करना चाहते हैं?")) return;
        status.textContent = "Rejection दर्ज हो रहा है…";
        await api(`/api/approvals/${encodeURIComponent(mission.approvalId)}/reject`, {
          method: "POST"
        });
        status.textContent = "Mission rejected। कोई project generate नहीं हुआ।";
        await loadMissions(true);
      });
    }

    if (mission.status === "approved" && !mission.projectResult) {
      makeButton(card, "4. Approved Project बनाएँ", async () => {
        if (!window.confirm("Project Builder Gemini से source files बनाकर workspace में save करेगा। Generated code run, test या deploy नहीं होगा। आगे बढ़ें?")) return;

        status.textContent = "Project files generate और save हो रही हैं… इसमें कुछ समय लग सकता है।";
        resultBox.replaceChildren();

        const data = await api(`/api/mastermind/missions/${encodeURIComponent(mission.id)}/execute-project`, {
          method: "POST"
        });

        addText(resultBox, "h3", "Project Builder Result");
        addText(resultBox, "p", "Status: " + (data.status || "completed"));
        addText(resultBox, "p", "Workspace: " + (data.workspace || "उपलब्ध नहीं"));
        addText(resultBox, "p", "Employee: " + (data.employee || "उपलब्ध नहीं"));
        addText(resultBox, "p", `Code executed: ${data.codeExecuted === true ? "हाँ" : "नहीं"}`);
        addText(resultBox, "p", `Tested: ${data.tested === true ? "हाँ" : "नहीं"}`);
        addText(resultBox, "p", `Deployed: ${data.deployed === true ? "हाँ" : "नहीं"}`);

        const files = Array.isArray(data.files) ? data.files : [];
        addText(resultBox, "h4", `Saved files · ${files.length}`);
        const ul = document.createElement("ul");
        files.forEach(file => addText(ul, "li", file.file || file.path || "File"));
        resultBox.appendChild(ul);

        status.textContent = "Project files workspace में save हो गईं।";
        await loadMissions(true);
      });

    }

    if (mission.projectResult?.status === "project_created") {
      makeButton(card, "5. Project Validate करें", async () => {
        status.textContent = "Project की सुरक्षित structural validation हो रही है…";
        resultBox.replaceChildren();

        const data = await api(
          `/api/mastermind/missions/${encodeURIComponent(mission.id)}/validate-project`,
          { method: "POST" }
        );

        addText(resultBox, "h3", "Project Validation Result");
        addText(resultBox, "p", "Status: " + data.status);
        addText(resultBox, "p", "Files checked: " + data.filesChecked);
        addText(resultBox, "p", "Total bytes: " + data.totalBytes);
        addText(resultBox, "p", "Code executed: नहीं");
        addText(resultBox, "p", "Deployed: नहीं");

        addText(resultBox, "h4", "Checked files");
        const files = document.createElement("ul");
        (data.files || []).forEach(name => addText(files, "li", name));
        resultBox.appendChild(files);

        addText(resultBox, "h4", "Errors");
        if (data.errors?.length) {
          const errors = document.createElement("ul");
          data.errors.forEach(item => addText(errors, "li", item));
          resultBox.appendChild(errors);
        } else {
          addText(resultBox, "p", "कोई structural error नहीं मिला।");
        }

        addText(resultBox, "h4", "Warnings");
        if (data.warnings?.length) {
          const warnings = document.createElement("ul");
          data.warnings.forEach(item => addText(warnings, "li", item));
          resultBox.appendChild(warnings);
        } else {
          addText(resultBox, "p", "कोई warning नहीं।");
        }

        status.textContent = data.ok
          ? "Structural validation पास हुई। यह functional app testing नहीं है।"
          : "Structural validation में समस्याएँ मिलीं।";

        await loadMissions(true);
      });
    }

    list.appendChild(card);
  }

  async function loadMissions(force = false) {
    if (busy && !force) return;
    refreshButton.disabled = true;
    status.textContent = "Missions लोड हो रहे हैं…";
    list.replaceChildren();

    try {
      const data = await api("/api/mastermind/missions");
      const missions = Array.isArray(data.missions) ? data.missions : [];

      if (!missions.length) {
        addText(list, "p", "अभी कोई Mastermind mission नहीं है। ऊपर से नया mission बनाएँ।");
      } else {
        missions.slice().reverse().forEach(renderMission);
      }
      status.textContent = `${missions.length} mission(s) मिले।`;
    } catch (error) {
      status.textContent = "समस्या: " + (error.message || "Missions load नहीं हुए।");
    } finally {
      refreshButton.disabled = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;

    const mission = $("mastermindMissionInput").value.trim();
    if (!mission) {
      status.textContent = "पहले CEO mission लिखें।";
      return;
    }

    busy = true;
    $("mastermindCreateMission").disabled = true;
    status.textContent = "Mission save हो रहा है…";

    try {
      await api("/api/mastermind/missions", {
        method: "POST",
        body: JSON.stringify({ mission })
      });
      $("mastermindMissionInput").value = "";
      status.textContent = "Mission save हो गया। अब AI Plan अलग से शुरू करें।";
      await loadMissions(true);
    } catch (error) {
      status.textContent = "समस्या: " + (error.message || "Mission save नहीं हुआ।");
    } finally {
      busy = false;
      $("mastermindCreateMission").disabled = false;
    }
  });

  refreshButton.addEventListener("click", loadMissions);
})();
