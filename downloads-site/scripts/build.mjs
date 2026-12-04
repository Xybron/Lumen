import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateRelease,
  available,
  escapeHtml as e,
  fileSize,
} from "./releases.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export async function build({
  output = path.join(root, "dist"),
  configPath = path.join(root, "content/releases.json"),
} = {}) {
  const config = validateRelease(
    JSON.parse(await fs.readFile(configPath, "utf8")),
  );
  const solar = JSON.parse(
    await fs.readFile(
      path.join(root, "node_modules/@iconify-json/solar/icons.json"),
      "utf8",
    ),
  );
  const icon = (name) => {
    if (!solar.icons[name]) throw new Error(`Unknown Solar icon: ${name}`);
    return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${solar.icons[name].body}</svg>`;
  };
  const logos = JSON.parse(
    await fs.readFile(
      path.join(root, "node_modules/@iconify-json/logos/icons.json"),
      "utf8",
    ),
  );
  const brand = (name) => {
    const logo = logos.icons[name];
    if (!logo || !["apple", "microsoft-windows-icon"].includes(name))
      throw new Error(`Unknown platform logo: ${name}`);
    return `<svg class="brand-icon brand-${name}" viewBox="0 0 ${logo.width || logos.width || 256} ${logo.height || logos.height || 256}" aria-hidden="true" focusable="false">${logo.body}</svg>`;
  };
  const card = (d) => {
    const published = available(d);
    return `<article class="download-card${published ? " is-available" : " is-pending"}" data-target="${e(d.id)}">
      <p class="target-tag">Selected for this computer</p>
      <div class="download-card-top">${brand(d.platform === "darwin" ? "apple" : "microsoft-windows-icon")}<span class="download-state">${published ? "Available now" : "In preparation"}</span></div>
      <div class="download-card-body">
        <div class="download-identity"><h4>${e(d.name)}</h4><p class="download-chip">${e(d.chip)}</p></div>
        <dl><div><dt>Requires</dt><dd>${e(d.requirements)}</dd></div><div><dt>Installer</dt><dd>${published ? `${d.extension.toUpperCase()} · ${fileSize(d.sizeBytes)}` : d.extension.toUpperCase()}</dd></div></dl>
      </div>
      <div class="download-card-footer">${published ? `<a class="button button-primary installer-link" href="${e(d.url)}" data-version="${e(d.version)}" aria-label="Download Lumen ${e(d.version)} for ${e(d.name)}">${icon("download-minimalistic-linear")}Download for ${d.platform === "darwin" ? "Mac" : "Windows"}</a><p class="download-card-status">Version ${e(d.version)} · ${e(config.channel)}</p>` : '<button type="button" class="button download-unavailable" disabled>Coming soon</button><p class="download-card-status">This installer is not available yet.</p>'}</div>
    </article>`;
  };
  const mark =
    '<svg class="mark" viewBox="0 0 62 62" fill="currentColor" aria-hidden="true" focusable="false"><path d="M0 0H28V10C28 20 20 28 10 28H0Z M34 0H40C52 0 62 10 62 22V28H34Z M0 50C0 41 7 34 16 34H28V62H12C5 62 0 57 0 50Z M34 62V58C34 45 45 34 58 34H62V62Z"/></svg>';
  const socialTitle = "Lumen — Make room for the message.";
  const socialDescription =
    "Bring your church service together with lyrics, scripture, screens, sound and shareable sermon notes. Discover Lumen and get ready for Sunday.";
  const socialImageAlt =
    "Large Lumen logo and ‘Make room for the message’ beside sculptural citron-green refracted glass on charcoal. Lyrics, scripture, screens & sound.";
  const socialUrl = config.siteUrl ? new URL("/", config.siteUrl).href : "";
  const socialImageUrl = config.siteUrl
    ? new URL("/images/lumen-social-card-v4.jpg", config.siteUrl).href
    : "";
  const replacements = {
    MARK: mark,
    SOCIAL_TITLE: e(socialTitle),
    SOCIAL_DESCRIPTION: e(socialDescription),
    CHANNEL: e(config.channel),
    HERO_AVAILABILITY: config.downloads.some(available)
      ? config.downloads
          .filter(available)
          .map((d) => `${e(d.name)} available`)
          .join(" · ")
      : "Installers coming soon",
    VERSION: e(config.version),
    YEAR: String(new Date().getUTCFullYear()),
    RELEASE_TITLE: e(config.releaseTitle),
    RELEASE_SUMMARY: e(config.releaseSummary),
    RELEASE_DATE: new Date(
      config.releaseDate + "T12:00:00Z",
    ).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
    RELEASE_NOTES: config.changes
      .map(
        (change) =>
          `<article class="release-note">${icon("check-circle-linear")}<div><h3>${e(change.title)}</h3><p>${e(change.description)}</p></div></article>`,
      )
      .join(""),
    MAC_DOWNLOADS: config.downloads
      .filter((d) => d.platform === "darwin")
      .map(card)
      .join(""),
    WINDOWS_DOWNLOADS: config.downloads
      .filter((d) => d.platform === "win32")
      .map(card)
      .join(""),
    SOCIAL_META: config.siteUrl
      ? [
          `<link rel="canonical" href="${e(socialUrl)}">`,
          `<meta property="og:url" content="${e(socialUrl)}">`,
          `<meta property="og:image" content="${e(socialImageUrl)}">`,
          `<meta property="og:image:secure_url" content="${e(socialImageUrl)}">`,
          '<meta property="og:image:type" content="image/jpeg">',
          '<meta property="og:image:width" content="1200">',
          '<meta property="og:image:height" content="630">',
          `<meta property="og:image:alt" content="${e(socialImageAlt)}">`,
          '<meta name="twitter:card" content="summary_large_image">',
          `<meta name="twitter:title" content="${e(socialTitle)}">`,
          `<meta name="twitter:description" content="${e(socialDescription)}">`,
          `<meta name="twitter:image" content="${e(socialImageUrl)}">`,
          `<meta name="twitter:image:alt" content="${e(socialImageAlt)}">`,
        ].join("\n    ")
      : "",
  };
  let html = await fs.readFile(path.join(root, "src/index.html"), "utf8");
  html = html
    .replace(/\{\{BRAND:([a-z-]+)\}\}/g, (_match, name) => brand(name))
    .replace(/\{\{ICON:([a-z-]+)\}\}/g, (_match, name) => icon(name))
    .replace(/\{\{([A-Z_]+)\}\}/g, (_match, name) => {
      if (!(name in replacements))
        throw Error(`Unknown template field: ${name}`);
      return replacements[name];
    });
  await fs.mkdir(output, { recursive: true });
  await fs.cp(path.join(root, "public"), output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), html);
  for (const file of ["styles.css", "app.js"])
    await fs.copyFile(path.join(root, "src", file), path.join(output, file));
  await fs.mkdir(path.join(output, "vendor"), { recursive: true });
  for (const [from, to] of [
    ["gsap/dist/gsap.min.js", "gsap.min.js"],
    ["gsap/dist/ScrollTrigger.min.js", "ScrollTrigger.min.js"],
    ["lenis/dist/lenis.min.js", "lenis.min.js"],
  ])
    await fs.copyFile(
      path.join(root, "node_modules", from),
      path.join(output, "vendor", to),
    );
  await fs.copyFile(configPath, path.join(output, "releases.json"));
  await fs.copyFile(
    path.join(root, "licenses/Lenis-LICENSE.txt"),
    path.join(output, "vendor/Lenis-LICENSE.txt"),
  );
  await fs.copyFile(
    path.join(root, "licenses/Inter-LICENSE.txt"),
    path.join(output, "fonts/Inter-LICENSE.txt"),
  );
  return {
    output,
    published: config.downloads.filter(available).length,
    targets: config.downloads.length,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = await build();
  console.log(
    `Built ${result.output}. ${result.published}/${result.targets} installer links configured.`,
  );
  if (!result.published)
    console.log(
      "The page is ready. Download buttons stay unavailable until real installer URLs and checksums are configured.",
    );
}
