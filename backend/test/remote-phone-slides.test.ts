import assert from 'node:assert/strict';
import test from 'node:test';
import { computed, effectScope, nextTick, ref, shallowReactive, shallowRef } from '../../frontend/node_modules/vue/index.mjs';
import type { RemoteArea, RemoteChannel, RemoteLive, RemoteQuestion, RemoteSlide } from '../../shared/remote-control.js';
import { createAnswers } from '../../frontend/src/remote/state/answers.js';
import type { Desk } from '../../frontend/src/remote/state/desk.js';
import { freshChannel } from '../../frontend/src/remote/state/lists.js';
import { useSlides } from '../../frontend/src/remote/state/slides.js';

// What the button on Notes and Slides offers, with a station that answers from two lists.

const slide = (id: string, text: string, title = ''): RemoteSlide => ({ id, title, text }), heading = (id: string): RemoteSlide => ({ id, title: 'Part two', text: '', heading: true });
const lists: Record<string, { title: string; slides: RemoteSlide[] }> = {
  newest: { title: 'Second Sunday', slides: [slide('new', 'One', 'Second Sunday'), slide('new-2', 'Two', 'Second Sunday')] },
  oldest: { title: 'First Sunday', slides: [slide('old', 'Old words', 'First Sunday'), slide('old-2', 'More old words', 'First Sunday')] },
  slides: { title: 'Announcements', slides: [slide('welcome', 'We begin at ten', 'Welcome'), heading('part'), slide('lunch', 'After the service', 'Lunch')] },
};
const settle = async () => { for (let at = 0; at < 12; at++) await nextTick(); };

function open(area: RemoteArea, shown: string[], live: RemoteLive | null) {
  const groupOf = (id: string) => ({ id, title: lists[id].title, count: lists[id].slides.filter(({ heading }) => !heading).length });
  const client = shallowReactive({ connection: 'on', ask: async (question: RemoteQuestion) => question.ask === 'groups' ? shown.map(groupOf) : question.ask === 'slides' ? { group: groupOf(question.group), slides: lists[question.group].slides, more: false } : null });
  const channel = shallowRef({ id: 'one', area, list: '1', live, hidden: false, onProgram: true } as unknown as RemoteChannel), state = shallowReactive(freshChannel()), seen = shallowRef(live), scope = effectScope();
  const desk = { client, answers: createAnswers(client as never), taps: ref(null) } as unknown as Desk;
  const page = scope.run(() => useSlides(desk, computed(() => channel.value), state, seen, answer => answer))!;
  return { ...page, state, ready: () => page.pick.value?.name ?? null, now(next: RemoteLive) { channel.value = { ...channel.value, live: next }; seen.value = next; return settle(); }, end: () => scope.stop() };
}
const live = (id: string, group: string, at: number | null): RemoteLive => ({ key: id, title: lists[group].title, reference: '', text: 'Words', slide: id, ...(at && { place: { group, title: lists[group].title, at, of: 2 } }) });

test('before anyone sent a note, the first slide of the newest one is ready', async () => {
  // The screens draw the oldest note from the moment Lumen starts, and the station says so without its place.
  const page = open('notes', ['newest', 'oldest'], live('old', 'oldest', null));
  assert.equal(page.ready(), null, 'never what the screens draw, also while the list is on its way');
  await settle(); assert.deepEqual([page.title.value, page.ready(), page.first()], ['Second Sunday', 'One', true]);
  page.show('oldest'); await settle(); assert.deepEqual([page.title.value, page.ready()], ['First Sunday', 'Old words'], 'and the first one of a note that is opened');
  page.sent(); page.state.hand = null; await page.now(live('old', 'oldest', 1)); assert.deepEqual([page.title.value, page.ready(), page.first()], ['First Sunday', 'More old words', true]);
  await page.now(live('old-2', 'oldest', 2)); assert.deepEqual([page.ready(), page.next.value, page.first()], ['Words', null, false], 'the last one stays on the button');
  page.end();
});

test('after a heading comes the slide below it', async () => {
  const page = open('slides', ['slides'], { key: 'part', title: 'Part two', reference: '', text: '', slide: 'part' });
  await settle(); assert.deepEqual([page.ready(), page.first()], ['Lunch', false], 'Previous goes over it too'); page.end();
});
