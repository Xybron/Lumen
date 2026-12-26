import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { launchChromium } from './sandboxed-chromium.js';
import { ProductionError } from './production-store.js';
import { recapHTML } from '../../shared/recap.js';
import { socialCaption, socialHTML } from '../../shared/social.js';
import { creativePicture } from '../../shared/creative-styles.js';
import { renderFonts, renderPicture } from './render-fonts.js';
import type { NotesRecap, RecapBrand } from '../../shared/recap.js';

// Stored ZIP entries keep downloads dependency-free and work with Finder and
// Windows Explorer. PNGs are already compressed; another deflate gains little.
export function recapZip(files:{name:string;data:Buffer}[]):Buffer {
  const local:Buffer[]=[],central:Buffer[]=[];let offset=0;
  for(const file of files){const name=Buffer.from(file.name);let crc=0xffffffff;for(const byte of file.data){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
    const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt32LE(crc,14);header.writeUInt32LE(file.data.length,18);header.writeUInt32LE(file.data.length,22);header.writeUInt16LE(name.length,26);local.push(header,name,file.data);
    const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(0x800,8);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(file.data.length,20);entry.writeUInt32LE(file.data.length,24);entry.writeUInt16LE(name.length,28);entry.writeUInt32LE(offset,42);central.push(entry,name);offset+=header.length+name.length+file.data.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,directory,end]);
}
let exporting=false;
export async function exportRecap(recap:NotesRecap,brand:RecapBrand,format:'images'|'pdf'|'social',signal?:AbortSignal) {
  if(format==='social'&&!recap.social)throw new ProductionError(409,'Write the Social set before downloading it.');
  if(exporting)throw new ProductionError(409,'Another recap is exporting. Try again when it finishes.');
  exporting=true;let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  const cancel=()=>{void browser?.close().catch(()=>{});};
  try{
    const candidates=[process.env.LUMEN_CHROME_PATH,chromium.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium','/usr/bin/chromium','/usr/bin/google-chrome'].filter(Boolean) as string[];
    let executablePath='';for(const candidate of candidates){try{await fs.access(candidate);executablePath=candidate;break;}catch{}}
    if(!executablePath)throw new ProductionError(503,'The export renderer is unavailable. Repair or update this Lumen installation.');
    if(signal?.aborted)throw Error('Cancelled');
    browser=await launchChromium({executablePath,headless:true,args:['--disable-gpu']});
    signal?.addEventListener('abort',cancel,{once:true});timer=setTimeout(cancel,90000);
    if(signal?.aborted)throw Error('Cancelled');
    const page=await browser.newPage({viewport:{width:1920,height:1920},deviceScaleFactor:1});
    await page.route('**/*',route=>route.abort());
    const [fonts,picture]=await Promise.all([renderFonts(),renderPicture(creativePicture(recap.design))]);
    await page.setContent(format==='social'?socialHTML(recap.social!,recap.content,recap.design,brand,{fonts,picture}):recapHTML(recap.content,recap.design,brand,format,false,fonts,picture),{waitUntil:'load'});
    await page.waitForFunction(()=>!!(window as any).recapReady||!!(window as any).recapError,undefined,{timeout:30000});
    const state=await page.evaluate(()=>({error:(window as any).recapError,ready:(window as any).recapReady}));
    if(state.error)throw new ProductionError(400,state.error);
    const filename=recap.content.title.replace(/[^\p{L}\p{N}\- ]/gu,'').trim().slice(0,70)||'Service recap';
    if(format==='pdf')return {data:await page.pdf({printBackground:true,preferCSSPageSize:true}),filename:`${filename}.pdf`,type:'application/pdf'};
    const sheets=page.locator('.sheet'),files:{name:string;data:Buffer}[]=[];let bytes=0;
    for(let index=0;index<state.ready.count;index++){if(signal?.aborted)throw Error('Cancelled');const data=await sheets.nth(index).screenshot({type:'png',timeout:15000});bytes+=data.length;if(bytes>120000000)throw new ProductionError(400,'This carousel is too large. Shorten the recap before downloading.');files.push({name:`${String(index+1).padStart(2,'0')}-${filename}.png`,data});}
    if(format==='social'){const caption=socialCaption(recap.social);if(caption)files.push({name:'caption.txt',data:Buffer.from(`${caption}\n`,'utf8')});}
    return {data:recapZip(files),filename:`${filename}-${format==='social'?'social':'images'}.zip`,type:'application/zip'};
  }catch(error){if(error instanceof ProductionError)throw error;throw new ProductionError(signal?.aborted?499:503,signal?.aborted?'Export cancelled.':'The recap could not be exported. Please try again.');}
  finally{if(timer)clearTimeout(timer);signal?.removeEventListener('abort',cancel);await browser?.close().catch(()=>{});exporting=false;}
}
