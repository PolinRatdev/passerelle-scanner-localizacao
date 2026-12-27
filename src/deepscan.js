'use strict';
/* Varredura profunda (.uasset) — Passerelle v1.4 (fase 4).
   Por que existe: na demo de um jogo comercial, o .locres só tem interface (149
   textos) e a extração de diálogos (retoc → repak → UE4TextExtractor
   0.25) achou só 11 textos FText em 32.813 arquivos — os diálogos da
   história NÃO estão como FText. As hipóteses mais prováveis (ver
   workspace/tradutor-de-jogos/pesquisa-fmodel-dialogos.md, seção 7)
   são texto simples (FString) em DataTable, num DataAsset customizado
   da DON'T NOD ou em Blueprint — formatos que o UE4TextExtractor não
   lê. Esta varredura procura as falas de outro jeito: ela lê TODOS os
   arquivos .uasset/.uexp/.umap já desempacotados e extrai as strings
   legíveis (UTF-8 e UTF-16LE), marcando as que têm cara de narrativa
   (frases longas, com espaços e pontuação) — sem precisar de .NET,
   de .usmap, de downloads novos nem de nenhum programa externo.
   Também lista os arquivos de dados soltos (.json/.csv/.xml/.txt) que
   apareçam na pasta desempacotada: se o diálogo estiver fora dos
   .uasset, é ali que ele aparece.
   SÓ LEITURA: nunca modifica o jogo nem os arquivos desempacotados —
   só lê e escreve o CSV/JSON do resultado na pasta extracoes.
   Entrada: usa a pasta desempacotada (unpacked/) da extração de
   diálogos se ela já existir no disco; se não existir, roda primeiro
   os passos 1–2 do pipeline (retoc → repak) via prepareUnpacked de
   dialogues.js — o código NÃO é duplicado aqui. */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const dialogues = require('./dialogues');

const MIN_LEN = 4;              // tamanho mínimo de uma string legível
const CHUNK_BYTES = 1024 * 1024; // leitura por blocos de 1 MB
const MAX_SAMPLE_LEN = 200;     // amostras no CSV são cortadas aqui
const TOP_FILES = 10;           // quantos arquivos o resumo mostra
const ASSET_EXTS = ['.uasset', '.uexp', '.umap'];
const LOOSE_EXTS = ['.json', '.csv', '.xml', '.txt'];

function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

/* A varredura profunda só faz sentido para jogos Unreal Engine. */
function isDeepScannable(engineName) {
  return engineName === 'Unreal Engine';
}

/* ---------- Extração de strings de um buffer ----------
   Mesma ideia da amostragem do scanner.js (extractStrings), mas sem o
   teto de 200 strings e devolvendo TODAS as distintas encontradas
   (para contar de verdade, não só amostrar). UTF-8/ASCII e UTF-16LE.
   Os bytes altos (0xC0–0xFF) contam como parte da sequência — igual ao
   scanner.js — então texto acentuado em UTF-8 pode sair com os acentos
   trocados nas amostras; para ACHAR as falas isso não atrapalha (o
   jogo da demo é em inglês/francês). */
const RUN_8 = /[\x20-\x7E\x09\x0A\x0D\xC0-\xFF]{4,}/g;
const RUN_16 = /[\x20-\x7E]{4,}/g;

function isPrintable8(ch) {
  const c = ch.charCodeAt(0);
  return (c >= 0x20 && c <= 0x7E) || c === 0x09 || c === 0x0A || c === 0x0D || c >= 0xC0;
}
function isPrintable16(ch) {
  const c = ch.charCodeAt(0);
  return c >= 0x20 && c <= 0x7E;
}

/* Divide um texto em sequências legíveis completas + o resto (carry):
   o resto é a sequência que encosta no fim do texto e pode continuar
   no próximo bloco — ela NÃO é emitida agora, volta como carry. */
function splitRuns(text, runRe, isPrintable) {
  let i = text.length;
  while (i > 0 && isPrintable(text[i - 1])) i--;
  const carry = text.slice(i);
  const head = text.slice(0, i);
  const complete = head.match(runRe) || [];
  return { complete: complete, carry: carry };
}

function extractStringsFromBuffer(buf, minLen) {
  const found = new Set();
  const m = minLen || MIN_LEN;
  function add(s) {
    const t = String(s || '').trim();
    if (t.length >= m) found.add(t);
  }
  const t8 = buf.toString('latin1');
  (t8.match(RUN_8) || []).forEach(add);
  if (buf.length % 2 === 0) {
    const t16 = buf.toString('utf16le');
    (t16.match(RUN_16) || []).forEach(add);
  }
  return found;
}

/* ---------- Lixo óbvio (não é fala) ----------
   Caminhos de arquivo, IDs, hashes, GUIDs, constantes em maiúsculas e
   placeholders puros ({...}) — tudo isso aparece aos milhares dentro
   de .uasset e não é diálogo. */
function isJunkString(s) {
  const t = String(s || '').trim();
  if (!t) return true;
  // Nome/caminho de arquivo de jogo (tem extensão conhecida ou ≥2 barras).
  if (/\.(uasset|uexp|umap|pak|ucas|utoc|png|jpg|jpeg|dds|tga|bmp|wav|ogg|mp3|fbx|uplugin|wem|bnk)$/i.test(t)) return true;
  if ((t.match(/[/\\]/g) || []).length >= 2) return true;
  // Hash hexadecimal longo ou GUID.
  if (/^[0-9A-Fa-f]{16,}$/.test(t)) return true;
  if (/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/.test(t)) return true;
  // Só placeholders ({0}, {FocalLength}mm…) — tira os {...} e vê o que sobra.
  const semPlaceholders = t.replace(/\{[^}]*\}/g, '').trim();
  if (semPlaceholders.length < 10) return true;
  // Constante/ID em maiúsculas, sem espaços.
  if (/^[A-Z0-9_\-.]+$/.test(t) && !/\s/.test(t)) return true;
  return false;
}

/* ---------- Cara de narrativa? ----------
   Uma fala provável é uma frase: 30+ caracteres, 4+ palavras, com
   minúsculas (não é um ID em maiúsculas) e pontuação de frase — ou,
   sem pontuação, bem longa (frase corrida de 8+ palavras). */
function looksLikeDialogue(s) {
  const t = String(s || '').trim();
  if (t.length < 30) return false;
  if (isJunkString(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  if (!/[a-z]{3,}/.test(t)) return false; // frase com minúsculas
  if (/[.,!?'"'…]/.test(t)) return true;
  return words.length >= 8 && t.length >= 60; // frase corrida, sem pontuação
}

/* ---------- Varredura de um arquivo (por blocos, sem carregar tudo) ----
   Lê o arquivo em blocos de 1 MB e extrai as strings UTF-8 e UTF-16LE,
   com carry nas bordas dos blocos (uma fala cortada no meio do bloco
   é remontada no próximo). Devolve as strings distintas, quantas são
   falas prováveis e até 3 amostras de falas (na ordem do arquivo).
   Arquivos grandes não são problema: nada é carregado inteiro na
   memória. Se o arquivo não puder ser lido, devolve o erro em `error`
   (a varredura continua nos demais arquivos). */
function scanAssetFile(filePath, minLen) {
  const m = minLen || MIN_LEN;
  const found = new Set();
  const samples = [];
  let dialogueCount = 0;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch (e) {
    return { total: 0, dialogueCount: 0, samples: [], error: e.message || String(e) };
  }
  let utf8Carry = '';
  let utf16Carry = '';
  const buf = Buffer.alloc(CHUNK_BYTES);
  try {
    const size = fs.fstatSync(fd).size;
    let pos = 0;
    while (pos < size) {
      const len = fs.readSync(fd, buf, 0, Math.min(CHUNK_BYTES, size - pos), pos);
      if (!len) break;
      pos += len;
      const chunk = buf.subarray(0, len);
      // UTF-8 / ASCII (latin1: cada byte vira um caractere).
      const r8 = splitRuns(utf8Carry + chunk.toString('latin1'), RUN_8, isPrintable8);
      utf8Carry = r8.carry;
      r8.complete.forEach(function (s) {
        const t = s.trim();
        if (t.length >= m) found.add(t);
      });
      // UTF-16LE (o toString ignora um byte ímpar sobrando no fim).
      const r16 = splitRuns(utf16Carry + chunk.toString('utf16le'), RUN_16, isPrintable16);
      utf16Carry = r16.carry;
      r16.complete.forEach(function (s) {
        const t = s.trim();
        if (t.length >= m) found.add(t);
      });
    }
  } catch (e) {
    try { fs.closeSync(fd); } catch (err) { /* ignora */ }
    return { total: 0, dialogueCount: 0, samples: [], error: e.message || String(e) };
  }
  try { fs.closeSync(fd); } catch (e) { /* ignora */ }
  // Descarta o resto (carry) do fim do arquivo: se for uma string
  // completa, ela conta também.
  [utf8Carry, utf16Carry].forEach(function (c) {
    const t = String(c || '').trim();
    if (t.length >= m) found.add(t);
  });
  found.forEach(function (s) {
    if (looksLikeDialogue(s)) {
      dialogueCount++;
      if (samples.length < 3) samples.push(s.length > MAX_SAMPLE_LEN ? s.slice(0, MAX_SAMPLE_LEN) + '…' : s);
    }
  });
  return { total: found.size, dialogueCount: dialogueCount, samples: samples };
}

/* ---------- Inventário da pasta desempacotada ----------
   Percorre unpacked/ e separa: arquivos .uasset/.uexp/.umap (para
   varrer), arquivos de dados soltos (.json/.csv/.xml/.txt — com
   caminho e tamanho) e arquivos de áudio pulados (qualquer pasta
   WwiseAudio, em qualquer nível — mesmo pulo da v1.3.2). */
function walkUnpacked(unpackedDir) {
  const assetFiles = [];
  const looseFiles = [];
  const skippedAudioDirs = [];
  let skippedAudioFiles = 0;
  const stack = [unpackedDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(unpackedDir, full);
      if (ent.isDirectory()) {
        if (dialogues.isSkippedAudioDir(rel)) {
          skippedAudioDirs.push(rel);
          skippedAudioFiles += countAssetFilesIn(full);
          continue; // não desce na pasta de áudio
        }
        stack.push(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        let size = 0;
        try { size = fs.statSync(full).size; } catch (e) { /* ignora */ }
        if (ASSET_EXTS.indexOf(ext) >= 0) assetFiles.push({ full: full, rel: rel, size: size });
        else if (LOOSE_EXTS.indexOf(ext) >= 0) looseFiles.push({ full: full, rel: rel, size: size });
      }
    }
  }
  return { assetFiles: assetFiles, looseFiles: looseFiles,
    skippedAudioDirs: skippedAudioDirs, skippedAudioFiles: skippedAudioFiles };
}

function countAssetFilesIn(dir) {
  let count = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ASSET_EXTS.indexOf(path.extname(ent.name).toLowerCase()) >= 0) count++;
    }
  }
  return count;
}

/* ---------- CSV de strings ----------
   Colunas: arquivo,total_strings,falas_provaveis,amostras — uma linha
   por arquivo que tinha texto legível (ordenado por falas prováveis).
   As amostras são as falas prováveis do arquivo, separadas por ' | '. */
function deepScanToCSV(rows) {
  const out = ['arquivo,total_strings,falas_provaveis,amostras'];
  (rows || []).forEach(function (r) {
    out.push([
      dialogues.csvEscape(String(r.arquivo || '').split(/[\\/]+/).join('\\')),
      String(r.total || 0),
      String(r.dialogue || 0),
      dialogues.csvEscape((r.samples || []).join(' | '))
    ].join(','));
  });
  return out.join('\r\n') + '\r\n';
}

/* ---------- Conclusão em linguagem simples ---------- */
function buildConclusion(topFiles, totalDialogue, looseCount) {
  if (totalDialogue > 0 && topFiles && topFiles.length) {
    const names = topFiles.slice(0, 3).map(function (f) { return f.arquivo; }).join(', ');
    return 'Os diálogos provavelmente estão nestes arquivos: ' + names +
      '. Abra-os no FModel (ou no UAssetGUI) para confirmar que o texto é mesmo fala da história e ver em que formato ele está (texto localizável ou texto simples).';
  }
  if (looseCount > 0) {
    return 'Nenhum arquivo .uasset com cara de diálogo foi encontrado, mas há ' + looseCount +
      ' arquivo(s) de dados soltos (.json/.csv/.xml/.txt) — confira a lista abaixo: o diálogo pode estar neles.';
  }
  return 'Nenhum arquivo com cara de diálogo foi encontrado nos .uasset nem nos arquivos soltos. ' +
    'Os diálogos podem estar em outro formato (por exemplo, só como áudio) — vale abrir os arquivos de cena no FModel para confirmar.';
}

/* ---------- Varredura profunda ----------
   opts: { tools, gameFolder, paksFolder, outDir, workDir, gameSize?,
           ioStore?, aesKey?, spawn? }
   - tools: resultado de dialogues.findDialogueTools(appDir).
   - workDir: pasta dos intermediários (<jogo>_dialogos_work/) — a
     mesma da extração de diálogos; a pasta unpacked/ dentro dela é
     reutilizada se já existir com arquivos.
   - spawn: função compatível com child_process.spawn (injetável) —
     só é usada se for preciso desempacotar o jogo primeiro.
   onProgress(p): { phase, message, done?, total? } — phases: starting |
   preparing | scanning | csv | done | error.
   Retorna { ok, csvPath, jsonPath, ... } ou { ok:false, kind, step,
   message, log }. */
async function runDeepScan(opts, onProgress) {
  opts = opts || {};
  const spawnFn = opts.spawn || childProcess.spawn;
  const gameFolder = path.resolve(opts.gameFolder || '');
  const gameName = path.basename(gameFolder);
  const paksFolder = opts.paksFolder ? path.resolve(opts.paksFolder) : null;
  const outDir = path.resolve(opts.outDir || process.cwd());
  const workDir = path.resolve(opts.workDir || path.join(outDir, safeName(gameName) + '_dialogos_work'));
  const unpackedDir = path.join(workDir, 'unpacked');
  const csvPath = path.join(outDir, safeName(gameName) + '_strings.csv');
  const jsonPath = path.join(outDir, safeName(gameName) + '_strings.json');
  const tools = opts.tools || {};

  function progress(phase, message, done, total) {
    if (typeof onProgress === 'function') {
      try { onProgress({ phase: phase, message: message, done: done, total: total }); } catch (e) { /* ignora */ }
    }
  }

  const prereq = dialogues.checkDialoguePrereqs({ gameFolder: gameFolder, paksFolder: paksFolder, tools: tools, contextLabel: 'a varredura profunda' });
  if (!prereq.ok) return prereq;

  // Entrada: reutiliza a pasta desempacotada se ela já existir com
  // arquivos; senão, desempacota o jogo primeiro (passos 1–2 do
  // pipeline de diálogos — retoc + repak, sem o UE4TextExtractor).
  let reused = false;
  try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) { /* ignora */ }
  if (fs.existsSync(unpackedDir) && dialogues.countAssetFiles(unpackedDir) > 0) {
    reused = true;
    progress('preparing', 'Pasta desempacotada encontrada — reutilizando os arquivos já desempacotados (sem desempacotar de novo)…');
  } else {
    progress('preparing', 'A pasta desempacotada ainda não existe — desempacotando o jogo primeiro (mesmos passos da extração de diálogos)…');
    const prep = await dialogues.prepareUnpacked({
      tools: tools, gameFolder: gameFolder, paksFolder: paksFolder,
      outDir: outDir, workDir: workDir, gameSize: opts.gameSize,
      ioStore: !!opts.ioStore, aesKey: opts.aesKey, spawn: spawnFn,
      contextLabel: 'a varredura profunda'
    }, onProgress);
    if (!prep.ok) {
      return { ok: false, kind: prep.kind, step: prep.step, message: prep.message, log: prep.log };
    }
  }

  // Inventário da pasta desempacotada (com o pulo do áudio).
  progress('scanning', 'Listando os arquivos desempacotados…');
  let inv;
  try {
    inv = walkUnpacked(unpackedDir);
  } catch (e) {
    const msg = 'Não consegui listar a pasta desempacotada: ' + (e.message || String(e));
    progress('error', msg);
    return { ok: false, kind: 'unknown', step: 'scanning', message: msg, log: 'Varredura profunda — erro ao listar ' + unpackedDir + ': ' + (e.message || String(e)) };
  }
  const totalFiles = inv.assetFiles.length;
  const rows = [];
  const unreadable = [];
  let totalStrings = 0;
  let totalDialogue = 0;
  for (let i = 0; i < inv.assetFiles.length; i++) {
    const f = inv.assetFiles[i];
    if (i % 100 === 0 || i === inv.assetFiles.length - 1) {
      progress('scanning', 'Lendo os arquivos do jogo… ' + (i + 1) + ' de ' + totalFiles + ' arquivo(s).', i + 1, totalFiles);
    }
    const scanned = scanAssetFile(f.full, MIN_LEN);
    if (scanned.error) {
      if (unreadable.length < 10) unreadable.push({ arquivo: f.rel.split(/[\\/]+/).join('\\'), erro: scanned.error });
      continue;
    }
    totalStrings += scanned.total;
    totalDialogue += scanned.dialogueCount;
    if (scanned.total > 0) {
      rows.push({
        arquivo: f.rel.split(/[\\/]+/).join('\\'),
        total: scanned.total,
        dialogue: scanned.dialogueCount,
        samples: scanned.samples
      });
    }
  }
  rows.sort(function (a, b) {
    return (b.dialogue - a.dialogue) || (b.total - a.total) || (a.arquivo < b.arquivo ? -1 : 1);
  });
  const topFiles = rows.slice(0, TOP_FILES).map(function (r) {
    return { arquivo: r.arquivo, total: r.total, dialogue: r.dialogue, samples: r.samples };
  });
  const looseFiles = inv.looseFiles
    .map(function (f) { return { arquivo: f.rel.split(/[\\/]+/).join('\\'), size: f.size, sizeHuman: fmtBytes(f.size) }; })
    .sort(function (a, b) { return b.size - a.size; });
  const conclusion = buildConclusion(topFiles, totalDialogue, looseFiles.length);

  // CSV + resumo JSON na pasta extracoes.
  progress('csv', 'Montando o CSV de strings e o resumo…');
  try {
    fs.writeFileSync(csvPath, deepScanToCSV(rows), 'utf8');
    const summary = {
      app: 'Passerelle — Passerelle para Tradutores de Jogos',
      version: '4.1.0',
      scannedAt: new Date().toISOString(),
      gameFolder: gameFolder,
      gameName: gameName,
      reusedUnpacked: reused,
      totalFilesScanned: totalFiles,
      totalStrings: totalStrings,
      totalDialogue: totalDialogue,
      filesWithText: rows.length,
      skippedAudioFiles: inv.skippedAudioFiles,
      skippedAudioDirs: inv.skippedAudioDirs.map(function (d) { return d.split(/[\\/]+/).join('\\'); }),
      topFiles: topFiles,
      looseFiles: looseFiles,
      unreadable: unreadable,
      conclusion: conclusion
    };
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');
  } catch (e) {
    const msg = 'Não consegui escrever o CSV de strings: ' + (e.message || String(e));
    progress('error', msg);
    return { ok: false, kind: 'unknown', step: 'csv', message: msg, log: 'Varredura profunda — erro ao escrever ' + csvPath + ': ' + (e.message || String(e)) };
  }
  let bytes = 0;
  try { bytes = fs.statSync(csvPath).size; } catch (e) { /* ignora */ }
  progress('done', 'Varredura profunda concluída: ' + totalFiles + ' arquivo(s) lido(s), ' + totalStrings + ' strings, ' + totalDialogue + ' fala(s) provável(is).');
  return { ok: true, csvPath: csvPath, jsonPath: jsonPath, workDir: workDir, unpackedDir: unpackedDir,
    reused: reused, totalFiles: totalFiles, totalStrings: totalStrings, totalDialogue: totalDialogue,
    filesWithText: rows.length, topFiles: topFiles, looseFiles: looseFiles,
    skippedAudioFiles: inv.skippedAudioFiles, skippedAudioDirs: inv.skippedAudioDirs,
    unreadable: unreadable, conclusion: conclusion, bytes: bytes };
}

module.exports = {
  MIN_LEN: MIN_LEN,
  TOP_FILES: TOP_FILES,
  isDeepScannable: isDeepScannable,
  extractStringsFromBuffer: extractStringsFromBuffer,
  scanAssetFile: scanAssetFile,
  isJunkString: isJunkString,
  looksLikeDialogue: looksLikeDialogue,
  walkUnpacked: walkUnpacked,
  deepScanToCSV: deepScanToCSV,
  buildConclusion: buildConclusion,
  runDeepScan: runDeepScan
};
