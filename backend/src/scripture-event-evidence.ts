import { normalizePassageWord } from './scripture-passage-words.js';

export type EventPolarity = 'affirmed' | 'negated' | 'hypothetical' | 'uncertain';
export type EventBasis = 'explicit' | 'nominal' | 'local-pronoun' | 'adjacent-pronoun' | 'implicit-continuation';
export interface EventActor { key: string; kind: 'named' | 'nominal'; plural?: boolean }
export interface ScriptureEvent {
  actor: EventActor;
  action: string;
  polarity: EventPolarity;
  basis: EventBasis;
  /** Token offsets in this text, not audio timestamps. */
  start: number;
  end: number;
}
export interface EventSubjectContext {
  actor: EventActor;
  /** Explicitly observed local pronouns, never gender inferred from a name. */
  pronouns: string[];
}
export interface EventEvidence {
  events: ScriptureEvent[];
  incomplete: boolean;
  reasons: string[];
  /** Pass only to the directly adjacent source verse, within one passage. */
  context: EventSubjectContext | null;
}
export interface EventComparison {
  matched: { heard: ScriptureEvent; source: ScriptureEvent }[];
  conflicts: { kind: 'actor' | 'polarity'; heard: ScriptureEvent; source: ScriptureEvent }[];
  unresolved: ScriptureEvent[];
}

// A bounded list of general English event forms, not people/story references.
// Causative/transitive readings are deliberately rejected below.
const FORMS: Record<string, string[]> = {
  die: ['die','dies','died','dying','dead'], sink: ['sink','sinks','sank','sunk','sinking','sinketh'],
  fall: ['fall','falls','fell','fallen','falling'], rise: ['rise','rises','rose','risen','rising','arise','arose','arisen','arising'],
  sleep: ['sleep','sleeps','slept','sleeping'], weep: ['weep','weeps','wept','weeping'],
  laugh: ['laugh','laughs','laughed','laughing'], come: ['come','comes','came','coming'],
  go: ['go','goes','went','gone','going'], walk: ['walk','walks','walked','walking'],
  run: ['run','runs','ran','running'], stand: ['stand','stands','stood','standing'],
  kneel: ['kneel','kneels','knelt','kneeled','kneeling'], arrive: ['arrive','arrives','arrived','arriving'],
  depart: ['depart','departs','departed','departing'], wait: ['wait','waits','waited','waiting'],
};
const ACTION = new Map(Object.entries(FORMS).flatMap(([action, forms]) => forms.map(form => [form, action] as const)));
export const eventActionForms = (action: string): readonly string[] => action === 'die' ? [...FORMS.die, 'death'] : FORMS[action] ?? [];
const PRONOUNS = new Set(['he','she','it','they']);
const DETERMINERS = new Set(['the','a','an','these','those','both']);
const POSSESSIVE = new Set(['my','your','his','her','our','their','the']);
const AUXILIARY = new Set(['is','are','was','were','be','been','being','has','have','had','do','does','did']);
const MODAL = new Set(['will','shall','would','could','might','may','should','can','must']);
const NEGATIVE = new Set(['not','never','neither','no','without','dont','doesnt','didnt','isnt','arent','wasnt','werent','hasnt','havent','hadnt','cannot','cant','wont','wouldnt','shouldnt','couldnt']);
const PHASE = new Set(['begin','begins','began','beginning','start','starts','started','starting']);
const CLAUSE = new Set(['and','but','when','that','why','because','after','before','then','now','while','if','unless','although','though']);
const HYPOTHETICAL = new Set(['if','unless','suppose','supposed','supposing','imagine','imagined','would','could','might','may','will','shall','should','whether','lest','before','hope','hoped','wish','wished','fear','feared','prevent','prevented','avoid','avoided','almost','nearly']);
const UNCERTAIN = new Set(['perhaps','maybe','possibly','allegedly','falsely','false','untrue','unconfirmed','pretended','denied','deny','doubt','doubted','rumor','rumour']);
const FINITE = new Set(['saw','said','spoke','heard','watched','looked','cried','called','asked','answered','replied','felt','thought','believed']);
const INTRANSITIVE_CONTINUATION = new Set(['in','into','on','onto','under','beneath','below','from','toward','towards','over','down','up','away','off','out','back','through','at','with','without','after','before','because','when','while','until','as','and','but','then','to','by','for','here','there','again','today','yesterday','alone','young','old','fast']);
const NOT_NAMES = new Set([...PRONOUNS,...DETERMINERS,...AUXILIARY,...MODAL,...NEGATIVE,...PHASE,...CLAUSE,...HYPOTHETICAL,
  'i','we','you','there','here','this','those','these','what','who','whom','whose','which','for','so','therefore','death',...ACTION.keys()]);
type Token = { word: string; raw: string; start: number; end: number; sentence: number };
type Subject = { actor: EventActor; basis: EventBasis; pronoun?: string };

function named(token: Token | undefined): EventActor | null {
  if (!token || !/^[A-Z][A-Za-z’']+$/.test(token.raw)) return null;
  const key = token.raw.toLowerCase().replace(/[’']s$/, '').replace(/[’']$/, '');
  return NOT_NAMES.has(key) ? null : { key, kind: 'named' };
}

/** Narrow lexical evidence only. Unsupported clauses return incomplete rather
 * than assigning an event to the nearest name. Inferred pronouns remain marked
 * as such and must not be mistaken for explicit speech or publication consent. */
export function extractEventEvidence(input: string, options: { previous?: EventSubjectContext | null } = {}): EventEvidence {
  const result: EventEvidence = { events: [], incomplete: false, reasons: [], context: null };
  if (input.length > 12000) return { ...result, incomplete: true, reasons: ['Text exceeds the event evidence limit.'] };
  // Unambiguous pronoun contractions; possessive names remain available below.
  const text = input.replace(/\b(he|she|it|they)['’](s|re)\b/gi, (_, p: string, suffix: string) => `${p} ${suffix.toLowerCase() === 're' ? 'are' : 'is'}`);
  const raw = [...text.matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)?/g)];
  if (raw.length > 384) return { ...result, incomplete: true, reasons: ['Text exceeds the event token limit.'] };
  let sentence = 0, lastEnd = 0;
  const tokens: Token[] = raw.map(match => {
    if (/[.!?;]/.test(text.slice(lastEnd, match.index))) sentence++;
    lastEnd = match.index! + match[0].length;
    return { raw: match[0], word: match[0].toLowerCase().replace(/[’']/g, ''), start: match.index!, end: lastEnd, sentence };
  });
  const reason = (message: string) => { result.incomplete = true; if (!result.reasons.includes(message)) result.reasons.push(message); };
  let active: { actor: EventActor; pronouns: Set<string>; sentence: number; mention: number; basis: EventBasis } | null = options.previous
    ? { actor: options.previous.actor, pronouns: new Set(options.previous.pronouns), sentence: -1, mention: -1, basis: 'adjacent-pronoun' } : null;
  const gap = (left: number, right: number) => text.slice(tokens[left]?.end ?? 0, tokens[right]?.start ?? text.length);
  const clauseStart = (index: number) => index === 0 || /[,;:.!?]/.test(gap(index - 1, index)) || CLAUSE.has(tokens[index - 1].word);
  const coordinated = (index: number) => index >= 2 && tokens[index - 1].word === 'and' && !!named(tokens[index - 2]) && !/[,;:.!?]/.test(gap(index - 2, index));
  const sentenceSubjects = new Map<number, Set<string>>();
  const polarity = (start: number, end: number): EventPolarity => {
    const section = tokens.filter(token => token.sentence === tokens[start].sentence);
    const last = section.at(-1)!;
    const context = tokens.slice(Math.max(0, start - 12), end + 1).filter(token => token.sentence === tokens[start].sentence).map(token => token.word);
    // Qualifications after the event ("died, perhaps" / "died if...") also
    // prevent an assertion. Be conservative across a sentence's subclauses.
    if (/^\s*\?/.test(text.slice(last.end)) || section.some(token => UNCERTAIN.has(token.word))) return 'uncertain';
    if (section.some(token => HYPOTHETICAL.has(token.word))) return 'hypothetical';
    if (/\b(?:did|has|had) not (?:happen|occur|take place)\b|\b(?:was|is) not (?:real|true|confirmed)\b/.test(section.map(token => token.word).join(' '))) return 'negated';
    // A later denial also governs a nominal event ("Nina's death wasn't a
    // real event"). Scope conservatively across this sentence rather than
    // treating a truncated positive noun phrase as an asserted occurrence.
    if (context.some(word => NEGATIVE.has(word)) || section.some(token => NEGATIVE.has(token.word))) return 'negated';
    return 'affirmed';
  };
  const subjectAt = (index: number): Subject | null => {
    const token = tokens[index];
    if (!token || !clauseStart(index) && !(DETERMINERS.has(tokens[index - 1]?.word) && clauseStart(index - 1))) return null;
    if (coordinated(index)) { active = null; reason('Coordinated named subjects need explicit disambiguation.'); return null; }
    if (PRONOUNS.has(token.word)) {
      if (!active) { reason('A pronoun has no established grammatical subject.'); return null; }
      const compatible = active.actor.kind === 'named' ? token.word === 'he' || token.word === 'she'
        : active.actor.plural ? token.word === 'they' : token.word === 'it';
      if (!compatible || active.pronouns.size > 0 && !active.pronouns.has(token.word) || (sentenceSubjects.get(token.sentence)?.size ?? 0) > 1) {
        reason('A pronoun has incompatible or multiple possible subjects.'); active = null; return null;
      }
      const local = active.sentence === token.sentence;
      if (!local && (active.sentence !== token.sentence - 1 || !active.pronouns.has(token.word))) { reason('Pronoun continuity is not established across the boundary.'); active = null; return null; }
      return { actor: active.actor, basis: local ? 'local-pronoun' : 'adjacent-pronoun', pronoun: token.word };
    }
    const actor = named(token);
    if (actor) return { actor, basis: 'explicit' };
    if (DETERMINERS.has(tokens[index - 1]?.word) && !NOT_NAMES.has(token.word) && /^[a-z]+$/.test(token.word))
      return { actor: { key: normalizePassageWord(token.word), kind: 'nominal', plural: /s$/.test(token.word) && !/ss$/.test(token.word) }, basis: 'explicit' };
    return null;
  };
  const predicateAt = (index: number) => {
    let cursor = index + 1;
    // Bounded lowercase apposition: "Moses my servant is dead". A new proper
    // name in the apposition is ambiguous and is never silently skipped.
    if (POSSESSIVE.has(tokens[cursor]?.word)) {
      for (let end = cursor + 1; end <= cursor + 3 && tokens[end]; end++) {
        if (named(tokens[end])) break;
        if (AUXILIARY.has(tokens[end].word)) { cursor = end; break; }
      }
    }
    for (let count = 0; count < 7 && tokens[cursor]; count++, cursor++) {
      if (cursor > index + 1 && /[,;:.!?]/.test(gap(cursor - 1, cursor))) break;
      const word = tokens[cursor].word;
      if (ACTION.has(word)) return { index: cursor, action: ACTION.get(word)! };
      if (AUXILIARY.has(word) || MODAL.has(word) || NEGATIVE.has(word) || PHASE.has(word) || word === 'to' || word === 'already' || word === 'almost') continue;
      break;
    }
    return null;
  };
  const transitive = (verb: number) => {
    const next = tokens[verb + 1];
    if (!next || /[,;:.!?]/.test(gap(verb, verb + 1))) return false;
    // A direct object changes sink/fall/run/etc. into a causative/action reading.
    if (DETERMINERS.has(next.word) || POSSESSIVE.has(next.word) || ['him','her','them','us','me','you'].includes(next.word) || !!named(next)) return true;
    // Bare objects ("sank ships", "ran errands") are not distinguished by a
    // determiner. Permit only familiar intransitive continuations here.
    return !INTRANSITIVE_CONTINUATION.has(next.word) && !/ly$/.test(next.word);
  };
  const add = (subject: Subject, action: string, start: number, end: number, basis = subject.basis) => {
    result.events.push({ actor: subject.actor, action, polarity: polarity(start, end), basis, start, end });
  };
  const consumed = new Set<number>();
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    // The nominal form explicitly assigns the death to its possessor/object.
    if (token.word === 'death') {
      let actor: EventActor | null = null, start = index, end = index;
      if (tokens[index + 1]?.word === 'of') {
        const owner = tokens[index + 2];
        // "Death of Clara's father" is not Clara's death.
        if (owner && !/[’']s$/i.test(owner.raw)) actor = named(owner);
        end = index + 2;
      }
      else if (index > 0 && (/[’']s$/i.test(tokens[index - 1].raw) || /[’']/.test(gap(index - 1, index)))) { actor = named(tokens[index - 1]); start = index - 1; }
      if (actor) add({ actor, basis: 'nominal' }, 'die', start, Math.min(end, tokens.length - 1));
      else reason('Death was mentioned without an explicit named subject.');
    }
    const subject = subjectAt(index);
    // An unsupported clause cannot act as an invisible bridge between a known
    // subject and a later pronoun ("Clara ... We called Nina. She sank").
    // Connectors/determiners may still introduce the next supported subject;
    // an implicit phase continuation is checked separately below.
    const infinitive = token.word === 'to' && ACTION.has(tokens[index + 1]?.word);
    if (!subject && clauseStart(index) && !CLAUSE.has(token.word) && !DETERMINERS.has(token.word) && !PHASE.has(token.word) && !infinitive) active = null;
    if (subject) {
      const predicate = predicateAt(index);
      const next = tokens[index + 1]?.word;
      const finite = predicate || AUXILIARY.has(next) || MODAL.has(next) || FINITE.has(next) || /ed$/.test(next ?? '');
      // An intervening named clause with an unsupported predicate cannot be
      // silently skipped when carrying a previous subject across boundaries.
      if (subject.basis === 'explicit' && !finite) active = null;
      if (finite) {
        if (subject.basis === 'explicit') {
          const subjects = sentenceSubjects.get(token.sentence) ?? new Set<string>();
          subjects.add(subject.actor.key); sentenceSubjects.set(token.sentence, subjects);
          active = predicate && polarity(index, predicate.index) === 'affirmed' && subjects.size === 1
            ? { actor: subject.actor, pronouns: new Set(), sentence: token.sentence, mention: index, basis: 'explicit' } : null;
        }
        else if (active) { active.pronouns.add(subject.pronoun!); active.sentence = token.sentence; active.mention = index; }
      }
      if (predicate) {
        consumed.add(predicate.index);
        if (transitive(predicate.index)) { reason('An event verb has a direct object; its subject is not verified as the undergoer.'); active = null; }
        else add(subject, predicate.action, index, predicate.index);
      }
    }
    // An implicit participle may continue a freshly observed pronoun subject.
    // A prior verse by itself is insufficient: "beginning to sink" must be
    // attached to a subject already explicit in this unit.
    if (PHASE.has(token.word) && clauseStart(index) && tokens[index + 1]?.word === 'to' && ACTION.has(tokens[index + 2]?.word)) {
      const end = index + 2; consumed.add(end);
      if (active && active.mention >= 0 && active.sentence >= token.sentence - 1 && index - active.mention <= 12 && active.pronouns.size && !transitive(end))
        add({ actor: active.actor, basis: 'implicit-continuation' }, ACTION.get(tokens[end].word)!, index, end);
      else reason('An implicit event has no recent unambiguous pronoun subject.');
    }
  }
  for (let index = 0; index < tokens.length; index++) if (ACTION.has(tokens[index].word) && !consumed.has(index)) reason('An event word could not be assigned to a verified subject.');
  if (active?.actor.kind === 'named' && active.pronouns.size && active.sentence === tokens.at(-1)?.sentence)
    result.context = { actor: active.actor, pronouns: [...active.pronouns] };
  return result;
}

/** Only affirmative actor/action agreement supports a sparse narrative. Wrong
 * subjects and explicit negation are conflicts; hypothetical/unresolved claims
 * remain unresolved. Extra events in a passage do not erase a verified match. */
export function compareEventEvidence(heard: EventEvidence, source: EventEvidence): EventComparison {
  const result: EventComparison = { matched: [], conflicts: [], unresolved: [] };
  for (const event of heard.events) {
    const action = source.events.filter(candidate => candidate.action === event.action);
    const sameActor = action.filter(candidate => candidate.actor.key === event.actor.key && candidate.actor.kind === event.actor.kind);
    const opposite = sameActor.find(candidate => event.polarity === 'negated' && candidate.polarity === 'affirmed' || event.polarity === 'affirmed' && candidate.polarity === 'negated');
    if (opposite) { result.conflicts.push({ kind: 'polarity', heard: event, source: opposite }); continue; }
    const match = event.polarity === 'affirmed' && sameActor.find(candidate => candidate.polarity === 'affirmed');
    if (match) { result.matched.push({ heard: event, source: match }); continue; }
    const wrongActor = event.polarity === 'affirmed' && action.find(candidate => candidate.polarity === 'affirmed' && candidate.actor.key !== event.actor.key);
    if (!sameActor.length && wrongActor) result.conflicts.push({ kind: 'actor', heard: event, source: wrongActor });
    else result.unresolved.push(event);
  }
  return result;
}
