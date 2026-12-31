// The videos that a card of a workflow comes with, by what is saved. The station asks before it shows one, and the
// canvas while people build it: a time on a line begins when a video that ends has ended. What the screens really
// show only the engine knows, see frontend/src/lib/studio/video-showings.ts. Types are in workflow-videos.d.ts.

/** The videos that the end of a picture is about: its own before one behind a layer, and among them what plays once
 * before what goes round. A film over moving clouds is over when the film is. */
export function leadingVideos(videos) {
  const own = videos.filter(video => !video.backdrop), found = own.length ? own : [...videos], once = found.filter(video => !video.loop);
  return once.length ? once : found;
}

/** The video of a slide. On any other kind of slide than a video it is only behind words. */
export function slideVideos(item) {
  const { kind, src, loop } = item?.background ?? {};
  return kind === 'video' && src ? [{ url: src, loop: loop ?? true, own: item.type === 'video' }] : [];
}
/** The videos in a scene. `slideOn` gives the slide that a presentation is on, as far as anyone can say. */
export function sceneVideos(layers, sourceOf, slideOn = () => undefined) {
  const found = [];
  for (const { visible, sourceId, mediaBackground } of layers) {
    if (!visible) continue;
    const source = sourceId ? sourceOf(sourceId) : undefined, paused = !!source?.playback?.paused;
    if (source?.kind === 'video' && source.url) found.push({ url: source.url, loop: source.loop, own: true, paused });
    if (source?.kind === 'channel') found.push(...slideVideos(slideOn(source.channelId)).map(video => ({ ...video, paused })));
    if (mediaBackground?.kind === 'video') found.push({ url: mediaBackground.url, loop: !!mediaBackground.loop, own: false, backdrop: true });
  }
  return found;
}

/** What a picture ends with by itself: a video of its own, or one behind words that stay without it. Null if nothing in
 * it ends, because it goes round or stands still. */
export function endingVideo(videos) {
  const leading = leadingVideos(videos);
  if (!leading.length || leading.some(({ loop, paused }) => loop || paused)) return null;
  return leading.some(({ own }) => own) ? 'own' : 'behind';
}
