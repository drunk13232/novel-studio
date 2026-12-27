import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

async function load(name) {
  const source = await readFile(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}

const {chapterKey, chapterNumber, groupChapters, indexChapters} = await load('chapter-index');
const {indexCommands} = await load('command-groups');
const {chapterMatches} = await load('navigation-query');

const chapter = (number, volume_id, path, extra = {}) => ({
  number, volume_id, path, title: '标题 ' + number, status: '草稿', final_path: null,
  han: 0, characters: 0, versions: [], ...extra,
});
const first = chapter(1, 'a', 'a.md', {chapter_id:'first',display_number:1,versions:[{path:'a-2.md',label:'第二版'}]});
const planned = chapter(2, 'a', null, {card_id:'card-2'});
const second = chapter(3, 'b', 'b.md', {chapter_id:'second',display_number:1});
const loose = chapter(4, '', 'loose.md');
const chapters = [first, planned, second, loose];
const index = indexChapters(chapters);
assert.equal(index.byPath.get('a-2.md'), first);
assert.equal(index.byPath.get('b.md'), second);
assert.equal(index.byPath.has(null), false);
assert.deepEqual(index.written, [first, second, loose]);
assert.deepEqual(index.byVolume.get('a'), [first, planned]);
assert.deepEqual(index.byVolume.get('b'), [second]);
assert.deepEqual(index.byVolume.get(''), [loose]);
assert.deepEqual(index.chapters, chapters);
assert.equal(index.byKey.get('card-2'), planned);
assert.equal(index.byKey.get('second'), second);
assert.equal(chapterNumber(first), chapterNumber(second));
assert.notEqual(chapterKey(first), chapterKey(second));
assert.equal(chapterKey(loose), '4');
assert.equal(chapterKey(chapter(5, '', 'story.md', {kind:'story'})), 'story');
assert.equal(indexChapters().written.length, 0);
const duplicate = {...first, path: 'b.md', chapter_id: 'second'};
const overlap = indexChapters([first, second, duplicate]);
assert.equal(overlap.byKey.get('second'), second);
assert.equal(overlap.byPath.get('b.md'), second);
assert.equal(overlap.byPath.get('a-2.md'), first);
const refreshed = {...second,title:'更新后的章名'};
assert.equal(indexChapters([refreshed]).byKey.get('second'), refreshed);
assert.equal(index.byKey.get('second'), second);
const many = Array.from({length: 500}, (_,i)=>chapter(i+1, '卷'+Math.floor(i/10), 'chapter-'+(i+1)));
const grouped = groupChapters(many);
assert.equal(grouped.size, 50);
assert.deepEqual([...grouped.values()].flat(), many);
const commands = [
  {id:'a',group:'常用操作',label:'打开'},
  {id:'b',group:'正文',label:'第一章'},
  {id:'a',group:'人物',label:'重复'},
  {id:'c',group:'正文',label:'第二章'},
  {id:'d',group:'人物',label:'甲'},
];
const {groups, byId} = indexCommands(commands, ['d','missing','b','d']);
assert.equal(byId.get('a'), commands[0]);
assert.equal(byId.get('b'), commands[1]);
assert.deepEqual([...groups.keys()], ['最近使用','常用操作','正文','人物']);
assert.deepEqual(groups.get('最近使用'), [commands[4],commands[1]]);
assert.deepEqual(groups.get('常用操作'), [commands[0]]);
assert.deepEqual(groups.get('正文'), [commands[3]]);
assert.deepEqual(groups.get('人物'), []);
assert.deepEqual([...indexCommands([],[]).groups], [['最近使用',[]]]);
console.log('Chapter indexing, path aliases, volume order, command grouping and recent items PASS');
assert(chapterMatches(second, '第1章'));
assert(chapterMatches(second, '001'));
assert(chapterMatches(second, 'chapter 1'));
assert(chapterMatches(second, '第3章'));
assert(!chapterMatches(second, '第5章'));
console.log('Volume-local and legacy chapter searches PASS');
