'use strict';
/* Testes v4.0.1 (item 10) — registro de ferramentas: fork atual do
   UnrealReZen (Nuked88) + pré-requisitos .NET declarados.
   Só Node, sem Electron, sem rede: lê o registro do toolmanager.js,
   o status exposto e o texto do main.js (ALLOWED_LINKS / tools:status).
   Nenhum binário GPL é baixado ou embutido aqui — só registro e links.
   Uso: node testes/testar-v401-ferramentas.js (sai com 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tm = require('../src/toolmanager');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'v401-ferramentas-'));
let total = 0;
let passed = 0;

async function check(name, fn) {
  total++;
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

const NOTA_SO_SE_PEDIR = 'só se pedir ao abrir — não instalar por precaução';
const URL_DOTNET_10 = 'https://dotnet.microsoft.com/pt-br/download/dotnet/10.0';
const URL_DOTNET_INSTALAR = 'https://learn.microsoft.com/pt-br/dotnet/core/install/windows';

function prereq(tool, name) {
  const list = (tool && tool.prerequisites) || [];
  return list.find(function (p) { return p.name === name; }) || null;
}

async function main() {
  const appDir = path.join(TMP, 'app');
  fs.mkdirSync(appDir, { recursive: true });
  const rezen = tm.getTool('unrealrezen');
  const fmodel = tm.getTool('fmodel');
  const ueextractor = tm.getTool('ueextractor');

  console.log('[1] UnrealReZen aponta para o fork atual Nuked88');
  await check('repo, releasesUrl e homepage são do fork Nuked88/UnrealReZen', function () {
    assert.ok(rezen, 'falta unrealrezen no registro');
    assert.strictEqual(rezen.repo, 'Nuked88/UnrealReZen');
    assert.strictEqual(rezen.releasesUrl, 'https://github.com/Nuked88/UnrealReZen/releases');
    assert.strictEqual(rezen.homepage, 'https://github.com/Nuked88/UnrealReZen/releases');
  });
  await check('nenhum link de download aponta para o repo antigo rm-NoobInCoding', function () {
    [rezen.repo, rezen.releasesUrl, rezen.homepage, rezen.licenseUrl].forEach(function (u) {
      assert.ok(String(u).indexOf('rm-NoobInCoding') < 0, 'link antigo ainda no registro: ' + u);
    });
    assert.ok(rezen.notes.indexOf('github.com/rm-NoobInCoding') < 0, 'notes com link do repo antigo');
    assert.ok(rezen.notes.indexOf('https://github.com/Nuked88/UnrealReZen/releases') >= 0, 'notes sem o link do fork');
  });
  await check('instrução nomeia o ZIP da release latest (UnrealReZen-win-x64-*.zip)', function () {
    assert.ok(rezen.notes.indexOf('UnrealReZen-win-x64-*.zip') >= 0, 'notes sem o nome do ZIP');
    assert.ok(rezen.notes.indexOf('release latest') >= 0, 'notes sem "release latest"');
    assert.ok(rezen.assetPattern instanceof RegExp, 'assetPattern deveria documentar o ZIP');
    assert.ok(rezen.assetPattern.test('UnrealReZen-win-x64-v9.9.9.zip'), 'assetPattern não casa o ZIP esperado');
    assert.ok(!rezen.assetPattern.test('UnrealReZen-linux-x64.zip'), 'assetPattern casa ZIP que não é win-x64');
  });
  await check('versão honesta: fork atual, versão não verificada (nada inventado)', function () {
    assert.strictEqual(rezen.verified, false);
    assert.strictEqual(rezen.lastKnownVersion, null);
    assert.strictEqual(rezen.lastKnownPublishedAt, null);
    assert.ok(rezen.notes.indexOf('fork atual') >= 0, 'notes sem "fork atual"');
    assert.ok(rezen.notes.indexOf('versão não verificada') >= 0, 'notes sem "versão não verificada"');
  });

  console.log('[2] Pré-requisitos .NET declarados (registro + notes visível)');
  await check('UnrealReZen declara .NET 8 Runtime x64 com URL oficial Microsoft', function () {
    const p = prereq(rezen, '.NET 8 Runtime x64');
    assert.ok(p, 'pré-requisito .NET 8 ausente');
    assert.strictEqual(p.url, URL_DOTNET_INSTALAR);
    assert.strictEqual(p.note, NOTA_SO_SE_PEDIR);
    assert.ok(rezen.notes.indexOf('.NET 8 Runtime x64') >= 0, 'notes visível sem o pré-requisito');
    assert.ok(rezen.notes.indexOf('só se pedir ao abrir') >= 0, 'notes visível sem "só se pedir"');
  });
  await check('FModel declara .NET 10 Windows Desktop Runtime x64 (provável)', function () {
    const p = prereq(fmodel, '.NET 10 Windows Desktop Runtime x64');
    assert.ok(p, 'pré-requisito .NET 10 Desktop ausente no FModel');
    assert.strictEqual(p.url, URL_DOTNET_10);
    assert.strictEqual(p.note, NOTA_SO_SE_PEDIR);
    assert.ok(fmodel.notes.indexOf('.NET 10 Windows Desktop Runtime x64') >= 0, 'notes visível sem o pré-requisito');
    assert.ok(fmodel.notes.indexOf('provável') >= 0, 'notes sem declarar que é provável');
    assert.ok(fmodel.notes.indexOf('só se pedir ao abrir') >= 0, 'notes visível sem "só se pedir"');
  });
  await check('UEExtractor declara .NET 10 Runtime x64 no mesmo formato', function () {
    const p = prereq(ueextractor, '.NET 10 Runtime x64');
    assert.ok(p, 'pré-requisito .NET 10 ausente no UEExtractor');
    assert.strictEqual(p.url, URL_DOTNET_10);
    assert.strictEqual(p.note, NOTA_SO_SE_PEDIR);
    assert.ok(ueextractor.notes.indexOf('.NET 10 Runtime x64') >= 0, 'notes visível sem o pré-requisito');
    assert.ok(ueextractor.notes.indexOf('só se pedir ao abrir') >= 0, 'notes visível sem "só se pedir"');
  });
  await check('toda URL de pré-requisito é oficial Microsoft (https, domínio certo)', function () {
    tm.TOOLS.forEach(function (t) {
      (t.prerequisites || []).forEach(function (p) {
        assert.ok(p.name && p.url && p.note, t.id + ': pré-requisito incompleto');
        assert.ok(/^https:\/\/(dotnet\.microsoft\.com|learn\.microsoft\.com)\//.test(p.url),
          t.id + ': URL de pré-requisito fora da Microsoft: ' + p.url);
        assert.strictEqual(p.note, NOTA_SO_SE_PEDIR, t.id + ': nota diferente do combinado');
      });
    });
  });

  console.log('[3] Status expõe prerequisites (toolStatus/listToolsStatus)');
  await check('toolStatus devolve os pré-requisitos de cada ferramenta', function () {
    assert.deepStrictEqual(tm.toolStatus(appDir, 'unrealrezen').prerequisites, rezen.prerequisites);
    assert.deepStrictEqual(tm.toolStatus(appDir, 'fmodel').prerequisites, fmodel.prerequisites);
    assert.deepStrictEqual(tm.toolStatus(appDir, 'ueextractor').prerequisites, ueextractor.prerequisites);
  });
  await check('ferramenta sem pré-requisito e id desconhecido devolvem []', function () {
    assert.deepStrictEqual(tm.toolStatus(appDir, 'retoc').prerequisites, []);
    assert.deepStrictEqual(tm.toolStatus(appDir, 'nao-existe').prerequisites, []);
  });
  await check('listToolsStatus expõe prerequisites em todas as entradas', function () {
    const list = tm.listToolsStatus(appDir);
    assert.strictEqual(list.length, tm.TOOLS.length);
    list.forEach(function (s) {
      assert.ok(Array.isArray(s.prerequisites), s.id + ': prerequisites não é lista');
    });
    const porId = {};
    list.forEach(function (s) { porId[s.id] = s; });
    assert.strictEqual(porId.unrealrezen.prerequisites[0].name, '.NET 8 Runtime x64');
    assert.strictEqual(porId.fmodel.prerequisites[0].name, '.NET 10 Windows Desktop Runtime x64');
    assert.strictEqual(porId.ueextractor.prerequisites[0].name, '.NET 10 Runtime x64');
  });
  await check('prerequisites do status são cópia (mutar não suja o registro)', function () {
    const s = tm.toolStatus(appDir, 'unrealrezen');
    s.prerequisites[0].name = 'MUTADO';
    s.prerequisites.push({ name: 'extra', url: 'https://example.com', note: 'x' });
    assert.strictEqual(tm.getTool('unrealrezen').prerequisites.length, 1);
    assert.strictEqual(tm.getTool('unrealrezen').prerequisites[0].name, '.NET 8 Runtime x64');
  });

  console.log('[4] GPL continua manual-only (nada embutido, nada baixado sozinho)');
  await check('UnrealReZen e FModel: GPL-3.0, embeddable false, autoDownload false', function () {
    [rezen, fmodel].forEach(function (t) {
      assert.strictEqual(t.license, 'GPL-3.0', t.id);
      assert.strictEqual(t.embeddable, false, t.id);
      assert.strictEqual(t.autoDownload, false, t.id);
    });
  });
  await check('downloadTool continua recusando UnrealReZen e FModel (manual-only)', async function () {
    for (const id of ['unrealrezen', 'fmodel']) {
      let baixou = false;
      const r = await tm.downloadTool(appDir, id, {
        fetch: async function () { throw new Error('não deveria chamar a API'); },
        download: async function () { baixou = true; }
      });
      assert.strictEqual(r.ok, false, id);
      assert.strictEqual(r.kind, 'manual-only', id);
      assert.strictEqual(baixou, false, id + ' baixou alguma coisa');
    }
    const r = await tm.downloadTool(appDir, 'unrealrezen', {});
    assert.ok(r.message.indexOf('https://github.com/Nuked88/UnrealReZen/releases') >= 0,
      'recusa do UnrealReZen sem apontar para o fork atual: ' + r.message);
    assert.ok(r.message.indexOf('rm-NoobInCoding') < 0, 'recusa ainda cita o repo antigo');
  });
  await check('UEExtractor mantém o comportamento de download (autoDownload intacto)', function () {
    assert.strictEqual(ueextractor.embeddable, true);
    assert.strictEqual(ueextractor.autoDownload, true);
    assert.strictEqual(ueextractor.lastKnownVersion, '1.0.8.8');
  });

  console.log('[5] main.js: pré-requisitos chegam à UI e URLs Microsoft permitidas');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  await check('tools:status repassa prerequisites para a aba Configuração', function () {
    assert.ok(/prerequisites:\s*s\.prerequisites/.test(mainJs), 'tools:status sem prerequisites');
  });
  await check('ALLOWED_LINKS inclui só os paths Microsoft dos pré-requisitos', function () {
    assert.ok(mainJs.indexOf("'" + URL_DOTNET_10 + "'") >= 0, 'ALLOWED_LINKS sem a URL do .NET 10 pt-br');
    assert.ok(mainJs.indexOf("'" + URL_DOTNET_INSTALAR + "'") >= 0, 'ALLOWED_LINKS sem a URL de instalação do .NET');
    assert.ok(/t\.prerequisites/.test(mainJs), 'ALLOWED_LINKS não colhe as URLs de prerequisites do registro');
    assert.ok(mainJs.indexOf("'https://microsoft.com'") < 0 && mainJs.indexOf("'https://dotnet.microsoft.com'") < 0 &&
      mainJs.indexOf("'https://learn.microsoft.com'") < 0, 'domínio Microsoft aberto em geral na allowlist');
  });
  await check('a UI já mostra notes (pré-requisito aparece sem app.js novo)', function () {
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'page', 'app.js'), 'utf8');
    assert.ok(appJs.indexOf('t.notes') >= 0, 'app.js não renderiza notes da tabela de ferramentas');
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main().catch(function (e) {
  console.log('ERRO FATAL nos testes: ' + (e && e.stack || e));
  process.exitCode = 1;
});
