const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const path = require('node:path');
const resolve = Module._resolveFilename;
Module._resolveFilename = function(id, ...args) { return resolve.call(this, id.startsWith('@/') ? path.join(__dirname, '..', id.slice(2)) : id, ...args); };
const original = Module._load;
Module._load = function(id, ...args) {
  if (id === 'next/cache') return {unstable_cache: fn => fn};
  return original.call(this, id, ...args);
};
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions: {esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, filename);
const {POST} = require('../app/api/translate/route.ts');
delete process.env.ANTHROPIC_API_KEY;
process.env.LITELLM_URL = 'https://test.invalid/v1';
process.env.LITELLM_API_KEY = 'test';
process.env.LITELLM_MODEL = 'test';
let seenTitle = false;
global.fetch = async (url, init) => {
  const {texts} = JSON.parse(JSON.parse(init.body).messages[1].content);
  if (texts.includes('성군의 무거운 왕관, 그리고 인간 이도')) seenTitle = true;
  return Response.json({choices: [{message: {content: JSON.stringify({translations: texts.map(text => text === '성군의 무거운 왕관, 그리고 인간 이도' ? 'The Weight of a Great King’s Crown, and Yi Do the Man' : 'Translated: ' + text)})}}]});
};
(async () => {
  const request = lang => new Request('https://histour.test/api/translate', {method: 'POST', body: JSON.stringify({kind:'story', id:'sejong', turn:1, lang})});
  const res = await POST(request('en'));
  assert.equal(res.status, 200);
  const {content} = await res.json();
  assert.ok(seenTitle);
  assert.equal(content.storyTitle, 'The Weight of a Great King’s Crown, and Yi Do the Man');
  assert.ok(content.script.length);
  assert.equal(content.script[0].speaker, 'young_sejong');
  assert.equal(content.historicalFacts, undefined);
  const ko = await (await POST(request('ko'))).json();
  assert.equal(ko.content.storyTitle, '성군의 무거운 왕관, 그리고 인간 이도');
  console.log('PASS: story title translation, Korean title, turn dialogue, immutable speaker IDs');
})().catch(error => {console.error(error); process.exitCode = 1});
