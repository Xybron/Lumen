export function validateRelease(config) {
  const version = /^\d+\.\d+\.\d+$/;
  const isoDate = (value) =>
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value);
  function check(ok, message) {
    if (!ok) throw new Error(message);
  }
  function https(value, label) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`${label} must be an absolute HTTPS URL.`);
    }
    check(
      url.protocol === "https:" && !url.username && !url.password,
      `${label} must use HTTPS without embedded credentials.`,
    );
    check(
      !/(^|\.)(example\.(com|org|net|invalid)|localhost|invalid)$/.test(
        url.hostname,
      ),
      `${label} must point to your actual hosting, not an example address.`,
    );
    return url;
  }
  check(
    config && typeof config === "object",
    "Release configuration is required.",
  );
  check(version.test(config.version), "version must use major.minor.patch.");
  check(
    isoDate(config.releaseDate),
    "releaseDate must be a valid YYYY-MM-DD date.",
  );
  if (config.siteUrl !== null) https(config.siteUrl, "siteUrl");
  // Optional until a monitored mailbox exists; null hides every support link.
  check(
    config.supportEmail === null ||
      (typeof config.supportEmail === "string" &&
      /^[^\s@<>"'&]+@[^\s@<>"'&]+\.[a-z]{2,}$/i.test(config.supportEmail) &&
        !/@(example\.(com|org|net)|[^@]*\.invalid)$/i.test(config.supportEmail)),
    "supportEmail must be null or a real email address.",
  );
  for (const key of ["channel", "releaseTitle", "releaseSummary"])
    check(
      typeof config[key] === "string" && config[key].length > 0,
      `${key} is required.`,
    );
  check(
    Array.isArray(config.changes) && config.changes.length > 0,
    "At least one release note is required.",
  );
  for (const change of config.changes)
    check(
      typeof change.title === "string" &&
        typeof change.description === "string",
      "Release notes need a title and description.",
    );
  check(
    Array.isArray(config.downloads) && config.downloads.length === 3,
    "Provide all three supported download targets.",
  );
  const allowed = {
      "mac-arm64": "darwin/arm64/dmg",
      "mac-x64": "darwin/x64/dmg",
      "windows-x64": "win32/x64/exe",
    },
    seen = new Set();
  for (const entry of config.downloads) {
    check(
      allowed[entry.id] ===
        `${entry.platform}/${entry.arch}/${entry.extension}` &&
        !seen.has(entry.id),
      `Invalid or duplicate target: ${entry.id}`,
    );
    seen.add(entry.id);
    for (const key of ["name", "chip", "requirements"])
      check(
        typeof entry[key] === "string" && entry[key].length > 0,
        `${entry.id}: ${key} is required.`,
      );
    check(
      entry.version === null || version.test(entry.version),
      `${entry.id}: invalid version.`,
    );
    if (entry.url === null) {
      check(
        entry.sha256 === null &&
          entry.sizeBytes === null &&
          entry.publishedAt === null,
        `${entry.id}: unpublished downloads must not claim file metadata.`,
      );
      continue;
    }
    https(entry.url, `${entry.id} URL`);
    check(
      version.test(entry.version),
      `${entry.id}: a published installer needs its own version.`,
    );
    check(
      /^[a-f0-9]{64}$/.test(entry.sha256),
      `${entry.id}: SHA-256 must contain 64 lowercase hexadecimal characters.`,
    );
    check(
      Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes > 0,
      `${entry.id}: sizeBytes must be a positive integer.`,
    );
    check(
      isoDate(entry.publishedAt),
      `${entry.id}: publishedAt must be a valid YYYY-MM-DD date.`,
    );
  }
  return config;
}
export const available = (download) =>
  typeof download.url === "string" && download.url.length > 0;
export const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
export const fileSize = (bytes) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.ceil(bytes / 1024 ** 2)} MB`;
