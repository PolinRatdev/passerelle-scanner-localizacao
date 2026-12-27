'use strict';
/* Testes do gerenciador de ferramentas externas (src/toolmanager.js) —
   Scanner de Localização v2.0.0 (nova aba ⚙️ Configuração).
   Só Node, sem Electron, sem rede real: a API do GitHub, o download e
   o spawn são todos mockados (o único comando real é o `unzip` do
   sistema, no teste de instalação a partir de um ZIP de verdade).
   Uso: node testes/testar-toolmanager.js  (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const { execSync } = require('child_process');
const { EventEmitter } = require('events');
const tm = require('../src/toolmanager');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmanager-'));
let total = 0;
let passed = 0;

async function check(name, fn) {
  total++;
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

function sha256Text(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

/* Release falsa no formato da API do GitHub. */
function fakeRelease(tag, assets) {
  return {
    tag_name: tag,
    published_at: '2026-01-02T19:01:52Z',
    draft: false,
    prerelease: false,
    assets: assets.map(function (a) {
      return { name: a, browser_download_url: 'https://example.com/' + a, size: 1234 };
    })
  };
}

/* spawn falso: cria os arquivos indicados e fecha com código 0. */
function fakeSpawnFactory(filesToCreate, counter) {
  return function (cmd, args, opts) {
    if (counter) counter.calls++;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(function () {
      (filesToCreate || []).forEach(function (f) {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, 'exe falso');
      });
      child.emit('close', 0);
    });
    return child;
  };
}

/* spawn falso que falha (código 1 + mensagem no stderr). */
function failingSpawn() {
  return function (cmd, args, opts) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(function () {
      child.stderr.emit('data', Buffer.from('unzip: cannot find zipfile'));
      child.emit('close', 1);
    });
    return child;
  };
}

async function main() {
  const appDir = path.join(TMP, 'app');
  fs.mkdirSync(appDir, { recursive: true });

  console.log('[1] Registro (TOOLS)');
  await check('tem as 4 ferramentas já embutidas (retoc, repak, textextractor, ueextractor)', function () {
    ['retoc', 'repak', 'textextractor', 'ueextractor'].forEach(function (id) {
      assert.ok(tm.getTool(id), 'falta ' + id);
    });
  });
  await check('tem pelo menos 5 ferramentas novas além das 4 embutidas', function () {
    const novas = tm.TOOLS.filter(function (t) {
      return ['retoc', 'repak', 'textextractor', 'ueextractor'].indexOf(t.id) < 0;
    });
    assert.ok(novas.length >= 5, 'só ' + novas.length + ' novas');
    ['fmodel', 'assetstudio', 'unitypy', 'gdre', 'unren', 'unrpyc', 'iostorepackager'].forEach(function (id) {
      assert.ok(tm.getTool(id), 'falta ' + id);
    });
  });
  await check('todas têm license, repo, releasesUrl e assetPattern (regex ou null)', function () {
    tm.TOOLS.forEach(function (t) {
      assert.ok(t.license, t.id + ': sem license');
      assert.ok(t.repo && t.repo.indexOf('/') > 0, t.id + ': sem repo');
      assert.ok(t.releasesUrl && t.releasesUrl.indexOf('github.com') >= 0, t.id + ': sem releasesUrl');
      assert.ok('assetPattern' in t, t.id + ': sem assetPattern');
      assert.ok(t.assetPattern === null || t.assetPattern instanceof RegExp, t.id + ': assetPattern inválido');
      assert.ok(t.purpose && t.purpose.length > 5, t.id + ': sem purpose');
      assert.ok(t.homepage, t.id + ': sem homepage');
      assert.ok(t.installSubdir, t.id + ': sem installSubdir');
    });
  });
  await check('GPL nunca é embutível; as 4 embutidas são permissivas e embutíveis', function () {
    tm.TOOLS.forEach(function (t) {
      if (String(t.license).indexOf('GPL') >= 0) {
        assert.strictEqual(t.embeddable, false, t.id + ' GPL com embeddable true');
        assert.strictEqual(t.autoDownload, false, t.id + ' GPL com autoDownload true');
      }
    });
    ['retoc', 'repak', 'textextractor', 'ueextractor'].forEach(function (id) {
      const t = tm.getTool(id);
      assert.strictEqual(t.embeddable, true, id + ' deveria ser embutível');
      assert.ok(String(t.license).indexOf('GPL') < 0, id + ' com licença GPL');
    });
  });
  await check('ferramentas sem licença confirmada levam embeddable false', function () {
    ['unrpyc', 'iostorepackager'].forEach(function (id) {
      const t = tm.getTool(id);
      assert.strictEqual(t.verified, false, id + ' deveria ter verified false');
      assert.strictEqual(t.embeddable, false, id + ' sem licença confirmada e embutível');
    });
  });
  await check('TOOL_FAMILIES tem as 6 famílias com rótulo em pt-BR', function () {
    const ids = tm.TOOL_FAMILIES.map(function (f) { return f.id; });
    ['unreal', 'unity', 'godot', 'renpy', 'rpgmaker', 'generic'].forEach(function (id) {
      assert.ok(ids.indexOf(id) >= 0, 'falta família ' + id);
    });
    tm.TOOL_FAMILIES.forEach(function (f) {
      assert.ok(f.label && f.label.length > 2, 'família ' + f.id + ' sem rótulo');
    });
  });
  await check('as 4 embutidas têm versão conhecida igual à do BUILD-REPORT', function () {
    assert.strictEqual(tm.getTool('retoc').lastKnownVersion, '0.1.5');
    assert.strictEqual(tm.getTool('repak').lastKnownVersion, '0.2.3');
    assert.strictEqual(tm.getTool('textextractor').lastKnownVersion, '0.25');
    assert.strictEqual(tm.getTool('ueextractor').lastKnownVersion, '1.0.8.8');
    assert.strictEqual(tm.getTool('retoc').verified, true);
  });

  console.log('[2] toolDir, toolStatus e findToolExe');
  await check('toolDir monta appDir/tools/<subdir>', function () {
    assert.strictEqual(tm.toolDir(appDir, 'retoc'), path.join(appDir, 'tools', 'retoc'));
    assert.strictEqual(tm.toolDir(appDir, tm.getTool('repak')), path.join(appDir, 'tools', 'repak'));
  });
  await check('toolStatus sem nada instalado: installed false, version null', function () {
    const s = tm.toolStatus(appDir, 'retoc');
    assert.strictEqual(s.id, 'retoc');
    assert.strictEqual(s.installed, false);
    assert.strictEqual(s.exeExists, false);
    assert.strictEqual(s.exePath, null);
    assert.strictEqual(s.version, null);
    assert.strictEqual(s.license, 'MIT');
  });
  await check('toolStatus com exe + tool.json: installed true e versão lida', function () {
    const dir = path.join(appDir, 'tools', 'retoc');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'retoc.exe'), 'exe falso');
    fs.writeFileSync(path.join(dir, 'tool.json'), JSON.stringify({ id: 'retoc', version: 'v0.1.5' }));
    const s = tm.toolStatus(appDir, 'retoc');
    assert.strictEqual(s.installed, true);
    assert.strictEqual(s.exeExists, true);
    assert.strictEqual(s.version, 'v0.1.5');
    assert.strictEqual(s.exePath, path.join(dir, 'retoc.exe'));
  });
  await check('findToolExe acha o embutido (tools/retoc/retoc.exe)', function () {
    const f = tm.findToolExe(appDir, 'retoc');
    assert.strictEqual(f.found, true);
    assert.strictEqual(f.bundled, true);
    assert.ok(f.exePath.endsWith(path.join('tools', 'retoc', 'retoc.exe')));
  });
  await check('findToolExe acha o .exe solto na pasta do app', function () {
    fs.writeFileSync(path.join(appDir, 'repak.exe'), 'exe falso');
    const f = tm.findToolExe(appDir, 'repak');
    assert.strictEqual(f.found, true);
    assert.strictEqual(f.bundled, false);
    assert.strictEqual(f.exePath, path.join(appDir, 'repak.exe'));
  });
  await check('findToolExe acha o .exe solto em tools/<exe>', function () {
    fs.writeFileSync(path.join(appDir, 'tools', 'UE4TextExtractor.exe'), 'exe falso');
    const f = tm.findToolExe(appDir, 'textextractor');
    assert.strictEqual(f.found, true);
    assert.strictEqual(f.bundled, false);
  });
  await check('findToolExe não acha quando não existe; id desconhecido não quebra', function () {
    const f = tm.findToolExe(appDir, 'ueextractor');
    assert.strictEqual(f.found, false);
    assert.strictEqual(f.exePath, null);
    assert.strictEqual(tm.findToolExe(appDir, 'nao-existe').found, false);
    assert.strictEqual(tm.findToolExe(appDir, 'unitypy').found, false, 'UnityPy não tem exe');
  });
  await check('listToolsStatus cobre todas as ferramentas do registro', function () {
    const list = tm.listToolsStatus(appDir);
    assert.strictEqual(list.length, tm.TOOLS.length);
    assert.strictEqual(list.filter(function (s) { return s.installed; }).length, 3, 'retoc, repak e textextractor instalados');
  });

  console.log('[3] resolveReleaseAsset com fetch mockado');
  const relRetoc = fakeRelease('v0.1.5', [
    'retoc_cli-x86_64-pc-windows-msvc.zip',
    'retoc_cli-x86_64-pc-windows-msvc.zip.sha256',
    'retoc_cli-x86_64-unknown-linux-gnu.tar.xz'
  ]);
  await check('acha o asset Windows certo e o .sha256 correspondente', async function () {
    const r = await tm.resolveReleaseAsset({
      tool: 'retoc',
      fetch: async function () { return relRetoc; }
    });
    assert.strictEqual(r.tag, 'v0.1.5');
    assert.strictEqual(r.publishedAt, '2026-01-02T19:01:52Z');
    assert.strictEqual(r.assetName, 'retoc_cli-x86_64-pc-windows-msvc.zip');
    assert.strictEqual(r.downloadUrl, 'https://example.com/retoc_cli-x86_64-pc-windows-msvc.zip');
    assert.strictEqual(r.size, 1234);
    assert.strictEqual(r.sha256Url, 'https://example.com/retoc_cli-x86_64-pc-windows-msvc.zip.sha256');
  });
  await check('erro no-asset quando nenhum asset casa com o padrão', async function () {
    let err = null;
    try {
      await tm.resolveReleaseAsset({
        tool: 'retoc',
        fetch: async function () { return fakeRelease('v0.1.5', ['retoc_cli-aarch64-apple-darwin.tar.xz']); }
      });
    } catch (e) { err = e; }
    assert.ok(err, 'não jogou erro');
    assert.strictEqual(err.kind, 'no-asset');
  });
  await check('erro no-asset quando a ferramenta não tem pacote Windows', async function () {
    let err = null;
    try { await tm.resolveReleaseAsset({ tool: 'unitypy', fetch: async function () { return fakeRelease('x', []); } }); }
    catch (e) { err = e; }
    assert.ok(err && err.kind === 'no-asset', 'kind=' + (err && err.kind));
  });
  await check('erro network quando o fetch rejeita', async function () {
    let err = null;
    try {
      await tm.resolveReleaseAsset({
        tool: 'retoc',
        fetch: async function () { const e = new Error('sem internet'); e.kind = 'network'; throw e; }
      });
    } catch (e) { err = e; }
    assert.ok(err && err.kind === 'network', 'kind=' + (err && err.kind));
  });
  await check('cai para a lista de releases quando /latest dá 404 (caso UE4TextExtractor)', async function () {
    const r = await tm.resolveReleaseAsset({
      tool: 'textextractor',
      fetch: async function (url) {
        if (url.indexOf('/releases/latest') >= 0) {
          const e = new Error('404'); e.kind = 'no-release'; throw e;
        }
        return [fakeRelease('0.25', ['UE4TextExtractor.exe'])];
      }
    });
    assert.strictEqual(r.tag, '0.25');
    assert.strictEqual(r.assetName, 'UE4TextExtractor.exe');
    assert.strictEqual(r.sha256Url, null);
  });
  await check('erro no-release quando não há release nenhuma', async function () {
    let err = null;
    try {
      await tm.resolveReleaseAsset({
        tool: 'retoc',
        fetch: async function (url) {
          if (url.indexOf('/releases/latest') >= 0) {
            const e = new Error('404'); e.kind = 'no-release'; throw e;
          }
          return [];
        }
      });
    } catch (e) { err = e; }
    assert.ok(err && err.kind === 'no-release', 'kind=' + (err && err.kind));
  });
  await check('erro unknown-tool para id desconhecido', async function () {
    let err = null;
    try { await tm.resolveReleaseAsset({ tool: 'nao-existe', fetch: async function () { return {}; } }); }
    catch (e) { err = e; }
    assert.ok(err && err.kind === 'unknown-tool', 'kind=' + (err && err.kind));
  });

  console.log('[4] verifySha256');
  const shaFile = path.join(TMP, 'sha.txt');
  fs.writeFileSync(shaFile, 'conteudo para conferir');
  const shaCerto = sha256Text('conteudo para conferir');
  await check('verifySha256 aceita o hash certo', function () {
    const v = tm.verifySha256(shaFile, shaCerto);
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.actual, shaCerto);
  });
  await check('verifySha256 rejeita o hash errado', function () {
    const v = tm.verifySha256(shaFile, '0'.repeat(64));
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.actual, shaCerto);
  });

  console.log('[5] downloadTool com download e spawn mockados');
  const app2 = path.join(TMP, 'app2');
  fs.mkdirSync(app2, { recursive: true });
  const fakeZipBytes = 'ZIP FALSO DO RETOC';
  const fakeZipSha = sha256Text(fakeZipBytes);
  await check('downloadTool de ZIP: grava tool.json, apaga o ZIP e acha o exe', async function () {
    const dir = path.join(app2, 'tools', 'retoc');
    const counter = { calls: 0 };
    const r = await tm.downloadTool(app2, 'retoc', {
      fetch: async function () { return relRetoc; },
      fetchText: async function () { return fakeZipSha + '  retoc_cli-x86_64-pc-windows-msvc.zip\n'; },
      download: async function (url, dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, fakeZipBytes); },
      spawn: fakeSpawnFactory([path.join(dir, 'retoc.exe')], counter)
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.version, 'v0.1.5');
    assert.strictEqual(r.exePath, path.join(dir, 'retoc.exe'));
    assert.strictEqual(counter.calls, 1, 'a extração deveria rodar 1 vez');
    assert.ok(!fs.existsSync(path.join(dir, 'retoc_cli-x86_64-pc-windows-msvc.zip')), 'o ZIP deveria ter sido apagado');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'tool.json'), 'utf8'));
    assert.strictEqual(meta.id, 'retoc');
    assert.strictEqual(meta.version, 'v0.1.5');
    assert.strictEqual(meta.sha256, fakeZipSha);
    assert.strictEqual(meta.sourceUrl, 'https://example.com/retoc_cli-x86_64-pc-windows-msvc.zip');
    assert.ok(meta.installedAt, 'sem installedAt');
  });
  await check('downloadTool de .exe solto (UE4TextExtractor): não extrai e não apaga o exe', async function () {
    const dir = path.join(app2, 'tools', 'UE4TextExtractor');
    const fakeExeBytes = 'EXE FALSO';
    const counter = { calls: 0 };
    const r = await tm.downloadTool(app2, 'textextractor', {
      fetch: async function () { return fakeRelease('0.25', ['UE4TextExtractor.exe', 'UE4TextExtractor.exe.sha256']); },
      fetchText: async function () { return sha256Text(fakeExeBytes) + '  UE4TextExtractor.exe\n'; },
      download: async function (url, dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, fakeExeBytes); },
      spawn: fakeSpawnFactory([], counter)
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.version, '0.25');
    assert.strictEqual(counter.calls, 0, 'exe solto não deveria extrair nada');
    assert.ok(fs.existsSync(path.join(dir, 'UE4TextExtractor.exe')), 'o exe deveria continuar lá');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'tool.json'), 'utf8'));
    assert.strictEqual(meta.version, '0.25');
  });
  await check('downloadTool com SHA divergente: sha-mismatch e ZIP apagado', async function () {
    const app3 = path.join(TMP, 'app3');
    fs.mkdirSync(app3, { recursive: true });
    const r = await tm.downloadTool(app3, 'retoc', {
      fetch: async function () { return relRetoc; },
      fetchText: async function () { return '0'.repeat(64); },
      download: async function (url, dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, fakeZipBytes); },
      spawn: fakeSpawnFactory([])
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'sha-mismatch');
    assert.ok(!fs.existsSync(path.join(app3, 'tools', 'retoc', 'retoc_cli-x86_64-pc-windows-msvc.zip')), 'o ZIP deveria ter sido apagado');
  });
  await check('downloadTool com extração falhando: extract-failed', async function () {
    const app4 = path.join(TMP, 'app4');
    fs.mkdirSync(app4, { recursive: true });
    const r = await tm.downloadTool(app4, 'retoc', {
      fetch: async function () { return relRetoc; },
      fetchText: async function () { return fakeZipSha; },
      download: async function (url, dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, fakeZipBytes); },
      spawn: failingSpawn()
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'extract-failed');
  });
  await check('downloadTool recusa ferramenta GPL (manual-only) e não baixa nada', async function () {
    let baixou = false;
    const r = await tm.downloadTool(app2, 'fmodel', {
      fetch: async function () { throw new Error('não deveria chamar a API'); },
      download: async function () { baixou = true; }
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'manual-only');
    assert.strictEqual(baixou, false);
    assert.ok(r.message.indexOf('manualmente') >= 0);
  });
  await check('downloadTool recusa id desconhecido (unknown-tool)', async function () {
    const r = await tm.downloadTool(app2, 'nao-existe', {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'unknown-tool');
  });

  console.log('[6] installToolFromZip');
  await check('installToolFromZip com ZIP real (unzip do sistema): extrai e grava tool.json', async function () {
    const app5 = path.join(TMP, 'app5');
    fs.mkdirSync(app5, { recursive: true });
    const srcDir = path.join(TMP, 'zip-src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'retoc.exe'), 'exe de verdade no zip');
    const zipPath = path.join(TMP, 'retoc-teste.zip');
    execSync('zip -j -q ' + JSON.stringify(zipPath) + ' retoc.exe', { cwd: srcDir });
    const r = await tm.installToolFromZip(app5, 'retoc', zipPath);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.version, '0.1.5', 'versão = última conhecida do registro');
    assert.ok(fs.existsSync(path.join(app5, 'tools', 'retoc', 'retoc.exe')), 'exe não extraído');
    assert.strictEqual(fs.readFileSync(path.join(app5, 'tools', 'retoc', 'retoc.exe'), 'utf8'), 'exe de verdade no zip');
    const meta = JSON.parse(fs.readFileSync(path.join(app5, 'tools', 'retoc', 'tool.json'), 'utf8'));
    assert.strictEqual(meta.fromZip, 'retoc-teste.zip');
    assert.ok(meta.sha256, 'sem sha256 do zip');
  });
  await check('installToolFromZip com ZIP inexistente: missing-zip', async function () {
    const r = await tm.installToolFromZip(appDir, 'retoc', path.join(TMP, 'nao-existe.zip'));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'missing-zip');
  });
  await check('installToolFromZip com extração falhando: extract-failed', async function () {
    const r = await tm.installToolFromZip(appDir, 'repak', path.join(TMP, 'retoc-teste.zip'), { spawn: failingSpawn() });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'extract-failed');
  });

  console.log('[7] removeTool');
  await check('removeTool apaga só o subdir do registro e mantém o resto', function () {
    const app6 = path.join(TMP, 'app6');
    fs.mkdirSync(path.join(app6, 'tools', 'retoc'), { recursive: true });
    fs.writeFileSync(path.join(app6, 'tools', 'retoc', 'retoc.exe'), 'x');
    fs.mkdirSync(path.join(app6, 'tools', 'outra-coisa'), { recursive: true });
    fs.writeFileSync(path.join(app6, 'tools', 'outra-coisa', 'importante.txt'), 'não apagar');
    fs.writeFileSync(path.join(app6, 'arquivo-do-app.txt'), 'não apagar');
    const r = tm.removeTool(app6, 'retoc');
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.ok(!fs.existsSync(path.join(app6, 'tools', 'retoc')), 'a pasta do retoc deveria sumir');
    assert.ok(fs.existsSync(path.join(app6, 'tools', 'outra-coisa', 'importante.txt')), 'apagou coisa que não devia');
    assert.ok(fs.existsSync(path.join(app6, 'arquivo-do-app.txt')), 'apagou arquivo do app');
    assert.strictEqual(tm.toolStatus(app6, 'retoc').installed, false);
  });
  await check('removeTool recusa id desconhecido e não apaga nada', function () {
    const app6 = path.join(TMP, 'app6');
    const antes = fs.existsSync(path.join(app6, 'tools', 'outra-coisa', 'importante.txt'));
    const r = tm.removeTool(app6, 'nao-existe');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'unknown-tool');
    assert.strictEqual(fs.existsSync(path.join(app6, 'tools', 'outra-coisa', 'importante.txt')), antes);
  });
  await check('removeTool de ferramenta não instalada: not-installed', function () {
    const r = tm.removeTool(appDir, 'ueextractor');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'not-installed');
  });

  console.log('[8] Dois diretórios: embutidas (somente leitura) × do usuário (gravável)');
  const app7 = path.join(TMP, 'app7');
  const userData7 = path.join(TMP, 'userData7');
  fs.mkdirSync(path.join(app7, 'tools', 'retoc'), { recursive: true });
  fs.writeFileSync(path.join(app7, 'tools', 'retoc', 'retoc.exe'), 'embutido');
  fs.mkdirSync(path.join(app7, 'tools', 'repak'), { recursive: true });
  fs.writeFileSync(path.join(app7, 'tools', 'repak', 'repak.exe'), 'embutido');
  await check('init({appDir, userDataDir}) separa os dois diretórios', function () {
    const dirs = tm.init({ appDir: app7, userDataDir: userData7 });
    assert.strictEqual(dirs.bundledToolsDir, path.join(app7, 'tools'));
    assert.strictEqual(dirs.userToolsDir, path.join(userData7, 'tools'));
    assert.strictEqual(dirs.userToolsConfigured, true);
    assert.strictEqual(tm.toolDir(app7, 'retoc'), path.join(userData7, 'tools', 'retoc'));
    assert.strictEqual(tm.bundledToolDir(app7, 'retoc'), path.join(app7, 'tools', 'retoc'));
  });
  await check('ensureUserToolsDir cria e devolve a pasta do usuário (a do botão abrir)', function () {
    const dir = tm.ensureUserToolsDir(app7);
    assert.strictEqual(dir, path.join(userData7, 'tools'));
    assert.ok(fs.existsSync(dir));
  });
  await check('sem cópia do usuário, acha a embutida (source bundled)', function () {
    const f = tm.findToolExe(app7, 'retoc');
    assert.strictEqual(f.found, true);
    assert.strictEqual(f.source, 'bundled');
    assert.strictEqual(f.bundled, true);
    assert.strictEqual(tm.toolStatus(app7, 'retoc').removable, false);
  });
  await check('downloadTool grava SÓ na pasta do usuário, sem tocar na embutida', async function () {
    const userDir = path.join(userData7, 'tools', 'retoc');
    const r = await tm.downloadTool(app7, 'retoc', {
      fetch: async function () { return relRetoc; },
      fetchText: async function () { return fakeZipSha; },
      download: async function (url, dest) {
        assert.ok(dest.indexOf(userData7) === 0, 'download fora da pasta do usuário: ' + dest);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, fakeZipBytes);
      },
      spawn: fakeSpawnFactory([path.join(userDir, 'retoc.exe')])
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.exePath, path.join(userDir, 'retoc.exe'));
    assert.strictEqual(fs.readFileSync(path.join(app7, 'tools', 'retoc', 'retoc.exe'), 'utf8'), 'embutido',
      'a cópia embutida foi alterada');
  });
  await check('busca prefere a cópia do usuário sobre a embutida', function () {
    const f = tm.findToolExe(app7, 'retoc');
    assert.strictEqual(f.source, 'user');
    assert.strictEqual(f.bundled, false);
    const s = tm.toolStatus(app7, 'retoc');
    assert.strictEqual(s.removable, true);
    assert.strictEqual(s.version, 'v0.1.5', 'versão do tool.json do usuário');
  });
  await check('removeTool apaga só a cópia do usuário; a embutida volta a valer', function () {
    const r = tm.removeTool(app7, 'retoc');
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.ok(!fs.existsSync(path.join(userData7, 'tools', 'retoc')));
    assert.ok(fs.existsSync(path.join(app7, 'tools', 'retoc', 'retoc.exe')), 'apagou a embutida');
    assert.strictEqual(tm.findToolExe(app7, 'retoc').source, 'bundled');
  });
  await check('removeTool recusa apagar só-embutida (bundled-only)', function () {
    const r = tm.removeTool(app7, 'repak');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'bundled-only');
    assert.ok(fs.existsSync(path.join(app7, 'tools', 'repak', 'repak.exe')));
  });
  await check('ferramenta manual (GPL) é localizada na pasta do usuário', function () {
    fs.mkdirSync(path.join(userData7, 'tools', 'FModel'), { recursive: true });
    fs.writeFileSync(path.join(userData7, 'tools', 'FModel', 'FModel.exe'), 'manual');
    const f = tm.findToolExe(app7, 'fmodel');
    assert.strictEqual(f.found, true);
    assert.strictEqual(f.source, 'user');
  });
  await check('limpar a configuração volta ao comportamento antigo', function () {
    tm.init({ bundledToolsDir: null, userToolsDir: null });
    const dirs = tm.getToolsDirs(app7);
    assert.strictEqual(dirs.userToolsConfigured, false);
    assert.strictEqual(dirs.userToolsDir, path.join(app7, 'tools'));
    assert.strictEqual(tm.findToolExe(app7, 'retoc').bundled, true);
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main().catch(function (e) {
  console.log('ERRO FATAL nos testes: ' + (e && e.stack || e));
  process.exitCode = 1;
});
