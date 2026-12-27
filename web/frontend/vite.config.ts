import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {globSync} from 'tinyglobby';

// Discover optional resources at build time without importing translation
// contents into the main bundle. A new translation is picked up on rebuild.
function missingFeatures() {
  const files = globSync('public/locales/*/*.json',{followSymbolicLinks:false});
  const installed = new Set(files.map(file=>file.slice('public/locales/'.length,-5)));
  const languages = new Set([...installed].map(key=>key.split('/')[0]));
  const features = [...installed].filter(key=>key.startsWith('en/')).map(key=>key.slice(3))
    .filter(name=>!['common','navigation','errors'].includes(name));
  const missing:string[] = [];
  for (const language of languages) {
    if (language==='en' || language==='zh-CN') continue;
    for (const name of features) {
      const key = language+'/'+name;
      if (!installed.has(key)) missing.push(key);
    }
  }
  return missing.sort();
}

export default defineConfig({
  plugins: [react()],
  define: {__MISSING_UI_FEATURES__: JSON.stringify(missingFeatures())},
  build: { rollupOptions: { output: { manualChunks(id) {
    if(!id.includes('node_modules'))return;
    if(/@codemirror\/lang-|@lezer\/(markdown|yaml|json|html|javascript|css)|@codemirror\/language-data/.test(id))return 'editor-languages';
    if(/@codemirror|@uiw|@lezer|\/codemirror\/|style-mod|w3c-keyname|crelt/.test(id))return 'editor-core';
    if(/\/node_modules\/(?:react|react-dom|scheduler)\//.test(id))return 'react';
  } } } },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8765', changeOrigin: false } } },
});
