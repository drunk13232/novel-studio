/** Monaco uses inclusive line ranges and end=0 for empty insertion/deletion ranges.
 * Splice logical lines, including the final empty line, so EOF changes retain newlines. */
export const revisionText=(value:string)=>value.replace(/\r\n?/g,'\n');
export type RevisionHunk={originalStartLineNumber:number;originalEndLineNumber:number;modifiedStartLineNumber:number;modifiedEndLineNumber:number};
export function mergeSelectedHunks(original:string,modified:string,changes:RevisionHunk[],chosen:number[]):string{
 const lines=revisionText(original).split('\n'),replacement=revisionText(modified).split('\n'),selected=new Set(chosen);
 for(let i=changes.length-1;i>=0;i--){
  if(!selected.has(i))continue;
  const c=changes[i];
  const span=lineSpan(c.originalStartLineNumber,c.originalEndLineNumber,0,lines.length);
  if(!span)throw new Error('Invalid revision range');
  const insert=c.modifiedEndLineNumber===0?[]:replacement.slice(c.modifiedStartLineNumber-1,c.modifiedEndLineNumber);
  lines.splice(span.start,span.end-span.start,...insert);
 }
 return lines.join('\n');
}

/** Preserve explicit choices using immutable original-line coverage.
 * New/expanded or ambiguous merged changes require another author choice. */
export function retainHunkChoices(previous:RevisionHunk[],chosen:number[],next:RevisionHunk[]):number[]{
 const span=(h:RevisionHunk):[number,number]|null=>{
  const range=lineSpan(h.originalStartLineNumber,h.originalEndLineNumber);
  return range ? [range.start,range.end] : null;
 };
 const old=previous.map(span),current=next.map(span),selected=new Set(chosen);
 if(old.some(x=>!x)||current.some(x=>!x))return [];
 const related=([a,b]:[number,number],[c,d]:[number,number])=>a===b?c<=a&&a<=d:c===d?a<=c&&c<=b:Math.max(a,c)<Math.min(b,d);
 return current.flatMap((v,index)=>{
  const [a,b]=v!,touching=old.flatMap((range,i)=>related(v!,range!)?[i]:[]);
  if(!touching.length||touching.some(i=>!selected.has(i)))return [];
  if(a===b)return touching.some(i=>{const [c,d]=old[i]!;return c===d?c===a:c<a&&a<d;})?[index]:[];
  let covered=a;
  for(const range of touching.map(i=>old[i]!).sort((x,y)=>x[0]-y[0])){
   if(range[0]>covered)break;covered=Math.max(covered,range[1]);
  }
  return covered>=b?[index]:[];
 });
}

export type DraftChoice = 'editor' | 'disk';
export type ChangeSection = {
  before: string[];
  editor: string[];
  disk: string[];
  editorAt: number;
  diskAt: number;
};
export type ReviewPlan = {sections: ChangeSection[]; tail:string[]};

function lineSpan(first:number, last:number, cursor=0, size=Number.MAX_SAFE_INTEGER) {
  // Monaco uses one-based inclusive lines. End zero means an empty range
  // after "first" lines, including position zero at the very start.
  const start = last === 0 ? first : first-1;
  const end = last === 0 ? start : last;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)
    || start<cursor || end>size || (last!==0 && end<=start)) return null;
  return {start,end};
}

function sameLines(a:string[], b:string[]) {
  return a.length===b.length && a.every((line,i) => line===b[i]);
}

/** Treat diff output as a hint. Only expose choices when every unmarked line
 * matches exactly, including empty lines and trailing spaces. */
export function reviewChanges(local:string, disk:string, changes:readonly RevisionHunk[]): ReviewPlan | null {
  if (!changes.length || local===disk) return null;
  const a = local.replace(/\r\n/g,'\n').split('\n');
  const b = disk.replace(/\r\n/g,'\n').split('\n');
  const sections: ChangeSection[] = [];
  let at = 0, bt = 0;
  for (const change of changes) {
    const left = lineSpan(change.originalStartLineNumber,change.originalEndLineNumber,at,a.length);
    const right = lineSpan(change.modifiedStartLineNumber,change.modifiedEndLineNumber,bt,b.length);
    if (!left || !right) return null;
    const before = a.slice(at,left.start);
    if (!sameLines(before,b.slice(bt,right.start))) return null;
    const editor = a.slice(left.start,left.end), saved = b.slice(right.start,right.end);
    if (sameLines(editor,saved)) return null;
    sections.push({before,editor,disk:saved,editorAt:left.start+1,diskAt:right.start+1});
    at = left.end;
    bt = right.end;
  }
  const tail = a.slice(at);
  return sameLines(tail,b.slice(bt)) ? {sections,tail} : null;
}

/** No suggested defaults. Missing or invalid decisions cannot produce a result. */
export function composeChoices(plan: ReviewPlan, choices: readonly (DraftChoice | null)[]) {
  if (choices.length !== plan.sections.length) return null;
  const result: string[] = [];
  for (const [i, section] of plan.sections.entries()) {
    const choice = choices[i];
    if (choice !== 'editor' && choice !== 'disk') return null;
    for (const line of section.before) result.push(line);
    for (const line of section[choice]) result.push(line);
  }
  for (const line of plan.tail) result.push(line);
  return result.join('\n');
}
