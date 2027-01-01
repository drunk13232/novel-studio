import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/proofread.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {proofread,proofExcerpt,perCategory} = await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const check=(body,expected)=>{
  const {items} = proofread(body);
  assert.deepEqual(items.map(item=>[item.kind,body.slice(item.from,item.to),item.paragraph,item.missing??item.first?.paragraph]),expected);
  for (const item of items) {
    assert(item.from>=0 && item.from<item.to && item.to<=body.length);
    const sample=proofExcerpt(body,item);
    assert(sample.hit.length>0 && sample.hit.length<60);
    assert(!/[\uD800-\uDFFF]/u.test([sample.before,sample.hit,sample.after].join(' ')));
    if (item.first) assert.equal(body.slice(item.first.from,item.first.to),body.slice(item.from,item.to));
  }
  return items;
};
const phrase='潮水一直漫到旧灯塔的门槛下。🛶';
check('',[]);
check('　\n\r\n\t\n “听听……快快！？”\n嗯。\n嗯。\n？！……\n。。。。\n‘It’s James’ dog.’\n《雪夜（下）》',[]);
check('“今天他没来。\n\n　“明天还会来的。”\n「今晚『平安』。」',[]);
check('……🌊🌊\n\n  “西风，，船走了。　\r\n尾声。。\t\n灯】',[
  ['pair','“',2,'”'],['punctuation','，，',2,undefined],['spacing','　',2,undefined],
  ['punctuation','。。',3,undefined],['spacing','\t',3,undefined],['pair','】',4,'【'],
]);
check('外（内【句）后。', [['pair','【',1,'】']]);
check('《书名》\n“她说，‘没有。’”\n[标题](file.md)\n【页码】\n’', [['pair','’',5,'‘']]);
check('春天。。。。夏天。。。慢吞吞......\n来了？？！！\n“你说，‘是的。’”',[]);
check('早，，，晚；；；、、“话”',[
  ['punctuation','，，，',1,undefined],['punctuation','；；；',1,undefined],['punctuation','、、',1,undefined]
]);
const duplicate=check('　'+phrase+'\r\n\n🌊转行\n'+phrase+'\n\t'+phrase+'\n'+phrase+'!',[
  ['duplicate',phrase,3,1],['duplicate',phrase,4,1],
]);
assert.equal(duplicate[0].first.from,1);
check('远🌸'.repeat(30)+'，，'+'鲜花🧭'.repeat(30),[['punctuation','，，',1,undefined]]);
check('心'.repeat(55)+'🌸'+'声'.repeat(30)+'\n'+'心'.repeat(55)+'🌸'+'声'.repeat(30),
  [['duplicate','心'.repeat(55)+'🌸'+'声'.repeat(30),2,1]]);
const tail='尾句结在这里。'+' '.repeat(300000);
assert.equal(proofExcerpt(tail,proofread(tail).items[0]).hit.length,57);
const large=proofread('hi \n'.repeat(perCategory*4)+phrase+'\n'+phrase+'\n《灯');
assert.equal(large.counts.spacing,perCategory*4);
assert.equal(large.items.length,perCategory+2);
assert.equal(large.counts.duplicate,1);assert.equal(large.counts.pair,1);
assert.equal(proofread('（'.repeat(600)+'，，').pairsIncomplete,true);
assert.equal(proofread('（'.repeat(600)+'，，').counts.punctuation,1);
const text='船'+ ' '.repeat(250000)+'到了。'+Array.from({length:30000},(_,i)=>'\n海上的灯熄了，又亮起了。第'+i+'次。').join('')+'\n🛶雨，，';
const start=performance.now();
const result=proofread(text);
const ms=performance.now()-start;
assert.equal(result.items.length,1);
assert.equal(result.items[0].from,text.length-2);
assert.equal(result.items[0].paragraph,30002);
console.log(JSON.stringify({result:'PASS',source:'proofread.ts',bodyUnits:text.length,paragraphs:30002,ms:Math.round(ms),limit:perCategory}));
