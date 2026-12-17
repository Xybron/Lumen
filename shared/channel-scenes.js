// Which scene a channel's Send to Program shows. The station, the channel pages,
// Studio and timer automation all use these rules, so they always agree.

function visibleArea(layer) {
  if (!layer.visible || layer.opacity <= 0) return 0;
  const width = Math.min(100, layer.x + layer.width) - Math.max(0, layer.x);
  const height = Math.min(100, layer.y + layer.height) - Math.max(0, layer.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function channelLayers(state, scene, channelId) {
  const sources = new Set(state.sources.filter(source => source.kind === 'channel' && source.channelId === channelId).map(source => source.id));
  return scene.layers.filter(layer => layer.kind === 'source' && sources.has(layer.sourceId));
}

export function channelLayerArea(state, scene, channelId) {
  return channelLayers(state, scene, channelId).reduce((largest, layer) => Math.max(largest, visibleArea(layer)), 0);
}

export function sceneHasChannel(state, scene, channelId) {
  return channelLayers(state, scene, channelId).length > 0;
}

// Scenes that show the channel, largest picture first. Equal sizes keep the
// scene order, except that a full-screen scene Send to Program made before
// links existed comes first, so it becomes the link instead of a duplicate.
export function channelScenes(state, channelId) {
  if (!state) return [];
  return state.scenes.map((scene, index) => ({ scene, index, area: channelLayerArea(state, scene, channelId) }))
    .filter(item => item.area > 0)
    .sort((a, b) => b.area - a.area
      || Number(b.scene.id.startsWith('presentation_')) - Number(a.scene.id.startsWith('presentation_'))
      || a.index - b.index)
    .map(item => item.scene);
}

// A link stays valid while its scene exists and still contains the channel,
// even if the operator hides that layer for a moment.
export function linkedChannelScene(state, channelId) {
  if (!state) return null;
  const link = state.channelScenes?.find(item => item.channelId === channelId);
  const scene = link ? state.scenes.find(item => item.id === link.sceneId) : undefined;
  return scene && sceneHasChannel(state, scene, channelId) ? scene : null;
}

// The largest scene that shows the channel across the whole canvas, if any.
export function channelFullScreenScene(state, channelId) {
  return channelScenes(state, channelId).find(scene => channelLayerArea(state, scene, channelId) >= 9999.99) ?? null;
}

export function channelProgramScene(state, channelId) {
  const linked = linkedChannelScene(state, channelId);
  if (linked) return { scene: linked, linked: true };
  const [scene] = channelScenes(state, channelId);
  return scene ? { scene, linked: false } : null;
}

export function channelSceneName(channelName) {
  return `${(channelName.trim() || 'Channel').slice(0, 86)} · Full screen`;
}

// Today's full-canvas channel scene. Presentations and timers use it, and so
// does timer automation, which has no browser to build a template with.
export function fullScreenChannelScene(channel, sourceId, id) {
  const name = channel.name.trim().slice(0, 100) || 'Channel';
  return { id: id('presentation'), name: channelSceneName(channel.name), background: '#000000', layers: [{
    id: id('layer'), name, kind: 'source', sourceId, visible: true, locked: false,
    x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'contain', text: '', color: '#ffffff',
    background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0, channelStyle: 'slide',
  }] };
}
