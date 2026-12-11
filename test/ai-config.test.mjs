import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './obsidian-stub.mjs';

const equal = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
const KEY = 'synthetic-config-fixture-key';
const AI = { enabled: false, autoImport: false, baseUrl: 'https://config.example/v1', secretId: 'config-fixture', model: 'manual-model', prompt: '' };
const models = { status: 200, json: { data: [{ id: 'z-model' }, { id: 'Alpha' }, { id: 'z-model' }, { id: 42 }, {}, { id: ' beta ' }] } };
const success = { status: 200, json: { choices: [{ message: { content: '{"ok":true}' } }] } };
const setting = (e, name) => e.tabs[0].containerEl.findAll(x => x.name === name)[0];
const input = (e, name) => setting(e, name).findAll(x => x.tag === 'input')[0];
const button = (e, label) => e.tabs[0].containerEl.findAll(x => x.tag === 'button' && x.text === label)[0];
const text = e => e.tabs[0].containerEl.findAll(x => !!x.text).map(x => x.text).join('\n');
async function until(check) { for (let i = 0; i < 250 && !check(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(check()); }
async function env(t, route = (_, req) => req.method === 'GET' ? models : success, ai = AI, options = {}) {
 const e = harness(route, { secrets: { 'config-fixture': KEY, 'second-fixture': 'synthetic-second-key' }, settings: { ai }, ...options });
 await e.plugin.onload(); e.tabs[0].display(); t.after(() => { e.tabs[0].hide(); e.plugin.onunload(); }); return e;
}
const modelSuggest = e => e.suggests.findLast(s => s.input === input(e, 'Model'));

test('AI config: Base URL → API key → Model order; no network on plugin startup', async t => {
 const e = await env(t); assert.equal(e.requests.length, 0);
 const names = e.tabs[0].containerEl.children.map(x => x.name).filter(Boolean);
 assert.ok(names.indexOf('Base URL') < names.indexOf('API key')); assert.ok(names.indexOf('API key') < names.indexOf('Model'));
 assert.ok(names.indexOf('Model') < names.indexOf('测试连接')); assert.match(setting(e, '测试连接').description, /费用/);
});

test('AI config: automatic models request extracts, deduplicates, sorts and never changes selection', async t => {
 const e = await env(t); await until(() => /已获取 3/.test(text(e)));
 assert.equal(e.requests.length, 1); assert.equal(e.requests[0].url, 'https://config.example/v1/models'); assert.equal(e.requests[0].method, 'GET');
 assert.equal(e.requests[0].headers.Authorization, `Bearer ${KEY}`); assert.equal(e.requests[0].body, undefined);
 equal(modelSuggest(e).getSuggestions(''), ['Alpha', 'beta', 'z-model']); assert.equal(e.plugin.settings.ai.model, AI.model);
 e.tabs[0].display(); await new Promise(r => setTimeout(r, 650)); assert.equal(e.requests.length, 1, 'session list reused');
});

test('AI config: models URLs support roots, v1, trailing slash, complete chat path and local HTTP', async t => {
 const e = await env(t);
 for (const [base, expected] of [
  ['https://config.example', 'https://config.example/models'], ['https://config.example/v1/', 'https://config.example/v1/models'],
  ['https://config.example/v1/chat/completions', 'https://config.example/v1/models'], ['https://config.example/proxy/v1/chat/completions/', 'https://config.example/proxy/v1/models'],
  ['http://localhost:1234/v1', 'http://localhost:1234/v1/models'], ['http://[::1]:1234/v1', 'http://[::1]:1234/v1/models'],
 ]) { await input(e, 'Base URL').onchange(base); await button(e, '获取模型列表').onclick(); assert.equal(e.requests.at(-1).url, expected); }
});

test('AI config: searchable dropdown and manual entry both persist exact model names', async t => {
 const e = await env(t); await button(e, '获取模型列表').onclick(); const s = modelSuggest(e);
 equal(s.getSuggestions('ALP'), ['Alpha']); equal(s.getSuggestions(' z- '), ['z-model']); equal(s.getSuggestions('missing'), []);
 s.selectSuggestion('Alpha'); await until(() => e.plugin.settings.ai.model === 'Alpha'); assert.equal(input(e, 'Model').value, 'Alpha');
 await input(e, 'Model').onchange('  arbitrary/provider-model  '); assert.equal(e.plugin.settings.ai.model, 'arbitrary/provider-model');
 await button(e, '获取模型列表').onclick(); assert.equal(e.plugin.settings.ai.model, 'arbitrary/provider-model');
 assert.ok(!JSON.stringify(e.saved).includes(KEY)); equal(e.plugin.settings.aiCache, {});
});

test('AI config: failed or malformed model lists allow manual fallback and never clear selected model', async t => {
 let result = models; const e = await env(t, () => result); await button(e, '获取模型列表').onclick();
 for (const bad of [{ status: 404, json: {} }, { status: 401, json: { error: KEY } }, { status: 200, json: {} }, { status: 200, json: { data: [] } }, { status: 200, json: { data: [{ id: KEY }] } }]) {
  result = bad; await button(e, '获取模型列表').onclick(); assert.match(text(e), /手动填写/); assert.equal(e.plugin.settings.ai.model, AI.model); assert.ok(!text(e).includes(KEY));
 }
 await input(e, 'Model').onchange('fallback'); assert.equal(e.plugin.settings.ai.model, 'fallback'); equal(modelSuggest(e).getSuggestions(''), ['Alpha', 'beta', 'z-model']);
});

test('AI config: URL and credential changes invalidate list and trigger a debounced refresh', async t => {
 const e = await env(t); await button(e, '获取模型列表').onclick();
 await input(e, 'Base URL').onchange('https://next.example/v1'); equal(modelSuggest(e).getSuggestions(''), []);
 await until(() => /已获取 3/.test(text(e))); assert.equal(e.requests.at(-1).url, 'https://next.example/v1/models');
 input(e, 'API key').onchange('second-fixture'); equal(modelSuggest(e).getSuggestions(''), []);
 await until(() => /已获取 3/.test(text(e))); assert.equal(e.requests.at(-1).headers.Authorization, 'Bearer synthetic-second-key');
 e.app.secretStorage.setSecret('second-fixture', 'synthetic-rotated-key'); input(e, 'API key').onchange('second-fixture');
 equal(modelSuggest(e).getSuggestions(''), []); await button(e, '获取模型列表').onclick(); assert.equal(e.requests.at(-1).headers.Authorization, 'Bearer synthetic-rotated-key');
});

test('AI config: incomplete or unsafe configuration makes no models or connection request', async t => {
 const e = await env(t, undefined, { ...AI, baseUrl: '', secretId: '' });
 await button(e, '获取模型列表').onclick(); await button(e, '测试连接').onclick(); assert.equal(e.requests.length, 0);
 input(e, 'API key').onchange('config-fixture');
 for (const url of ['http://remote.example/v1', 'https://user:password@config.example/v1', 'https://config.example/v1?key=private', 'not a URL']) {
  await input(e, 'Base URL').onchange(url); await button(e, '获取模型列表').onclick(); await button(e, '测试连接').onclick(); assert.equal(e.requests.length, 0);
 }
 assert.equal(e.plugin.settings.ai.model, AI.model);
});

test('AI config: model loading state, duplicate request guard and stale responses across URL edits', async t => {
 const pending = []; const e = await env(t, (_, request) => new Promise(resolve => pending.push({ request, resolve })));
 const old = button(e, '获取模型列表').onclick(); await until(() => pending.length === 1);
 assert.ok(button(e, '正在获取…').disabled); await button(e, '正在获取…').onclick(); assert.equal(pending.length, 1);
 await input(e, 'Base URL').onchange('https://new.example/v1'); const current = button(e, '获取模型列表').onclick(); await until(() => pending.length === 2);
 pending[1].resolve({ status: 200, json: { data: [{ id: 'new-model' }] } }); await current;
 pending[0].resolve(models); await old; equal(modelSuggest(e).getSuggestions(''), ['new-model']); assert.equal(e.plugin.settings.ai.model, AI.model);
});

test('AI config: stale model responses after key rotation cannot populate new credentials', async t => {
 let finish; const e = await env(t, () => new Promise(r => { finish = r; })); const work = button(e, '获取模型列表').onclick(); await until(() => finish);
 e.app.secretStorage.setSecret('config-fixture', 'changed-synthetic-key'); finish(models); await work;
 equal(modelSuggest(e).getSuggestions(''), []); assert.equal(e.plugin.settings.ai.model, AI.model);
});

test('AI config: connection probe sends a small JSON-mode request with selected model only', async t => {
 const e = await env(t); await input(e, 'Base URL').onchange('https://config.example/v1/chat/completions/'); await button(e, '测试连接').onclick();
 const request = e.requests.find(r => r.method === 'POST'); assert.equal(request.url, 'https://config.example/v1/chat/completions');
 const body = JSON.parse(request.body); assert.equal(body.model, AI.model); assert.equal(body.response_format.type, 'json_object'); assert.equal(body.max_tokens, 32);
 assert.ok(request.body.length < 250); assert.ok(!request.body.includes('论文')); assert.match(text(e), /测试通过/);
 equal(e.plugin.settings.aiCache, {}); assert.equal(e.writes.filter(x => x[0] !== 'settings').length, 0);
});

test('AI config: connection distinguishes auth, permission, missing model, JSON-mode errors, limit and server failures', async t => {
 let status; const e = await env(t, (_, req) => req.method === 'GET' ? models : { status, json: { error: `private ${KEY}` } });
 for (const [code, reason] of [[400, /JSON 模式/], [401, /密钥无效/], [403, /无权访问/], [404, /路径或模型不存在/], [429, /限流或额度/], [503, /暂不可用/]]) {
  status = code; const count = e.requests.length; await button(e, '测试连接').onclick(); assert.match(text(e), reason); assert.equal(e.requests.length, count + 1); assert.ok(!text(e).includes(KEY));
 }
});

test('AI config: invalid JSON, text, arrays, missing content and secret echoes fail without leaking', async t => {
 let result; const e = await env(t, () => result);
 for (const content of ['not JSON', '```json\n{}\n```', '[]', 'null', undefined, `{"key":"${KEY}"}`]) {
  result = { status: 200, json: { choices: [{ message: { content } }] } }; await button(e, '测试连接').onclick(); assert.match(text(e), /测试失败/); assert.ok(!text(e).includes(KEY));
 }
 assert.ok(!JSON.stringify(e.saved).includes(KEY));
});

test('AI config: network and timeout errors are sanitized and never automatically retry paid probes', async t => {
 let timeout = false; const e = await env(t, () => timeout ? new Promise(() => {}) : Promise.reject(Error(`Authorization Bearer ${KEY}`)), AI, { fastTimeout: true });
 await button(e, '测试连接').onclick(); assert.match(text(e), /网络异常或请求超时/); assert.equal(e.requests.length, 1); assert.ok(!text(e).includes(KEY));
 timeout = true; await button(e, '测试连接').onclick(); assert.match(text(e), /网络异常或请求超时/); assert.equal(e.requests.filter(r => r.method === 'POST').length, 2);
});

test('AI config: double connection click is coalesced; changed model invalidates old success', async t => {
 const pending = []; const e = await env(t, (_, req) => req.method === 'GET' ? models : new Promise(resolve => pending.push(resolve)));
 const first = button(e, '测试连接').onclick(); await until(() => pending.length === 1); assert.ok(button(e, '正在测试…').disabled);
 await button(e, '正在测试…').onclick(); assert.equal(pending.length, 1);
 await input(e, 'Model').onchange('new-model'); const second = button(e, '测试连接').onclick(); await until(() => pending.length === 2);
 pending[0](success); await first; assert.ok(!/测试通过/.test(text(e))); pending[1](success); await second; assert.match(text(e), /测试通过/);
});

test('AI config: changed credentials reject a pending connection result; empty model never calls provider', async t => {
 let finish; const e = await env(t, () => new Promise(resolve => { finish = resolve; })); const work = button(e, '测试连接').onclick(); await until(() => finish);
 input(e, 'API key').onchange('second-fixture'); finish(success); await work; assert.ok(!/测试通过/.test(text(e)));
 await input(e, 'Model').onchange(''); const count = e.requests.length; await button(e, '测试连接').onclick(); assert.equal(e.requests.length, count); assert.match(text(e), /先完成/);
});

test('AI config: settings hide/unload cancels pending work and removes delayed auto requests', async t => {
 const e = await env(t); e.tabs[0].hide(); await new Promise(r => setTimeout(r, 650)); assert.equal(e.requests.length, 0);
 e.tabs[0].display(); let finish; const old = e.requests.length;
 e.tabs[0].hide(); e.plugin.onunload(); await new Promise(r => setTimeout(r, 650)); assert.equal(e.requests.length, old);
 const f = await env(t, () => new Promise(resolve => { finish = resolve; })); const work = button(f, '获取模型列表').onclick(); await until(() => finish);
 f.tabs[0].hide(); finish(models); await work; assert.ok(!/已获取/.test(text(f)));
});

test('AI config: first complete URL/key pair auto-fetches once after editing settles, even with AI disabled', async t => {
 const e = await env(t, undefined, { ...AI, baseUrl: '', secretId: '' });
 await input(e, 'Base URL').onchange('https://config.example/v1'); await new Promise(r => setTimeout(r, 650)); assert.equal(e.requests.length, 0);
 input(e, 'API key').onchange('config-fixture'); await input(e, 'Base URL').onchange('https://config.example/v2'); await input(e, 'Base URL').onchange('https://config.example/v3');
 await until(() => /已获取 3/.test(text(e))); assert.equal(e.requests.length, 1); assert.equal(e.requests[0].url, 'https://config.example/v3/models');
 assert.equal(e.plugin.settings.ai.enabled, false); assert.equal(e.plugin.settings.ai.model, AI.model);
});

test('AI config: models network failures reset loading, expose safe reasons and preserve manual fallback', async t => {
 const e = await env(t, () => Promise.reject(Error(`PRIVATE ${KEY}`)));
 await button(e, '获取模型列表').onclick(); assert.match(text(e), /网络异常或请求超时/); assert.ok(button(e, '获取模型列表')); assert.ok(!text(e).includes(KEY));
 await input(e, 'Model').onchange('custom-fallback'); assert.equal(e.plugin.settings.ai.model, 'custom-fallback'); equal(modelSuggest(e).getSuggestions(''), []);
});
