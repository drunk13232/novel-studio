/** Headless checks read the complete CodeMirror document, never its virtualized viewport.
 * A test-only same-origin module uses EditorView.findFromDOM. No production bridge,
 * editor mutation, new dependency or runtime-network download is introduced.
 */
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

export async function editorStateReader(page, root) {
 const {default: esbuild}=await import(pathToFileURL(path.join(root,'web/frontend/node_modules/esbuild/lib/main.js')).href);
 const result=await esbuild.build({stdin:{contents:"export {EditorView} from '@codemirror/view';",resolveDir:path.join(root,'web/frontend')},bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
 const script=result.outputFiles[0].text;
 await page.route('**/__novel-test__/editor-view.mjs',route=>route.fulfill({status:200,contentType:'text/javascript',body:script}));
 return ()=>page.evaluate(async()=>{
  const {EditorView}=await import('/__novel-test__/editor-view.mjs');
  const dom=document.querySelector('.manuscript-editor .cm-editor');
  if(!dom)throw new Error('Manuscript editor is not mounted');
  const view=EditorView.findFromDOM(dom);
  if(!view)throw new Error('CodeMirror view is unavailable; never fall back to visible text');
  return view.state.doc.toString();
 });
}

/** The normal browsing cursor may belong to an older revision. Check the
 * whole current document, then scroll and check the rendered final line. */
export async function checkReloadedDraft(page, root, expected, marker) {
 const read = await editorStateReader(page, root);
 const state = await read();
 const expectedBody = expected.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/^#{1,6} [^\n]+\n+/,'');
 assert.equal(state,expectedBody);
 const content = page.locator('.manuscript-editor .cm-content');
 const visibleBeforeScroll = (await content.innerText()).includes(marker);
 await page.locator('.manuscript-editor .cm-scroller').evaluate(el=>{el.scrollTop=el.scrollHeight;});
 await page.waitForFunction(ending=>document.querySelector('.manuscript-editor .cm-content')?.innerText.includes(ending),marker);
 assert((await content.innerText()).includes(marker));
 return {utf16:state.length,fullBodyMatches:true,visibleBeforeScroll,visibleAfterScroll:true};
}
