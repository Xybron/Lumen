import { z } from 'zod';
import { AUTHORING_MODEL, RECAP_PROMPT, openAIChatSettings, recapOutputSchema, type CloudAuthoring } from '../../shared/authoring-cloud.js';
export { RECAP_PROMPT } from '../../shared/authoring-cloud.js';
import { createHash } from 'node:crypto';
import { textAIKey } from './authoring-assist.js';
import { ProductionError } from './production-store.js';
import { internetFetch } from './internet-fetch.js';
import type { RecapContent } from '../../shared/recap.js';
import { CREATIVE_THEMES } from '../../shared/creative-styles.js';
import type { CreativeTheme } from '../../shared/recap.js';
import { SocialContentSchema } from './notes-social.js';

const text = (max:number) => z.string().max(max);
export const RecapContentSchema = z.object({
  title:text(180).min(1),preacher:text(180),mainScripture:text(180),serviceDate:text(80),
  sections:z.array(z.object({kind:z.enum(['summary','teachings','lesson','references','application','declaration','closing']),heading:text(140).min(1),paragraphs:z.array(text(6000).min(1)).max(20),points:z.array(text(2000).min(1)).max(30)}).strict()).min(1).max(30),
  reviewNotes:z.array(text(500)).max(20),
}).strict().refine(value=>JSON.stringify(value).length<=80000,'The recap is too long.').refine(value=>value.sections.some(section=>section.paragraphs.length||section.points.length),'Add some recap content.');
// A background this station does not know shows as the style's own look, so a newer set still opens.
export const RecapDesignSchema = z.object({theme:z.enum(CREATIVE_THEMES as readonly [CreativeTheme,...CreativeTheme[]]),background:z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),shape:z.enum(['portrait','square','story','landscape']),socialShape:z.enum(['portrait','square','story']).default('portrait'),pdfOrientation:z.enum(['portrait','landscape']),logo:z.boolean(),pageNumbers:z.boolean(),footer:text(160)}).strict();
export const RecapSaveSchema = z.object({revision:z.number().int().nonnegative().safe(),content:RecapContentSchema,design:RecapDesignSchema,social:SocialContentSchema.nullable().optional()}).strict();
export const RecapGenerateSchema = z.object({revision:z.number().int().nonnegative().safe(),source:z.enum(['transcript','pasted']),newSet:z.boolean().default(false),segmentIds:z.array(z.number().int().positive().safe()).min(1).max(10000).optional(),text:text(160000).optional(),title:text(180).default(''),preacher:text(180).default(''),mainScripture:text(180).default(''),serviceDate:text(80).default('')}).strict();
export async function generateRecap(source:string,metadata:Record<string,string>,options:{signal?:AbortSignal;fetch?:typeof fetch;key?:()=>Promise<string>;model?:string;remote?:CloudAuthoring}={}):Promise<{content:RecapContent;model:string;hash:string}> {
  if(source.trim().length<40)throw new ProductionError(400,'Add a longer transcript before generating your recap.');
  if(source.length>160000)throw new ProductionError(400,'This transcript is too long for one recap. Paste a service section of up to 160,000 characters.');
  const key=await(options.key??textAIKey)();
  if(!key && options.remote){
    const result=await options.remote('recap',{transcript:source,metadata},options.signal);
    const parsed=RecapContentSchema.safeParse(result.result);
    if(!parsed.success)throw new ProductionError(502,'The recap service returned an incomplete recap. Your saved recap is unchanged.');
    return {content:parsed.data,model:result.model,hash:createHash('sha256').update(source).digest('hex')};
  }
  if(!key)throw new ProductionError(503,'Recap generation is not configured on this station. Ask your administrator to set up intelligent recaps.');
  const model=options.model??process.env.LUMEN_RECAP_MODEL??process.env.LUMEN_TEXT_MODEL??AUTHORING_MODEL;
  const signal=AbortSignal.any([AbortSignal.timeout(120000),...(options.signal?[options.signal]:[])]);
  let response:Response;
  try { response=await(options.fetch??internetFetch)('https://api.openai.com/v1/chat/completions',{method:'POST',redirect:'error',signal,headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify({...openAIChatSettings(10000,'low'),model,response_format:{type:'json_schema',json_schema:{name:'sermon_recap',strict:true,schema:recapOutputSchema}},messages:[{role:'system',content:RECAP_PROMPT},{role:'user',content:JSON.stringify({metadata,transcript:source})}]})}); }
  catch {if(options.signal?.aborted)throw new ProductionError(499,'Recap generation cancelled.');throw new ProductionError(503,'The recap service could not finish this recap. Check your connection and try again. Your saved recap is unchanged.');}
  if(!response.ok){await response.body?.cancel();throw new ProductionError(response.status===429?429:503,response.status===429?'The recap service is busy or the station has reached its usage limit. Try again later.':'The recap could not be generated. Ask your administrator to check the station’s recap configuration.');}
  const reader=response.body?.getReader();if(!reader)throw new ProductionError(502,'The recap service returned an empty recap.');
  let size=0;const chunks:Uint8Array[]=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000000)throw Error();chunks.push(value);}}
  catch{await reader.cancel().catch(()=>{});throw new ProductionError(502,'The generated recap was incomplete. Your saved recap is unchanged.');}
  try{
    const result=JSON.parse(Buffer.concat(chunks).toString('utf8')),choice=result.choices?.[0];
    if(choice?.finish_reason!=='stop'||choice.message?.refusal)throw Error();
    const content=RecapContentSchema.parse(JSON.parse(choice.message.content));
    return {content,model,hash:createHash('sha256').update(source).digest('hex')};
  }catch{throw new ProductionError(502,'The recap service returned an incomplete recap. Please try again; your source and saved recap are unchanged.');}
}
