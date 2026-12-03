'use strict';
const element = id => document.getElementById(id);
let sources = [], kind = 'window', selected = null, loading = false, sharing = false;
let permission = 'granted', issue = '', loadError = '', leftForSettings = false;
const visible = () => sources.filter(source => source.kind === kind && `${source.name} ${source.appName || ''}`.toLocaleLowerCase().includes(element('search').value.trim().toLocaleLowerCase()));
function updateSelection() {
  const source = visible().find(item => item.id === selected);
  if (!source) selected = null;
  element('share').disabled = loading || sharing || !source;
  element('share').textContent = sharing ? 'Starting…' : kind === 'window' ? 'Share window' : 'Share screen';
  element('selection').textContent = source?.name || (issue === 'access' ? 'Screen recording access required' : `Select a ${kind} to share`);
  element('selection').title = source?.name || '';
  for (const button of element('sources').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.sourceId === selected));
}
function render() {
  const list = element('sources'), items = visible();
  list.replaceChildren(); list.setAttribute('aria-busy', String(loading));
  list.setAttribute('aria-label', kind === 'window' ? 'Available windows' : 'Available screens');
  element('windows').setAttribute('aria-pressed', String(kind === 'window'));
  element('screens').setAttribute('aria-pressed', String(kind === 'screen'));
  element('window-count').textContent = sources.filter(source => source.kind === 'window').length;
  element('screen-count').textContent = sources.filter(source => source.kind === 'screen').length;
  element('search').placeholder = kind === 'window' ? 'Find a window…' : 'Find a screen…';
  for (const source of items) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'source';
    button.dataset.sourceId = source.id; button.title = source.name; button.disabled = loading || sharing;
    button.setAttribute('aria-label', source.name);
    const preview = document.createElement('div'); preview.className = 'preview';
    if (source.thumbnail) { const img = document.createElement('img'); img.src = source.thumbnail; img.alt = ''; preview.append(img); }
    else {
      preview.classList.add('app-preview');
      if (source.icon) { const icon = document.createElement('img'); icon.src = source.icon; icon.alt = ''; preview.append(icon); }
      const placeholder = document.createElement('span'); placeholder.textContent = source.appName || 'Window'; preview.append(placeholder);
    }
    const detail = document.createElement('span'); detail.className = 'source-detail';
    if (source.icon) { const icon = document.createElement('img'); icon.src = source.icon; icon.alt = ''; detail.append(icon); }
    const label = document.createElement('span'); label.textContent = source.name; detail.append(label);
    button.append(preview, detail);
    button.addEventListener('click', () => { selected = source.id; updateSelection(); });
    list.append(button);
  }
  const access = issue === 'access';
  const empty = loading || items.length === 0;
  document.body.dataset.state = access ? 'access' : loading ? 'loading' : 'ready';
  list.hidden = empty;
  element('empty').hidden = !empty;
  element('permission').hidden = !access || loading;
  element('retry').hidden = loading || issue !== 'unavailable';
  const query = element('search').value.trim();
  element('empty-title').textContent = loading ? 'Finding your windows…' : access ? 'Allow screen recording' : issue === 'unavailable' ? 'Couldn’t load your windows' : query ? 'No matching sources' : `No ${kind === 'window' ? 'windows' : 'screens'} available`;
  element('empty-copy').textContent = loading ? 'Gathering open windows and connected screens.' : access ? 'macOS hasn’t granted this version of Lumen access yet.' : issue === 'unavailable' ? 'Screen access is enabled, but macOS couldn’t return the source list. Try again, or reopen Lumen.' : query ? 'Try another name or clear your search.'
    : kind === 'window' ? 'Open or restore an app window, then refresh.' : 'Connect a display, then refresh.';
  element('status').textContent = loading || empty ? '' : loadError || (kind === 'window' ? 'Only the selected window will be shared.' : 'Everything visible on the selected screen will be shared.');
  element('status').classList.toggle('error', !!loadError);
  for (const id of ['refresh', 'windows', 'screens', 'search']) element(id).disabled = loading || sharing;
  updateSelection();
}
async function refresh() {
  if (loading || sharing) return;
  loading = true; loadError = ''; render();
  try {
    const result = await window.lumenPicker.sources();
    sources = result.sources; permission = result.permission;
    issue = result.issue || (['denied', 'restricted'].includes(permission) ? 'access' : result.error ? 'unavailable' : '');
    loadError = '';
    element('audio-option').hidden = !result.audio;
    if (!result.audio) element('audio').checked = false;
  } catch { sources = []; issue = 'unavailable'; }
  finally { loading = false; render(); }
}
for (const [id, value] of [['windows', 'window'], ['screens', 'screen']]) element(id).addEventListener('click', () => { kind = value; selected = null; render(); });
element('search').addEventListener('input', render);
element('refresh').addEventListener('click', refresh);
element('retry').addEventListener('click', refresh);
element('settings').addEventListener('click', async () => {
  try { leftForSettings = true; await window.lumenPicker.settings(); }
  catch { element('status').textContent = 'Open System Settings → Privacy & Security → Screen & System Audio Recording.'; }
});
window.addEventListener('focus', () => { if (leftForSettings) { leftForSettings = false; void refresh(); } });
element('share').addEventListener('click', async () => {
  if (loading || sharing || !selected) return;
  sharing = true; render();
  try {
    const result = await window.lumenPicker.choose(selected, element('audio').checked);
    if (!result.ok) { loadError = result.error; selected = null; }
  } catch { loadError = 'Sharing could not start. Refresh and choose the window again.'; }
  finally { sharing = false; render(); }
});
element('cancel').addEventListener('click', () => window.lumenPicker.cancel());
element('close').addEventListener('click', () => window.lumenPicker.cancel());
document.addEventListener('keydown', event => { if (event.key === 'Escape') window.lumenPicker.cancel(); });
void refresh();
