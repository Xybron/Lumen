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
export const TEXT_PAGES = [
  {
    source: "privacy.html",
    output: "privacy.html",
    path: "/privacy",
    title: "Privacy Policy — Lumen",
    description:
      "What Lumen keeps on your computer, what its online services store, and the choices you have.",
  },
  {
    source: "terms.html",
    output: "terms.html",
    path: "/terms",
    title: "Terms of Use — Lumen",
    description:
      "The terms for downloading Lumen, creating an account and using its Free and Pro plans.",
  },
  {
    source: "not-found.html",
    output: "404.html",
    path: null,
    title: "Page not found — Lumen",
    description: "This page isn’t here. Find Lumen downloads and help on the home page.",
  },
];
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
  // Installers are not signed yet, so anyone can compare the file they received
  // with the one that was published.
  const fileCheck = (d) => {
    const file = decodeURIComponent(new URL(d.url).pathname.split("/").pop());
    const command = d.platform === "darwin" ? `shasum -a 256 ~/Downloads/${file}` : `Get-FileHash ~\\Downloads\\${file}`;
    return `<details class="download-check"><summary>Check the file you downloaded</summary><p>In ${d.platform === "darwin" ? "Terminal" : "PowerShell"}, run:</p><code>${e(command)}</code><p>The result must match this SHA-256${d.platform === "darwin" ? "" : " (capital letters are fine)"}. If it doesn’t, delete the file and download it here again.</p><code>${e(d.sha256)}</code></details>`;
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
      <div class="download-card-footer">${published ? `<a class="button button-primary installer-link" href="${e(d.url)}" data-version="${e(d.version)}" aria-label="Download Lumen ${e(d.version)} for ${e(d.name)}">${icon("download-minimalistic-linear")}Download for ${d.platform === "darwin" ? "Mac" : "Windows"}</a><p class="download-card-status">Version ${e(d.version)} · ${e(config.channel)}</p>${fileCheck(d)}` : '<button type="button" class="button download-unavailable" disabled>Coming soon</button><p class="download-card-status">This installer is not available yet.</p>'}</div>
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
  const year = String(new Date().getUTCFullYear());
  const footer = (home) => `<footer class="site-footer wrap">
      <div>
        <a class="wordmark" href="${home ? "#top" : "/"}" aria-label="${home ? "Lumen, back to top" : "Lumen home"}">${mark}<span>lumen</span></a>
        <p>Made for the people behind the service.</p>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <a href="${home ? "" : "/"}#downloads">Downloads</a><a href="${home ? "" : "/"}#questions">Help &amp; setup</a>${config.supportEmail ? `<a href="mailto:${e(config.supportEmail)}">Support</a>` : ""}<a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/credits.txt">Credits</a><span>© ${year} Lumen</span>
      </nav>
    </footer>`;
  const replacements = {
    MARK: mark,
    FOOTER: footer(true),
    SUPPORT_EMAIL: e(config.supportEmail ?? ""),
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
    YEAR: year,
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
  // {{IF_SUPPORT}}…{{END_SUPPORT}} appears only when a support address is set.
  const fill = (template, fields) =>
    template
      .replace(/\{\{IF_SUPPORT\}\}([\s\S]*?)\{\{END_SUPPORT\}\}/g, (_match, text) =>
        config.supportEmail ? text : "",
      )
      .replace(/\{\{BRAND:([a-z-]+)\}\}/g, (_match, name) => brand(name))
      .replace(/\{\{ICON:([a-z-]+)\}\}/g, (_match, name) => icon(name))
      .replace(/\{\{([A-Z_]+)\}\}/g, (_match, name) => {
        if (!(name in fields)) throw Error(`Unknown template field: ${name}`);
        return fields[name];
      });
  const html = fill(
    await fs.readFile(path.join(root, "src/index.html"), "utf8"),
    replacements,
  );
  await fs.mkdir(output, { recursive: true });
  await fs.cp(path.join(root, "public"), output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), html);
  // Privacy, terms and the not-found page share one text-page shell. Their
  // copy lives in content/pages as trusted HTML; fields are filled the same way.
  const shell = await fs.readFile(path.join(root, "src/page.html"), "utf8");
  for (const page of TEXT_PAGES) {
    const body = fill(
      await fs.readFile(path.join(root, "content/pages", page.source), "utf8"),
      { SUPPORT_EMAIL: e(config.supportEmail ?? "") },
    );
    const url = config.siteUrl && page.path ? new URL(page.path, config.siteUrl).href : "";
    await fs.writeFile(
      path.join(output, page.output),
      fill(shell, {
        MARK: mark,
        FOOTER: footer(false),
        PAGE_TITLE: e(page.title),
        PAGE_DESCRIPTION: e(page.description),
        PAGE_META: page.path
          ? url ? `<link rel="canonical" href="${e(url)}" />` : ""
          : '<meta name="robots" content="noindex" />',
        PAGE_BODY: body,
      }),
    );
  }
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
