export const OFFICIAL_HOSTS = new Set([
  "ai.google.dev",
  "aistudio.google.com",
  "docs.github.com",
  "docs.expo.dev"
]);

export function isAllowedOfficialSource(sourceUrl) {
  let url;

  try {
    url = new URL(String(sourceUrl || ""));
  } catch {
    return false;
  }

  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    OFFICIAL_HOSTS.has(url.hostname.toLowerCase())
  );
}
