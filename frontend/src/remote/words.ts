import { REMOTE_AREA_NAMES as AREA } from '../../../shared/remote-control.js';
import type { RemoteAction, RemoteArea } from '../../../shared/remote-control.js';
import type { RemoteOutcome, RemoteStage } from './types';

// Every sentence people read on the phone. Short, no jargon, and never a guess: what the
// phone can't know, it doesn't say.

/** Keeps a name written from right to left from turning the sentence around. */
const own = (name: string) => /[\u0590-\u08ff\ufb1d-\ufefc]/.test(name) ? `\u2068${name}\u2069` : name;
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
/** What comes next in a workflow: at most two of them by name. */
const following = (names: string[]) => names.length > 2 ? `${own(names[0])} and ${names.length - 1} more` : list(names.map(own));
const areas = (items: RemoteArea[]) => list(items.map(area => AREA[area]));
const SPOKEN: Record<number, string> = { 300: '0.3 seconds', 500: 'half a second', 1000: 'one second', 2000: 'two seconds' };

export const words = {
  areaName: (area: RemoteArea) => AREA[area], tab: (area: RemoteArea) => area === 'audio' ? 'Audio' : AREA[area],
  tryAgain: 'Try again', copyLink: 'Copy link', copied: 'Copied', cancel: 'Cancel', close: 'Close', ok: 'OK', back: 'Back', loading: 'Loading…', sending: 'Sending…',

  // Before joining
  name: { title: 'What’s your name?', text: 'So the team can see who is in control.', label: 'Your name', button: 'Join' },
  email: { title: 'Enter your email.', text: 'Use the address this link was shared with.', label: 'Email', button: 'Send code', problem: 'That isn’t an email address. Check it.' },
  code: { title: 'Check your email.', text: 'If this address is on the list, a 6-digit code is on its way.', label: '6-digit code', button: 'Join',
    wrong: 'That code didn’t work. Check it, or send a new one.', expired: 'That code is too old. Send a new one.',
    another: 'Send a new code', address: 'Use another address', ask: 'No code? Ask the person at the computer' },
  sameNumber: 'They see the same number',
  soon: (label: string, seconds: number) => `${label} in ${seconds} s`,
  openIn: (browser: string) => `For the best result, open this in ${browser}`,

  // The connection
  connected: 'Connected', reconnecting: 'Reconnecting…', recording: 'Recording', streaming: 'Streaming live', menu: 'Menu',
  comeBack: 'Buttons work again when you’re back.', lost: 'Can’t reach Lumen. Trying again…', outage: 'The internet is down. Keep this page open.',
  cutOff: 'This phone can join again when the internet is back, or at the computer’s own address: Share remote, Connect without internet.',
  asleep: { title: 'Paused to save power.', text: 'Tap to continue.' },
  paused: { title: 'The remote is paused.', text: 'Open Lumen on the computer to continue.' },
  nothing: { title: 'Nothing is shared with this phone right now.', text: 'Ask the person at the computer.' },
  leaving: 'Press Back again to leave.',
  nearby: 'Your browser may ask to find devices on your network. Choose Allow for faster pictures.', allow: 'Allow',

  // Sharing an area
  isOn: (name: string, area: RemoteArea) => `${name ? own(name) : 'Someone else'} is on ${AREA[area]}.`, takeOver: 'Take over',
  took: (name: string, area: RemoteArea) => `${own(name)} took over ${AREA[area]}.`, takeBack: 'Take back',
  turnedOff: (items: RemoteArea[]) => `${areas(items)} ${items.length > 1 ? 'were' : 'was'} turned off for you.`,
  deleted: (items: RemoteArea[]) => `${areas(items)} ${items.length > 1 ? 'were' : 'was'} deleted on the computer.`,
  canUse: (items: RemoteArea[]) => `You can now use ${areas(items)}.`,

  pictures: {
    off: 'Live pictures are off. Choose Start engine on the computer.', offSmall: 'Pictures are off. You can still send.',
    engine: 'Live pictures are starting…', engineSmall: 'Starting…', coming: 'Picture on its way…', comingSmall: 'On its way…',
    none: 'No live picture on this phone. Buttons still work.', noneSmall: 'No live picture', full: 'Other phones have the live pictures. Buttons still work.',
    rest: 'The computer is busy. Pictures come back by themselves.', restSmall: 'The computer is busy', blocked: 'Tap to show pictures',
    larger: 'Enlarge the picture', smaller: 'Make the picture smaller',
  },

  scenes: {
    preview: 'Preview', program: 'Program', live: 'Live', editing: 'Editing', cut: 'Cut', fade: 'Fade', to: 'to', seconds: (ms: number) => `${ms / 1000} s`,
    ready: 'Ready to send:', notReady: 'Nothing is ready to send yet.', choose: 'Tap a scene to get it ready.', empty: 'Nothing is on Program yet.', none: { title: 'No scenes yet.', text: 'Add them in Studio on the computer.' },
    list: 'Scenes', tapsLive: 'Taps go live', stop: 'Stop', how: 'How taps change Program',
    tile: (name: string, number: number, marks: { live: boolean; preview: boolean; taps: boolean }) =>
      `${marks.taps && !marks.live ? 'Send live: ' : ''}${own(name)}, scene ${number}${marks.live ? ', live' : ''}${marks.preview ? ', in Preview' : ''}`,
    cutTo: (name: string) => `Cut to ${own(name)}`, fadeTo: (name: string, ms: number) => `Fade to ${own(name)}, ${SPOKEN[ms]}`,
  },

  workflow: {
    on: (name: string) => `Workflow ${own(name)}`, next: 'Next', nextTo: (names: string[]) => `Next: ${following(names)}`, paused: (names: string[]) => names.length ? `Paused. Next: ${following(names)}` : 'Paused.',
    stays: 'The workflow is done.', wentOn: (names: string[]) => names.length ? `${following(names)} is live.` : 'It went on.',
  },

  content: {
    onScreen: 'On screen', offScreen: 'Not on screen', hidden: 'Hidden from screen', nothing: 'Nothing sent yet', live: 'Live', wasSent: 'Sent',
    showsAgain: 'Sending shows it again', shows: (scene: string) => scene ? `Program shows ${own(scene)}` : 'Program is empty',
    hide: 'Hide', show: 'Show', put: 'Put on screen', hideName: (channel: string) => `Hide ${own(channel)} from the screen`, showName: (channel: string) => `Show ${own(channel)} on the screen again`, putName: (channel: string) => `Put ${own(channel)} on the screen`,
    find: (title: string) => `Find ${own(title)} in the list`, place: (title: string, at: number, of: number) => `${own(title)} · ${at} of ${of}`,
    previous: 'Previous', previousName: 'Previous, back by one', send: 'Send live', sendName: (name: string) => `Send ${own(name)} live`, sent: 'Already sent',
    channel: 'Channel', clear: 'Clear the search',
  },
  scripture: {
    find: 'Reference or words', translation: 'Translation', translationText: 'Sending uses this translation from now on.', which: 'Which book did you mean?',
    show: 'What the list shows', lists: { chapter: 'Chapter', recent: 'Recent', pinned: 'Pinned' }, none: 'No verses found. Try a reference like John 3:16.', many: 'More verses match. Add a word to find yours.',
    start: 'Type a reference like John 3:16, or a few words you remember.', noRecent: 'Verses that were sent appear here.', noPinned: 'Verses pinned on the computer appear here.',
    pick: 'Pick a verse', end: 'End of chapter', before: 'Previous chapter', after: 'Next chapter',
    verses: (from: number, to: number) => from === to ? `Verse ${from}` : `Verses ${from} to ${to}`, more: 'One more verse', fewer: 'One verse less',
  },
  lyrics: {
    find: 'Find a song', none: 'No songs found. Try a line from the song.', many: 'More songs match. Add a word to find yours.', empty: 'The setlist is empty. Find a song above.',
    pick: 'Pick a song', part: 'Pick a part', end: 'End of song', next: (title: string) => `Next song: ${own(title)}`, noParts: 'This song has no words yet.',
  },
  slides: {
    find: 'Find a slide', none: 'No slides found. Try other words.', empty: 'No slides yet. Add them in Lumen on the computer.', pick: 'Pick a slide', end: 'Last slide', many: 'More slides match. Add a word to find yours.',
    count: (count: number) => count === 1 ? '1 slide' : `${count} slides`, first: 'These are the first slides. Search for the others.',
    choose: { notes: 'Choose a note', slides: 'Choose slides' },
  },
  audio: {
    title: 'Main audio', on: 'On', muted: 'Muted', mute: 'Mute', unmute: 'Unmute', muteName: 'Mute main audio', unmuteName: 'Unmute main audio', volume: 'Volume', level: 'Level',
    ready: 'Heard with every scene', missing: 'This input isn’t connected.', loading: 'This input is starting…', error: 'This input has a problem.',
    all: 'All sound is muted in Studio, so nobody hears this yet.', none: { title: 'No main audio yet.', text: 'Choose it in the Audio mixer on the computer.' },
  },
  settings: {
    same: 'Same network', internet: 'Over the internet', still: 'The internet is down. This phone is still connected.',
    fade: 'Fade length', tiles: 'Tile size', sizes: { large: 'Large', small: 'Small' },
    taps: 'Tap to go live', tapsText: 'One tap puts it on screen at once. Turns off when you leave this tab.',
    leave: 'Leave this remote', leaveText: 'Lumen forgets this phone, and you have to ask to join again.', leaveNow: 'Leave', stay: 'Stay',
  },

  // For screen readers, once it happened
  isLive: (name: string) => `${own(name)} is live.`, isSent: (name: string) => `${own(name)} is sent, but not on screen.`, isHidden: (name: string) => `${own(name)} is hidden from the screen.`, isShown: (name: string) => `${own(name)} is on the screen again.`,
  isMuted: (muted: boolean) => muted ? 'Main audio is muted.' : 'Main audio is on.',
};

/** `wait` is Date.now() when the button may be used. */
export interface Page { title: string; text: string; more?: string; button?: { label: string; does: 'retry' | 'again' | 'reload' | 'copy'; wait?: number } }
/** The whole-screen states before joining, except the three forms. */
export function pageFor(stage: RemoteStage, link: string, name: string, now: number): Page {
  const again = (label: string, wait?: number) => ({ label, does: 'again' as const, ...(wait && { wait }) });
  switch (stage.at) {
    case 'link': return stage.icon ? { title: 'This icon lost its link.', text: 'Open the link from your message.' } : { title: 'This link isn’t complete.', text: 'Open the full link again, or scan the code on the computer.' };
    case 'browser': return { title: 'This browser can’t open the remote.', text: 'Open the link in Safari or Chrome.', button: { label: words.copyLink, does: 'copy' } };
    case 'away': return stage.who === 'phone' ? { title: 'This phone is offline.', text: 'Turn on Wi-Fi or mobile data. This page connects on its own.', button: { label: words.tryAgain, does: 'retry' } }
      : { title: 'Can’t reach Lumen.', text: 'Open Lumen on the computer and check its internet. This page connects on its own.', ...(now - stage.since >= 20_000 && { more: 'If Lumen is open there, this link may have ended. Ask for a new one.' }) };
    case 'approval': return { title: 'Waiting to be let in.', text: `Ask the person at the computer to allow ${name ? own(name) : 'you'}.` };
    case 'refused': switch (stage.reason) {
      case 'ended': case 'expired': return { title: 'This link has ended.', text: 'Ask the person who sent it for a new one.' };
      case 'released': return { title: 'This link no longer works.', text: 'Ask for a new one.' };
      case 'removed': return { title: 'You were disconnected.', text: 'The person at the computer removed this phone.', button: again('Ask to join') };
      case 'declined': return { title: 'You weren’t let in.', text: 'Talk to the person at the computer.', ...(stage.againAt !== null && { button: again('Ask again', stage.againAt) }) };
      case 'unanswered': return { title: 'No answer yet.', text: 'Ask again when someone is at the computer.', button: again('Ask again') };
      case 'full': return { title: 'Too many phones are connected.', text: 'Ask someone to remove one in Lumen.', button: again(words.tryAgain) };
      case 'slow-down': return { title: 'Others are being let in.', text: 'This page asks again by itself.' };
      case 'version': return { title: 'Update needed.', text: 'Reload this page. If that doesn’t help, update Lumen on the computer.', button: { label: 'Reload', does: 'reload' } };
    } break;
    case 'connecting': if (stage.slow) return { title: 'Still connecting.', text: 'Check that Lumen is open on the computer.' };
  }
  return { title: link ? `Connecting to ${own(link)}…` : 'Connecting…', text: '' };
}

/** Did it put something on screen, or change something else? */
const showing = (action: RemoteAction) => action.do === 'take' || action.do === 'workflow' || action.do === 'show' || action.do === 'step' || action.do === 'program';
/** Why a tap didn't work. */
export function refusal(outcome: Extract<RemoteOutcome, { ok: false }>, action: RemoteAction, area: RemoteArea, pictures: boolean): string {
  switch (outcome.why) {
    case 'held': return words.isOn(outcome.by ?? '', outcome.area ?? area);
    case 'changed': return 'That changed just now. Tap again if you still want it.';
    case 'late': return 'That took too long to arrive. Tap again if you still want it.';
    case 'gone': return action.do === 'workflow' ? 'That workflow has ended.' : action.do === 'step' ? 'There’s nothing before this.' : 'That isn’t there any more. Choose another.';
    case 'area': return words.turnedOff([outcome.area ?? area]);
    case 'engine': return words.pictures.off;
    case 'paused': return `${words.paused.title} ${words.paused.text}`;
    case 'busy': return 'Lumen is still working on the last taps. Try again in a moment.';
    case 'offline': return 'Not sent. Try again when this phone is connected.';
    case 'unknown': return `We don’t know if that ${showing(action) ? 'went live' : 'worked'}. Check the ${pictures ? 'picture' : 'screen'}.`;
    case 'error': return outcome.message || 'That didn’t work. Try again.';
  }
}
/** Once the station could be asked what became of it. */
export const settled = (action: RemoteAction, ok: boolean) => ok ? showing(action) ? 'It went live.' : 'It worked.'
  : `That didn’t ${showing(action) ? 'go live' : 'work'}. Tap again if you still want it.`;
