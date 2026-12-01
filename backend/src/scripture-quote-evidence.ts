// Shared lexical evidence rules for edition-local and cross-edition retrieval.
// These are not semantic similarity or speech-recognition confidence scores.
export const QUOTE_CONNECTORS = new Set([
  'a','an','the','and','or','but','to','of','in','on','at','for','from','by','with','as',
  'is','are','was','were','be','been','being','it','its','that','this','these','those',
  'which','who','whom','whose','i','me','my','we','our','us','you','your','he','him',
  'his','she','her','they','them','their','thy','thou','thine','thee','so','shall',
  'have','has','had','do','does','did','will','would','should','could','can','may',
  'might','must','unto','there','then','when','where','also','all','every','any',
]);
export const QUOTE_NEGATIONS = new Set(['no','not','nor','never','neither','without','cannot','cant','dont','doesnt','didnt','wont','wouldnt','shouldnt','couldnt','isnt','wasnt','werent','arent','hasnt','hadnt','havent',
  // FTS splits apostrophes: don't -> don t, haven't -> haven t.
  'don','doesn','didn','won','wouldn','shouldn','couldn','isn','wasn','weren','aren','hasn','hadn','haven',
]);
// An introductory formula can occur verbatim in a translation while the
// preacher is referring to an entirely different passage.
const PREFACE = new Set(['say','says','said','read','bible','scripture','scriptures','written','answer','answered','replied']);
export function meaningfulQuoteWords(tokens:string[]) {
  return new Set(tokens.filter(word=>word.length>1&&!QUOTE_CONNECTORS.has(word)&&!QUOTE_NEGATIONS.has(word)&&!PREFACE.has(word))).size;
}
