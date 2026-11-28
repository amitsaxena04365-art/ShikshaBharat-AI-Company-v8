import { isAllowedOfficialSource } from "./official-source-policy.js";




export async function checkOfficialSource(sourceUrl) {
  let url;

  try {
    url = new URL(String(sourceUrl || ""));
  } catch {
    return {
      reachable: false,
      httpStatus: null,
      contentType: null,
      note: "Invalid URL; nothing was fetched."
    };
  }

  if (!isAllowedOfficialSource(url.href)) {
    return {
      reachable: false,
      httpStatus: null,
      contentType: null,
      note: "Source host is not on the official-domain allowlist; nothing was fetched."
    };
  }

  try {
    const response = await fetch(url.href, {
      method: "GET",
      redirect: "manual",
      headers: {
        "Accept": "text/html,application/xhtml+xml",
        "Range": "bytes=0-1023",
        "User-Agent": "ShikshaBharat-Official-Source-Checker/1.0"
      },
      signal: AbortSignal.timeout(10000)
    });

    const httpStatus = response.status;
    const contentType = (
      response.headers.get("content-type") || ""
    ).split(";")[0].trim().toLowerCase();

    if (response.body) {
      await response.body.cancel().catch(() => {});
    }

    if (httpStatus >= 300 && httpStatus < 400) {
      return {
        reachable: false,
        httpStatus,
        contentType,
        note: "Redirect blocked; source was not followed."
      };
    }

    const reachable =
      httpStatus >= 200 &&
      httpStatus < 300 &&
      ["text/html", "application/xhtml+xml"].includes(contentType);

    return {
      reachable,
      httpStatus,
      contentType,
      note: reachable
        ? "Allowlisted official HTTPS host returned an HTML response. Content and integration safety remain unverified."
        : "Expected successful HTML response was not received."
    };
  } catch {
    return {
      reachable: false,
      httpStatus: null,
      contentType: null,
      note: "Network request failed or timed out."
    };
  }
}
