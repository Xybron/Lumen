import { LUMEN_MARK_PATH } from './brand.js';
import { creativeBackground, creativeStyle } from './creative-styles.js';
import { fontFaceCSS } from './render-fonts.js';
import { STUDY_THEMES } from './recap-themes.js';
import { plateLogos } from './social-art.js';
import { wholeBooks } from './social-text.js';

export const defaultRecapDesign = {theme:'verdant',shape:'portrait',socialShape:'portrait',pdfOrientation:'portrait',logo:true,pageNumbers:true,footer:''};
/** A built-in picture is only ever embedded; anything else is left out. */
export const localPicture = value => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value||'') ? value : '';
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function recapText(content, {whatsapp=false,emojis=true}={}) {
  const bold = text => whatsapp ? `*${text.replace(/\*/g,'')}*` : text;
  const icons = {summary:'📝',teachings:'🔑',lesson:'💡',references:'📖',application:'💪',declaration:'🔥',closing:'🙏'};
  const lines=[`${emojis?'📅 ':''}${bold('Sunday Service Recap')}`,`${emojis?'🎯 ':''}${bold(content.title)}`];
  if(content.preacher)lines.push(`Preacher: ${content.preacher}`);
  if(content.mainScripture)lines.push(`Main Scripture: ${content.mainScripture}`);
  if(content.serviceDate)lines.push(content.serviceDate);
  for(const section of content.sections)lines.push(`${emojis?icons[section.kind]+' ':''}${bold(section.heading)}\n\n${[...section.paragraphs,...section.points.map(text=>'• '+text)].join('\n\n')}`);
  return [...lines,'Created with Lumen'].join('\n\n');
}
/** The preview and downloads use this same escaped, self-contained layout. */
export function recapHTML(content, design, brand={name:''}, format='images', preview=false, fonts={}, picture='') {
  const pdf=format==='pdf',landscape=pdf?design.pdfOrientation==='landscape':design.shape==='landscape';
  const [width,height]=pdf?(landscape?[1123,794]:[794,1123]):({portrait:[1080,1350],square:[1080,1080],story:[1080,1920],landscape:[1920,1080]}[design.shape]||[1080,1350]);
  const background=creativeBackground(design),own=creativeStyle(design.theme).backgrounds[0]===background;
  const theme=(STUDY_THEMES[design.theme]??STUDY_THEMES.verdant)({pdf,landscape,width,height,c:background.colors,own,picture:background.picture?localPicture(picture):''}),esc=escapeHTML;
  // Only normalized local PNG data is accepted; export never fetches a logo URL.
  const logo=design.logo&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(brand.logo||'')?`<img class="logo" alt="Church logo" src="${brand.logo}">`:'';
  const headingSize=pdf?38:landscape?88:80,bodySize=pdf?18:landscape?40:36;
  const header=`<div class="identity">${logo}${brand.name?`<span>${esc(brand.name)}</span>`:'<span>Sermon notes</span>'}</div><span class="series">${esc(content.serviceDate||'Sunday service')}</span>`;
  const footer=`<span class="footer-copy">${esc(design.footer||content.preacher||content.title)}</span><span class="page-number"></span><span class="footer-reference">${esc(content.mainScripture)}</span><span class="credit" role="img" aria-label="Created with Lumen"><span class="credit-prefix">Created with</span><svg class="credit-mark" viewBox="0 0 62 62" fill="currentColor" aria-hidden="true"><path d="${LUMEN_MARK_PATH}"/></svg><span class="credit-wordmark">lumen</span></span>`;
  const blocks=content.sections.map(section=>({heading:section.heading,kind:section.kind,blocks:[...section.paragraphs.map(text=>({type:'p',text})),...section.points.map(text=>({type:'li',text}))]}));
  const data=JSON.stringify({title:content.title,preacher:content.preacher,mainScripture:wholeBooks(content.mainScripture),blocks,pdf,preview,width,height,numbers:design.pageNumbers,pan:Boolean(theme.pan)}).replace(/</g,'\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fontFaceCSS(fonts,theme.fonts??[])}
  *{box-sizing:border-box}html,body{margin:0;padding:0;background:transparent;color:${theme.ink};font-family:Arial,Helvetica,sans-serif}body{width:${width}px}#pages{width:${width}px}.sheet{width:${width}px;height:${height}px;padding:${pdf?'56px':landscape?'72px 110px':'80px'};background:${theme.art},${theme.bg};${theme.size??''}display:flex;flex-direction:column;gap:${pdf?28:40}px;position:relative;overflow:hidden;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}header{display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:${pdf?11:22}px;color:${theme.muted};flex:none;min-height:${pdf?32:54}px}.identity{display:flex;align-items:center;gap:14px;min-width:0;max-width:70%}.identity span{overflow-wrap:anywhere}.logo{width:${pdf?65:120}px;height:${pdf?34:64}px;object-fit:contain;object-position:left center;flex:none}.logo.plate{width:auto;background:currentColor;padding:${pdf?'4px 7px':'7px 12px'};border-radius:${pdf?6:10}px}.series{white-space:nowrap;text-transform:uppercase;letter-spacing:.12em;font-size:.85em}.copy{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:${pdf?'flex-start':'center'};gap:${pdf?14:24}px}.cover .copy{justify-content:center}.kicker{font-size:${pdf?12:23}px;letter-spacing:.15em;text-transform:uppercase;color:${theme.accent}}h1,h2,p{margin:0;overflow-wrap:anywhere;white-space:pre-line}h1,h2{text-wrap:balance}h1{font:${theme.sans?'700':'500'} ${pdf?64:landscape?140:120}px/1.04 ${theme.sans?'Arial, sans-serif':'Georgia, serif'};letter-spacing:-.045em}h2{font:${theme.sans?'700':'500'} ${headingSize}px/1.1 ${theme.sans?'Arial, sans-serif':'Georgia, serif'};letter-spacing:-.025em;margin-bottom:${pdf?8:12}px}p,.point{font-size:${bodySize}px;line-height:1.5;overflow-wrap:anywhere;white-space:pre-line}.point{padding-left:1.1em;position:relative}.point:before{content:'•';position:absolute;left:0;color:${theme.accent}}.byline{font-size:${pdf?23:38}px;color:${theme.muted};margin-top:18px}.cover-scripture{font-size:${pdf?25:42}px;color:${theme.accent};font-style:italic}footer{flex:none;border-top:1px solid ${theme.line??theme.muted}40;padding-top:${pdf?14:24}px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 20px;font-size:${pdf?10:20}px;color:${theme.muted};line-height:1.4}.footer-copy,.footer-reference{overflow-wrap:anywhere}.page-number,.credit{text-align:right;white-space:nowrap}.credit{display:inline-flex;align-items:center;justify-content:flex-end;gap:.4em;color:${theme.ink};font-size:${pdf?11:22}px;line-height:1.2}.credit-prefix{font-size:.8em;opacity:.8;margin-right:.2em}.credit-mark{width:1.1em;height:1.1em;flex:none}.credit-wordmark{font:600 1.35em/1 Arial,Helvetica,sans-serif;letter-spacing:-.07em}#failure{color:#b33;padding:40px;font:20px Arial}@page{size:${width}px ${height}px;margin:0}@media print{html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  ${theme.css??''}
  </style></head><body><div id="pages"></div><template id="shell"><article class="sheet"><header>${header}</header><main class="copy"></main><footer>${footer}</footer></article></template><script>
  (()=>{window.recapReady=null;window.recapError=null;${plateLogos.toString()}const data=${data};
  (${paginate.toString()})(data);})();
  </script></body></html>`;
}
// Runs only inside an isolated preview/render document. All source strings are
// assigned with textContent, including the transcript-derived AI output.
function paginate(data) {
  const pages=document.getElementById('pages'),shell=document.getElementById('shell');
  const node=(tag,text,className)=>{const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;return el;};
  let page,copy,count=0;
  // A word is never split to fit the line: its heading steps down in size instead.
  const wholeWords=el=>{
    const box=getComputedStyle(copy),room=copy.clientWidth-parseFloat(box.paddingLeft)-parseFloat(box.paddingRight)+1,wide=()=>Math.max(el.scrollWidth,el.offsetWidth)>room;
    el.style.overflowWrap='normal';
    for(let size=parseFloat(getComputedStyle(el).fontSize),min=size*.5;wide()&&size>min;){size*=.94;el.style.fontSize=`${size}px`;}
    el.style.overflowWrap='';
  };
  const make=(heading,kind,continued=false)=>{
    if(++count>100)throw Error('This recap needs more than 100 pages. Shorten it before exporting.');
    page=shell.content.firstElementChild.cloneNode(true);pages.append(page);copy=page.querySelector('.copy');
    if(heading){const h2=node('h2',heading);copy.append(node('div',continued?'Sermon notes · continued':kind==='lesson'?'A lesson to take with you':'Sermon notes','kicker'),h2);wholeWords(h2);}
    return page;
  };
  const fits=()=>copy.scrollHeight<=copy.clientHeight+1 && copy.scrollWidth<=copy.clientWidth+1;
  const append=(block,heading,kind)=>{
    let el=node(block.type==='li'?'div':'p',block.text,block.type==='li'?'point':'');copy.append(el);
    if(fits())return;
    el.remove();
    if(copy.querySelector('p,.point')){make(heading,kind,true);copy.append(el);if(fits())return;el.remove();}
    // A long paragraph/point continues naturally on another page. Never shrink
    // the whole design to fit, or silently clip text at the page boundary.
    const words=block.text.split(/\s+/);let offset=0;
    while(offset<words.length){
      el=node(block.type==='li'?'div':'p','',block.type==='li'?'point':'');copy.append(el);
      let low=1,high=words.length-offset,best=0;
      while(low<=high){const mid=Math.floor((low+high)/2);el.textContent=words.slice(offset,offset+mid).join(' ');if(fits()){best=mid;low=mid+1;}else high=mid-1;}
      if(!best)throw Error('A heading is too long for this layout. Shorten it or choose a taller format.');
      el.textContent=words.slice(offset,offset+best).join(' ');offset+=best;
      if(offset<words.length)make(heading,kind,true);
    }
  };
  async function start(){
    try{
      // Load the faces a style declares before measuring any text.
      await Promise.all([...document.fonts].map(face=>face.load().catch(()=>{})));
      await document.fonts.ready;
      make();page.classList.add('cover');const title=node('h1',data.title);copy.append(node('div','Sunday service recap','kicker'),title);
      if(data.preacher)copy.append(node('p',data.preacher,'byline'));
      if(data.mainScripture)copy.append(node('p',data.mainScripture,'cover-scripture'));
      wholeWords(title);
      // A long title steps down in size before the cover gives up.
      for(let size=parseFloat(getComputedStyle(title).fontSize),min=size*.6;!fits()&&size>min;){size*=.94;title.style.fontSize=`${size}px`;}
      if(!fits())throw Error('The title is too long for this layout. Shorten it or choose a taller format.');
      for(const section of data.blocks){
        if(!section.blocks.length)continue;
        if(!data.pdf||page.classList.contains('cover'))make(section.heading,section.kind);
        else{
          // Study notes flow continuously; keep each heading with its first
          // paragraph or point, while images retain one teaching per card.
          const kicker=node('div',section.kind==='lesson'?'A lesson to take with you':'Sermon notes','kicker'),heading=node('h2',section.heading),first=section.blocks[0],probe=node(first.type==='li'?'div':'p',first.text,first.type==='li'?'point':'');
          kicker.style.marginTop='20px';copy.append(kicker,heading,probe);wholeWords(heading);
          const enough=fits();probe.remove();if(!enough){kicker.remove();heading.remove();make(section.heading,section.kind);}
        }
        for(const block of section.blocks)append(block,section.heading,section.kind);
      }
      const sheets=[...pages.children];
      sheets.forEach((sheet,i)=>sheet.querySelector('.page-number').textContent=data.numbers?`${String(i+1).padStart(2,'0')} / ${String(sheets.length).padStart(2,'0')}`:'');
      // A picture moves along from page to page.
      if(data.pan)sheets.forEach((sheet,i)=>sheet.style.setProperty('--pan',`${Math.round(i/Math.max(1,sheets.length-1)*100)}%`));
      await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));
      plateLogos();
      window.recapReady={count:sheets.length,width:data.width,height:data.height};
      if(data.preview){
        let selected=0;const show=()=>{sheets.forEach((sheet,i)=>sheet.style.display=i===selected?'flex':'none');const scale=Math.min(innerWidth/data.width,innerHeight/data.height);pages.style.transform=`scale(${scale})`;pages.style.transformOrigin='top left';pages.style.position='absolute';pages.style.left=`${Math.max(0,(innerWidth-data.width*scale)/2)}px`;pages.style.top=`${Math.max(0,(innerHeight-data.height*scale)/2)}px`;document.body.style.width='100%';document.body.style.overflow='hidden';};
        addEventListener('resize',show);addEventListener('message',event=>{if(event.source!==parent||event.data?.type!=='recap-page')return;selected=Math.max(0,Math.min(sheets.length-1,Number(event.data.index)||0));show();parent.postMessage({type:'recap-page-ready',index:selected},'*');});show();
        parent.postMessage({type:'recap-ready',...window.recapReady},'*');
      }
    }catch(error){window.recapError=error.message;document.body.replaceChildren(node('div',error.message));if(data.preview)parent.postMessage({type:'recap-error',message:error.message},'*');}
  }
  start();
}
