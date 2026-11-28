const SEARCH_ENDPOINT = "https://api.github.com/search/repositories";
const MAX_RESULTS = 5;

function isValidGitHubRepositoryUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;

  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "github.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      /^\/[^/]+\/[^/]+\/?$/.test(url.pathname) &&
      !/%2f|%5c/i.test(url.pathname);
  } catch {
    return false;
  }
}

export async function searchGitHubRepositories(query, fetchImpl = fetch) {
  const search = String(query || "").trim();

  if (search.length < 3 || search.length > 100) {
    throw new Error("Search query must contain 3 to 100 characters.");
  }

  if (/[\u0000-\u001f\u007f]/.test(search)) {
    throw new Error("Search query contains unsupported control characters.");
  }

  const url = new URL(SEARCH_ENDPOINT);
  url.searchParams.set("q", search);
  url.searchParams.set("sort", "stars");
  url.searchParams.set("order", "desc");
  url.searchParams.set("per_page", String(MAX_RESULTS));

  const response = await fetchImpl(url.href, {
    method: "GET",
    redirect: "error",
    headers: {
      "Accept": "application/vnd.github+json",
      "User-Agent": "ShikshaBharat-Capability-Discovery/1.0"
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`GitHub search failed with HTTP ${response.status}.`);
  }

  const data = await response.json();
  const items = Array.isArray(data.items) ? data.items : [];

  return {
    ok: true,
    source: "GitHub public repository search",
    query: search,
    resultCount: Math.min(items.length, MAX_RESULTS),
    results: items.slice(0, MAX_RESULTS).map(item => ({
      name: String(item.name || "").slice(0, 200),
      fullName: String(item.full_name || "").slice(0, 200),
      description: String(item.description || "").slice(0, 500),
      url: isValidGitHubRepositoryUrl(item.html_url)
          ? new URL(item.html_url).href
          : null,
      language: String(item.language || "").slice(0, 100),
      stars: Number.isSafeInteger(item.stargazers_count)
        ? Math.max(0, item.stargazers_count)
        : 0,
      updatedAt: String(item.updated_at || "").slice(0, 40),
      status: "discovery-only",
      installed: false,
      requiresApproval: true
    }))
  };
}
