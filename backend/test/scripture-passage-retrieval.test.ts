import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { ListeningSessions } from '../src/listening-session.js';
import { matchScripturePassage } from '../src/scripture-passage-retrieval.js';

type Verse={book:number;chapter:number;verse:number;endVerse?:number;text:string};
const passage=(text:string,verse=10,patch:Partial<Verse>={}):Verse=>({book:43,chapter:3,verse,text,...patch});
const selected=(verse=10,endVerse?:number)=>({kind:'scripture' as const,versionId:'SELECTED',book:43,chapter:3,verse,...(endVerse!==undefined?{endVerse}:{})});
const narrative='A silver lantern illuminated the courtyard while travelers gathered beside the ancient fountain.';
const paraphrase='silver lanterns illuminated a courtyard where travelers gathered beside an ancient fountain';
// An incomplete one-row library cannot establish that generic words are rare.
// Synthetic common background supplies document-frequency contrast without
// using station data, private sermon excerpts, or a downloaded Bible.
function background(count=1000):Verse[]{
  return Array.from({length:count},(_,i)=>({book:1,chapter:Math.floor(i/100)+1,verse:i%100+1,
    text:'The people spoke about authority power control dominion rule, ordinary work and daily life.'}));
}
function add(library:WorshipLibrary,id:string,verses:Verse[],language='en'){
  library.importBible({version:{id,name:id,language,attribution:`Synthetic ${id} attribution`},verses});
}
function fixture(t:any,verses:Verse[],padding=1000){
  const library=new WorshipLibrary(':memory:');t.after(()=>library.close());
  add(library,'SELECTED',[...background(padding),...verses]);return library;
}
const find=(library:WorshipLibrary,text:string)=>matchScripturePassage(library.db,'SELECTED',text);

test('distinctive inflected passage evidence is review-only and does not mutate the workspace',t=>{
  const library=fixture(t,[passage(narrative)]),before=library.workspace('s');
  const result=find(library,paraphrase);
  assert.ok(result?.selection,result?.reason);
  assert.deepEqual(result.selection,selected());
  assert.equal(result.eligible,false);assert.equal(result.ambiguous,false);
  assert.ok(result.score>0&&result.score<=.85);
  assert.deepEqual(library.workspace('s'),before);
});

test('neighboring verses can jointly explain a narrative without manufacturing a distant passage',t=>{
  const library=fixture(t,[
    passage('A silver lantern illuminated the courtyard.'),
    passage('Travelers gathered beside the ancient fountain.',11),
  ]);
  const result=find(library,paraphrase);
  assert.ok(result?.selection,result?.reason);
  assert.deepEqual(result.selection,selected(10,11));assert.equal(result.eligible,false);
  for(const separated of [
    [passage('A silver lantern illuminated the courtyard.'),passage('Travelers gathered beside the ancient fountain.',14)],
    [passage('A silver lantern illuminated the courtyard.',20),passage('Travelers gathered beside the ancient fountain.',1,{chapter:4})],
  ]){
    const other=fixture(t,separated);
    const match=find(other,paraphrase);
    if(match?.selection){
      assert.equal(match.selection.endVerse,undefined,'Independent local evidence may suggest one verse, but cannot span distant rows.');
      assert.ok(separated.some(verse=>verse.book===match.selection!.book&&verse.chapter===match.selection!.chapter&&verse.verse===match.selection!.verse));
      assert.equal(match.eligible,false);
    }
  }
});

test('alternate English editions identify a passage but selected canonical text and attribution remain authoritative',t=>{
  const targetText='The selected translation uses its own words for this source passage.';
  const library=fixture(t,[passage(targetText)]);
  add(library,'SOURCE',[passage(narrative)],'en-GB');
  add(library,'ANOTHER',[passage(narrative)],'en_US');
  const result=find(library,paraphrase);
  assert.ok(result?.selection,result?.reason);assert.deepEqual(result.selection,selected());
  assert.equal(result.ambiguous,false,'The same canonical passage in multiple editions is one candidate.');
  assert.equal(result.eligible,false);
  const cue=library.cue(result.selection);
  assert.equal(cue.text,targetText);assert.equal(cue.attribution,'Synthetic SELECTED attribution');
  assert.equal(library.workspace('s').live,null);
});

test('missing selected passages and incompatible source spans cannot substitute another edition',t=>{
  for(const target of [
    [passage('An unrelated selected passage.',11)],
    [passage('An inseparable selected source block.',9,{endVerse:11})],
  ]){
    const library=fixture(t,target);add(library,'SOURCE',[passage(narrative)]);
    assert.equal(find(library,paraphrase),null);
  }
  for(const complete of [true,false]){
    const library=fixture(t,[passage('Selected beginning.'),...(complete?[passage('Selected continuation.',11)]:[])]);
    add(library,'SOURCE',[passage(narrative,10,{endVerse:11})]);
    const result=find(library,paraphrase);
    if(complete){assert.deepEqual(result?.selection,selected(10,11));assert.equal(result?.eligible,false);}
    else assert.equal(result,null,'A merged source block needs complete selected-edition coverage.');
  }
});

test('distinct rival passages stay ambiguous even when one has duplicate editions',t=>{
  const library=fixture(t,[passage(narrative),passage(narrative,30)]);
  add(library,'DUPLICATE',[passage(narrative)]);
  const result=find(library,paraphrase);
  assert.ok(result?.selection,result?.reason);assert.equal(result.eligible,false);
  assert.equal(result.ambiguous,true,'A repeated edition must not outvote a different matching passage.');
});

test('a capped duplicate-edition search cannot claim complete passage coverage or publish',t=>{
  const library=fixture(t,[passage('Selected canonical wording.'),passage('A different selected passage.',30)],4000);
  for(let index=0;index<75;index++)add(library,`SOURCE_${index}`,[passage(narrative)]);
  add(library,'LATE_RIVAL',[passage(narrative,30)]);
  const result=find(library,paraphrase);
  assert.ok(result?.selection,result?.reason);assert.equal(result.eligible,false);
  assert.ok(result.ambiguous||/limited|other passages/i.test(result.reason),'A candidate cutoff cannot establish uniqueness.');
});

test('wrong actors cannot be discarded from a matching clause or cropped sliding window',t=>{
  const library=fixture(t,[
    passage('Miriam guarded a silver lantern beside an ancient fountain.'),
    passage('Rachel traveled across snowy mountains.',30),
  ]);
  assert.deepEqual(find(library,'Miriam guarded the silver lantern beside the ancient fountain')?.selection,selected());
  for(const text of [
    'Rachel guarded the silver lantern beside the ancient fountain',
    'Rachel carefully described the memories that the assembled people had discussed during their recent visit before she finally guarded the silver lantern beside the ancient fountain',
    'Cassandra carefully described the memories that the assembled people had discussed during their recent visit before she finally guarded the silver lantern beside the ancient fountain',
  ])assert.equal(find(library,text),null,text);
});

test('numeric details normalize spoken cardinals and every governing count must agree',t=>{
  const library=fixture(t,[passage('The silver lantern illuminated the ancient courtyard for eighteen years and three days.')]);
  assert.deepEqual(find(library,'silver lanterns illuminated the ancient courtyard for 18 years and 3 days')?.selection,selected());
  for(const text of [
    'silver lanterns illuminated the ancient courtyard for twenty seven years and three days',
    'For twenty seven years people carefully described the memories that the assembled visitors discussed during their recent journey before the silver lantern illuminated the ancient courtyard for three days',
  ])assert.equal(find(library,text),null,text);
  const larger=fixture(t,[passage('The silver lantern illuminated the ancient courtyard for one hundred and eighteen years.')]);
  assert.deepEqual(find(larger,'silver lantern illuminated the ancient courtyard for 118 years')?.selection,selected());
});

test('a decimal age cannot lose its fractional part or become a sentence boundary',t=>{
  const library=fixture(t,[passage('The silver lantern illuminated the ancient courtyard for eighteen years.')]);
  assert.deepEqual(find(library,'silver lantern illuminated the ancient courtyard for 18 years')?.selection,selected());
  for(const text of [
    'silver lantern illuminated the ancient courtyard for 18.5 years',
    'For 18.5 years people carefully described the memories that the assembled visitors discussed during their recent journey before the silver lantern illuminated the ancient courtyard',
  ])assert.equal(find(library,text),null,text);
});

test('repeated narrative matches remain review-only through an armed production listening session',t=>{
  const library=fixture(t,[
    passage('A silver lantern illuminated the courtyard.'),
    passage('Travelers gathered beside the ancient fountain.',11),
    passage('An earlier stable displayed sentence.',20),
  ]);
  library.command('s',0,{type:'take',selection:selected(20)});
  const before=library.workspace('s'),published:unknown[]=[];
  const sessions=new ListeningSessions(library,state=>published.push(state));
  const lease=sessions.start('s','operator',{provider:'assemblyai',mode:'automatic',language:'en',commands:false,followReading:false});
  // Each individual verse supplies fewer than four content words; the
  // production matcher must use neighboring-passage evidence for this summary.
  const summary='lanterns in the courtyard, travelers at the ancient fountain';
  for(let sequence=0;sequence<6;sequence++){
    const result=sessions.accept('s',lease.id,'operator',sequence,'scripture',summary,0,before.revision,undefined,true,true);
    assert.deepEqual(result.candidate?.selection,selected(10,11));
    assert.equal(result.match,'phrase');assert.equal(result.decision,'review');
    assert.match(result.reason,/passage|neighboring/i);
    assert.equal(result.switched,false);assert.deepEqual(result.workspace,before);
  }
  assert.equal(published.length,0);assert.deepEqual(library.workspace('s'),before);
});

test('numbers in unrelated sentences do not contaminate an independently supported passage',t=>{
  const library=fixture(t,[passage(narrative)]);
  const result=find(library,'The meeting starts at 27 minutes. '+paraphrase+'.');
  assert.deepEqual(result?.selection,selected());assert.equal(result?.eligible,false);
});

test('ambiguous or negated book hints cannot silently constrain the passage to the first book',t=>{
  const library=fixture(t,[
    passage(narrative,10,{book:40}),passage(narrative,10,{book:42}),
  ]);
  for(const text of [
    'This is from the book of Luke or the book of Matthew. '+paraphrase,
    'This is not from the book of Matthew. '+paraphrase,
  ]){
    const result=find(library,text);
    assert.ok(!result||result.ambiguous,'A conflicting or negative book hint cannot create a unique candidate.');
    assert.notEqual(result?.eligible,true);
  }
});

test('tiny libraries and common background language cannot manufacture distinctive evidence',t=>{
  const tiny=fixture(t,[passage('Authority power control dominion rule.')],0);
  assert.equal(find(tiny,'authority power control dominion rule'),null);
  const populated=fixture(t,[passage(narrative)]);
  for(const prose of [
    'authority power control dominion rule',
    'we need authority and power and control over ordinary work',
    'Please move the microphone beside the chairs and lower the music',
    '" OR *',
  ])assert.equal(find(populated,prose),null,prose);
});

test('retrieval bounds and incomplete language coverage fail without changing output',t=>{
  const library=fixture(t,[passage(narrative)]),before=library.workspace('s');
  assert.equal(find(library,paraphrase+' extra'.repeat(385)),null);
  assert.equal(find(library,'x'.repeat(12001)),null);
  add(library,'NON_ENGLISH',[passage(narrative)],'fr');
  assert.equal(matchScripturePassage(library.db,'NON_ENGLISH',paraphrase),null);
  assert.equal(matchScripturePassage(library.db,'MISSING',paraphrase),null);
  assert.deepEqual(library.workspace('s'),before);
});

test('short literal scaffolds require complete ordered content and enough literal words',t=>{
  // Give these three content words moderate frequency. Their raw connector
  // phrase, rather than synthetic rarity, supplies the additional evidence.
  const common=Array.from({length:40},(_,i)=>passage('They considered help and discussed the name beneath mercy.',i+1,{book:2,chapter:1}));
  const library=fixture(t,[...common,passage('Our help in the name of mercy remains steadfast.')]);
  const result=find(library,'help in the name of mercy');
  assert.deepEqual(result?.selection,selected());assert.equal(result?.eligible,false);
  for(const text of ['help name mercy','mercy in the name of help','help in the name']){
    assert.equal(find(library,text),null,text);
  }
});

test('a literal scaffold shared by distinct passages remains ambiguous',t=>{
  const common=Array.from({length:40},(_,i)=>passage('They considered help and discussed the name beneath mercy.',i+1,{book:2,chapter:1}));
  const library=fixture(t,[...common,
    passage('Our help in the name of mercy remains steadfast.'),
    passage('Our help in the name of mercy endures forever.',30),
  ]);
  const result=find(library,'help in the name of mercy');
  assert.ok(result?.selection);assert.equal(result.ambiguous,true);assert.equal(result.eligible,false);
});

test('an explicit book adds evidence for rare clues across neighboring verses only',t=>{
  const library=fixture(t,[
    passage('An ivory lantern glimmered at dusk.'),
    passage('Across the harbor an obsidian anchor held the departing vessel.',11),
  ]);
  const result=find(library,'In the book of John. ivory and obsidian.');
  assert.deepEqual(result?.selection,selected(10,11));assert.equal(result?.eligible,false);
  assert.equal(find(library,'ivory and obsidian'),null,'Two words alone cannot identify a narrative.');
  assert.equal(find(library,'In the book of Luke. ivory and obsidian.'),null,'A different explicit book cannot borrow the target passage.');
  assert.equal(find(library,'In the book of John. authority and power.'),null,'A book hint cannot make generic words distinctive.');
});

test('book-scoped clues retain a conflicting actor even when the hint is in the same sentence',t=>{
  const library=fixture(t,[passage('Miriam guarded an ivory lantern beside an obsidian anchor.')]);
  const supported=find(library,'In the book of John. Miriam guarded the ivory lantern beside an obsidian anchor.');
  assert.deepEqual(supported?.selection,selected());assert.equal(supported?.eligible,false);
  for(const text of [
    'In the book of John. Rachel guarded the ivory lantern beside an obsidian anchor.',
    'In the book of John, Rachel guarded the ivory lantern beside an obsidian anchor.',
  ])assert.equal(find(library,text),null,text);
});

test('an actor in neighboring context can confirm the independently supported action without widening its selection',t=>{
  const library=fixture(t,[
    passage('Miriam stood beside the messenger.'),
    passage('She guarded an ivory lantern and an obsidian anchor.',11),
  ]);
  const result=find(library,'Miriam guarded the ivory lantern and obsidian anchor');
  assert.deepEqual(result?.selection,selected(11));assert.equal(result?.eligible,false);
  assert.equal(find(library,'Rachel guarded the ivory lantern and obsidian anchor'),null);
  const separated=fixture(t,[
    passage('Miriam stood beside the messenger.',8),
    passage('She guarded an ivory lantern and an obsidian anchor.',11),
  ]);
  assert.equal(find(separated,'Miriam guarded the ivory lantern and obsidian anchor'),null,'A distant actor cannot supply the missing local context.');
});

test('one isolated neighboring descriptor cannot widen an independently supported narrative',t=>{
  const library=fixture(t,[
    passage('Clara guarded an ivory lantern beside an obsidian anchor.'),
    passage('A crimson doorway stood nearby.',11),
  ]);
  const supported=find(library,'Clara guarded ivory crimson');
  assert.deepEqual(supported?.selection,selected());assert.equal(supported?.eligible,false);
  assert.equal(find(library,'Clara guarded ivory crimson violet'),null,
    'If the core does not independently qualify, an isolated neighboring descriptor cannot rescue it.');
  const corroborated=fixture(t,[
    passage('Clara guarded an ivory lantern beside an obsidian anchor.'),
    passage('Clara stood beside a crimson doorway.',11),
  ]);
  assert.deepEqual(find(corroborated,'Clara guarded ivory crimson')?.selection,selected(10,11),
    'A repeated identifying subject still corroborates an edge; support need not be exclusive to that verse.');
});

test('a distinguishing continuation resolves shared prefixes against the same speech evidence',t=>{
  const prefix='The silver lantern illuminated the courtyard.';
  const library=fixture(t,[
    passage(prefix),passage('A crimson doorway opened.',11),
    passage(prefix,30),passage('An emerald curtain fell.',31),
  ]);
  const prefixOnly=find(library,'silver lanterns illuminated the courtyard');
  assert.ok(prefixOnly?.selection);assert.equal(prefixOnly.ambiguous,true);
  for(const [word,verse] of [['crimson',10],['emerald',30]] as const){
    const result=find(library,`silver lanterns illuminated the courtyard ${word}`);
    assert.deepEqual(result?.selection,selected(verse,verse+1));
    assert.equal(result?.ambiguous,false);assert.equal(result?.eligible,false);
  }
});

test('generic reports of prophetic speech cannot become distinctive through sparse corpus rarity',t=>{
  const library=fixture(t,[passage('The prophet delivered a message and spoke to the people.')]);
  for(const text of [
    'a prophet delivered a message and spoke to people',
    'In the book of John. a prophet delivered a message and spoke to people',
    'the prophet spoke a message',
  ])assert.equal(find(library,text),null,text);
});

test('unrelated tiny fragments cannot pool generic directions into a narrative',t=>{
  const library=fixture(t,[passage('The messenger traveled north and south before returning east and west.')]);
  for(const text of ['north. south. east. west.','North! South! East! West!']){
    assert.equal(find(library,text),null,text);
  }
});
