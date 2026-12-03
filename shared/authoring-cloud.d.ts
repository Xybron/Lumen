export type AuthoringOperation = 'notes-cleanup'|'lyrics-cleanup'|'recap';
export type CloudAuthoring = (operation:AuthoringOperation,input:unknown,signal?:AbortSignal)=>Promise<{result:unknown;model:string}>;
export const AUTHORING_MODEL:string;
export const RECAP_PROMPT:string;
export const LYRICS_PROMPT:string;
export const recapOutputSchema:Record<string,unknown>;
export function notesPrompt(action:string):string;
export function authoringRequest(operation:AuthoringOperation,input:unknown):Record<string,unknown>;
