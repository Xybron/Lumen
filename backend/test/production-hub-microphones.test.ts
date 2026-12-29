import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { initialProduction } from '../src/production-schema.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// The real Hub message and permission paths, without a server or a station.
class Socket extends EventEmitter {
  readyState=WebSocket.OPEN;
  messages:Record<string,unknown>[]=[];
  send(value:string) { this.messages.push(JSON.parse(value)); }
  ping() {}
  close() { this.readyState=WebSocket.CLOSED;this.emit('close'); }
  terminate() { this.close(); }
  frame(value:unknown) { this.emit('message',Buffer.from(JSON.stringify(value))); }
}

test('other Studio operators see which microphone an input hears; screens, viewers and channel authors do not',async t=>{
  const dir=await testTempDir('lumen-hub-microphones-');
  const originalDir=process.env.LUMEN_DATA_DIR;
  process.env.LUMEN_DATA_DIR=dir;
  const {initDb}=await import('../src/db.js');
  const db=initDb();
  const {createUser,setGrant,login}=await import('../src/auth.js');
  const {ProductionHub}=await import('../src/production-hub.js');
  const state=initialProduction();
  for(const id of ['camera','microphone'])state.sources.push({id,name:id,kind:id as 'camera',loop:false,audio:{volume:1,muted:false,mode:'follow',delayMs:0}});
  const hub=new ProductionHub(req=>req.headers['x-test-engine']==='yes',()=>state,()=>({state:'running',fps:30,levels:{},sources:{},sourceErrors:{},recording:null}));
  t.after(async()=>{hub.close();db.close();if(originalDir===undefined)delete process.env.LUMEN_DATA_DIR;else process.env.LUMEN_DATA_DIR=originalDir;await fs.rm(dir,{recursive:true,force:true});});
  const channelAuthor=createUser('lyrics-author','Lyrics operator','test-password')!;setGrant(channelAuthor.id,'lyrics','author');
  function connect(headers:Record<string,string>={}) {
    const socket=new Socket();
    hub.wss.emit('connection',socket as unknown as WebSocket,{headers} as IncomingMessage);
    return socket;
  }
  const session=(name:string,password:string)=>({cookie:`lumen_session=${login(name,password)!.sessionId}`});
  const names=(socket:Socket)=>socket.messages.filter(message=>message.t==='microphones').at(-1)?.microphones;
  const sender=connect(session('admin','admin')),operator=connect(session('admin','admin'));
  const engine=connect({'x-test-engine':'yes'}),screen=connect(),partial=connect(session('lyrics-author','test-password')),viewer=new Socket();
  hub.attachOutputViewer(viewer as unknown as WebSocket,state.outputs[0].id);
  assert.equal(names(operator),undefined,'Nothing is announced while no input is connected');

  sender.frame({t:'microphone',sourceId:'camera',microphone:'Mixer Stereo'});
  assert.equal(names(operator),undefined,'An input has to be connected before it can be named');
  sender.frame({t:'publish',sourceId:'camera'});
  sender.frame({t:'microphone',sourceId:'camera',microphone:`  Mixer Stereo${' '.repeat(3)}`});
  assert.deepEqual(names(operator),{camera:'Mixer Stereo'});
  assert.deepEqual(names(sender),{},'The window that sends the input knows its own microphone');
  for(const [label,socket] of Object.entries({engine,screen,partial,viewer}))assert.equal(JSON.stringify(socket.messages).includes('Mixer Stereo'),false,`${label} never receives it`);

  operator.frame({t:'publish',sourceId:'camera'});operator.frame({t:'microphone',sourceId:'camera',microphone:'Laptop microphone'});
  assert.deepEqual(names(operator),{camera:'Mixer Stereo'},'A second window cannot rename an input it does not send');
  for(const microphone of [undefined,null,7,{name:'x'}])sender.frame({t:'microphone',sourceId:'camera',microphone});
  assert.deepEqual(names(operator),{camera:'Mixer Stereo'},'Malformed names change nothing');
  const before=operator.messages.length;sender.frame({t:'microphone',sourceId:'camera',microphone:'Mixer Stereo'});
  assert.equal(operator.messages.length,before,'An unchanged name is not announced again');
  assert.deepEqual(names(connect(session('admin','admin'))),{camera:'Mixer Stereo'},'A window opened later sees it at once');

  operator.frame({t:'publish',sourceId:'microphone'});operator.frame({t:'microphone',sourceId:'microphone',microphone:'x'.repeat(500)});
  assert.equal((names(sender) as Record<string,string>).microphone.length,120,'A name cannot grow without limit');
  sender.frame({t:'microphone',sourceId:'camera',microphone:''});
  assert.deepEqual(names(operator),{},'Sound was turned off');
  sender.frame({t:'microphone',sourceId:'camera',microphone:'Mixer Stereo'});sender.frame({t:'unpublish',sourceId:'camera'});
  assert.deepEqual(names(operator),{},'The input was disconnected');
  operator.close();
  assert.deepEqual(names(sender),{},'The window that sent it is gone');
});
