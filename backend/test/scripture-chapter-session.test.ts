import test from 'node:test';
import assert from 'node:assert/strict';
import {WorshipLibrary} from '../src/worship-library.js';
import {ListeningSessions} from '../src/listening-session.js';

const request='If you go to the book of Ecclesiastes 3,';
const genesis='Is not the whole land before you? Please separate from me. If you take the left, then I will go to the right; or, if you go to the right, then I will go to the left.';
function fixture(t:any,mode:'automatic'|'assisted'='automatic',followReading=true,oldLive=true){
 const library=new WorshipLibrary(':memory:');t.after(()=>library.close());
 library.importBible({version:{id:'NKJV',name:'New King James Version',attribution:'Regression fixture'},verses:[
  {book:1,chapter:13,verse:9,text:genesis},
  {book:21,chapter:3,verse:1,text:'To everything there is a season, A time for every purpose under heaven:'},
  {book:21,chapter:3,verse:2,text:'A time to be born, And a time to die; A time to plant, And a time to pluck what is planted;'},
  {book:66,chapter:7,verse:1,text:'Previously displayed passage fixture'},
 ]});
 library.command('s',0,oldLive?{type:'take',selection:{kind:'scripture',versionId:'NKJV',book:66,chapter:7,verse:1}}:{type:'version',versionId:'NKJV'});
 const published:unknown[]=[],sessions=new ListeningSessions(library,state=>published.push(state));
 let sequence=0,lease=sessions.start('s','u',{provider:'assemblyai',mode,language:'en',commands:false,followReading});
 const emit=(text:string,turn=sequence,final=true,trusted=true)=>sessions.accept('s',lease.id,'u',sequence++,'scripture',text,0,library.workspace('s').revision,undefined,final&&trusted,final,{turn,final,trusted:final&&trusted,clear:trusted});
 return {library,sessions,emit,published,restart:()=>{sessions.stop('s');lease=sessions.start('s','u',{provider:'assemblyai',mode,language:'en',commands:false,followReading});}};
}

test('first named chapter replaces an old live passage with verse one, including after a listening restart',t=>{
 const f=fixture(t);
 const first=f.emit(request);
 assert.equal(first.decision,'sent-live');assert.equal(first.suggestedQuery,'Ecclesiastes 3');
 assert.equal(first.candidate?.reference,'Ecclesiastes 3:1 · NKJV');
 // Preparing and publishing create separate cue timestamps; their canonical
 // passage, text and attribution must agree even across a millisecond boundary.
 assert.deepEqual({...first.workspace.live,takenAt:first.candidate?.takenAt},first.candidate);
 assert.equal(f.emit('verse two').workspace.live?.reference,'Ecclesiastes 3:2 · NKJV');
 f.restart();
 assert.equal(f.emit(request).workspace.live?.reference,'Ecclesiastes 3:1 · NKJV');
 assert.equal(f.published.length,3);
});

test('a named chapter also starts the first passage on an empty channel',t=>{
 const f=fixture(t,'automatic',true,false);
 assert.equal(f.emit(request).workspace.live?.reference,'Ecclesiastes 3:1 · NKJV');
});

test('natural chapter requests do not need an explicit verse one',t=>{
 for(const phrase of ['Ecclesiastes three','Please turn to Ecclesiastes chapter three',"Let's open to the book of Ecclesiastes 3",'Could we go to Ecclesiastes chapter number three please','If we turn to Ecclesiastes 3']){
  const f=fixture(t);assert.equal(f.emit(phrase).decision,'sent-live',phrase);assert.equal(f.library.workspace('s').live?.reference,'Ecclesiastes 3:1 · NKJV');
 }
});

test('revised chapter interims and uncertain speech cannot publish or leave an unrelated suggestion',t=>{
 const f=fixture(t),old=f.library.workspace('s').live;
 const provisional=f.emit(request,0,false);assert.equal(provisional.switched,false);assert.equal(provisional.candidate?.reference,'Ecclesiastes 3:1 · NKJV');assert.deepEqual(provisional.workspace.live,old);
 const final=f.emit('If you go to the book of Ecclesiastes 3 verse 2',0);assert.equal(final.decision,'sent-live');assert.equal(final.workspace.live?.reference,'Ecclesiastes 3:2 · NKJV');
 assert.equal(f.emit(request,0).switched,false,'A duplicate final cannot undo the resolved verse');
 assert.equal(f.emit(request,1,true,false).switched,false);
 assert.equal(f.library.workspace('s').live?.reference,'Ecclesiastes 3:2 · NKJV');
});

test('Prepare only previews the requested chapter while preserving the live passage',t=>{
 const f=fixture(t,'assisted'),result=f.emit(request);
 assert.equal(result.decision,'prepared');assert.equal(result.candidate?.reference,'Ecclesiastes 3:1 · NKJV');
 assert.equal(result.workspace.live?.reference,'Revelation 7:1 · NKJV');assert.equal(f.published.length,0);
});

test('weak incidental words cannot create a conflict with a named chapter when Follow reading is off',t=>{
 const f=fixture(t,'automatic',false),result=f.emit(request);
 assert.equal(result.decision,'partial');assert.equal(result.candidate,null);assert.equal(result.suggestedQuery,'Ecclesiastes 3');assert.equal(result.switched,false);
});

test('unfinished, negated, hypothetical and future chapter requests do not default to verse one',t=>{
 const f=fixture(t),old=f.library.workspace('s').live;
 for(const phrase of ['Ecclesiastes','Ecclesiastes 3 verse','Ecclesiastes 3:','Ecclesiastes 3 verse two through','Not Ecclesiastes 3',"If I say let's go to Ecclesiastes 3",'We could go to Ecclesiastes 3 later',"Let's go to Ecclesiastes 3 after the prayer",'In Ecclesiastes 3 we learn about time']){
  assert.equal(f.emit(phrase).switched,false,phrase);assert.deepEqual(f.library.workspace('s').live,old);
 }
 assert.equal(f.emit('Ecclesiastes 4').decision,'unavailable');assert.deepEqual(f.library.workspace('s').live,old);
});

test('genuinely conflicting strong quotation evidence still requires review',t=>{
 const f=fixture(t),result=f.emit('Ecclesiastes chapter three. '+genesis);
 assert.equal(result.decision,'conflict');assert.equal(result.switched,false);assert.equal(result.candidate?.reference,'Genesis 13:9 · NKJV');
});

test('chapter requests accept bounded closing cues and audience acknowledgements',t=>{
 for(const phrase of [
  'The book of Ecclesiastes chapter three, and you all know the story.',
  'Ecclesiastes three in closing, saying again,',
  'Please turn to Ecclesiastes chapter three, we know this passage.',
  "Let's open to Ecclesiastes three, as we close, read it again.",
 ]){
  const f=fixture(t);assert.equal(f.emit(phrase).decision,'sent-live',phrase);
  assert.equal(f.library.workspace('s').live?.reference,'Ecclesiastes 3:1 · NKJV');
 }
});

test('chapter discourse suffixes cannot hide plans, commentary, conflicting references or uncertainty',t=>{
 const f=fixture(t),old=f.library.workspace('s').live;
 for(const phrase of [
  'The book of Ecclesiastes chapter three teaches us about time.',
  'Ecclesiastes three in closing tomorrow',
  'Ecclesiastes three in closing after the prayer',
  'He said Ecclesiastes three, and you all know the story',
  'If I say Ecclesiastes three in closing',
  'Not Ecclesiastes three, we all know this passage',
  'Ecclesiastes three, and you all know the story, or Revelation seven',
  'Ecclesiastes three, and you all know the story, verse',
 ]){assert.equal(f.emit(phrase).switched,false,phrase);assert.deepEqual(f.library.workspace('s').live,old);}
 const phrase='The book of Ecclesiastes chapter three, and we all know the passage';
 assert.equal(f.emit(phrase,100,false).switched,false);
 assert.equal(f.emit(phrase,100,true,false).switched,false);
 assert.deepEqual(f.library.workspace('s').live,old);
 assert.equal(f.emit(phrase,101).decision,'sent-live');
});
