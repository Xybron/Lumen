# Lumen downloads

A standalone download website for Lumen, built for Cloudflare Pages. The page
is static; one read-only Pages Function streams installers from R2. This project does not include the desktop app, its
backend, credentials, operator data or installer binaries.

## Repository arrangement

This site lives in the main Lumen repository under **`downloads-site/`**. It is
self-contained, so it can move to its own repository later without changing the
application. Keep the Lumen repository private: Cloudflare can build a repository
you grant it access to, while serving the resulting website publicly.

Installers live in the private `lumen-releases` R2 bucket in the same Cloudflare
account as this Pages project. Public downloads use `/downloads/vVERSION/FILENAME`
on this site. No public source repository or public R2 development URL is needed.

Website deployment remains a separate step from committing and pushing this
source. Publishing the website does not publish an app update or approve a license.

## Local development

Use Node.js 22 or later. From this directory:

```sh
npm ci
npm test
npm run build
npm run preview
```

Open `http://127.0.0.1:4175`. To rebuild when editing source, use `npm run dev`
instead of `npm run preview`, then refresh the browser. Stop the preview with
Control-C. Set `PORT` if 4175 is already in use.

- `src/index.html` — accessible page structure and product copy.
- `src/styles.css` — responsive layout, typography and visual design.
- `src/app.js` — service walkthrough, platform tabs, checksum copy, FAQ links and optional motion.
- `content/releases.json` — the only file needed for routine release updates. It
  also holds `siteUrl` and the public `supportEmail` (null hides support links).
- `content/pages/` — Privacy Policy, Terms of Use and the 404 page, rendered into
  `src/page.html` and served at `/privacy`, `/terms` and for missing pages.
- `public/images/email/` — logo and banner loaded by the Supabase auth emails;
  keep these paths stable.
- `public/` — original Lumen art, font, favicon, credits and Cloudflare headers.
- `dist/` — generated website; do not commit it or `node_modules/`.

The product introduction includes a keyboard-accessible Prepare / Present / Share
walkthrough, original human-and-green-glass Notes and broadcast stories, and a
first-run guide.
Its examples are fictional and labeled; they never load operator content.
The walkthrough shows all three stories when JavaScript is unavailable.

All fonts, imagery, icons and scripts are served locally. The page has no account
form, analytics, API keys or connection to Lumen's production engine. Download
links and content are generated as HTML, so they remain usable without
JavaScript. GSAP and Lenis enhance motion on suitable devices; touch and reduced
motion use native scrolling. No WebGL or video background is required.

## Publish with Cloudflare Pages

Connect the existing Lumen GitHub repository to Cloudflare Pages:

1. Create a **Pages** project, connect the Lumen repository, and select **`prod`** as the production branch.
2. Framework preset: **None**. Build command: **`npm run build`**.
3. Root directory: **`downloads-site`**. Build output directory: **`dist`**, relative
   to that root. The `.node-version` file selects Node 22; set `NODE_VERSION=22` if
   you override the runtime in Cloudflare.
4. Deploy, then add your custom domain if wanted.
5. Set `siteUrl` in `content/releases.json` to that real HTTPS address and push.
   This enables the canonical URL and social-sharing image URL.

If you move this folder's contents to a separate repository later, leave the
Cloudflare root directory empty. The build command and output directory stay
the same. For this shared repository, you can restrict Pages build watch paths
to `downloads-site/*` so unrelated app changes do not rebuild the website.

Cloudflare automatically builds later pushes to the connected production branch.
The included `_headers` applies security and cache headers to the static files.
`wrangler.jsonc` binds `INSTALLERS` to `lumen-releases` in the downloads account.
The binding requires no API secret in the website. `_routes.json` invokes the
function only for `/downloads/*`, keeping page and asset requests static.

[Cloudflare static-site deployment guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)

## Add real installers

Each target is published independently after its native build and installation
checks pass.
Do not mark a target available until its actual installer has been built,
installed and checked on the intended platform. The page shows “Installer coming
soon” for unpublished targets, never a pretend download button.

Keep installers out of this Git repository and the Pages build. Pages has a
**25 MiB limit per asset**, so desktop installers belong in Cloudflare R2.
Upload large files with an S3 multipart client, using a short-lived Object Read
& Write credential limited to `lumen-releases`. Store the checksum in the
object's custom metadata as `sha256`; the download function refuses objects
without it. Never overwrite a published versioned key or commit upload credentials.
Revoke the temporary credential and remove its local copy after verification.

The Lumen repository's `scripts/publish-installer.mjs` does all of this for one
installer, on Mac or Windows. The R2 dashboard and Wrangler stop at about 300 MB,
so use it for every installer:

1. Build the installer. Its folder must also hold the `SHA256SUMS.txt` that the
   packager wrote; a Windows CI artifact includes it.
2. In the Cloudflare account that holds `lumen-releases`, open **R2 → API
   Tokens** and click **Create Account API token**. Choose **Object Read &
   Write**, **Apply to specific buckets only** → `lumen-releases`, and a TTL of
   **1 day**. Keep the page open: the Secret Access Key is shown once.
3. From the repository folder, run `node scripts/publish-installer.mjs` to
   publish this computer's installer for `desktop/package.json`'s version, or
   pass the path to another installer. Add `--check` to verify the file and see
   its destination without uploading.
4. Paste the Access Key ID and the Secret Access Key at its hidden prompts and
   press Enter after each. Nothing appears while you paste.
5. Keep the window open until it prints **Uploaded and verified** and **The
   download link works**, then delete the token.

The script refuses a file that differs from `SHA256SUMS.txt`, a CI installer
that `windows-candidate.json` does not clear for public download, and a key
that already holds a different file. If the upload stops part-way, run the same
command again: an unfinished upload publishes nothing.

For example, the object key `v1.1.2/Lumen-1.1.2-mac-arm64.dmg` is served at
`https://lumen-downloads.pages.dev/downloads/v1.1.2/Lumen-1.1.2-mac-arm64.dmg`.
The route supports GET, HEAD, byte ranges, ETags, attachment filenames and a
checksum response header. It provides no upload, listing or administration route.
Download the entire hosted object and verify its SHA-256 before enabling its button.
The route never buffers the full installer in memory.

- [Cloudflare Pages file limits](https://developers.cloudflare.com/pages/platform/limits/#file-size)
- [Cloudflare R2 bindings](https://developers.cloudflare.com/pages/functions/bindings/#r2-buckets)

For each target you publish, update its entry in `content/releases.json`:

| Field | Value |
| --- | --- |
| `version` | That installer's exact `major.minor.patch` version |
| `url` | Permanent HTTPS URL to the actual DMG or EXE |
| `sha256` | The file's SHA-256 hash, 64 lowercase hexadecimal characters |
| `sizeBytes` | Exact file size as an integer |
| `publishedAt` | Publication date, `YYYY-MM-DD` |

Targets can ship independently. Leave `url`, `sha256`, `sizeBytes`, and
`publishedAt` as `null` for a build that is not published. Do not reuse another
architecture's link or checksum. Prefer immutable versioned filenames and URLs
instead of replacing an existing release file.

On Mac, use the real installer path in these commands:

```sh
shasum -a 256 /path/to/Lumen-installer.dmg
stat -f%z /path/to/Lumen-installer.dmg
```

On Windows, use `Get-FileHash -Algorithm SHA256` and `(Get-Item <file>).Length`.
Lowercase the hash before putting it in the configuration.

Update the top-level `version`, `releaseDate`, `releaseTitle`, `releaseSummary`
and `changes` for the release-note section. Keep notes accurate for the build
being announced. Then run:

```sh
npm test
npm run check:release
npm run build
```

`check:release` intentionally fails until a real site URL and at least one
complete installer entry are configured. It validates metadata, not a hosted
binary. Download the published file in a signed-out browser, verify its checksum,
and test installation before announcing it.

The local static preview does not execute Pages Functions. To test the handler,
run `npm test`; to check its Cloudflare compilation, run `wrangler pages functions
build functions` from this folder. Public endpoint verification is also required
after deployment. R2 storage/operation usage and Pages Function requests should
be monitored in the downloads account; do not assume hosting is unlimited.

## Connect the app's update banner

Publishing this page **does not publish an app update** or approve licenses.
The desktop application's release policy is managed separately in LAB. Keep the
release record's platform, architecture, version, minimum version and SHA-256
matched to the real installer. The application repository's
`docs/DISTRIBUTION.md` documents those fields and the release process.

A direct, versioned installer URL in the app's signed release record gives the
most precise link to that release. If you choose to send users through this
page instead, these query parameters select the right download card:

- `/?platform=darwin&arch=arm64#downloads`
- `/?platform=darwin&arch=x64#downloads`
- `/?platform=win32&arch=x64#downloads`

These select a platform, not a historical version. The page always displays the
configured release, so keep it aligned with what the app announces. The
checksum belongs to the installer, never to the HTML page. Publish and verify
the matching installer first; only then enable an optional or required update
in the app. Do not require an update whose installer is unavailable.

## Checks and assets

`npm test` covers publication state, target matching, required metadata, unsafe
URLs, invalid dates, escaping and the generated no-JavaScript download links.
Browser checks during delivery covered responsive layout, keyboard tabs, FAQ
navigation, checksum copying, reduced motion, missing media and JavaScript-free
use. Test screenshots and the delivery verification report are provided alongside
the source handoff, not shipped to site visitors.

Original Lumen glass artwork and the Facet mark retain the app's identity.
Solar icons are credited in the footer's Credits link; Inter and Lenis licenses
are bundled. See `licenses/ASSETS.md` for provenance and license details.
