# Delivery verification — 1 December 2026

The standalone static build passes. No website, repository, installer or app
release has been published as part of this task.

## Checked

- 8 automated release/build tests pass: unpublished state, required metadata,
  unsafe URLs, target/architecture matching, dates and versions, escaping, and
  generated HTML download links that work without JavaScript.
- 13 isolated Chrome browser scenarios pass: unavailable buttons, keyboard tabs,
  native FAQs, all three app deep links, invalid queries, real-link/checksum
  rendering using a disposable fixture, clipboard success and permission denial,
  JavaScript disabled, desktop smooth scrolling, changed motion preferences,
  page cleanup/restoration, touch scrolling, missing artwork, and no external
  runtime requests or browser/CSP errors. Related checks are grouped into 13
  scenarios in the browser report.
- Responsive checks at 1440×1000, 834×1112, 844×390, 390×844 and 320×700 report no
  horizontal overflow. Desktop and mobile screenshots were visually reviewed.
- Narrow-screen animated headings preserve their accessible name. The keyboard
  skip link moves focus to the download section.
- The page serves its font, art and scripts locally. It has no API credentials,
  desktop-app imports, licensing calls, or access to projection/streaming.

Browser checks use Chrome and emulated touch/viewport sizes. This is not a
physical iPhone/iPad or Safari device certification. Installer installation and
hosted-file integrity are separate checks once binaries are available.

## Design and performance

The Sites local-only workflow and Awwwards design skill guided the implementation.
Original existing Lumen citron glass art and the Facet mark anchor the page;
Inter is locally hosted, with Solar icons credited to 480 Design. GSAP provides
short hero and section reveals; Lenis is the only smooth-scroll engine. Touch
and reduced-motion visitors use native scrolling. Scroll resources are destroyed
on page exit or a reduced-motion change, and restored for back-forward navigation.
Three.js, continuous background animation and video are unnecessary here.

## Publishing inputs still needed

`npm run check:release` intentionally refuses the current draft because `siteUrl`
is null and no hosted installers are configured. `npm run build` succeeds so the
site can be previewed or published with an honest unavailable state.

Before announcing downloads, supply the public site address and each tested
installer's immutable HTTPS link, exact version, SHA-256, byte size and date in
`content/releases.json`. Verify the uploaded binaries before updating the desktop
app's separate release records. Intel Mac and Windows builds have not been built
or certified by this website task.
