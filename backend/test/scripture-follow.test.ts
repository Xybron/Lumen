import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WorshipLibrary } from '../src/worship-library.js';
import { ListeningSessions } from '../src/listening-session.js';
import type { ScriptureSelection } from '../../shared/worship.js';
const bible=JSON.parse(readFileSync(new URL('../assets/kjv.source.json',import.meta.url),'utf8').replace(/^\uFEFF/,'')) as {chapters:string[][]}[];
const verse=(book:number,chapter:number,n:number)=>bible[book-1].chapters[chapter-1][n-1];
function setup(t:any,mode:'automatic'|'assisted'='automatic'){
 const library=new WorshipLibrary(':memory:');t.after(()=>library.close());
 const verses=[...[1,23,24,25,150].flatMap(chapter=>bible[18].chapters[chapter-1].map((text,i)=>({book:19,chapter,verse:i+1,text}))),...bible[42].chapters[2].map((text,i)=>({book:43,chapter:3,verse:i+1,text})),...bible[42].chapters[3].map((text,i)=>({book:43,chapter:4,verse:i+1,text})),{book:43,chapter:11,verse:35,text:'Jesus wept.'},{book:43,chapter:11,verse:36,text:'Then said the Jews, Behold how he loved him!'},{book:66,chapter:22,verse:21,text:'The grace of our Lord Jesus Christ be with you all. Amen.'}];
 for(const version of [{id:'KJV',name:'King James Version'},{id:'NIV',name:'New International Version'}])library.importBible({version:{...version,attribution:'Test fixture'},verses});
 let now=100000,sequence=0;const published:unknown[]=[];
 const sessions=new ListeningSessions(library,state=>published.push(state),()=>now);
 const lease=sessions.start('s','u',{provider:'assemblyai',mode,language:'en',commands:false,followReading:true});
 const take=(n:number,chapter=3,book=43,endVerse?:number)=>library.command('s',library.workspace('s').revision,{type:'take',selection:{kind:'scripture',versionId:'KJV',book,chapter,verse:n,...(endVerse?{endVerse}:{})}});
 take(16);
 const emit=(text:string,turn=sequence,final=true,clear=true)=>sessions.accept('s',lease.id,'u',sequence++,'scripture',text,0,library.workspace('s').revision,undefined,final&&clear,final,{turn,final,trusted:final&&clear,clear});
 const selection=()=>library.workspace('s').live!.selection as ScriptureSelection;
 return {library,sessions,lease,take,emit,selection,published,tick:(ms=1000)=>{now+=ms;}};
}

test('Follow reading switches on the same lease without carrying old reading progress',t=>{
 const f=setup(t),tokens=verse(43,3,16).split(' ');
 f.emit(tokens.slice(0,12).join(' '),0);
 const disabled=f.sessions.setFollowReading('s',f.lease.id,'u',false);
 assert.equal(disabled.id,f.lease.id);assert.equal(disabled.mode,'automatic');
 f.emit('next verse',1);assert.equal(f.selection().verse,16,'Off ignores contextual navigation');
 f.sessions.setFollowReading('s',f.lease.id,'u',true);
 const resumed=f.emit(tokens.slice(12).join(' '),2);
 assert.notEqual(resumed.followAction,'reading','Old partial reading cannot complete after toggling');
 assert.equal(f.selection().verse,16);
 f.emit('next verse',3);assert.equal(f.selection().verse,17,'New directions resume without a reconnect');
 f.sessions.setMode('s',f.lease.id,'u','assisted');
 f.sessions.setFollowReading('s',f.lease.id,'u',false);f.sessions.setFollowReading('s',f.lease.id,'u',true);
 assert.equal(f.emit('next verse',4).decision,'prepared');assert.equal(f.selection().verse,17,'Toggling does not arm Auto publish');
});

test('natural directions, spoken numbers, immediate corrections and translation aliases',t=>{
 const f=setup(t);
 for(const [text,expected] of [['next',17],['next verse',18],['go back',17],['go to verse twenty one',21],['no, verse nineteen',19],['please give me verse seven',7],['verse 8',8]] as const){assert.equal(f.emit(text).decision,'sent-live',text);assert.equal(f.selection().verse,expected,text);}
 assert.equal(f.emit('go to chapter four').decision,'sent-live');assert.equal(f.selection().chapter,4);assert.equal(f.selection().verse,1);
 assert.equal(f.emit('no, chapter three').decision,'sent-live');assert.equal(f.selection().chapter,3);
 assert.equal(f.emit('go to verse seven, no verse nine').decision,'sent-live');assert.equal(f.selection().verse,9);
 assert.equal(f.emit('John chapter four verse two, no verse three').decision,'sent-live');assert.equal(f.selection().chapter,4);assert.equal(f.selection().verse,3);
 for(const text of ['give me N I V','give me King James Version','read it in the New International Version']){assert.equal(f.emit(text).decision,'sent-live',text);}
 assert.equal(f.selection().versionId,'NIV');assert.equal(f.selection().verse,3);
});

test('conversational translation requests preserve the displayed passage and range',t=>{
 const f=setup(t);
 for(const phrase of ['Give me this in the NIV.', 'Give me that in NIV', 'Give us this passage in the New International Version', 'Could you give me it in the N I V please?', 'Can we have this in NIV?', "Let's read this verse in the New International Version", 'Please put this in the NIV', 'Switch this to NIV', 'Change that passage to the NIV translation', 'Show me this in NIV', 'Give me this in the N.I.V.', 'Give me N. I. V.', 'We have read this passage. Give me this in the NIV.']){
  f.take(16,3,43,17);
  assert.equal(f.emit(phrase).decision,'sent-live',phrase);
  assert.deepEqual(f.selection(),{kind:'scripture',versionId:'NIV',book:43,chapter:3,verse:16,endVerse:17},phrase);
 }
});

test('translation aliases retain names with a leading article',t=>{
 const f=setup(t);
 f.library.importBible({version:{id:'MSG',name:'The Message',attribution:'Test fixture'},verses:[{book:43,chapter:3,verse:16,text:'Test translation text'}]});
 assert.equal(f.emit('Give me this in The Message').decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'MSG',book:43,chapter:3,verse:16});
});

test('the reported Revelation request replaces NKJV text with NIV and keeps subsequent navigation in NIV',t=>{
 const f=setup(t);
 f.library.importBible({version:{id:'NKJV',name:'New King James Version',attribution:'Test fixture'},verses:[{book:66,chapter:7,verse:1,text:'Original edition fixture'}]});
 f.library.importBible({replace:true,version:{id:'NIV',name:'New International Version',attribution:'Test fixture'},verses:[{book:66,chapter:7,verse:1,text:'Requested edition fixture'},{book:66,chapter:7,verse:2,text:'Next verse fixture'}]});
 f.library.command('s',f.library.workspace('s').revision,{type:'take',selection:{kind:'scripture',versionId:'NKJV',book:66,chapter:7,verse:1}});
 const result=f.emit('Give me this in the NIV.');
 assert.equal(result.decision,'sent-live');
 assert.equal(result.workspace.versionId,'NIV');assert.equal(result.workspace.live!.text,'Requested edition fixture');
 assert.equal(result.workspace.live!.reference,'Revelation 7:1 · NIV');
 assert.equal(f.emit('next verse').decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'NIV',book:66,chapter:7,verse:2});
});

test('translation requests require trusted final speech and respect Prepare only',t=>{
 const f=setup(t);
 assert.equal(f.emit('Give me this in the NIV',0,false).switched,false);assert.equal(f.selection().versionId,'KJV');
 assert.equal(f.emit('Give me this in the NIV',0,true,false).switched,false);assert.equal(f.selection().versionId,'KJV');
 assert.equal(f.emit('Give me this in the NIV',1).decision,'sent-live');assert.equal(f.selection().versionId,'NIV');
 assert.equal(f.emit('Give me this in KJV',1).switched,false);assert.equal(f.selection().versionId,'NIV');
 f.sessions.check('s',f.lease.id,'u').mode='assisted';
 const prepared=f.emit('Give me this in KJV',2);
 assert.equal(prepared.decision,'prepared');assert.equal((prepared.candidate!.selection as ScriptureSelection).versionId,'KJV');assert.equal(f.selection().versionId,'NIV');
});

test('missing translations, unavailable verses and incidental requests cannot switch versions',t=>{
 const f=setup(t),before=f.selection(),revision=f.library.workspace('s').revision;
 f.library.importBible({version:{id:'EMPTY',name:'Incomplete Test Edition',attribution:'Test fixture'},verses:[{book:43,chapter:3,verse:1,text:'Other verse'}]});
 assert.equal(f.emit('Give me this in the missing translation').decision,'unavailable');
 const unavailable=f.emit('Give me this in EMPTY');assert.equal(unavailable.decision,'unavailable');assert.equal(unavailable.reason,'That passage is unavailable in this translation.');
 for(const phrase of ['Do not give me this in NIV', 'If I say give me this in NIV we will change', 'He said give me this in NIV', 'Give me this in NIV after the prayer', 'The NIV says it differently', 'This is not a request. Do not give me this in N.I.V.'])assert.equal(f.emit(phrase).switched,false,phrase);
 assert.deepEqual(f.selection(),before);assert.equal(f.library.workspace('s').revision,revision);
});

test('incidental mentions, hypothetical and negated directions never move live Scripture',t=>{
 const f=setup(t),revision=f.library.workspace('s').revision;
 for(const text of ['next Sunday we will be here','go back to your seats','verse seven teaches us about love','in chapter four we learn this','do not go to verse nine','if I say next verse you will move','he said next verse to the operator','the next verse is important','no chapter of your life is wasted'])assert.equal(f.emit(text).switched,false,text);
 assert.equal(f.library.workspace('s').revision,revision);
});

test('numbers must finalize; uncertain or duplicate finals cannot publish twice',t=>{
 const f=setup(t);
 assert.equal(f.emit('go to verse twenty',0,false).switched,false);
 assert.equal(f.emit('go to verse twenty one',0,true).switched,true);assert.equal(f.selection().verse,21);
 assert.equal(f.emit('go to verse twenty two',0,true).switched,false);
 assert.equal(f.emit('next',1,true,false).switched,false);assert.equal(f.selection().verse,21);
 assert.equal(f.emit('next',2).switched,true);assert.equal(f.selection().verse,22);
});

test('reading an entire verse advances, and duplicate transcripts cannot jump or undo it',t=>{
 const f=setup(t),text=verse(43,3,16);
 assert.equal(f.emit(text,0).decision,'sent-live');assert.equal(f.selection().verse,17);
 assert.equal(f.emit(text,0).switched,false);assert.equal(f.selection().verse,17);
 f.tick();assert.equal(f.emit(verse(43,3,17),1).switched,true);assert.equal(f.selection().verse,18);
});

test('stable live words advance without waiting for an endpoint; revisions do not accumulate coverage',t=>{
 const f=setup(t),text=verse(43,3,16),tokens=text.split(' ');
 for(let i=8;i<tokens.length;i++){assert.equal(f.emit(tokens.slice(0,i).join(' '),0,false).switched,false);f.tick(40);}
 assert.equal(f.emit(text,0,false).switched,false);f.tick(220);
 assert.equal(f.emit(text,0,false).switched,true);assert.equal(f.selection().verse,17);
 assert.equal(f.emit(text,0,true).switched,false);assert.equal(f.selection().verse,17);
});

test('a verse can span finalized speech turns and tolerate a few recognition omissions',t=>{
 const f=setup(t),tokens=verse(43,3,16).split(' ');
 assert.equal(f.emit(tokens.slice(0,13).join(' '),0).switched,false);f.tick(800);
 assert.equal(f.emit(tokens.slice(13).join(' '),1).switched,true);assert.equal(f.selection().verse,17);
 f.take(16);f.tick();tokens.splice(7,1);
 assert.equal(f.emit(tokens.join(' '),2).switched,true);
});

test('verse endings alone, commentary and uncertain speech cannot complete a reading',t=>{
 const f=setup(t),text=verse(43,3,16),tokens=text.split(' ');
 assert.equal(f.emit(tokens.slice(-8).join(' '),0).switched,false);
 assert.equal(f.emit('Let us talk about everlasting life and what this means for us',1).switched,false);
 assert.equal(f.emit(text,2,true,false).switched,false);
 assert.equal(f.selection().verse,16);
});

test('long pauses reset partial reading; short verses require a complete finalized reading',t=>{
 const f=setup(t),tokens=verse(43,3,16).split(' ');
 f.emit(tokens.slice(0,15).join(' '),0);f.tick(21000);
 assert.equal(f.emit(tokens.slice(15).join(' '),1).switched,false);assert.equal(f.selection().verse,16);
 f.take(35,11);assert.equal(f.emit('Jesus wept',2,false).switched,false);f.tick(300);
 assert.equal(f.emit('Jesus wept',2,false).switched,false);assert.equal(f.emit('Jesus wept',2).switched,true);assert.equal(f.selection().verse,36);
});

test('reading ranges and chapter boundaries advance from the end of the displayed passage',t=>{
 const f=setup(t);f.take(16,3,43,17);
 assert.equal(f.emit(verse(43,3,16),0).switched,false);
 assert.equal(f.emit(verse(43,3,17),1).switched,true);assert.equal(f.selection().verse,18);
 f.take(36);assert.equal(f.emit(verse(43,3,36),2).switched,true);assert.equal(f.selection().chapter,4);assert.equal(f.selection().verse,1);
});

test('Prepare only suggests directions and reading transitions without publishing',t=>{
 const f=setup(t,'assisted');
 const next=f.emit('next verse',0);assert.equal(next.decision,'prepared');assert.equal((next.candidate!.selection as ScriptureSelection).verse,17);assert.equal(f.selection().verse,16);
 assert.equal(f.emit(verse(43,3,16),1).decision,'prepared');assert.equal(f.published.length,0);
});

test('manual takeover resets reading and disarms publication; unavailable targets stay on screen',t=>{
 const f=setup(t);f.emit(verse(43,3,16).split(' ').slice(0,12).join(' '),0);
 f.sessions.disarm('s');f.take(20);assert.equal(f.emit('next verse',1).switched,false);assert.equal(f.selection().verse,20);
 assert.equal(f.emit('verse 999',2).decision,'unavailable');assert.equal(f.emit('give me the missing translation',3).decision,'unavailable');assert.equal(f.selection().verse,20);
 f.take(21,22,66);assert.equal(f.emit('next verse',4).decision,'unavailable');
});


test('a spoken next immediately after auto-advance confirms the displayed verse instead of skipping it',t=>{
 const f=setup(t);f.emit(verse(43,3,16),0);f.tick(300);
 assert.equal(f.emit('next verse',1).switched,false);assert.equal(f.selection().verse,17);
 f.tick(1600);assert.equal(f.emit('next verse',2).switched,true);assert.equal(f.selection().verse,18);
});

test('continuous speech can complete consecutive verses in one provider turn',t=>{
 const f=setup(t),first=verse(43,3,16),both=first+' '+verse(43,3,17);
 f.emit(first,0,false);f.tick(250);assert.equal(f.emit(first,0,false).switched,true);
 f.emit(both,0,false);f.tick(250);assert.equal(f.emit(both,0,false).switched,true);assert.equal(f.selection().verse,18);
 assert.equal(f.emit(both,0,true).switched,false);assert.equal(f.selection().verse,18);
});


test('conversational chapter changes immediately start at verse one and establish the next verse context',t=>{
 const f=setup(t);f.take(3,23,19);
 assert.equal(f.emit("Let's move to chapter twenty-five").decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:19,chapter:25,verse:1});
 assert.equal(f.emit("Let's go to verse two").decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:19,chapter:25,verse:2});
 assert.equal(f.emit('Next verse').decision,'sent-live');assert.equal(f.selection().verse,3);
 assert.equal(f.emit('Let us move back to chapter twenty-three').decision,'sent-live');assert.equal(f.selection().chapter,23);assert.equal(f.selection().verse,1);
});

test('polite movement variations retain the book and translation',t=>{
 const f=setup(t);f.take(3,23,19);f.emit('give me NIV');
 for(const phrase of ["Let’s move to chapter 25",'Let us turn to chapter twenty five','Now lets jump over to chapter 25','Could we please move on to chapter 25','Can you take us to chapter 25 please','Okay, move to chapter number twenty-five','Please turn to chapter 25','Well, let us go to chapter 25, you know']){
  f.take(3,23,19);f.emit('give me NIV');
  assert.equal(f.emit(phrase).decision,'sent-live',phrase);
  assert.deepEqual(f.selection(),{kind:'scripture',versionId:'NIV',book:19,chapter:25,verse:1},phrase);
  assert.equal(f.emit('Could you take us to verse number two?').decision,'sent-live');assert.equal(f.selection().verse,2);
 }
 assert.equal(f.emit("Let's move on to the next verse").decision,'sent-live');assert.equal(f.selection().verse,3);
 assert.equal(f.emit("Let's move back").decision,'sent-live');assert.equal(f.selection().verse,2);
});

test('conversational corrections use the chapter just requested',t=>{
 const f=setup(t);f.take(3,23,19);
 assert.equal(f.emit("Let's move to chapter 25, no, verse 2").decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:19,chapter:25,verse:2});
 assert.equal(f.emit('Could we move to chapter 23, actually chapter 25 verse 4').decision,'sent-live');assert.equal(f.selection().chapter,25);assert.equal(f.selection().verse,4);
});

test('conversational mentions and provisional numbers remain non-publishing',t=>{
 const f=setup(t);f.take(3,23,19);
 for(const phrase of ["If I say let's move to chapter 25", "He said let's go to verse 2", "Don't move to chapter 25", 'We could move to chapter 25 later', "Let's move to chapter 25 after the prayer", 'Can we talk about chapter 25', 'Chapter 25 teaches us humility'])assert.equal(f.emit(phrase).switched,false,phrase);
 assert.equal(f.emit("Let's move to chapter twenty",100,false).switched,false);assert.equal(f.selection().chapter,23);
 assert.equal(f.emit("Let's move to chapter twenty-five",100).switched,true);assert.equal(f.selection().chapter,25);assert.equal(f.selection().verse,1);
 assert.equal(f.emit("Let's go to verse 2",101,true,false).switched,false);assert.equal(f.selection().verse,1);
 assert.equal(f.emit("Let's jump to chapter 999",102).decision,'unavailable');assert.equal(f.selection().chapter,25);
});

test('next and previous chapter start at verse one in the current book and translation',t=>{
 const f=setup(t);f.take(3,23,19,4);f.emit('give me NIV');
 for(const [phrase,chapter] of [['next chapter',24],['previous chapter',23],["Let's move to the next chapter",24],['Could you take us to the previous chapter please',23],['Now let us turn to the next chapter',24],['Please go back to the previous chapter',23]] as const){
  assert.equal(f.emit(phrase).decision,'sent-live',phrase);
  assert.deepEqual(f.selection(),{kind:'scripture',versionId:'NIV',book:19,chapter,verse:1},phrase);
 }
 assert.equal(f.emit('next chapter').decision,'sent-live');
 assert.equal(f.emit("Let's go to verse two").decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'NIV',book:19,chapter:24,verse:2});
});

test('relative chapter corrections use the newly requested chapter',t=>{
 const f=setup(t);f.take(3,23,19);
 assert.equal(f.emit("Let's move to the next chapter, no, verse two").decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:19,chapter:24,verse:2});
 assert.equal(f.emit('Previous chapter, actually verse four').decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:19,chapter:23,verse:4});
});

test('relative chapters cannot cross books or skip missing installed chapters',t=>{
 const f=setup(t);
 for(const [chapter,phrase] of [[1,'previous chapter'],[150,'next chapter'],[25,'next chapter'],[23,'previous chapter']] as const){
  f.take(1,chapter,19);const before=f.selection(),revision=f.library.workspace('s').revision;
  assert.equal(f.emit(phrase).decision,'unavailable',`${chapter}: ${phrase}`);
  assert.deepEqual(f.selection(),before);assert.equal(f.library.workspace('s').revision,revision);
 }
});

test('chapter directions require trusted final speech and cannot replay a provider turn',t=>{
 const f=setup(t);f.take(3,23,19);
 assert.equal(f.emit('next chapter',0,false).switched,false);assert.equal(f.selection().chapter,23);
 assert.equal(f.emit('next chapter',0).decision,'sent-live');assert.equal(f.selection().chapter,24);
 assert.equal(f.emit('next chapter',0).switched,false);assert.equal(f.selection().chapter,24);
 assert.equal(f.emit('previous chapter',1,true,false).switched,false);assert.equal(f.selection().chapter,24);
 assert.equal(f.emit('previous chapter',2).decision,'sent-live');assert.equal(f.selection().chapter,23);
});

test('chapter directions still work immediately after automatic verse advancement',t=>{
 const f=setup(t);f.emit(verse(43,3,16),0);f.tick(300);
 assert.equal(f.selection().verse,17);
 assert.equal(f.emit('next chapter',1).decision,'sent-live');
 assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:43,chapter:4,verse:1});
});

test('Prepare only suggests chapter jumps without changing the live passage',t=>{
 const f=setup(t,'assisted');f.take(3,24,19);
 for(const [phrase,chapter] of [['next chapter',25],['previous chapter',23]] as const){
  const result=f.emit(phrase);assert.equal(result.decision,'prepared');
  assert.deepEqual(result.candidate!.selection,{kind:'scripture',versionId:'KJV',book:19,chapter,verse:1});
  assert.equal(f.selection().chapter,24);assert.equal(f.selection().verse,3);
 }
 assert.equal(f.published.length,0);
});

test('incidental, negated and hypothetical chapter directions leave Scripture unchanged',t=>{
 const f=setup(t);f.take(3,24,19);const revision=f.library.workspace('s').revision;
 for(const phrase of ['The next chapter explains this', 'In the previous chapter we read', 'Do not go to the next chapter', "If I say next chapter we'll move", 'He said previous chapter to the operator', "Let's move to the next chapter after the prayer"]){
  assert.equal(f.emit(phrase).switched,false,phrase);
 }
 assert.equal(f.library.workspace('s').revision,revision);
});

test('a complete numbered direction between reading sentences uses the displayed passage context',t=>{
 const f=setup(t);
 for(const phrase of [
  'The people listened together. Verse number seven, go ahead. The speaker continued reading.',
  'We have heard the beginning. Please go to verse seven. The reading continues here.',
  'The reader paused. Verse seven, read on. The reader continued.',
  'Verse seven, go ahead.',
  'The reader paused. Verse seven, go ahead. Verse seven, go ahead. The reader continued.',
 ]){
  f.take(16);assert.equal(f.emit(phrase).decision,'sent-live',phrase);
  assert.deepEqual(f.selection(),{kind:'scripture',versionId:'KJV',book:43,chapter:3,verse:7});
 }
});

test('embedded numbered directions retain finalization, review mode and duplicate-turn gates',t=>{
 const f=setup(t),phrase='The reader paused. Verse number seven, go ahead. The reading continued.';
 assert.equal(f.emit(phrase,0,false).switched,false);assert.equal(f.selection().verse,16);
 assert.equal(f.emit(phrase,0,true,false).switched,false);assert.equal(f.selection().verse,16);
 assert.equal(f.emit(phrase,1).decision,'sent-live');assert.equal(f.selection().verse,7);
 assert.equal(f.emit(phrase.replace('seven','nine'),1).switched,false);assert.equal(f.selection().verse,7);
 f.sessions.setMode('s',f.lease.id,'u','assisted');
 const prepared=f.emit(phrase.replace('seven','nine'),2);
 assert.equal(prepared.decision,'prepared');assert.equal((prepared.candidate!.selection as ScriptureSelection).verse,9);assert.equal(f.selection().verse,7);
});

test('embedded narration, hypothetical, negated and conflicting directions never change Scripture',t=>{
 const f=setup(t),before=f.selection();
 for(const phrase of [
  'The reader paused. Verse seven teaches us patience. The people listened.',
  'If I say this. Verse seven, go ahead. The operator will respond.',
  'He said. Verse seven, go ahead. The reader continued.',
  'For example. Verse seven, go ahead. That is an instruction.',
  'Do not follow this instruction. Verse seven, go ahead. Keep the current passage.',
  'After the prayer. Verse seven, go ahead. We will read together.',
  'The reader paused. Verse seven, go ahead after the prayer. The reader waited.',
  'The reader paused. "Verse seven, go ahead." The reader continued.',
  'The reader paused. Verse seven, go ahead. No.',
  'The reader paused. Verse seven, go ahead. Not yet.',
  'The reader paused. Verse seven, go ahead. Verse nine, go ahead.',
  'John three sixteen. Psalm twenty three verse one. Verse seven, go ahead.',
 ]){assert.equal(f.emit(phrase).switched,false,phrase);assert.deepEqual(f.selection(),before,phrase);}
});
