# Downloads-page redesign verification — 3 December 2026

## Implementation

A neutral charcoal product introduction with original people-and-green-glass imagery,
a selectable Prepare / Present / Share walkthrough, Notes and recording stories,
release-driven installer cards, first-run instructions, release notes and FAQs.
All service examples are fictional; provenance is recorded in the credits.

The existing Cloudflare Pages project, R2 handler, installer metadata, app update
records and operator data are not changed by this redesign. Release metadata
already had independent changes in the working tree; those values are preserved.

## Checks completed

- `npm test`: all 14 release/build and download-route tests pass.
- `npm run build`: passes, with one published installer and two unpublished
  targets from the existing release manifest.
- `npm run check:release`: passes. Installer publication, versions and checksums
  are not changed by this page work.
- Isolated Chrome checks: service tabs, arrow and Home navigation, platform tabs,
  checksum copying, linked FAQs, valid in-page anchors, all three app-originated
  platform/architecture links, keyboard skip-link focus and visible focus styles.
- No horizontal overflow at 1440×1000, 1024×768, 834×1112, 844×390,
  390×844 and 320×700, across all three walkthrough scenarios.
- JavaScript disabled: all three stories and both platform sections remain
  visible, with the real installer link present in generated HTML.
- Reduced motion bypasses smooth scrolling; changing the preference removes
  split text and cleans up ScrollTrigger instances. Missing images leave the
  message and download controls usable.
- No external runtime requests or browser JavaScript errors in the local checks.
- Desktop, mobile, story, Notes, recording and download screenshots were reviewed.

Browser checks use Chrome and emulated viewports, not physical Safari/iOS devices.
Test report and screenshots: `/private/tmp/lumen-download-redesign-check/`.
The browser check uses only the static preview; no real installer was downloaded
and no app data, notes, media, licensing or production controls were accessed.

## Revised human-and-glass direction

The split editorial sections were replaced by a centered Notes composition with
an overlapping creative deck and a full-width broadcast scene. Three new original
photographic illustrations show a production volunteer, friends discussing notes,
and a viewer at home. Green optical refractions connect the imagery to Lumen.

- Production build, all 14 tests and release metadata validation pass again.
- Browser review through the existing Chrome session: desktop hero, Notes collage
  and broadcast panorama; mobile Notes/hero at 390×844 and broadcast at 320×700;
  tablet downloads at 834×1112. No horizontal overflow or broken story images.
- Walkthrough click and ArrowRight navigation and Windows/macOS ArrowLeft navigation
  pass. The unavailable Windows installer remains disabled.
- The existing reduced-motion guard and GSAP context cleanup encompass new
  scroll-linked image depth and creative-deck transforms; no new scroll engine.
- The earlier comprehensive browser checks above cover the retained download,
  FAQ and static behavior. No physical Safari/iOS verification was performed.

## Assets and motion

Awwwards-quality and Sites presentation/local-preview guidance informed the work.
Three original images were generated with the built-in image tool; six responsive
WebP files total about 498 KB. Prompts: `licenses/people-glass-prompts.txt`.
Asset provenance: `licenses/ASSETS.md`. The Facet mark, local Inter, Solar icons,
and existing green Lumen closing artwork retain the platform identity.

GSAP and ScrollTrigger provide introductions, heading reveals and scroll-linked
image depth. Lenis remains the only smooth-scroll engine. Native scrolling and
complete static compositions remain for touch and reduced motion. No Three.js,
video background, tracking or externally hosted runtime fonts.

## Publication

The authenticated browser confirms the existing `lumen-downloads` project deploys
`downloads-site` from the repository's `prod` branch. The existing R2 binding is
`INSTALLERS` → `lumen-releases`. Its live v1.1.3 manifest matches the local release
metadata. The website commit includes that metadata to preserve the live release
when the connected production build runs. No app source or operator data is part
of this website deployment.

## Full-bleed header and restrained lower-page accents

- Replaced the hero with a new practical church-production photograph. The image
  covers the first viewport, including behind the navigation. Social preview
  metadata uses the same new asset.
- Transparent navigation at the top transitions from 108px to 72px on desktop;
  mobile transitions from 122px to 102px. It keeps a fixed position so the
  document does not jump. Scroll listeners clean up and reconnect on page return.
- Removed repeated illustrative captions; retained public credits and source
  provenance. Added two original transparent glass sculptures as small accents,
  numbered setup steps, a release masthead and centered final invitation.
- Browser review: desktop 1512×949, mobile 390×844 and 320×740. Hero begins at
  y=0 and fills the viewport, transparent-to-solid navigation verified, no
  horizontal overflow. Hero, setup, release, FAQ and closing sections inspected.
- Keyboard ArrowRight and End navigation selects the appropriate story. Linked
  FAQ opens correctly. Heading names remain complete for assistive technology.
  All images load and no browser console errors were captured.
- Reduced-motion and no-JavaScript fallbacks retained and reviewed in source;
  static build tests pass. This pass did not emulate a new OS motion preference.
- Six new responsive assets total about 247 KB. Alpha preserved on glass WebPs;
  below-the-fold imagery loads lazily. Prompts are in
  `licenses/natural-hero-and-accents-prompts.txt`.
- Corrected duplicate anchor offsets: CSS scroll-padding is the single source
  used by both Lenis and native scrolling.

## Download chooser refinement

- Replaced the download sidebar with a compact Mac/Windows chooser and aligned
  installer cards. Apple and Windows SVG Logos are bundled locally; the existing
  transparent glass orbit provides a small accent beside the heading.
- Removed the update-management promotional copy, checksum disclosure and copy
  controls. Installer URLs, checksums, sizes, requirements and availability match
  the previous release manifest exactly; release validation is unchanged.
- Production build, all 14 tests, release metadata validation and diff whitespace
  checks pass. The static build still exposes every installer without JavaScript.
- Chrome visual review at 1512×949, 834×1112, 390×844 and 320×780. Mac cards stack
  on phones, both platform logos remain clear, and no horizontal overflow or
  broken images were found. ArrowRight selects Windows; the unavailable Windows
  installer remains disabled. “Help me choose” opens the correct FAQ.
- No page-script errors were captured. Chrome's automation extension logged a
  transition-recording error; it did not affect the page or tested interactions.
- No real installer was downloaded and no app or operator data was modified.
## Welcoming copy and selected team header

- Reviewed all page copy, including hidden story panels and FAQ answers. Replaced
  production jargon with plain tasks and shorter setup steps while keeping
  compatibility, license approval, offline limits and useful menu names clear.
- Generated two practical photographic header options with restrained green
  refractions. The user selected the two-volunteer scene. Responsive WebPs are
  800×450 (37,936 bytes) and 1600×900 (99,454 bytes); social metadata matches.
- Chrome review at 1512×949, 390×844 and 320×780: new photo loads, headline and
  controls remain readable, no horizontal overflow, and the phone crop keeps
  both volunteers' faces visible. Setup link opens the revised license FAQ.
- All 14 existing tests, production build and release validation pass. Installer
  entries are identical to the previous commit. No changes to motion logic or
  dependencies; GSAP/Lenis and the existing static/reduced-motion fallbacks remain.
- Only website content and assets changed. No operator data or app files changed.
