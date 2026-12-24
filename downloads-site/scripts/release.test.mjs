import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateRelease, available, escapeHtml } from "./releases.mjs";
import { build } from "./build.mjs";
const source = JSON.parse(
  await fs.readFile(
    new URL("../content/releases.json", import.meta.url),
    "utf8",
  ),
);
const pending = () => {
  const config = structuredClone(source);
  config.siteUrl = null;
  for (const download of config.downloads)
    Object.assign(download, {
      url: null,
      sha256: null,
      sizeBytes: null,
      publishedAt: null,
    });
  return config;
};
const ready = () => {
  const config = pending();
  config.siteUrl = "https://lumen.test";
  Object.assign(config.downloads[0], {
    url: "https://downloads.lumen.test/lumen-1.1.2-arm64.dmg",
    version: "1.1.2",
    sha256: "a".repeat(64),
    sizeBytes: 250000000,
    publishedAt: "2026-12-01",
  });
  return config;
};

test("unpublished targets are honest, valid configuration", () => {
  const config = pending();
  assert.equal(validateRelease(config), config);
  assert.equal(config.downloads.some(available), false);
});
test("published installers require their own version, checksum, size and date", () => {
  for (const [field, value] of [
    ["version", null],
    ["sha256", null],
    ["sha256", "a123"],
    ["sizeBytes", 0],
    ["sizeBytes", 1.5],
    ["publishedAt", "2026-02-30"],
  ]) {
    const config = ready();
    config.downloads[0][field] = value;
    assert.throws(() => validateRelease(config), undefined, field);
  }
  assert.doesNotThrow(() => validateRelease(ready()));
});
test("unpublished targets cannot claim a checksum or publication date", () => {
  const config = pending();
  config.downloads[0].sha256 = "a".repeat(64);
  assert.throws(() => validateRelease(config), /unpublished downloads/);
});
test("rejects unsafe and placeholder download URLs", () => {
  for (const url of [
    "javascript:alert(1)",
    "http://lumen.test/file.dmg",
    "https://user:secret@lumen.test/file.dmg",
    "https://example.com/file.dmg",
    "/file.dmg",
  ]) {
    const config = ready();
    config.downloads[0].url = url;
    assert.throws(() => validateRelease(config), undefined, url);
  }
});
test("prevents cross-platform and duplicate installer targets", () => {
  const config = ready();
  config.downloads[1] = { ...config.downloads[0] };
  assert.throws(() => validateRelease(config), /duplicate/);
  const invalid = ready();
  invalid.downloads[0].arch = "x64";
  assert.throws(() => validateRelease(invalid), /Invalid/);
});
test("invalid calendar dates and versions fail before building", () => {
  for (const releaseDate of ["2026-13-01", "2026-02-30", "2026-1-01"]) {
    const config = ready();
    config.releaseDate = releaseDate;
    assert.throws(() => validateRelease(config), /valid YYYY-MM-DD/);
  }
  const config = ready();
  config.version = "latest";
  assert.throws(() => validateRelease(config), /major.minor.patch/);
});
test("text and attribute content is HTML escaped", () => {
  assert.equal(
    escapeHtml("<img onerror=\"bad()\"> & 'x'"),
    "&lt;img onerror=&quot;bad()&quot;&gt; &amp; &#39;x&#39;",
  );
});
test("static build works without JavaScript and never invents download links", async () => {
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "lumen-download-test-"),
  );
  try {
    const configPath = path.join(temporary, "config.json");
    const output = path.join(temporary, "dist");
    await fs.writeFile(configPath, JSON.stringify(pending()));
    const result = await build({ output, configPath });
    let html = await fs.readFile(path.join(output, "index.html"), "utf8");
    assert.equal(result.published, 0);
    assert.equal(
      (html.match(/download-unavailable" disabled/g) || []).length,
      3,
    );
    assert.ok(!html.includes("installer-link"));
    assert.ok(!html.includes("download-check"), "No checksum without a file");
    assert.ok(
      html.includes('data-target="mac-arm64"') &&
        html.includes('data-target="windows-x64"'),
    );
    assert.ok(!/\{\{[A-Z_]/.test(html));
    const config = ready();
    config.changes[0].title = "<img src=x onerror=alert(1)>";
    config.downloads[0].url += "?file=mac&version=1.1.2";
    Object.assign(config.downloads[2], {
      url: "https://downloads.lumen.test/Lumen-1.1.2-win-x64-setup.exe",
      version: "1.1.2",
      sha256: "b".repeat(64),
      sizeBytes: 250000000,
      publishedAt: "2026-12-01",
    });
    await fs.writeFile(configPath, JSON.stringify(config));
    await build({ output, configPath });
    html = await fs.readFile(path.join(output, "index.html"), "utf8");
    assert.equal(
      (html.match(/class="button button-primary installer-link"/g) || [])
        .length,
      2,
    );
    const cards = html.split('<article class="download-card').slice(1);
    const cardFor = (id) => cards.find((card) => card.includes(`data-target="${id}"`));
    assert.ok(cardFor("mac-arm64").includes("a".repeat(64)) && cardFor("mac-arm64").includes("shasum -a 256 ~/Downloads/lumen-1.1.2-arm64.dmg<"));
    assert.ok(cardFor("windows-x64").includes("b".repeat(64)) && cardFor("windows-x64").includes("Get-FileHash ~\\Downloads\\Lumen-1.1.2-win-x64-setup.exe<"));
    assert.ok(!cardFor("mac-x64").includes("SHA-256"));
    assert.ok(html.includes("?file=mac&amp;version=1.1.2"));
    assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(!html.includes("<img src=x"));
    assert.ok(!html.includes("Verify your download"));
    assert.ok(!html.includes("copy-checksum"));
    // Social crawlers read the initial HTML without running app.js.
    const head = html.slice(0, html.indexOf("</head>"));
    const meta = (name) => {
      const matches = [...head.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)"`, "g"))];
      assert.equal(matches.length, 1, `Exactly one ${name} in the initial head`);
      return matches[0][1];
    };
    assert.equal(meta("twitter:card"), "summary_large_image");
    assert.equal(meta("twitter:title"), meta("og:title"));
    const imageUrl = new URL(meta("og:image"));
    assert.equal(imageUrl.origin, config.siteUrl);
    assert.equal(meta("twitter:image"), imageUrl.href);
    assert.equal(meta("og:image:secure_url"), imageUrl.href);
    assert.equal(meta("twitter:image:alt"), meta("og:image:alt"));
    assert.equal(meta("og:image:type"), "image/jpeg");
    const socialImage = await fs.readFile(path.join(output, imageUrl.pathname));
    assert.equal(socialImage.readUInt16BE(0), 0xffd8, "Social image is a real JPEG");
    assert.ok(socialImage.length < 300_000, "Social image stays lightweight");
    // Read the JPEG frame to catch metadata dimensions drifting from the asset.
    let frame;
    for (let offset = 2; offset < socialImage.length;) {
      const marker = socialImage.readUInt16BE(offset);
      const length = socialImage.readUInt16BE(offset + 2);
      if ([0xffc0, 0xffc1, 0xffc2].includes(marker)) {
        frame = { height: socialImage.readUInt16BE(offset + 5), width: socialImage.readUInt16BE(offset + 7) };
        break;
      }
      offset += length + 2;
    }
    assert.deepEqual(frame, { width: Number(meta("og:image:width")), height: Number(meta("og:image:height")) });
    assert.deepEqual(frame, { width: 1200, height: 630 });
    const manifest = JSON.parse(
      await fs.readFile(path.join(output, "releases.json"), "utf8"),
    );
    assert.equal(manifest.downloads[0].sha256, "a".repeat(64));
    // Cloudflare Pages serves /privacy from privacy.html.
    for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
      await fs.access(path.join(output, path.extname(match[1]) ? match[1] : match[1] + ".html"));
    }
    assert.ok(
      (await fs.readFile(path.join(output, "_headers"), "utf8")).includes(
        "script-src 'self'",
      ),
    );
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});
test("privacy, terms and not-found pages share the site shell and footer links", async () => {
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "lumen-download-test-"),
  );
  try {
    const configPath = path.join(temporary, "config.json");
    const output = path.join(temporary, "dist");
    const config = ready();
    config.supportEmail = null;
    await fs.writeFile(configPath, JSON.stringify(config));
    await build({ output, configPath });
    for (const file of ["index.html", "privacy.html", "terms.html", "404.html"]) {
      const html = await fs.readFile(path.join(output, file), "utf8");
      assert.ok(!html.includes("mailto:") && !/\{\{|SUPPORT/.test(html), `${file} hides support without an address`);
    }
    assert.ok(!(await fs.readFile(path.join(output, "index.html"), "utf8")).includes("How do I get help"));
    config.supportEmail = "help@lumen.test";
    await fs.writeFile(configPath, JSON.stringify(config));
    await build({ output, configPath });
    const home = await fs.readFile(path.join(output, "index.html"), "utf8");
    for (const href of ["/privacy", "/terms", "mailto:help@lumen.test"])
      assert.ok(home.includes(`href="${href}"`), `Home footer links to ${href}`);
    assert.ok(home.includes("How do I get help"));
    for (const [file, canonical] of [
      ["privacy.html", "https://lumen.test/privacy"],
      ["terms.html", "https://lumen.test/terms"],
      ["404.html", null],
    ]) {
      const html = await fs.readFile(path.join(output, file), "utf8");
      assert.ok(!/\{\{[A-Z_]/.test(html), `${file} fills every field`);
      assert.equal((html.match(/<h1[ >]/g) || []).length, 1, `${file} has one heading`);
      assert.ok(html.includes('href="/#downloads"'), `${file} links back to downloads`);
      assert.ok(!html.includes("app.js"), `${file} keeps a solid header`);
      if (canonical) {
        assert.ok(html.includes(`<link rel="canonical" href="${canonical}" />`));
        assert.ok(html.includes('href="mailto:help@lumen.test"'));
        assert.ok(html.includes("Xybron Labs"));
      } else assert.ok(html.includes('<meta name="robots" content="noindex" />'));
      for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g))
        await fs.access(path.join(output, path.extname(match[1]) ? match[1] : match[1] + ".html"));
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});
test("the support address is null or real", () => {
  assert.doesNotThrow(() => validateRelease({ ...ready(), supportEmail: null }));
  for (const supportEmail of [undefined, "", "support", "help@example.com", 'a"b@lumen.test']) {
    const config = ready();
    config.supportEmail = supportEmail;
    assert.throws(() => validateRelease(config), /supportEmail/, String(supportEmail));
  }
});
