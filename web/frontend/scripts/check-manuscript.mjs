import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

async function moduleURL(name) {
  const source = await readFile(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText;
  const dependency = {'writing-point':'writing-metrics-events', bookmarks:'writing-point'}[name];
  const code = dependency ? js.replace('./' + dependency, await moduleURL(dependency)) : js;
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
async function load(name) { return import(await moduleURL(name)); }

const {resolveRecovery, isRecoveryRecord} = await load('recovery-copies');
const {countText, splitText, normalized, isManuscript, matchesSave} = await load('manuscript-text');
const path = 'chapters/chapter-2/draft.md';
const text = '# 二\n\n回家。';
const disk = {path, content: text, etag: 'a'.repeat(64), editable:true, line_ending:'LF', bom:false};
const {validHead, browsingPosition, savedWritingPoint, editedHead, mergePositions} = await load('writing-point');
const project='book1', key=project+':'+path, pointKey=project+':edit:'+path;
const revision=disk.etag, bookmark={project,path,head:3,revision};
const versions=new Map([[path,{}]]);
const browsing={anchor:1,head:0,top:6,revision:'b'.repeat(64)};
const old={...browsing,anchor:0,head:0};
const previousPositions={'book1:edit:older':old,'book2:edit:other':old};
const both=mergePositions(previousPositions,{[key]:browsing},{...bookmark,stillCurrent:true});
assert.deepEqual(both[key],{...browsing,revision});
assert.equal(both['book1:edit:older'],undefined);
assert.deepEqual(both['book2:edit:other'],old);
assert.deepEqual(savedWritingPoint(both,project,path,versions),bookmark);
assert.equal(savedWritingPoint(both,'book2',path,versions),undefined);
assert.equal(savedWritingPoint(both,project,path,new Map()),undefined);
assert.equal(savedWritingPoint({...both,[pointKey]:{...old,head:19}},project,path,versions),undefined);
assert.equal(mergePositions(both,{}, {...bookmark,head:undefined,stillCurrent:true})[pointKey],undefined);
assert.equal(mergePositions(both,{[key]:browsing},{...bookmark,stillCurrent:false})[key].revision,browsing.revision);
assert.equal(editedHead({...bookmark,text},project,path,text+'x'),undefined);
assert.equal(editedHead({...bookmark,text},project,path,text),3);
assert.equal(editedHead({...bookmark,text},'book2',path,text),undefined);
assert.equal(browsingPosition(browsing,revision,'正文'),undefined);
assert.equal(browsingPosition({...browsing,revision:''},revision,'正文').head,0);
assert.equal(browsingPosition({...browsing,revision,head:2},revision,'甲🙂'),undefined);
for (const [i,valid] of [[0,true],[1,true],[2,false],[3,true],[4,false],[5,true],[6,false],[-1,false],[1.5,false],[NaN,false]]) {
  assert.equal(validHead('甲🙂𠀀',i),valid);
}
const capacity=Object.fromEntries(Array.from({length:500},(_,i)=>['book:'+i,browsing]));
const refreshed=mergePositions(capacity,{'book:0':browsing,'book:500':browsing});
assert.equal(Object.keys(refreshed).length,500);
assert(!refreshed['book:1'] && refreshed['book:0'] && refreshed['book:500']);
const longTour=mergePositions({[pointKey]:both[pointKey]},capacity);
assert.equal(Object.keys(longTour).length,500);
assert.deepEqual(savedWritingPoint(longTour,project,path,versions),bookmark);
assert.deepEqual(longTour['book:499'],browsing);
console.log('PASS — writing and browsing positions keep separate revisions, scope, UTF-16 boundaries and recency');
const remote = {path, content:text + '\n在路上。', etag:disk.etag, saved_at:'2026-01-01T05:15:00Z', recovery_revision:'b'.repeat(64)};
const local = {path, content:text + '\n下雨了。', etag:disk.etag, saved_at:'2026-01-01T05:15:01Z'};
const resolve = (work, device) => resolveRecovery(path, text, work, JSON.stringify(device));
const copies = (work, device) => resolve(work, device).copies;

// A cached copy equal to disk must never shadow a different version.
assert.equal(copies(remote, {...local,content:text})[0].content, remote.content);
assert.equal(copies({...remote,content:text}, {...local,saved_at:''})[0].content, local.content);
assert.equal(copies(remote, {...local,content:remote.content.replaceAll('\n','\r\n')}).length, 1);
assert.equal(copies(remote, {...local,content:remote.content})[0].source, 'both');
assert.deepEqual(copies(remote,local).map(x=>x.source), ['device','workspace']);
assert.deepEqual(copies(remote,{...local,saved_at:'invalid'}).map(x=>x.source), ['workspace','device']);
assert.deepEqual(copies({...remote,saved_at:''},{...local,saved_at:''}).map(x=>x.source), ['workspace','device']);
assert.equal(copies(null,{...local,content:''})[0].content,'');
assert.equal(copies(null,{...local,content:text.replaceAll('\n','\r\n')}).length,0);
assert.equal(copies(null,{...local,content:text+' '}).length,1);
assert.equal(resolveRecovery(path,text,null,null).localProblem, null);
assert.equal(resolveRecovery(path,text,null,undefined).localProblem, 'unavailable');
assert.equal(resolveRecovery(path,text,null,'{').localProblem, 'invalid');
assert.equal(resolve(remote,{...local,path:'different'}).localProblem, 'invalid');
assert.equal(copies(remote,{...local,content:{}})[0].content,remote.content);
assert.equal(isRecoveryRecord(path,{path,content:''}),true);
assert.equal(isRecoveryRecord(path,{...remote,path:'elsewhere'}),false);
assert.equal(isRecoveryRecord(path,null),false);
assert.equal(isRecoveryRecord(path,{...remote,content:7}),false);

assert.deepEqual(splitText(text),{prefix:'# 二\n\n',body:'回家。'});
assert.deepEqual(splitText('第42章 一\n正文'),{prefix:'第42章 一\n',body:'正文'});
assert.deepEqual(splitText('相见。'),{prefix:'',body:'相见。'});
assert.equal(normalized({...disk,content:'a\r\nb',line_ending:'CRLF'}),'a\nb');
assert.equal(normalized({...disk,content:'a\r\nb\n',line_ending:'MIXED'}),'a\r\nb\n');
assert.deepEqual(countText('甲𠀀　乙🙂Z！\n\t'),{han:2,characters:6});
assert.deepEqual(countText(''),{han:0,characters:0});
assert.deepEqual(countText(' 山 风 \r\n'.repeat(40000)),{han:80000,characters:80000});
assert(isManuscript(path,disk));
for (const altered of [{etag:'bad'}, {path:'different'}, {content:0}, {editable:0}, {bom:null}, {line_ending:'???'}]) {
  assert(!isManuscript(path,{...disk,...altered}));
  assert(!matchesSave(disk,text,{...disk,...altered}));
}
assert(matchesSave(disk,text,disk));
assert(!matchesSave(disk,text,{...disk,bom:true}));
assert(!matchesSave(disk,'different',disk));
assert(!matchesSave(disk,text,null));
console.log('PASS — recovery source ordering, duplicate filtering, malformed caches, manuscript receipts, text boundaries and counts');

const {paragraphsOf, paragraphAt, findParagraphs, paragraphExcerpt} = await load('paragraph-navigation');
const body = ' \t\n第一段。🛶\n\n　　第二行 a+b.[]\n\n第三行 A+B.[]\n末尾。';
const rows = paragraphsOf(body);
assert.equal(rows.length,4);
assert.deepEqual(paragraphsOf('   \n\n \t　\n'),[]);
assert.equal(rows[1].from,body.indexOf('　　'));
assert.equal(paragraphAt(rows,0),0);
assert.equal(paragraphAt(rows,body.indexOf('二')),1);
assert.equal(paragraphAt(rows,body.indexOf('🛶')+2),0);
assert.equal(paragraphAt(rows,body.length+500),3);
assert.equal(paragraphAt([],0),-1);
assert.equal(findParagraphs(rows,'  '),rows);
for (const q of ['2',' #2 ','第２段','02']) {
  const [row] = findParagraphs(rows,q);
  assert.equal(row.number,2);
  assert.equal(row.from,body.indexOf('　　'));
}
assert.deepEqual(findParagraphs(rows,'7777'),[]);
assert.deepEqual(findParagraphs(rows,'0'),[]);
assert.equal(findParagraphs(rows,'a+b.[]').length,2);
assert.equal(findParagraphs(rows,'🛶')[0].hit,body.indexOf('🛶')-rows[0].from);
const [long] = findParagraphs(paragraphsOf('🛶'.repeat(300)+'左岸'+'🛶'.repeat(300)),'左岸');
const excerpt=paragraphExcerpt(long);
assert.equal(excerpt.match,'左岸');
assert(excerpt.before.startsWith('…') && excerpt.after.endsWith('…'));
assert((excerpt.before+excerpt.after).length<145);
assert((excerpt.before+excerpt.after).isWellFormed());
const huge = paragraphsOf(('中文。\n \n').repeat(50000));
assert.equal(huge.length,50000);
assert.equal(findParagraphs(huge,'50000')[0].number,50000);
console.log('PASS — paragraph numbers and literal search, selection boundaries, Unicode excerpts and 50,000 paragraph lookup');

const {reviewChanges, composeChoices} = await load('revision-hunks');
const lines = (a,b,c,d) => ({originalStartLineNumber:a, originalEndLineNumber:b, modifiedStartLineNumber:c, modifiedEndLineNumber:d});
const mine = '开头\n我改的\n\n中间\n\n旧版\n结尾\n';
const theirs = '开头\n原文\n\n中间\n\n外部改的\n结尾\n';
const blocks = [lines(2,2,2,2),lines(6,6,6,6)];
const plan = reviewChanges(mine,theirs,blocks);
assert(plan && plan.sections.length===2);
assert.equal(composeChoices(plan,['editor','disk']),'开头\n我改的\n\n中间\n\n外部改的\n结尾\n');
assert.equal(composeChoices(plan,['editor','editor']),mine);
assert.equal(composeChoices(plan,['disk','disk']),theirs);
assert.equal(composeChoices(plan,['disk']),null);
assert.equal(composeChoices(plan,['disk',null]),null);
assert.equal(composeChoices(plan,['disk','unknown']),null);
assert.equal(reviewChanges(mine,theirs,blocks.slice(0,1)),null);
assert.equal(reviewChanges(mine,theirs,blocks.toReversed()),null);
assert.equal(reviewChanges(mine,theirs,[...blocks,lines(100,100,100,100)]),null);
assert.equal(reviewChanges(mine,theirs,[lines(2,1,0,0)]),null);
assert.equal(reviewChanges(mine,theirs,[]),null);
assert.equal(reviewChanges(mine,theirs,[blocks[0],...blocks]),null);
assert.equal(reviewChanges(mine,theirs.replace('中间','中 间'),blocks),null);
for (const [before,after,ranges] of [
  ['A\nB', '🌿\nA\nB\n', [lines(0,0,1,1),lines(2,0,4,4)]],
  ['A\nB\n', 'A\n插入\nB', [lines(1,0,2,2),lines(3,3,3,0)]],
  ['第一行\n下一行','下一行',[lines(1,1,0,0)]],
  ['','新稿',[lines(1,1,1,1)]],
  ['全文','',[lines(1,1,1,1)]],
  ['中\r\n文\r\n','中\n新文\n',[lines(2,2,2,2)]],
  ['A\n \nB','A\nB',[lines(2,2,1,0)]],
  ['A\nB','A\n🥲\n\nB',[lines(1,0,2,3)]],
  ['A\nB','A\nB\n尾',[lines(2,0,3,3)]],
]) {
  const p = reviewChanges(before,after,ranges);
  assert(p);
  assert.equal(composeChoices(p,ranges.map(()=>'editor')),before.replace(/\r\n/g,'\n'));
  assert.equal(composeChoices(p,ranges.map(()=>'disk')),after);
}
console.log('PASS — reviewed changes reconstruct both versions, including empty, inserted, deleted, whitespace and final lines');

{
  const {excerpt, bookmarkPreview, resolveBookmark, knownChapter} = await load('bookmarks');
  const {indexChapters} = await load('chapter-index');
  const source = normalized({content:'# 灯塔\r\n\r\n临海的🚢在返航。', line_ending:'CRLF'});
  const at = source.indexOf('在');
  const mark = {path, revision, start:at, end:at, exact:'', prefix:'临海的🚢', suffix:'在返航。'};
  const selection = {...mark, exact:'在返航', end:at+3, suffix:'。'};
  assert.deepEqual(resolveBookmark(source, revision, mark), {from:at, to:at});
  assert.deepEqual(resolveBookmark('🌅' + source, 'next', mark), {from:at+2, to:at+2});
  assert.deepEqual(resolveBookmark('🌅' + source, 'next', selection), {from:at+2, to:at+5});
  for (const item of [mark, selection]) {
    assert.equal(resolveBookmark(source + source, 'next', item), null, 'unchanged offset alone is unsafe');
    assert.equal(resolveBookmark(source.replace('返航', '停泊'), 'next', item), null);
    assert.equal(resolveBookmark(source, revision, {...item, end:at+1}), null);
    assert.equal(resolveBookmark(source, revision, {...item, start:-1}), null);
  }
  const empty = {...mark, prefix:'', suffix:'', start:0, end:0};
  assert.deepEqual(resolveBookmark(source, revision, empty), {from:0, to:0});
  assert.equal(resolveBookmark(source, 'next', empty), null);
  assert.equal(resolveBookmark(source, revision, {...empty, start:at-1, end:at-1}), null);
  assert.equal(excerpt('水'.repeat(199) + '🌅灯'), '水'.repeat(199) + '🌅');
  assert.equal(bookmarkPreview({...mark, prefix:'上一段\n\n'}), '在返航。');
  assert.equal(bookmarkPreview(selection), '在返航');
  const a = {path, number:2, display_number:1, chapter_id:'volume-a', title:'离港'};
  const b = {path:'chapter-80', number:80, display_number:1, chapter_id:'volume-b', title:'离港'};
  const index = indexChapters([a, b]);
  assert.equal(knownChapter(index, {path, chapter_id:'volume-a'}), a);
  assert.equal(knownChapter(index, {path, chapter_id:'volume-b'}), undefined);
  assert.equal(knownChapter(index, {path:'chapter-80'}), b);
  assert.equal(knownChapter(index, {path:'chapter-81'}), undefined);
  console.log('PASS — caret, selection, UTF-16, modified text, ambiguous context and stable chapter identity');
}
