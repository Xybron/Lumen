# Provenance and licenses

- Service, Studio and creative-set illustrations use fictional example content
  in semantic HTML; no operator notes, recordings or media were used.

- `public/images/lumen-glass.webp` and `lumen-glass-small.webp`: existing original
  Lumen refractive-glass brand artwork, copied from the main app's
  `lumen-refract-onboarding-1586.webp` and `lumen-refract-onboarding-900.webp`.
  `glass-image-prompt.txt` records the original generation direction.
- `public/images/lumen-prism.webp`: existing original Lumen update artwork,
  copied from `lumen-update-prism.webp`. See `prism-image-prompt.txt`.
- `public/favicon.svg` and the inline Facet mark: existing Lumen brand mark.
- Inter Variable: bundled existing font; SIL OFL 1.1 in `Inter-LICENSE.txt`.
- Solar outline icons: 480 Design, CC BY 4.0, via `@iconify-json/solar`.
  Required credit and the license link appear at `/credits.txt`, linked in the
  page footer. The original SVG shapes are styled with CSS colors and sizes.
- GSAP / ScrollTrigger: pinned package versions, distributed under the
  [GSAP Standard License](https://gsap.com/standard-license/). Copyright and
  license links remain in each copied distribution script's header.
- Lenis: MIT, license in `Lenis-LICENSE.txt` and copied into the public build.

The source package includes no stock photos, customer logos, testimonials,
private application source, keys, installer binaries or operator data.
The website is a separate deliverable; it does not confer permission for
third parties to reuse Lumen's brand assets in unrelated products.

## Light connects us — people and green glass

- `public/images/lumen-{service,community,home}-green-{1600,800}.webp`:
  three original photographic illustrations created with the built-in image
  generation tool. Exact briefs are in `people-glass-prompts.txt`. Large community
  source is 1536px; other large sources are 1600px. WebP quality 84.
- People are fictional illustrative subjects, not customers, staff, or endorsers.
  Provenance is recorded here and in the public credits; scene descriptions are
  kept concise in the interface.
- The layered sermon notes use HTML and fictional example content. They are
  illustrative document layouts, not a product screenshot or operator data.

## Practical service hero and optical accents

- `public/images/lumen-service-natural-{1600,800}.webp`: original generated
  documentary-style church production scene. Replaces the previous service hero.
- `public/images/lumen-glass-{orbit,steps}-{640,320}.webp`: original generated
  optical glass cutouts with transparent alpha, used as small decorative accents.
- Built-in image generation tool, December 3, 2026. Exact prompts are preserved in
  `natural-hero-and-accents-prompts.txt`. WebP quality 86, alpha quality 100.
- The service photograph depicts fictional people; it is not customer evidence.

## Platform recognition

- Apple and Microsoft Windows marks are sourced from Iconify SVG Logos
  (`@iconify-json/logos` 1.2.21, Gil Barbara, CC0-1.0). Only the two required SVG
  shapes are embedded during the build. No icon CDN requests are made.
- The marks label the corresponding installer choices, not customers or partners.
  Their trademarks remain with their respective owners. Apple uses the site's
  neutral light foreground; Windows retains the supplied blue mark.
- Download-section glass reuses the original transparent loop documented above.
## Team preparation header

- `public/images/lumen-service-team-{1600,800}.webp`: original photograph-style
  image generated with the built-in image tool on December 3, 2026. Two options
  were shown; the user selected the two-volunteer preparation scene.
- Exact prompts: `practical-header-options-prompts.txt`. Fictional people in a
  practical church setup, not customer evidence. The source was resized and
  encoded to WebP quality 86; the two responsive assets total about 137 KB.
- Natural-hero and team assets remain as earlier artwork.

## A message that connects

- `public/images/lumen-message-connects-{1600,800}.webp`: original photographic
  artwork generated with the built-in image tool on December 3, 2026. The user
  selected the second image in the latest set of three options: a speaker
  connecting with a church congregation.
- Exact prompt: `message-connects-header-prompt.txt`. The people are fictional,
  not customers or endorsers. Resized to 16:9 responsive WebP assets at quality 86.
- Used by the full-width hero. Existing gradients,
  navigation, motion and loading priority are retained.

## Refracted-glass social card

- `public/images/lumen-social-card-v4.jpg`: dedicated 1200 × 630 social preview,
  generated with the built-in image tool on December 3, 2026 using the existing
  glass artwork and official Facet mark as references. A focused edit corrected
  the small flat mark to match the brand reference.
- Exact generation and edit prompts: `social-card-prompt.txt`.
- Resized and encoded as a quality-92 JPEG with 4:4:4 chroma for clean lettering.
  The versioned path is used by Open Graph and X large-image metadata, independent
  of the changing website hero. No customer content or operator media is used.
- Version 4 is the user's clarified selection, “Lumen, unmistakably”: a large
  wordmark on the left with two sculptural glass facets on the right, matching
  the supplied screenshot. It contains no printed website address. Earlier
  versions remain as prior artwork; Open Graph and X metadata point to version 4.

## The message keeps moving

- `public/images/lumen-message-keeps-moving-{1600,800}.webp`: user-selected
  conversation scene with a church service refracted through a subtle glass
  ribbon. Generated using the built-in image tool on December 4, 2026; a focused
  edit removed the baked-in headline. All depicted people are fictional.
- Exact prompt and cleanup edit: `message-keeps-moving-header-prompt.txt`.
  Responsive 16:9 WebP assets, quality 86. The image contains no headline or logo;
  website copy remains accessible HTML. Earlier header artwork is retained.

## Account email artwork

- `public/images/email/lumen-email-glass.jpg`: a 1120 × 360 crop of the existing
  original glass artwork (`public/images/lumen-glass.webp`), JPEG quality 72, for
  the Supabase confirmation and password-reset emails. No new generation.
- `public/images/email/lumen-icon-96.png`: the Lumen app icon
  (`desktop/assets/icon.png`) resized to 96 × 96.
- Both are loaded by `supabase/templates/*.html` from `https://lumenlive.app`; keep
  their paths stable once emails have been sent.
