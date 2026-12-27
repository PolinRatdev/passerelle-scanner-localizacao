'use strict';
/* Preload do Passerelle — Passerelle para Tradutores de Jogos.
   Expõe à página SÓ o necessário, via contextBridge (contextIsolation on):
   escolher a pasta do jogo, detectar a Steam, escanear, salvar relatórios,
   listar manifestos, detectar a engine, extrair/devolver textos de
   arquivos abertos, comparar versões, checar tradução/glossário,
   validar e gerar instalador, detectar formato legado×Zen e gerenciar
   as ferramentas externas — tudo no processo
   principal. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getSettings: function () { return ipcRenderer.invoke('settings:get'); },
  saveSettings: function (next) { return ipcRenderer.invoke('settings:save', next); },
  pickGameFolder: function () { return ipcRenderer.invoke('game:pick'); },
  detectSteam: function () { return ipcRenderer.invoke('steam:detect'); },
  detectGame: function (folder) { return ipcRenderer.invoke('game:detect', folder); },
  scanGame: function (folder) { return ipcRenderer.invoke('scan:run', folder); },
  saveReport: function (kind) { return ipcRenderer.invoke('report:save', kind); },
  saveAllReports: function () { return ipcRenderer.invoke('report:save-all'); },
  listManifests: function () { return ipcRenderer.invoke('manifest:list'); },
  extractStatus: function () { return ipcRenderer.invoke('extract:status'); },
  extractTexts: function (folder) { return ipcRenderer.invoke('extract:run', folder); },
  openExtractFolder: function () { return ipcRenderer.invoke('extract:open-folder'); },
  openDialoguesFolder: function () { return ipcRenderer.invoke('dialogues:open-folder'); },
  copyText: function (text) { return ipcRenderer.invoke('shell:copy-text', text); },
  dialogueStatus: function () { return ipcRenderer.invoke('dialogues:status'); },
  extractDialogues: function (folder, aesKey) { return ipcRenderer.invoke('dialogues:run', folder, aesKey); },
  cleanupDialogues: function (folder) { return ipcRenderer.invoke('dialogues:cleanup', folder); },
  deepScanStatus: function () { return ipcRenderer.invoke('deepscan:status'); },
  runDeepScan: function (folder) { return ipcRenderer.invoke('deepscan:run', folder); },
  openDeepScanFolder: function () { return ipcRenderer.invoke('deepscan:open-folder'); },
  onDeepScanProgress: function (cb) { ipcRenderer.on('deepscan-progress', function (event, p) { cb(p); }); },
  translateStatus: function () { return ipcRenderer.invoke('translate:status'); },
  runTranslation: function (folder) { return ipcRenderer.invoke('translate:run', folder); },
  openTranslationFolder: function () { return ipcRenderer.invoke('translate:open-folder'); },
  textfilesStatus: function () { return ipcRenderer.invoke('textfiles:status'); },
  runTextfiles: function (folder) { return ipcRenderer.invoke('textfiles:run', folder); },
  applyTextfiles: function (folder) { return ipcRenderer.invoke('textfiles:apply', folder); },
  openTextfilesFolder: function () { return ipcRenderer.invoke('textfiles:open-folder'); },
  onTextfilesProgress: function (cb) { ipcRenderer.on('textfiles-progress', function (event, p) { cb(p); }); },
  toolsStatus: function () { return ipcRenderer.invoke('tools:status'); },
  downloadTool: function (id) { return ipcRenderer.invoke('tools:download', id); },
  installToolLocal: function (id) { return ipcRenderer.invoke('tools:install-local', id); },
  removeTool: function (id) { return ipcRenderer.invoke('tools:remove', id); },
  openToolsFolder: function () { return ipcRenderer.invoke('tools:open-folder'); },
  onToolsProgress: function (cb) { ipcRenderer.on('tools-progress', function (event, p) { cb(p); }); },
  onTranslationProgress: function (cb) { ipcRenderer.on('translate-progress', function (event, p) { cb(p); }); },
  onDialogueProgress: function (cb) { ipcRenderer.on('dialogues-progress', function (event, p) { cb(p); }); },
  openLink: function (url) { return ipcRenderer.invoke('shell:open-link', url); },
  onExtractProgress: function (cb) { ipcRenderer.on('extract-progress', function (event, p) { cb(p); }); },
  openPath: function (p) { return ipcRenderer.invoke('shell:open-path', p); },
  onScanProgress: function (cb) { ipcRenderer.on('scan-progress', function (event, p) { cb(p); }); },
  /* Projeto + formato legado×Zen (v3.0.0) */
  pickFile: function (opts) { return ipcRenderer.invoke('pick:file', opts || {}); },
  detectFormat: function (folder) { return ipcRenderer.invoke('format:detect', folder); },
  compareCsv: function (args) { return ipcRenderer.invoke('compare:run', args || {}); },
  checkGlossary: function (args) { return ipcRenderer.invoke('glossary:check', args || {}); },
  validatePatch: function (args) { return ipcRenderer.invoke('patchkit:validate', args || {}); },
  generateInstaller: function (args) { return ipcRenderer.invoke('patchkit:generate', args || {}); },
  /* Arrastar-e-soltar (v4.0.0): caminho real do arquivo/pasta arrastado. */
  pathForFile: function (file) { try { return webUtils.getPathForFile(file); } catch (e) { return ''; } }
});
