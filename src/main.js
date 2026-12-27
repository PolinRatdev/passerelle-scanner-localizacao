'use strict';
/* Passerelle — Passerelle para Tradutores de Jogos (Electron).
   Carrega a página localmente (file://) e dá a ela acesso real ao disco
   através do preload (contextBridge): escolher a pasta do jogo, detectar
   a biblioteca Steam, escanear, extrair textos, devolver tradução
   em arquivos de texto aberto (com backup .bak), comparar versões,
   checar a tradução, gerar instalador de um clique, baixar
   ferramentas das releases oficiais e guardar manifestos SHA-256
   para detectar updates do jogo. Sem telemetria; rede só no download
   de ferramenta que você pedir. (v4.0.0)
   Flags de teste (só para verificação, nunca no uso normal):
   --test-download  salva os relatórios em SCANNER_TEST_OUT sem diálogo
   --smoke-test     roda o scan em SCANNER_TEST_GAME e sai */
const { app, BrowserWindow, dialog, ipcMain, session, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { scanGame } = require('./scanner');
const report = require('./report');
const extract = require('./extract');
const deepscan = require('./deepscan');
const translate = require('./translate');
const steam = require('./steam');
const gamedetect = require('./gamedetect');
const textfiles = require('./textfiles');
const toolmanager = require('./toolmanager');

/* Módulos novos da v3.0.0 (núcleos puros, sem Electron). Carregados
   com try/catch: se um arquivo ainda não existir nesta instalação, o
   IPC correspondente devolve erro claro em pt-BR em vez de quebrar o
   aplicativo inteiro na abertura. */
const APP_VERSION = '4.1.0'; // versão exibida (badge/rodapé/mensagens)
function loadOptionalModule(name) {
  try { return require('./' + name); } catch (e) { return null; }
}
const formatdetect = loadOptionalModule('formatdetect');
const csvcompare = loadOptionalModule('csvcompare');
const glossary = loadOptionalModule('glossary');
const patchkit = loadOptionalModule('patchkit');

/* Erro amigável: a tela mostra pt-BR claro com próximo passo; o
   detalhe técnico (e.message/stack) vai só no campo log, que a página
   oferece no texto copiável "Copiar detalhes". */
function ipcError(e, context) {
  const message = (context || 'Algo deu errado nesta operação.') +
    ' Próximo passo: confira a pasta/arquivo escolhido e tente de novo; se repetir, use "Copiar detalhes" e guarde este relatório.';
  return { ok: false, kind: 'unknown', error: message, message: message,
    log: String((e && e.stack) || (e && e.message) || e || '') };
}
function moduleMissing(featureLabel) {
  const message = 'O recurso "' + featureLabel + '" ainda não está disponível nesta instalação do aplicativo (módulo não encontrado). Próximo passo: baixe de novo o aplicativo completo (versão atual v' + APP_VERSION + ') e tente outra vez — nada foi alterado.';
  return { ok: false, kind: 'module-missing', error: message, message: message, log: '' };
}

const APP_NAME = 'Passerelle — Passerelle para Tradutores de Jogos';
const LEGACY_USERDATA_NAME = 'Passerelle — Passerelle para Tradutores de Jogos'; // pasta de dados pré-Passerelle (preservada)
const TEST_DOWNLOAD = process.argv.includes('--test-download');
const SMOKE_TEST = process.argv.includes('--smoke-test');
const TEST_DIR = process.env.SCANNER_TEST_OUT || path.join(os.tmpdir(), 'scanner-test-out');
const TEST_GAME = process.env.SCANNER_TEST_GAME || '';

app.setName(APP_NAME);
// Renomeio para Passerelle sem perder configurações/ferramentas baixadas:
// a pasta userData continua a antiga, só o nome exibido muda.
try { app.setPath('userData', path.join(app.getPath('appData'), LEGACY_USERDATA_NAME)); } catch (e) { /* mantém o padrão */ }

let mainWindow = null;
let settings = {};
let userDataDir = '';
let lastReport = null;

/* Estado com dono (P0): trocar a pasta do jogo invalida o relatório
   do jogo anterior — nenhum botão/status pode misturar dois jogos.
   As "últimas extrações" guardadas só são exibidas se forem da pasta
   atual (lastForCurrentFolder). */
function setGameFolder(folder) {
  if (folder && settings.gameFolder !== folder) lastReport = null;
  settings.gameFolder = folder;
  saveSettings();
}
function lastForCurrentFolder(entry) {
  if (!entry) return null;
  if (!settings.gameFolder) return null;
  return entry.gameFolder === settings.gameFolder ? entry : null;
}

function settingsPath() { return path.join(userDataDir, 'settings.json'); }
function manifestsDir() { return path.join(userDataDir, 'manifests'); }
function extractionsDir() { return path.join(userDataDir, 'extracoes'); }

function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch (e) { return {}; }
}
function saveSettings() {
  try { fs.mkdirSync(userDataDir, { recursive: true }); fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8'); } catch (e) { /* ignora */ }
}
function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }
function manifestPathFor(gameFolder) {
  return path.join(manifestsDir(), safeName(path.basename(gameFolder)) + '.json');
}
function loadPreviousManifest(gameFolder) {
  try {
    const m = JSON.parse(fs.readFileSync(manifestPathFor(gameFolder), 'utf8'));
    return (m && m.gameFolder === gameFolder) ? m.files : null;
  } catch (e) { return null; }
}
function storeManifest(rep) {
  try {
    fs.mkdirSync(manifestsDir(), { recursive: true });
    fs.writeFileSync(manifestPathFor(rep.gameFolder),
      JSON.stringify({ gameFolder: rep.gameFolder, scannedAt: rep.scannedAt, files: rep.manifest }, null, 2), 'utf8');
  } catch (e) { /* ignora */ }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 700,
    minWidth: 820,
    minHeight: 560,
    title: APP_NAME,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'page', 'index.html'));
  mainWindow.on('closed', function () { mainWindow = null; });
  if (SMOKE_TEST) {
    mainWindow.webContents.once('did-finish-load', function () { setTimeout(runSmokeTest, 800); });
  }
}

/* ---------- IPC ---------- */
ipcMain.handle('settings:get', function () { return settings; });
ipcMain.handle('settings:save', function (event, next) {
  const patch = next || {};
  if (patch.gameFolder && patch.gameFolder !== settings.gameFolder) lastReport = null;
  settings = Object.assign({}, settings, patch);
  saveSettings();
  return settings;
});

ipcMain.handle('game:pick', async function () {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Escolha a pasta do jogo instalado',
    defaultPath: settings.gameFolder || undefined,
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  setGameFolder(res.filePaths[0]);
  return { canceled: false, path: settings.gameFolder };
});

/* Detecção da Steam (v2.0.0, módulos steam.js + gamedetect.js): lê os
   manifestos .acf das bibliotecas e anota a engine de cada jogo. O hint
   settings.steamPath (aba Configuração) é usado quando informado. */
ipcMain.handle('steam:detect', async function () {
  try {
    const found = await steam.detectSteamGames({ hintPath: settings.steamPath || null });
    if (!found.steamFound) {
      return { ok: false,
        error: 'Não achei a pasta da Steam neste computador.' +
          (found.tried && found.tried.length ? ' Procurei em: ' + found.tried.join('; ') + '.' : '') +
          ' Próximo passo: escolha a pasta do jogo manualmente (botão "Escolher pasta do jogo…") ou informe a pasta da Steam na aba Configuração.' };
    }
    const games = gamedetect.detectInstalledGames(found.games);
    return { ok: true, steamFound: true, steamPath: found.steamPath,
      libraries: found.libraries, games: games };
  } catch (e) { return ipcError(e); }
});

/* Detecção rápida de engine + locais de texto (v2.0.0, gamedetect.js). */
ipcMain.handle('game:detect', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, error: 'Nenhuma pasta de jogo escolhida.' };
    const det = gamedetect.detectGameEngine(target);
    const locations = gamedetect.findTextLocations(target, det.engine);
    return { ok: true, engine: det.engine, confidence: det.confidence,
      version: det.version, backend: det.backend, evidence: det.evidence,
      paths: det.paths, locations: locations,
      // v4.0.0: detecção enriquecida p/ o cartão (candidatos, invólucro,
      // proteção, confirmação) — aditivo, campos antigos intactos.
      detection: det };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('scan:run', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, error: 'Nenhuma pasta de jogo escolhida. Próximo passo: escolha a pasta do jogo na aba Escanear.' };
    if (settings.gameFolder && settings.gameFolder !== target) lastReport = null;
    const prev = loadPreviousManifest(target);
    const rep = await scanGame(target, {
      previousManifest: prev,
      onProgress: function (p) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('scan-progress', p);
      }
    });
    lastReport = rep;
    storeManifest(rep);
    settings.gameFolder = target;
    saveSettings();
    return { ok: true, report: rep };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('report:save', async function (event, kind) {
  try {
    if (!lastReport) return { ok: false, error: 'Nenhum relatório gerado ainda — escaneie um jogo primeiro.' };
    const stamp = new Date(lastReport.scannedAt).toISOString().slice(0, 10);
    const base = 'relatorio-' + safeName(lastReport.gameName) + '-' + stamp;
    const map = { html: ['HTML', base + '.html', report.reportHTML(lastReport)],
      json: ['JSON', base + '.json', report.reportJSON(lastReport)],
      md: ['Markdown', base + '.md', report.reportMD(lastReport)] };
    const entry = map[kind];
    if (!entry) return { ok: false, error: 'Formato desconhecido: ' + kind };
    if (TEST_DOWNLOAD) {
      fs.mkdirSync(TEST_DIR, { recursive: true });
      const savePath = path.join(TEST_DIR, entry[1]);
      fs.writeFileSync(savePath, entry[2], 'utf8');
      return { ok: true, path: savePath };
    }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Salvar relatório ' + entry[0],
      defaultPath: path.join(app.getPath('downloads'), entry[1]),
      buttonLabel: 'Salvar'
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, entry[2], 'utf8');
    return { ok: true, path: res.filePath };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('report:save-all', async function () {
  try {
    if (!lastReport) return { ok: false, error: 'Nenhum relatório gerado ainda — escaneie um jogo primeiro.' };
    if (TEST_DOWNLOAD) {
      const files = report.saveReports(lastReport, TEST_DIR);
      return { ok: true, dir: TEST_DIR, files: files };
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Escolha a pasta para salvar os relatórios (HTML + JSON + Markdown + manifesto)',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const files = report.saveReports(lastReport, res.filePaths[0]);
    return { ok: true, dir: res.filePaths[0], files: files };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('manifest:list', async function () {
  try {
    fs.mkdirSync(manifestsDir(), { recursive: true });
    const list = fs.readdirSync(manifestsDir()).filter(function (f) { return f.endsWith('.json'); }).map(function (f) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(manifestsDir(), f), 'utf8'));
        return { file: f, gameFolder: m.gameFolder, scannedAt: m.scannedAt, files: Object.keys(m.files || {}).length };
      } catch (e) { return { file: f, gameFolder: '?', scannedAt: null, files: 0 }; }
    });
    return { ok: true, manifests: list };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('shell:open-path', async function (event, p) {
  try { await shell.openPath(p); return { ok: true }; }
  catch (e) { return ipcError(e); }
});

/* Copiar texto (v1.3.1): o botão "Copiar detalhes" das extrações usa
   o clipboard do processo principal — mais confiável que o clipboard
   do renderer numa página file://. */
ipcMain.handle('shell:copy-text', async function (event, text) {
  try { clipboard.writeText(String(text || '')); return { ok: true }; }
  catch (e) { return ipcError(e); }
});

/* Abrir a pasta do CSV (v1.3.1): o botão NUNCA fica sem fazer nada.
   Se o CSV existir, o Explorador abre já com o arquivo selecionado;
   se não existir (a extração ainda não gerou nada), abre a pasta
   extracoes mesmo assim. */
async function openExtractionFolder(kind) {
  try {
    const dir = extractionsDir();
    fs.mkdirSync(dir, { recursive: true });
    const gameName = (lastReport && lastReport.gameFolder === settings.gameFolder) ? lastReport.gameName
      : (settings.gameFolder ? path.basename(settings.gameFolder) : null);
    const suffix = kind === 'dialogues' ? '_dialogos.csv' : kind === 'deepscan' ? '_strings.csv' : kind === 'translate' ? '_traducao.csv' : kind === 'textfiles' ? '_texto.csv' : '_locres.csv';
    const csvName = gameName ? safeName(gameName) + suffix : null;
    const csvPath = csvName ? path.join(dir, csvName) : null;
    // textfiles.js não tem resolveOpenTarget próprio: usa o de dialogues
    // (mesma regra — revela o CSV se existir, senão abre a pasta).
    const target = kind === 'dialogues' || kind === 'deepscan' || kind === 'translate' || kind === 'textfiles'
      ? dialogues.resolveOpenTarget(dir, csvPath)
      : extract.resolveOpenTarget(dir, csvPath);
    if (target.action === 'reveal') {
      shell.showItemInFolder(target.path);
      return { ok: true, opened: 'file', path: target.path };
    }
    // shell.openPath resolve com '' em caso de sucesso ou com a
    // mensagem de erro — checar a string para não dizer ok quando falhou.
    const openErr = await shell.openPath(target.path);
    if (openErr) return { ok: false, error: openErr };
    return { ok: true, opened: 'folder', path: target.path };
  } catch (e) { return ipcError(e); }
}
ipcMain.handle('extract:open-folder', async function () { return openExtractionFolder('locres'); });
ipcMain.handle('dialogues:open-folder', async function () { return openExtractionFolder('dialogues'); });
ipcMain.handle('deepscan:open-folder', async function () { return openExtractionFolder('deepscan'); });
ipcMain.handle('translate:open-folder', async function () { return openExtractionFolder('translate'); });
ipcMain.handle('textfiles:open-folder', async function () { return openExtractionFolder('textfiles'); });

/* ---------- Varredura profunda (v1.4, módulo deepscan.js) ---------- */
ipcMain.handle('deepscan:status', async function () {
  try {
    const workDir = settings.gameFolder ? dialoguesWorkDir(settings.gameFolder) : null;
    const unpackedDir = workDir ? path.join(workDir, 'unpacked') : null;
    let unpackedExists = false;
    let unpackedAssetCount = 0;
    if (unpackedDir && fs.existsSync(unpackedDir)) {
      unpackedAssetCount = dialogues.countAssetFiles(unpackedDir);
      unpackedExists = unpackedAssetCount > 0;
    }
    return {
      ok: true,
      gameFolder: settings.gameFolder || null,
      gameName: (lastReport && lastReport.gameFolder === settings.gameFolder) ? lastReport.gameName : (settings.gameFolder ? path.basename(settings.gameFolder) : null),
      scanned: !!lastReport,
      engine: lastReport ? lastReport.engine.name : null,
      supported: lastReport ? deepscan.isDeepScannable(lastReport.engine.name) : false,
      ioStore: lastReport ? dialogues.isIoStore(lastReport) : false,
      paksFolder: lastReport ? dialogues.findPaksFolder(settings.gameFolder, lastReport) : null,
      gameSize: lastReport ? lastReport.stats.totalBytes : null,
      unpackedExists: unpackedExists,
      unpackedAssetCount: unpackedAssetCount,
      lastDeepScan: lastForCurrentFolder(settings.lastDeepScan)
    };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('deepscan:run', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'unknown', step: 'setup', message: 'Nenhuma pasta de jogo escolhida.' };
    if (!lastReport) return { ok: false, kind: 'unknown', step: 'setup', message: 'Escaneie o jogo primeiro — a varredura profunda usa a pasta já escaneada.' };
    if (!deepscan.isDeepScannable(lastReport.engine.name)) {
      return { ok: false, kind: 'unsupported', step: 'setup',
        message: 'A varredura profunda só funciona para jogos Unreal Engine. Este jogo foi detectado como ' + lastReport.engine.name + ' — veja as ferramentas recomendadas na aba Relatório.' };
    }
    const tools = dialogues.findDialogueTools(__dirname);
    const paksFolder = dialogues.findPaksFolder(target, lastReport);
    const outDir = extractionsDir();
    const result = await deepscan.runDeepScan({
      tools: tools,
      gameFolder: target,
      paksFolder: paksFolder,
      outDir: outDir,
      workDir: dialoguesWorkDir(target),
      gameSize: lastReport.stats.totalBytes,
      ioStore: dialogues.isIoStore(lastReport)
    }, function (p) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('deepscan-progress', p);
    });
    if (result.ok) {
      settings.lastDeepScan = {
        gameFolder: target,
        gameName: lastReport.gameName,
        csvPath: result.csvPath,
        totalFiles: result.totalFiles,
        totalDialogue: result.totalDialogue,
        extractedAt: new Date().toISOString()
      };
      saveSettings();
    }
    return result;
  } catch (e) { return Object.assign(ipcError(e), { step: 'setup' }); }
});

/* ---------- Extração dos diálogos para traduzir (v1.5, módulo translate.js) ---------- */
ipcMain.handle('translate:status', async function () {
  try {
    const workDir = settings.gameFolder ? dialoguesWorkDir(settings.gameFolder) : null;
    const unpackedDir = workDir ? path.join(workDir, 'unpacked') : null;
    let unpackedExists = false;
    let unpackedAssetCount = 0;
    if (unpackedDir && fs.existsSync(unpackedDir)) {
      unpackedAssetCount = dialogues.countAssetFiles(unpackedDir);
      unpackedExists = unpackedAssetCount > 0;
    }
    return {
      ok: true,
      gameFolder: settings.gameFolder || null,
      gameName: (lastReport && lastReport.gameFolder === settings.gameFolder) ? lastReport.gameName : (settings.gameFolder ? path.basename(settings.gameFolder) : null),
      scanned: !!lastReport,
      engine: lastReport ? lastReport.engine.name : null,
      supported: lastReport ? deepscan.isDeepScannable(lastReport.engine.name) : false,
      ioStore: lastReport ? dialogues.isIoStore(lastReport) : false,
      paksFolder: lastReport ? dialogues.findPaksFolder(settings.gameFolder, lastReport) : null,
      gameSize: lastReport ? lastReport.stats.totalBytes : null,
      unpackedExists: unpackedExists,
      unpackedAssetCount: unpackedAssetCount,
      lastTranslation: lastForCurrentFolder(settings.lastTranslation)
    };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('translate:run', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'unknown', step: 'setup', message: 'Nenhuma pasta de jogo escolhida.' };
    if (!lastReport) return { ok: false, kind: 'unknown', step: 'setup', message: 'Escaneie o jogo primeiro — a extração para tradução usa a pasta já escaneada.' };
    if (!deepscan.isDeepScannable(lastReport.engine.name)) {
      return { ok: false, kind: 'unsupported', step: 'setup',
        message: 'A extração para tradução só funciona para jogos Unreal Engine. Este jogo foi detectado como ' + lastReport.engine.name + ' — veja as ferramentas recomendadas na aba Relatório.' };
    }
    const tools = dialogues.findDialogueTools(__dirname);
    const paksFolder = dialogues.findPaksFolder(target, lastReport);
    const outDir = extractionsDir();
    const result = await translate.runTranslation({
      tools: tools,
      gameFolder: target,
      paksFolder: paksFolder,
      outDir: outDir,
      workDir: dialoguesWorkDir(target),
      gameSize: lastReport.stats.totalBytes,
      ioStore: dialogues.isIoStore(lastReport)
    }, function (p) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('translate-progress', p);
    });
    if (result.ok) {
      settings.lastTranslation = {
        gameFolder: target,
        gameName: lastReport.gameName,
        csvPath: result.csvPath,
        total: result.total,
        totalEn: result.totalEn,
        totalFr: result.totalFr,
        extractedAt: new Date().toISOString()
      };
      saveSettings();
    }
    return result;
  } catch (e) { return Object.assign(ipcError(e), { step: 'setup' }); }
});

/* ---------- Textos em arquivos abertos (v2.0.0, módulo textfiles.js) ----------
   As abas por engine (Unity, Godot, Ren'Py, RPG Maker, Texto) usam estes
   IPCs. A extração é síncrona em Node puro: o progresso emitido é só
   início/fim, para a barra não ficar parada. */
ipcMain.handle('textfiles:status', async function () {
  try {
    const folder = settings.gameFolder;
    const gameName = (lastReport && lastReport.gameFolder === folder) ? lastReport.gameName : (folder ? path.basename(folder) : null);
    let files = [];
    let skipped = [];
    let limits = null;
    let scanned = false;
    let engine = lastReport ? lastReport.engine.name : null;
    if (folder) {
      try {
        files = textfiles.listTextFiles(folder);
        skipped = files.skipped || [];
        limits = files.limits || null;
        files = files.map(function (f) { return { file: f.file, format: f.format, size: f.size }; });
        scanned = true;
      }
      catch (e) { /* pasta inexistente: fica sem arquivos, sem travar */ }
      if (!engine) { try { engine = gamedetect.detectGameEngine(folder).engine; } catch (e) { /* ignora */ } }
    }
    return { ok: true, scanned: scanned, engine: engine,
      gameFolder: folder || null, gameName: gameName, files: files,
      skipped: skipped, limits: limits,
      lastTextExtraction: lastForCurrentFolder(settings.lastTextExtraction) };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('textfiles:run', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'no-folder', message: 'Nenhuma pasta de jogo escolhida.' };
    const gameName = lastReport ? lastReport.gameName : path.basename(target);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('textfiles-progress', { phase: 'starting', message: 'Procurando arquivos de texto…' });
    }
    const result = textfiles.extractTextFiles({ gameFolder: target, outDir: extractionsDir(), gameName: gameName });
    if (result.ok) {
      settings.lastTextExtraction = {
        gameFolder: target, gameName: gameName, csvPath: result.csvPath,
        total: result.total, extractedAt: new Date().toISOString()
      };
      saveSettings();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('textfiles-progress', { phase: 'done', message: 'Extração concluída: ' + result.total + ' texto(s).' });
      }
    }
    return result;
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('textfiles:apply', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'no-folder', message: 'Nenhuma pasta de jogo escolhida.' };
    const gameName = lastReport ? lastReport.gameName : path.basename(target);
    const csvPath = path.join(extractionsDir(), safeName(gameName) + '_texto.csv');
    if (!fs.existsSync(csvPath)) {
      return { ok: false, kind: 'no-csv',
        message: 'O CSV de texto ainda não existe (' + safeName(gameName) + '_texto.csv). Extraia os textos primeiro (botão "Extrair textos para CSV").' };
    }
    return textfiles.applyTextFiles({
      gameFolder: target, csvPath: csvPath,
      backupDir: path.join(extractionsDir(), safeName(gameName) + '_texto_backup')
    });
  } catch (e) { return ipcError(e); }
});

/* ---------- Ferramentas externas (v2.0.0, módulo toolmanager.js) ----------
   Aba Configuração: lista o registro, baixa da release oficial (só as
   de licença permissiva confirmada — o próprio downloadTool recusa as
   demais com kind manual-only), instala de um ZIP local e remove. */
ipcMain.handle('tools:status', async function () {
  try {
    // listToolsStatus + os campos do registro que a tabela precisa
    // (nome, família, licença, URLs, autoDownload) — sem eles a aba
    // Configuração não saberia o que mostrar nem o que permitir.
    const list = toolmanager.listToolsStatus(__dirname).map(function (s) {
      const reg = toolmanager.getTool(s.id) || {};
      return {
        id: s.id, name: reg.name || s.id, family: reg.family || null,
        license: reg.license || s.license, installed: s.installed,
        exePath: s.exePath, exeExists: s.exeExists, version: s.version,
        releasesUrl: reg.releasesUrl || null, homepage: reg.homepage || null,
        autoDownload: !!reg.autoDownload, embeddable: !!reg.embeddable,
        purpose: reg.purpose || '',
        prerequisites: s.prerequisites || reg.prerequisites || [],
        lastKnownVersion: reg.lastKnownVersion || null, notes: reg.notes || ''
      };
    });
    let toolsDir;
    try { toolsDir = toolmanager.ensureUserToolsDir(__dirname); }
    catch (e) { toolsDir = path.join(__dirname, 'tools'); }
    return { ok: true, tools: list, toolsDir: toolsDir };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('tools:download', async function (event, id) {
  try {
    // O downloadTool não tem callback de progresso: emite "baixando…"
    // no início e "concluído/erro" no fim.
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tools-progress', { id: id, phase: 'starting', message: 'Baixando da release oficial…' });
    }
    const result = await toolmanager.downloadTool(__dirname, id, {});
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tools-progress', { id: id,
        phase: result.ok ? 'done' : 'error',
        message: result.ok ? 'Download concluído.' : (result.message || 'O download falhou.') });
    }
    return result;
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('tools:install-local', async function (event, id) {
  try {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Escolha o ZIP (ou o executável) da ferramenta',
      properties: ['openFile'],
      filters: [
        { name: 'Arquivos de instalação', extensions: ['zip', 'exe'] },
        { name: 'Todos os arquivos', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    return await toolmanager.installToolFromZip(__dirname, id, res.filePaths[0]);
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('tools:remove', async function (event, id) {
  try { return toolmanager.removeTool(__dirname, id); }
  catch (e) { return ipcError(e); }
});

ipcMain.handle('tools:open-folder', async function () {
  try {
    const dir = toolmanager.ensureUserToolsDir(__dirname);
    const openErr = await shell.openPath(dir);
    if (openErr) return { ok: false, error: openErr };
    return { ok: true, path: dir };
  } catch (e) { return ipcError(e); }
});

/* ---------- Extração de textos (v1.2, via UEExtractor embutido) ---------- */
// Só abre links da lista permitida: releases oficiais do UEExtractor,
// retoc, repak e UE4TextExtractor + páginas oficiais da Microsoft dos
// pré-requisitos .NET (só os paths exatos declarados — .NET 10 e a
// página de instalação do .NET no Windows, p/ o .NET 8) + o
// releasesUrl, a homepage e as URLs de `prerequisites` de CADA
// ferramenta do registro do toolmanager (montado dinamicamente —
// nada hardcodado além da base). Nada de outros destinos, nenhum
// domínio Microsoft aberto em geral.
const ALLOWED_LINKS = (function () {
  const base = [
    'https://github.com/SolicenTEAM/UEExtractor/releases',
    'https://github.com/trumank/retoc/releases',
    'https://github.com/trumank/repak/releases',
    'https://github.com/VD42/UE4TextExtractor/releases',
    'https://dotnet.microsoft.com/download/dotnet/10.0',
    'https://dotnet.microsoft.com/pt-br/download/dotnet/10.0',
    'https://learn.microsoft.com/pt-br/dotnet/core/install/windows'
  ];
  toolmanager.TOOLS.forEach(function (t) {
    const urls = [t.releasesUrl, t.homepage];
    (t.prerequisites || []).forEach(function (p) { urls.push(p && p.url); });
    urls.forEach(function (u) {
      if (u && base.indexOf(u) < 0) base.push(u);
    });
  });
  return base;
})();
ipcMain.handle('shell:open-link', async function (event, url) {
  try {
    if (!ALLOWED_LINKS.some(function (u) { return String(url || '').indexOf(u) === 0; })) {
      return { ok: false, error: 'Link não permitido: ' + url };
    }
    await shell.openExternal(url);
    return { ok: true };
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('extract:status', async function () {
  try {
    const exe = extract.findUEExtractor(__dirname);
    const status = {
      ok: true,
      found: exe.found,
      exePath: exe.exePath,
      bundled: exe.bundled,
      version: extract.UEEXTRACTOR_VERSION,
      releasesUrl: extract.UEEXTRACTOR_RELEASES_URL,
      dotnetUrl: extract.DOTNET_URL,
      gameFolder: settings.gameFolder || null,
      gameName: (lastReport && lastReport.gameFolder === settings.gameFolder) ? lastReport.gameName : (settings.gameFolder ? path.basename(settings.gameFolder) : null),
      scanned: !!lastReport,
      engine: lastReport ? lastReport.engine.name : null,
      supported: lastReport ? extract.isExtractable(lastReport.engine.name) : false,
      aesRisk: lastReport ? lastReport.risks.some(function (r) { return r.type === 'criptografia'; }) : false,
      lastExtraction: lastForCurrentFolder(settings.lastExtraction)
    };
    return status;
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('extract:run', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'unknown', message: 'Nenhuma pasta de jogo escolhida.' };
    if (!lastReport) return { ok: false, kind: 'unknown', message: 'Escaneie o jogo primeiro — a extração usa a pasta já escaneada.' };
    if (!extract.isExtractable(lastReport.engine.name)) {
      return { ok: false, kind: 'unsupported',
        message: 'A extração com o UEExtractor só funciona para jogos Unreal Engine. Este jogo foi detectado como ' + lastReport.engine.name + ' — veja as ferramentas recomendadas na aba Relatório.' };
    }
    const exe = extract.findUEExtractor(__dirname);
    if (!exe.found) {
      return { ok: false, kind: 'missing-exe',
        message: 'O UEExtractor.exe não foi encontrado na pasta do aplicativo. Baixe-o na página oficial (GitHub do SolicenTEAM) e coloque o UEExtractor.exe na pasta do aplicativo, ou baixe de novo o aplicativo (versão atual v' + APP_VERSION + ') e tente outra vez.' };
    }
    const outDir = extractionsDir();
    const result = await extract.runExtraction({
      exePath: exe.exePath,
      gameFolder: target,
      outDir: outDir
    }, function (p) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('extract-progress', p);
    });
    if (result.ok) {
      settings.lastExtraction = {
        gameFolder: target,
        gameName: lastReport.gameName,
        csvPath: result.csvPath,
        total: result.total,
        extractedAt: new Date().toISOString()
      };
      saveSettings();
    }
    return result;
  } catch (e) { return ipcError(e); }
});

/* ---------- Extração de diálogos (v1.3, retoc + repak + UE4TextExtractor) ---------- */
const dialogues = require('./dialogues');
function dialoguesWorkDir(gameFolder) {
  return path.join(extractionsDir(), safeName(path.basename(gameFolder)) + '_dialogos_work');
}
ipcMain.handle('dialogues:status', async function () {
  try {
    const tools = dialogues.findDialogueTools(__dirname);
    const status = {
      ok: true,
      tools: tools,
      allFound: tools.allFound,
      gameFolder: settings.gameFolder || null,
      gameName: (lastReport && lastReport.gameFolder === settings.gameFolder) ? lastReport.gameName : (settings.gameFolder ? path.basename(settings.gameFolder) : null),
      scanned: !!lastReport,
      engine: lastReport ? lastReport.engine.name : null,
      supported: lastReport ? dialogues.isDialogueExtractable(lastReport.engine.name) : false,
      ioStore: lastReport ? dialogues.isIoStore(lastReport) : false,
      paksFolder: lastReport ? dialogues.findPaksFolder(settings.gameFolder, lastReport) : null,
      gameSize: lastReport ? lastReport.stats.totalBytes : null,
      aesRisk: lastReport ? lastReport.risks.some(function (r) { return r.type === 'criptografia'; }) : false,
      lastDialogues: lastForCurrentFolder(settings.lastDialogueExtraction),
      releases: {
        retoc: dialogues.RETOC_RELEASES_URL,
        repak: dialogues.REPAK_RELEASES_URL,
        textextractor: dialogues.TEXTEXTRACTOR_RELEASES_URL
      }
    };
    return status;
  } catch (e) { return ipcError(e); }
});

ipcMain.handle('dialogues:run', async function (event, folder, aesKey) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, kind: 'unknown', step: 'setup', message: 'Nenhuma pasta de jogo escolhida.' };
    if (!lastReport) return { ok: false, kind: 'unknown', step: 'setup', message: 'Escaneie o jogo primeiro — a extração de diálogos usa a pasta já escaneada.' };
    if (!dialogues.isDialogueExtractable(lastReport.engine.name)) {
      return { ok: false, kind: 'unsupported', step: 'setup',
        message: 'A extração de diálogos só funciona para jogos Unreal Engine. Este jogo foi detectado como ' + lastReport.engine.name + ' — veja as ferramentas recomendadas na aba Relatório.' };
    }
    const tools = dialogues.findDialogueTools(__dirname);
    const paksFolder = dialogues.findPaksFolder(target, lastReport);
    const outDir = extractionsDir();
    const result = await dialogues.runDialogueExtraction({
      tools: tools,
      gameFolder: target,
      paksFolder: paksFolder,
      outDir: outDir,
      workDir: dialoguesWorkDir(target),
      gameSize: lastReport.stats.totalBytes,
      ioStore: dialogues.isIoStore(lastReport),
      aesKey: aesKey
    }, function (p) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dialogues-progress', p);
    });
    if (result.ok) {
      settings.lastDialogueExtraction = {
        gameFolder: target,
        gameName: lastReport.gameName,
        csvPath: result.csvPath,
        total: result.total,
        files: result.files,
        extractedAt: new Date().toISOString()
      };
      saveSettings();
    }
    return result;
  } catch (e) { return Object.assign(ipcError(e), { step: 'setup' }); }
});

ipcMain.handle('dialogues:cleanup', async function (event, folder) {
  try {
    const target = folder || settings.gameFolder;
    if (!target) return { ok: false, error: 'Nenhuma pasta de jogo escolhida.' };
    const workDir = dialoguesWorkDir(target);
    const res = dialogues.cleanupDialogueWork(workDir);
    if (!res.ok) return { ok: false, error: res.error || 'Não consegui apagar os intermediários.' };
    return { ok: true, freed: res.freed, kept: res.kept || [], workDir: workDir };
  } catch (e) { return ipcError(e); }
});

/* ---------- Projeto + formato legado×Zen (v3.0.0) ----------
   IPCs novos: format:detect, compare:run, glossary:check,
   patchkit:validate, patchkit:generate, pick:file. Os núcleos puros
   (formatdetect/csvcompare/glossary/patchkit) fazem o trabalho; aqui
   só validamos a entrada e traduzimos qualquer falha para pt-BR
   claro com próximo passo (detalhe técnico só no log copiável). */
function ensureFolder(folder, label) {
  if (!folder) return 'Escolha ' + label + ' primeiro (botão de procurar pasta).';
  try {
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
      return 'A pasta escolhida para ' + label + ' não existe mais: ' + folder + '. Próximo passo: escolha a pasta de novo.';
    }
  } catch (e) { return 'Não consegui acessar a pasta de ' + label + ': ' + folder + '. Próximo passo: confira se ela existe e tente de novo.'; }
  return null;
}
function ensureFile(file, label) {
  if (!file) return 'Escolha ' + label + ' primeiro (botão de procurar arquivo).';
  try {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return 'O arquivo escolhido para ' + label + ' não existe mais: ' + file + '. Próximo passo: escolha o arquivo de novo.';
    }
  } catch (e) { return 'Não consegui acessar o arquivo de ' + label + ': ' + file + '. Próximo passo: confira se ele existe e tente de novo.'; }
  return null;
}
function validationError(message) {
  return { ok: false, kind: 'validation', error: message, message: message, log: '' };
}

/* Seletor genérico de arquivo/pasta com filtros.
   opts: { title, filters:[{name,extensions}], directory, save,
           defaultPath } → { ok:true, path } | { ok:false, canceled:true } */
ipcMain.handle('pick:file', async function (event, opts) {
  try {
    const o = opts || {};
    if (o.save) {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: o.title || 'Escolha onde salvar',
        defaultPath: o.defaultPath || undefined,
        filters: o.filters || undefined,
        buttonLabel: 'Salvar'
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      return { ok: true, path: res.filePath };
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      title: o.title || (o.directory ? 'Escolha uma pasta' : 'Escolha um arquivo'),
      defaultPath: o.defaultPath || undefined,
      properties: o.directory ? ['openDirectory', 'createDirectory'] : ['openFile'],
      filters: o.directory ? undefined : (o.filters || undefined)
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, path: res.filePaths[0] };
  } catch (e) { return ipcError(e, 'Não consegui abrir o seletor de arquivos.'); }
});

ipcMain.handle('format:detect', async function (event, folder) {
  try {
    if (!formatdetect || typeof formatdetect.detectFolder !== 'function') return moduleMissing('detectar formato legado × Zen');
    const target = folder || settings.gameFolder;
    const bad = ensureFolder(target, 'a pasta do jogo');
    if (bad) return validationError(bad);
    const result = await formatdetect.detectFolder(target);
    if (result && result.ok === false && !result.message) {
      result.message = 'Não consegui detectar o formato dos arquivos desta pasta. Próximo passo: confira se é a pasta do jogo Unreal (com Content/Paks ou arquivos .uasset) e tente de novo.';
    }
    return result;
  } catch (e) { return ipcError(e, 'Não consegui detectar o formato (legado × Zen) dos arquivos.'); }
});

ipcMain.handle('compare:run', async function (event, args) {
  try {
    if (!csvcompare || typeof csvcompare.compareCsvFiles !== 'function') return moduleMissing('comparar versões');
    const a = args || {};
    let bad = ensureFile(a.oldCsvPath, 'o CSV antigo (já traduzido)');
    if (bad) return validationError(bad);
    bad = ensureFile(a.newCsvPath, 'o CSV novo (recém-extraído)');
    if (bad) return validationError(bad);
    if (path.resolve(a.oldCsvPath) === path.resolve(a.newCsvPath)) {
      return validationError('O CSV antigo e o CSV novo são o mesmo arquivo. Próximo passo: escolha dois arquivos diferentes — o antigo traduzido e o novo recém-extraído.');
    }
    let outCsvPath = a.outCsvPath;
    if (!outCsvPath) {
      const dir = extractionsDir();
      fs.mkdirSync(dir, { recursive: true });
      const base = path.basename(a.newCsvPath, path.extname(a.newCsvPath));
      outCsvPath = path.join(dir, safeName(base) + '_trabalho.csv');
    }
    if (path.resolve(outCsvPath) === path.resolve(a.oldCsvPath) ||
        path.resolve(outCsvPath) === path.resolve(a.newCsvPath)) {
      return validationError('O CSV de trabalho não pode ser o mesmo arquivo do CSV antigo nem do novo, para não apagar nenhum dos dois. Próximo passo: escolha outro nome/pasta para o CSV de trabalho.');
    }
    const result = await csvcompare.compareCsvFiles({
      oldCsvPath: a.oldCsvPath, newCsvPath: a.newCsvPath, outCsvPath: outCsvPath
    });
    if (result && result.ok && !result.nextStep) {
      result.nextStep = 'Próximo passo: traduza as linhas novas e mudadas do CSV de trabalho, depois confira tudo no cartão 2 (Checar tradução).';
    }
    return result;
  } catch (e) { return ipcError(e, 'Não consegui comparar os dois CSVs.'); }
});

ipcMain.handle('glossary:check', async function (event, args) {
  try {
    if (!glossary || typeof glossary.checkTranslation !== 'function') return moduleMissing('checar tradução e glossário');
    const a = args || {};
    let bad = ensureFile(a.csvPath, 'o CSV de tradução');
    if (bad) return validationError(bad);
    if (a.glossaryPath) {
      bad = ensureFile(a.glossaryPath, 'o glossário');
      if (bad) return validationError(bad);
    }
    const result = await glossary.checkTranslation({
      csvPath: a.csvPath, glossaryPath: a.glossaryPath || null
    });
    if (result && result.ok && !result.nextStep) {
      result.nextStep = 'Próximo passo: corrija os problemas apontados no CSV e rode a checagem de novo; quando estiver limpa, siga para o cartão 3 (Gerar instalador).';
    }
    return result;
  } catch (e) { return ipcError(e, 'Não consegui checar a tradução.'); }
});

ipcMain.handle('patchkit:validate', async function (event, args) {
  try {
    if (!patchkit || typeof patchkit.validatePackage !== 'function') return moduleMissing('validar o pacote do patch');
    const a = args || {};
    const bad = ensureFolder(a.patchFolder, 'a pasta do patch');
    if (bad) return validationError(bad);
    if (a.csvPath) {
      const badCsv = ensureFile(a.csvPath, 'o CSV de tradução');
      if (badCsv) return validationError(badCsv);
    }
    const result = await patchkit.validatePackage({
      patchFolder: a.patchFolder, csvPath: a.csvPath || null
    });
    if (result && result.ok && !result.nextStep) {
      result.nextStep = 'Próximo passo: se não há problemas, gere o instalador neste mesmo cartão.';
    }
    return result;
  } catch (e) { return ipcError(e, 'Não consegui validar a pasta do patch.'); }
});

ipcMain.handle('patchkit:generate', async function (event, args) {
  try {
    if (!patchkit || typeof patchkit.generateInstaller !== 'function') return moduleMissing('gerar o instalador');
    const a = args || {};
    let bad = ensureFolder(a.patchFolder, 'a pasta do patch');
    if (bad) return validationError(bad);
    const gameFolder = a.gameFolder || settings.gameFolder;
    bad = ensureFolder(gameFolder, 'a pasta do jogo');
    if (bad) return validationError(bad);
    if (!a.outFolder) {
      return validationError('Escolha a pasta de saída do instalador primeiro (botão de procurar pasta) — é nela que a pasta pronta com INSTALAR/DESINSTALAR/LEIA-ME vai ser gerada.');
    }
    const result = await patchkit.generateInstaller({
      patchFolder: a.patchFolder,
      gameFolder: gameFolder,
      outFolder: a.outFolder,
      gameName: a.gameName || path.basename(gameFolder),
      translator: a.translator || '',
      reviewer: a.reviewer || ''
    });
    if (result && result.ok && !result.nextStep) {
      result.nextStep = 'Próximo passo: abra a pasta gerada, confira o LEIA-ME e teste o INSTALAR.bat numa cópia do jogo antes de enviar para alguém.';
    }
    return result;
  } catch (e) { return ipcError(e, 'Não consegui gerar o instalador.'); }
});

/* ---------- Smoke test (só com --smoke-test) ---------- */
async function runSmokeTest() {
  const result = { errors: [], checks: {} };
  const wc = mainWindow.webContents;
  wc.on('console-message', function (e) {
    if (e && e.level === 'error') result.errors.push('console: ' + e.message);
  });
  wc.on('page-error', function (err) {
    result.errors.push('page-error: ' + (err && err.message));
  });
  try {
    await new Promise(function (r) { setTimeout(r, 1200); });
    result.checks.basic = await wc.executeJavaScript(
      '(function () { return { title: document.title, tabs: document.querySelectorAll(\'.rail-item[data-tab]\').length, ' +
      'electronAPI: !!window.electronAPI, ' +
      'buttons: [\'pick-btn\',\'steam-btn\',\'scan-btn\',\'save-html\',\'save-json\',\'save-md\',\'save-all\'].map(function (id) { return !!document.getElementById(id); }).join(\',\') }; })()'
    );
    result.checks.settings = await wc.executeJavaScript('window.electronAPI.getSettings()');
    // Layout v4.0.0: trilho lateral (nav, sem tablist), faixa de contexto,
    // stepper de 5 etapas, papel de parede em Configuração, navegação
    // por clique com aria-current e Ctrl+3 abrindo Textos.
    result.checks.layoutV4 = await wc.executeJavaScript(
      '(function () { var out = { railItems: document.querySelectorAll(\'.rail-item\').length, ' +
      'tablist: !!document.querySelector(\'[role="tablist"]\'), ' +
      'stepper: document.querySelectorAll(\'.step-btn\').length, ' +
      'context: (document.getElementById(\'context-state\') || {}).textContent, ' +
      'wallpaperInConfig: !!document.querySelector(\'#panel-config .wp-controls\'), ' +
      'wallpaperInHeader: !!document.querySelector(\'header .wp-controls\'), ' +
      'resumeVisible: !document.getElementById(\'resume-card\').hidden }; ' +
      'document.querySelector(\'.rail-item[data-tab="projeto"]\').click(); ' +
      'out.afterClickPanel = document.querySelector(\'.tab-panel.active\').id; ' +
      'out.ariaCurrent = document.querySelector(\'.rail-item[data-tab="projeto"]\').getAttribute(\'aria-current\'); ' +
      'document.dispatchEvent(new KeyboardEvent(\'keydown\', { key: \'3\', ctrlKey: true, bubbles: true })); ' +
      'out.afterCtrl3Panel = document.querySelector(\'.tab-panel.active\').id; ' +
      'document.querySelector(\'.rail-item[data-tab="scan"]\').click(); ' +
      'return out; })()'
    );
    // Projeto: item do trilho, cartões e IPCs novos existem; o cartão de
    // formato legado×Zen mora na tela do Unreal. Presença, sem diálogo.
    result.checks.projetoTab = await wc.executeJavaScript(
      '(function () { return { ' +
      'tab: !!document.querySelector(\'.rail-item[data-tab="projeto"]\'), ' +
      'panel: !!document.getElementById(\'panel-projeto\'), ' +
      'compareCard: !!document.getElementById(\'compare-card\'), ' +
      'glossaryCard: !!document.getElementById(\'glossary-card\'), ' +
      'patchkitCard: !!document.getElementById(\'patchkit-card\'), ' +
      'formatCard: !!document.getElementById(\'format-card\'), ' +
      'api: [\'pickFile\',\'detectFormat\',\'compareCsv\',\'checkGlossary\',\'validatePatch\',\'generateInstaller\']' +
      '.map(function (k) { return typeof window.electronAPI[k]; }).join(\',\') }; })()'
    );
    if (TEST_GAME) {
      const rep = await scanGame(TEST_GAME, {});
      result.checks.scan = { engine: rep.engine.name, files: rep.stats.totalFiles, alta: rep.stats.alta, media: rep.stats.media };
      const files = report.saveReports(rep, TEST_DIR);
      result.checks.reports = {
        html: fs.existsSync(files.html), json: fs.existsSync(files.json),
        md: fs.existsSync(files.md), manifest: fs.existsSync(files.manifest),
        htmlBytes: fs.existsSync(files.html) ? fs.statSync(files.html).size : 0
      };
      // IPC de ponta a ponta: escanear pela página e salvar o HTML.
      await wc.executeJavaScript('window.electronAPI.scanGame(' + JSON.stringify(TEST_GAME) + ')');
      await new Promise(function (r) { setTimeout(r, 1500); });
      const saved = await wc.executeJavaScript('window.electronAPI.saveReport(\'html\')');
      result.checks.ipcSave = saved;
      result.checks.statusText = await wc.executeJavaScript('(document.getElementById(\'scan-status\') || {}).textContent || \'\'');
      // Extração (v1.2): status encontra o UEExtractor embutido e o botão
      // existe; a execução real é Windows/.NET — no Linux ela deve falhar
      // com elegância (kind cannot-run), sem travar o app.
      result.checks.extractTab = await wc.executeJavaScript(
        '(function () { return { tabs: document.querySelectorAll(\'.rail-item[data-tab]\').length, ' +
        'extractBtn: !!document.getElementById(\'extract-btn\'), ' +
        'extractPanel: !!document.getElementById(\'panel-unreal\') }; })()'
      );
      result.checks.extractStatus = await wc.executeJavaScript('window.electronAPI.extractStatus()');
      const extRun = await wc.executeJavaScript('window.electronAPI.extractTexts(' + JSON.stringify(TEST_GAME) + ')');
      result.checks.extractRun = { ok: extRun.ok, kind: extRun.kind || null,
        message: String(extRun.message || '').slice(0, 120) };
      // Diálogos (v1.3): a seção existe, o status acha as 3 ferramentas
      // embutidas e a execução real é Windows — no Linux ela deve falhar
      // com elegância (kind cannot-run), sem travar o app.
      result.checks.dialoguesTab = await wc.executeJavaScript(
        '(function () { return { ' +
        'dialogueBtn: !!document.getElementById(\'dialogues-btn\'), ' +
        'dialoguePanel: !!document.getElementById(\'dialogues-card\'), ' +
        'aesInput: !!document.getElementById(\'dialogues-aes-key\'), ' +
        'cleanupBtn: !!document.getElementById(\'dialogues-cleanup\') }; })()'
      );
      result.checks.dialoguesStatus = await wc.executeJavaScript('window.electronAPI.dialogueStatus()');
      const dlgRun = await wc.executeJavaScript('window.electronAPI.extractDialogues(' + JSON.stringify(TEST_GAME) + ', "")');
      result.checks.dialoguesRun = { ok: dlgRun.ok, kind: dlgRun.kind || null, step: dlgRun.step || null,
        message: String(dlgRun.message || '').slice(0, 120) };
      // v1.3.1: os novos IPCs de abrir pasta e copiar texto respondem
      // sem travar (aceita ok:true ou ok:false — o ambiente de teste
      // não tem gerenciador de arquivos; o que importa é não quebrar).
      result.checks.openFolders = {
        extract: await wc.executeJavaScript('window.electronAPI.openExtractFolder()'),
        dialogues: await wc.executeJavaScript('window.electronAPI.openDialoguesFolder()'),
        copy: await wc.executeJavaScript('window.electronAPI.copyText("teste hotfix v1.3.1")')
      };
      // Varredura profunda (v1.4): a seção existe, o status responde e
      // a execução real é Windows (retoc/repak) — no Linux ela deve
      // falhar com elegância (kind cannot-run), sem travar o app.
      result.checks.deepScanTab = await wc.executeJavaScript(
        '(function () { return { ' +
        'deepScanBtn: !!document.getElementById(\'deepscan-btn\'), ' +
        'deepScanPanel: !!document.getElementById(\'deepscan-card\'), ' +
        'deepScanOpenFolder: !!document.getElementById(\'deepscan-open-folder\') }; })()'
      );
      result.checks.deepScanStatus = await wc.executeJavaScript('window.electronAPI.deepScanStatus()');
      const dsRun = await wc.executeJavaScript('window.electronAPI.runDeepScan(' + JSON.stringify(TEST_GAME) + ')');
      result.checks.deepScanRun = { ok: dsRun.ok, kind: dsRun.kind || null, step: dsRun.step || null,
        message: String(dsRun.message || '').slice(0, 120) };
      result.checks.deepScanOpenFolder = await wc.executeJavaScript('window.electronAPI.openDeepScanFolder()');
      // Extração para tradução (v1.5): a seção existe, o status responde
      // e a execução real é Windows (retoc/repak) — no Linux ela deve
      // falhar com elegância (kind cannot-run), sem travar o app.
      result.checks.translateTab = await wc.executeJavaScript(
        '(function () { return { ' +
        'translateBtn: !!document.getElementById(\'translate-btn\'), ' +
        'translatePanel: !!document.getElementById(\'translate-card\'), ' +
        'translateOpenFolder: !!document.getElementById(\'translate-open-folder\') }; })()'
      );
      result.checks.translateStatus = await wc.executeJavaScript('window.electronAPI.translateStatus()');
      const trRun = await wc.executeJavaScript('window.electronAPI.runTranslation(' + JSON.stringify(TEST_GAME) + ')');
      result.checks.translateRun = { ok: trRun.ok, kind: trRun.kind || null, step: trRun.step || null,
        message: String(trRun.message || '').slice(0, 120) };
      result.checks.translateOpenFolder = await wc.executeJavaScript('window.electronAPI.openTranslationFolder()');
      // Steam (v2.0.0): o IPC responde no formato novo; sem Steam
      // instalada neste Linux, ok:false com erro em pt-BR é o resultado
      // esperado — o que importa é responder sem travar.
      result.checks.steamDetect = await wc.executeJavaScript('window.electronAPI.detectSteam()');
      // Detecção de engine (v2.0.0): o jogo falso UE5 é Unreal.
      result.checks.gameDetect = await wc.executeJavaScript('window.electronAPI.detectGame(' + JSON.stringify(TEST_GAME) + ')');
      // Texto genérico (v2.0.0): o jogo falso UE5 tem .locres mas quase
      // nenhum texto solto — o run pode devolver no-text-files (ok:false,
      // kind no-text-files) ou poucos textos; o que importa é não travar.
      result.checks.textfilesStatus = await wc.executeJavaScript('window.electronAPI.textfilesStatus()');
      const tfRun = await wc.executeJavaScript('window.electronAPI.runTextfiles(' + JSON.stringify(TEST_GAME) + ')');
      result.checks.textfilesRun = { ok: tfRun.ok, kind: tfRun.kind || null,
        total: tfRun.total != null ? tfRun.total : null,
        message: String(tfRun.message || '').slice(0, 120) };
      result.checks.textfilesOpenFolder = await wc.executeJavaScript('window.electronAPI.openTextfilesFolder()');
      // Ferramentas (v2.0.0): a lista traz as 12 do registro; retoc,
      // repak, UE4TextExtractor e UEExtractor já vêm embutidos.
      result.checks.toolsStatus = await wc.executeJavaScript('window.electronAPI.toolsStatus()');
    }
  } catch (e) {
    result.errors.push('smoke-exception: ' + (e && e.message));
  }
  console.log('[smoke] ' + JSON.stringify(result));
  app.quit();
}

/* Trava de instância única (pesquisa-instalador §11 ideia 4): a segunda
   abertura só traz a janela existente para a frente — duas janelas não
   brigam pelos mesmos arquivos/settings. */
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', function () {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(function () {
    userDataDir = app.getPath('userData');
    settings = loadSettings();
    // v4.0.0: ferramentas baixadas/manuais em userData/tools (gravável
    // mesmo instalado em Program Files); embutidas só-leitura no app.
    try { toolmanager.init({ appDir: __dirname, userDataDir: userDataDir }); }
    catch (e) { /* sem init, comportamento antigo (pasta do app) */ }
    createWindow();
  });
}

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
