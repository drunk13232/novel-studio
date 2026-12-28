import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=await readFile(new URL('../src/navigation-query.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {chapterMatches,bookMatches,chapterLookup,findChapters}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
assert(chapterMatches({number:8,title:'迷雾港'},'008'));
assert(chapterMatches({number:8,title:'迷雾港'},'第8章'));
assert(chapterMatches({number:8,title:'迷雾港'},' 迷雾 '));
assert(chapterMatches({number:8,title:'The Return'},'return'));
assert(chapterMatches({number:8},''));
assert(!chapterMatches({number:8,title:'迷雾港'},'第9章'));
assert(!chapterMatches({number:8,title:'迷雾港'},'[.*]'));
const book={title:'The Tide Post Office',genre:'Coastal Fantasy',writing:{form:'novella'}};
assert(bookMatches(book,'  tide FANTASY  ','novella'));
assert(!bookMatches(book,'tide','short'));
assert(!bookMatches(book,'missing'));
assert(bookMatches({title:'无题'},''));
assert(bookMatches({title:'无题'},'无题','novel'));
// Display numbers can repeat. The file number is an alias, never a substitute for a volume-local address.
assert(chapterMatches({number:103,display_number:3,title:'潮汐塔'},'第３章'));
assert(chapterMatches({number:103,display_number:3,title:'潮汐塔'},'第一百零三章'));
assert(!chapterMatches({number:12,title:'白夜'},'chapter 1'));
const volumes=[{id:'a',number:2,title:'风暴前夜'},{id:'b',number:3,title:'北海之约'}];
const chapters=[
  {number:3,display_number:12,volume_id:'a',title:'风向与灯塔',path:'a12'},
  {number:53,display_number:3,volume_id:'a',title:'回港',path:'a3'},
  {number:103,display_number:3,volume_id:'b',title:'潮汐塔',path:'b3'},
  {number:111,display_number:11,volume_id:'b',title:'Light House',path:'b11'},
  {number:112,display_number:12,volume_id:'b',title:'回港',path:null},
  {number:113,display_number:13,volume_id:'b',title:'风向 • 灯塔',path:'b13'},
  {number:123,volume_id:'',title:'[.*]  第三章之外',path:'extra'},
  {number:999,volume_id:'missing',title:'未分卷的书信',path:'lost'},
];
const frozen=JSON.stringify([chapters,volumes]);
const lookup=chapterLookup(chapters,volumes);
function match(query,expected,options){
  const found=findChapters(lookup,query,options);
  assert.deepEqual(found.map(row=>row.chapter.number),expected,query);
  for (const item of found) assert(chapters.includes(item.chapter),'must use original chapter identities');
}
for(const term of ['第三卷第三章','第 ３ 卷 第 ００３ 章','卷三 第3章','3:3','３／３','Vol 3 Chapter 3','3卷 潮汐','北海 003','潮汐 塔']) match(term,[103]);
for(const term of ['第二卷第十二章','两卷 十二章','2:12','风暴 灯塔'])match(term,[3]);
match('第三卷第103章',[]);
match('第3巻第3章',[103]);
for (const digits of ['٣/٣','۳/۳','३/३','৩/৩','๓/๓']) match(digits,[103]);
match('3:103',[]);
match('003',[53,103,3]);
match('#3',[3]);
match('103',[103]);
match('第三卷',[103,111,112,113]);
match('北海 灯塔',[113]);
match('第11章 house',[111]);
match('ＨＯＵＳＥ light',[111]);
match('[.*]',[123]);
match('第三章之外',[123]);
match('风向 灯塔',[3,113]);
match('回港',[53,112]);
match('回港',[112],{volume:'b'});
match('',[103,111,113],{volume:'b',kind:'written'});
match('',[112],{kind:'planned'});
match('书信',[999]);
match('不存在',[]);
match('   ',chapters.map(chapter=>chapter.number));
match('第'+'九'.repeat(4096)+'章',[]);
assert.equal(JSON.stringify([chapters,volumes]),frozen);
assert.equal(findChapters(chapterLookup([],[]),'').length,0);
const misleading=chapterLookup([
  {number:8,display_number:8,volume_id:'a',title:'3/3'},
  {number:9,display_number:9,volume_id:'b',title:'第3章'},
  {number:88,display_number:3,volume_id:'b',title:'选中的一章'},
],volumes);
assert.deepEqual(findChapters(misleading,'3/3').map(x=>x.chapter.number),[88]);
assert.equal(findChapters(misleading,'第3章')[0].chapter.number,88);
assert.equal(findChapters(misleading,'第9章',{volume:'a'}).length,0);
console.log('Chapter addresses, volume and title filtering, stable identities and book search PASS.');
