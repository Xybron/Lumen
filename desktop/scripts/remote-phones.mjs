// Phones on a shared remote link, at this computer's own address, for checks of what the engine carries beside
// them. Neither the cloud nor the relay is needed for that.

/** `send(path, body)` is a signed-in POST to /api that gives back JSON. The engine runs, with two scenes or more. */
export async function openRemotePhones({ browser, count, send, until }) {
  const { links: [link] } = await send('remote-links', { name: 'Rehearsal', areas: 'all', who: 'link', people: [], ask: false, until: 'today' });
  const { local } = await send('remote-links/local', {});
  if (!local.addresses.length) throw new Error(`Phones can’t reach this computer’s own address: ${local.issue}.`);
  const phones = await Promise.all(Array.from({ length: count }, async (_, index) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, ignoreHTTPSErrors: true }), page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${local.addresses[0].origin}/#${link.url.split('#')[1]}`);
    await page.getByLabel('Your name').fill(`Phone ${index + 1}`); await page.getByRole('button', { name: 'Join', exact: true }).tap();
    return { context, page };
  }));
  await Promise.all(phones.map(({ page }, index) => until(() => page.evaluate(() => {
    const drawn = canvas => canvas.width > 0 && canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] > 0;
    const video = document.querySelector('.bus.program video');
    return video?.readyState >= 2 && !video.paused && [...document.querySelectorAll('.tiles canvas')].filter(drawn).length >= 2;
  }), `phone ${index + 1} to show Program and the scenes`)));
  return {
    /** Pictures a second that each of them shows of Program and of the scenes, over some time. */
    async measure(ms) {
      const read = () => Promise.all(phones.map(({ page }) => page.evaluate(() => [...document.querySelectorAll('video')].map(video => video.getVideoPlaybackQuality().totalVideoFrames))));
      const before = await read(), start = performance.now(); await new Promise(resolve => setTimeout(resolve, ms));
      const after = await read(), seconds = (performance.now() - start) / 1000;
      return after.map((videos, phone) => videos.map((frames, video) => Math.round((frames - before[phone][video]) / seconds * 10) / 10));
    },
    close: () => Promise.all(phones.map(({ context }) => context.close())),
  };
}
