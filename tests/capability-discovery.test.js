import test from "node:test";
import assert from "node:assert/strict";
import { searchGitHubRepositories } from "../tools/capability-discovery.js";

test("discovery rejects short queries without making a request", async () => {
  let called = false;

  await assert.rejects(
    searchGitHubRepositories("AI", async () => {
      called = true;
      throw new Error("Should not be called");
    }),
    /3 to 100 characters/
  );

  assert.equal(called, false);
});

test("discovery uses the fixed GitHub endpoint and limits results", async () => {
  let requestedUrl;
  let requestedOptions;

  const fakeFetch = async (url, options) => {
    requestedUrl = new URL(url);
    requestedOptions = options;

    return {
      ok: true,
      status: 200,
      json: async () => ({
        items: Array.from({ length: 8 }, (_, i) => ({
          name: `repo-${i}`,
          full_name: `owner/repo-${i}`,
          description: "Public test repository",
          html_url: `https://github.com/owner/repo-${i}`,
          language: "JavaScript",
          stargazers_count: i,
          updated_at: "2026-10-20T00:00:00Z"
        }))
      })
    };
  };

  const result = await searchGitHubRepositories("AI teacher", fakeFetch);

  assert.equal(requestedUrl.origin, "https://api.github.com");
  assert.equal(requestedUrl.pathname, "/search/repositories");
  assert.equal(requestedUrl.searchParams.get("q"), "AI teacher");
  assert.equal(requestedUrl.searchParams.get("per_page"), "5");
  assert.equal(requestedOptions.redirect, "error");
  assert.equal(result.resultCount, 5);
  assert.equal(result.results.length, 5);
  assert.equal(result.results[0].installed, false);
  assert.equal(result.results[0].requiresApproval, true);
  assert.equal(result.results[0].status, "discovery-only");
});

test("discovery reports HTTP errors without accepting results", async () => {
  await assert.rejects(
    searchGitHubRepositories("AI agents", async () => ({
      ok: false,
      status: 403
    })),
    /HTTP 403/
  );
});

test("discovery rejects control characters", async () => {
  await assert.rejects(
    searchGitHubRepositories("AI\nteacher", async () => {
      throw new Error("Should not be called");
    }),
    /control characters/
  );
});

test("discovery rejects unsafe or non-repository GitHub URLs", async () => {
  const urls = [
    "https://github.com.evil.example/owner/repo",
    "https://user@github.com/owner/repo",
    "https://github.com:8443/owner/repo",
    "https://github.com/owner/repo/issues",
    "https://github.com/owner/repo?tab=readme",
    "http://github.com/owner/repo",
    "https://github.com/owner%2Frepo/name"
  ];

  for (let offset = 0; offset < urls.length; offset += 5) {
    const batch = urls.slice(offset, offset + 5);
    const result = await searchGitHubRepositories("AI agents", async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        items: batch.map((html_url, i) => ({
          name: `unsafe-${offset + i}`,
          full_name: `owner/repo-${offset + i}`,
          html_url
        }))
      })
    }));

    assert.equal(result.results.length, batch.length);
    for (const item of result.results) {
      assert.equal(item.url, null);
      assert.equal(item.installed, false);
      assert.equal(item.requiresApproval, true);
    }
  }
});

test("discovery normalizes a valid GitHub repository URL", async () => {
  const result = await searchGitHubRepositories("AI agents", async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      items: [{
        name: "sample",
        full_name: "owner/sample",
        html_url: "https://github.com/owner/sample/"
      }]
    })
  }));

  assert.equal(result.results[0].url, "https://github.com/owner/sample/");
});
