import type { BrowserContextOptions } from 'playwright-core';

// How Chrome is started for Studio's engine page.

/** Playwright turns these off, but Chrome only uses the last --disable-features it is given, so
 * the engine's own list has to repeat them. Without them Chrome looks for cast devices on the
 * network and contacts Google while starting. engine-browser.test.ts compares this with Playwright. */
export const PLAYWRIGHT_DISABLED = ['AvoidUnnecessaryBeforeUnloadCheckSync', 'DestroyProfileOnBrowserClose', 'DialMediaRouteProvider',
  'GlobalMediaControls', 'HttpsUpgrades', 'LensOverlay', 'MediaRouter', 'PaintHolding', 'ThirdPartyStoragePartitioning',
  'BlockOriginHeaderModificationOnRedirect', 'AvoidCorsURLLoaderRestartOnRedirect', 'Translate', 'AutoDeElevate', 'OptimizationHints',
  'NetworkTimeServiceQuerying', 'AimEnabled', 'msForceBrowserSignIn', 'msEdgeUpdateLaunchServicesPreferredVersion'];

export const engineArguments = (platform: NodeJS.Platform = process.platform) => [
  '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  `--disable-features=${[...PLAYWRIGHT_DISABLED,
    // Obfuscating this page's addresses with mDNS can leave outputs on the same computer
    // or network unable to resolve any route (especially headless Chrome on macOS).
    // Only this private page shows its addresses; viewers' browser privacy is unchanged.
    'WebRtcHideLocalIpsWithMdns',
    // Keep Mac output peers on software H.264 for startup reliability.
    // Scope the workaround to WebRTC: recording, broadcast WebCodecs,
    // video decoding and canvas retain their existing acceleration.
    ...(platform === 'darwin' ? ['webrtc-hw-encoding'] : []),
  ].join(',')}`,
];

/** The page never opens a microphone. Without this permission Chrome offers phones and screens
 * only the address of the default route, so one on this computer's own hotspot, or on a second
 * network, is never told an address it can reach. */
export const ENGINE_CONTEXT: BrowserContextOptions = { viewport: { width: 1920, height: 1080 }, permissions: ['microphone'] };
