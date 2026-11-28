(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const tokenInput = $("adminToken");

  function authHeaders(json = false) {
    const token = tokenInput?.value.trim();
    if (!token) throw new Error("पहले Admin Token दर्ज करें।");
    const headers = { Authorization: `Bearer ${token}` };
    if (json) headers["Content-Type"] = "application/json";
    return headers;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, options);
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Server response पढ़ा नहीं जा सका (HTTP ${response.status})`);
    }
    if (!response.ok) {
      throw new Error(data?.error || data?.message || `Request failed (HTTP ${response.status})`);
    }
    return data;
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }

  function isAllowedHttpsUrl(value, allowedHosts) {
    if (typeof value !== "string" || value.length > 2048) return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        allowedHosts.includes(parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  function link(url, label) {
    const a = element("a", label);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function card(title, details = []) {
    const box = element("article", undefined, "capability-card");
    box.append(element("h4", title));
    for (const detail of details) {
      if (detail) box.append(element("p", detail));
    }
    return box;
  }

  function setStatus(id, message) {
    $(id).textContent = message;
  }

  async function searchRepositories(query) {
    const data = await api("/api/capability-discovery/search", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({ query })
    });
    const results = $("capabilitySearchResults");
    results.replaceChildren();

    const repos = Array.isArray(data.repositories) ? data.repositories :
      Array.isArray(data.results) ? data.results : [];

    for (const repo of repos) {
      const name = String(repo.full_name || repo.name || "Repository");
      const box = card(name, [
        repo.description || "विवरण उपलब्ध नहीं है।",
        repo.language ? `Language: ${repo.language}` : "",
        Number.isFinite(repo.stargazers_count) ? `Stars: ${repo.stargazers_count}` : ""
      ]);
      const url = typeof repo.html_url === "string" ? repo.html_url : repo.url;

      if (isAllowedHttpsUrl(url, ["github.com"])) {
        box.append(link(url, "Repository खोलें"));
        const save = element("button", "इस नाम को Candidate form में लें");
        save.type = "button";
        save.addEventListener("click", () => {
          $("capabilityCandidateName").value = name.slice(0, 100);
          $("capabilityCandidateCategory").value = repo.language || "Developer Tool";
          $("capabilityCandidateReason").value =
            "GitHub search result; official documentation और compatibility की manual review आवश्यक है।";
          $("capabilityCandidateSource").focus();
        });
        box.append(save);
      }
      results.append(box);
    }

    setStatus("capabilitySearchStatus",
      `${repos.length} result(s). ${data.warning || "Discovery only; कोई code install या execute नहीं हुआ।"}`);
  }

  $("capabilitySearchForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("capabilitySearchButton");
    button.disabled = true;
    setStatus("capabilitySearchStatus", "GitHub खोज जारी है…");
    try {
      await searchRepositories($("capabilitySearchQuery").value.trim());
    } catch (error) {
      setStatus("capabilitySearchStatus", error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("capabilityCandidateForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("capabilityCandidateSubmit");
    button.disabled = true;
    setStatus("capabilityCandidateStatus", "Candidate दर्ज हो रहा है…");
    try {
      const payload = {
        name: $("capabilityCandidateName").value.trim(),
        category: $("capabilityCandidateCategory").value.trim(),
        sourceUrl: $("capabilityCandidateSource").value.trim(),
        reason: $("capabilityCandidateReason").value.trim()
      };
      const data = await api("/api/capability-candidates", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify(payload)
      });
      setStatus("capabilityCandidateStatus", data.message || "Candidate review के लिए दर्ज हुआ।");
      event.target.reset();
      await loadCandidates();
    } catch (error) {
      setStatus("capabilityCandidateStatus", error.message);
    } finally {
      button.disabled = false;
    }
  });

  async function candidateAction(id, action, payload = {}) {
    return api(`/api/capability-candidates/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify(payload)
    });
  }

  async function loadCandidates() {
    const list = $("capabilityCandidateList");
    list.replaceChildren();
    try {
      const data = await api("/api/capability-candidates", {
        headers: authHeaders()
      });
      const candidates = Array.isArray(data) ? data :
        Array.isArray(data.candidates) ? data.candidates : [];

      if (!candidates.length) {
        list.append(element("p", "अभी कोई candidate दर्ज नहीं है।"));
        return;
      }

      for (const item of candidates) {
        const box = card(item.name || "Unnamed candidate", [
          `Category: ${item.category || "—"}`,
          `Status: ${item.status || "—"}`,
          `Source checked: ${item.sourceCheckStatus || "नहीं"}`,
          `Reason: ${item.reason || "—"}`,
          item.reviewReason ? `Review reason: ${item.reviewReason}` : "",
          item.installed ? "Installed" : "Not installed"
        ]);
        if (isAllowedHttpsUrl(item.sourceUrl, [
          "ai.google.dev",
          "aistudio.google.com",
          "docs.github.com",
          "docs.expo.dev"
        ])) {
          box.append(link(item.sourceUrl, "Official source खोलें"));
        }

        const check = element("button", "Source check करें");
        check.type = "button";
        check.addEventListener("click", async () => {
          check.disabled = true;
          try {
            const result = await candidateAction(item.id, "check-source");
            setStatus("capabilityCandidateStatus", result.message || "Source check पूरा हुआ।");
            await loadCandidates();
          } catch (error) {
            setStatus("capabilityCandidateStatus", error.message);
            check.disabled = false;
          }
        });
        box.append(check);

        if (item.status === "pending-review") {
          for (const decision of ["approved", "rejected"]) {
            const button = element("button", decision === "approved" ? "Approve" : "Reject");
            button.type = "button";
            button.addEventListener("click", async () => {
              const reason = prompt("Review reason (required, max 500 characters):");
              if (!reason || !reason.trim()) return;
              button.disabled = true;
              try {
                const result = await candidateAction(item.id, "review", {
                  decision,
                  reason: reason.trim()
                });
                setStatus("capabilityCandidateStatus", result.message || `Candidate ${decision}.`);
                await loadCandidates();
              } catch (error) {
                setStatus("capabilityCandidateStatus", error.message);
                button.disabled = false;
              }
            });
            box.append(button);
          }
        }
        list.append(box);
      }
    } catch (error) {
      list.append(element("p", error.message));
    }
  }

  $("refreshCapabilityCandidates").addEventListener("click", loadCandidates);
})();
