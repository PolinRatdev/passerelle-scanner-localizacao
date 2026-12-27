'use strict';
/* Detecção da Steam e dos jogos instalados — Passerelle v2.0.
   Node PURO (sem Electron): só lê disco, nunca modifica nada.
   - parseVdf / parseLibraryFolders: lê o libraryfolders.vdf da Steam
     nos 2 formatos que ela já usou (antigo, com o caminho direto na
     chave numérica; novo, com blocos { "path": "..." }).
   - parseAppManifest: lê um appmanifest_<appid>.acf (bloco AppState).
   - findSteamInstall: acha a pasta da Steam (hint, variável de
     ambiente, caminhos comuns do Windows e chave de registro).
   - listSteamLibraries / listInstalledGames: bibliotecas e jogos.
   - detectSteamGames: combina tudo para a aba Escanear.
   Nada aqui é específico de um jogo: vale para qualquer jogo Steam. */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const WINDOWS_COMMON_STEAM = [
  'C:\\Program Files (x86)\\Steam',
  'C:\\Program Files\\Steam'
];

function fail(kind, message) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

/* ---------- Parser mínimo de VDF ----------
   Formato da Steam: pares "chave" "valor" e blocos "chave" { ... },
   com comentários // até o fim da linha. Devolve um objeto aninhado
   (chaves repetidas: fica a última). Aspas escapadas \" e barras \\
   dentro de valores são resolvidas; trechos sem aspas são tolerados
   (viram texto simples) para o parser não quebrar num arquivo
   levemente fora do padrão. */
function tokenizeVdf(text) {
  const tokens = [];
  const src = String(text || '');
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    // Comentário // até o fim da linha.
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          const n = src[i + 1];
          if (n === '"' || n === '\\') { s += n; i += 2; continue; }
        }
        s += src[i];
        i++;
      }
      i++; // aspas de fechamento (ou fim do texto, se não houver)
      tokens.push({ type: 'string', value: s });
      continue;
    }
    if (c === '{') { tokens.push({ type: '{' }); i++; continue; }
    if (c === '}') { tokens.push({ type: '}' }); i++; continue; }
    // Texto sem aspas: lê até o próximo espaço, chave ou aspas.
    let s = '';
    while (i < src.length && !/[\s{}"]/.test(src[i])) { s += src[i]; i++; }
    if (s) tokens.push({ type: 'string', value: s });
  }
  return tokens;
}

function parseVdf(text) {
  const tokens = tokenizeVdf(text);
  let pos = 0;
  function parseBlock() {
    const obj = {};
    while (pos < tokens.length) {
      const t = tokens[pos];
      if (t.type === '}') { pos++; return obj; }
      if (t.type !== 'string') { pos++; continue; }
      const key = t.value;
      pos++;
      const next = tokens[pos];
      if (!next) { obj[key] = ''; return obj; }
      if (next.type === '{') { pos++; obj[key] = parseBlock(); }
      else if (next.type === 'string') { obj[key] = next.value; pos++; }
      else { obj[key] = ''; }
    }
    return obj;
  }
  return parseBlock();
}

/* Um valor parece caminho de pasta? (C:\..., C:/..., /..., \\...) */
function looksLikePath(s) {
  return /^[a-zA-Z]:[\\/]/.test(s) || s.indexOf('/') === 0 || s.indexOf('\\\\') === 0;
}

/* Lista os caminhos de bibliotecas de um libraryfolders.vdf.
   - Formato novo: todo valor de chave "path", em qualquer nível
     ("libraryfolders" { "0" { "path": "..." } }).
   - Formato antigo: valores das chaves numéricas que parecem caminho
     ("1" "C:\\SteamLibrary"), em qualquer nível (o formato antigo
     também já veio embrulhado num bloco "LibraryFolders").
   Devolve os caminhos normalizados, sem repetir. */
function parseLibraryFolders(vdfText) {
  const data = parseVdf(vdfText);
  const libs = [];
  function add(p) {
    if (typeof p !== 'string') return;
    const t = p.trim();
    if (!t) return;
    const norm = path.normalize(t);
    if (libs.indexOf(norm) < 0) libs.push(norm);
  }
  (function walk(obj) {
    if (!obj || typeof obj !== 'object') return;
    Object.keys(obj).forEach(function (k) {
      const v = obj[k];
      if (v && typeof v === 'object') { walk(v); return; }
      if (typeof v !== 'string') return;
      if (k.toLowerCase() === 'path') add(v);
      else if (/^\d+$/.test(k) && looksLikePath(v)) add(v);
    });
  })(data);
  return libs;
}

/* Lê um appmanifest_<appid>.acf e devolve { appid, name, installdir }.
   appid fica como texto, como está no arquivo. Erro kind
   'invalid-manifest' se não for um manifesto válido. */
function parseAppManifest(acfText) {
  const data = parseVdf(acfText);
  let state = null;
  Object.keys(data).forEach(function (k) {
    if (k.toLowerCase() === 'appstate' && data[k] && typeof data[k] === 'object') state = data[k];
  });
  if (!state) {
    throw fail('invalid-manifest', 'O arquivo não tem o bloco AppState — não parece um manifesto da Steam (.acf).');
  }
  const appid = state.appid;
  const name = state.name;
  const installdir = state.installdir;
  if (!appid || !name || !installdir) {
    throw fail('invalid-manifest', 'O manifesto da Steam está incompleto — falta appid, name ou installdir.');
  }
  return { appid: String(appid), name: String(name), installdir: String(installdir) };
}

/* Esta pasta parece uma instalação da Steam? (existe e tem steamapps/) */
function isSteamDir(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory() &&
      fs.existsSync(path.join(p, 'steamapps')) && fs.statSync(path.join(p, 'steamapps')).isDirectory();
  } catch (e) { return false; }
}

/* Lê o SteamPath da chave de registro (só Windows).
   execFn: função como child_process.execFile (injetável para testes).
   Devolve o caminho ou null. Nunca lança erro. */
function readSteamPathFromRegistry(execFn) {
  const run = execFn || childProcess.execFile;
  return new Promise(function (resolve) {
    let settled = false;
    function done(v) { if (!settled) { settled = true; resolve(v); } }
    let child;
    try {
      child = run('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
        function (err, stdout) {
          if (err || !stdout) return done(null);
          const m = String(stdout).match(/SteamPath\s+REG_SZ\s+([^\r\n]+)/);
          if (!m) return done(null);
          done(m[1].trim());
        });
    } catch (e) { return done(null); }
    if (child && typeof child.on === 'function') {
      child.on('error', function () { done(null); });
    }
  });
}

/* Acha a pasta da Steam. Ordem:
   1. opts.hintPath (se existir e tiver steamapps/)
   2. variável de ambiente STEAM_PATH
   3. caminhos comuns do Windows
   4. no Windows (ou quando opts.exec é injetado, nos testes), a chave
      de registro HKCU\Software\Valve\Steam\SteamPath
   Devolve { found: true, path } ou { found: false, tried: [...] }. */
async function findSteamInstall(opts) {
  opts = opts || {};
  const tried = [];
  const candidates = [];
  if (opts.hintPath) candidates.push(opts.hintPath);
  if (process.env.STEAM_PATH) candidates.push(process.env.STEAM_PATH);
  WINDOWS_COMMON_STEAM.forEach(function (p) { candidates.push(p); });
  for (const c of candidates) {
    tried.push(c);
    if (isSteamDir(c)) return { found: true, path: path.resolve(c) };
  }
  if (process.platform === 'win32' || opts.exec) {
    tried.push('registro: HKCU\\Software\\Valve\\Steam (SteamPath)');
    const regPath = await readSteamPathFromRegistry(opts.exec);
    if (regPath) {
      tried.push(regPath);
      if (isSteamDir(regPath)) return { found: true, path: path.resolve(regPath) };
    }
  }
  return { found: false, tried: tried };
}

/* Lê steamapps/libraryfolders.vdf e devolve { libraries: [caminhos] }.
   A própria pasta da Steam é sempre a primeira biblioteca (a padrão).
   Erro kind 'no-libraryfolders' se o arquivo não existir. */
function listSteamLibraries(steamPath) {
  const root = path.resolve(steamPath || '');
  const vdfPath = path.join(root, 'steamapps', 'libraryfolders.vdf');
  let text;
  try { text = fs.readFileSync(vdfPath, 'utf8'); }
  catch (e) {
    throw fail('no-libraryfolders', 'Não achei o arquivo libraryfolders.vdf em ' + vdfPath + ' — esta pasta não parece uma instalação da Steam.');
  }
  const libraries = [root];
  parseLibraryFolders(text).forEach(function (p) {
    const norm = path.resolve(p);
    if (libraries.indexOf(norm) < 0) libraries.push(norm);
  });
  return { libraries: libraries };
}

/* Lista os jogos instalados em todas as bibliotecas da Steam.
   Lê steamapps/appmanifest_*.acf de cada biblioteca e devolve
   { steamPath, libraries, games: [{ appid, name, installdir, fullPath }],
     skipped: [{ file, reason }] } ordenado por nome.
   Manifestos ilegíveis ou inválidos são ignorados (vão para skipped).
   Sem libraryfolders.vdf, usa só a biblioteca padrão. Erro kind
   'no-steam' se a pasta da Steam não existir. */
function listInstalledGames(steamPath, opts) {
  opts = opts || {};
  const root = path.resolve(steamPath || '');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw fail('no-steam', 'Pasta da Steam não encontrada: ' + (steamPath || '(nenhuma)'));
  }
  let libraries;
  try {
    libraries = listSteamLibraries(root).libraries;
  } catch (e) {
    if (e && e.kind === 'no-libraryfolders') libraries = [root];
    else throw e;
  }
  const games = [];
  const skipped = [];
  libraries.forEach(function (lib) {
    let entries;
    try { entries = fs.readdirSync(path.join(lib, 'steamapps'), { withFileTypes: true }); }
    catch (e) { return; }
    entries.forEach(function (ent) {
      if (!ent.isFile() || !/^appmanifest_\d+\.acf$/i.test(ent.name)) return;
      const acfPath = path.join(lib, 'steamapps', ent.name);
      let text;
      try { text = fs.readFileSync(acfPath, 'utf8'); }
      catch (e) { skipped.push({ file: acfPath, reason: 'não consegui ler o arquivo' }); return; }
      let info;
      try { info = parseAppManifest(text); }
      catch (e) { skipped.push({ file: acfPath, reason: e.message || 'manifesto inválido' }); return; }
      games.push({
        appid: info.appid,
        name: info.name,
        installdir: info.installdir,
        fullPath: path.join(lib, 'steamapps', 'common', info.installdir)
      });
    });
  });
  games.sort(function (a, b) {
    const an = a.name.toLowerCase();
    const bn = b.name.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  return { steamPath: root, libraries: libraries, games: games, skipped: skipped };
}

/* Combina tudo: acha a Steam e lista os jogos instalados.
   Devolve { steamFound, steamPath, libraries, games, skipped, tried }. */
async function detectSteamGames(opts) {
  const found = await findSteamInstall(opts);
  if (!found.found) {
    return { steamFound: false, steamPath: null, libraries: [], games: [], skipped: [], tried: found.tried };
  }
  const listed = listInstalledGames(found.path, opts);
  return {
    steamFound: true,
    steamPath: listed.steamPath,
    libraries: listed.libraries,
    games: listed.games,
    skipped: listed.skipped,
    tried: found.tried
  };
}

module.exports = {
  parseVdf: parseVdf,
  parseLibraryFolders: parseLibraryFolders,
  parseAppManifest: parseAppManifest,
  findSteamInstall: findSteamInstall,
  listSteamLibraries: listSteamLibraries,
  listInstalledGames: listInstalledGames,
  detectSteamGames: detectSteamGames
};
