'use strict';
/* Comparador de versões de CSV de tradução — Passerelle
   (módulo puro, sem Electron).

   Por que existe (lição demo → versão final de um jogo comercial, 19/12/2026):
   quando o jogo atualiza (ou sai a versão completa), a tradução já
   feita não pode ser refeita do zero nem sobrescrita pela reextração.
   Este módulo compara o CSV antigo traduzido com o CSV novo extraído,
   chave a chave, e gera o CSV de trabalho:
     - igual   (mesma chave, mesmo source): preserva a Translation
               antiga — trabalho pronto não se refaz;
     - mudado  (mesma chave, source diferente): Translation vazia,
               porque a frase mudou e a tradução velha pode não servir;
     - novo    (chave só no CSV novo): Translation vazia, para traduzir;
     - removido (chave só no CSV antigo): não entra no CSV de
               trabalho, mas é contado e amostrado no relatório.
   O CSV de trabalho sai na ordem e nas colunas do CSV NOVO (é ele que
   descreve o jogo atual). Se o arquivo de saída já existir com
   Translation preenchida, uma cópia datada de segurança é feita ANTES
   de sobrescrever — tradução nunca some em silêncio (auditoria
   19/12/2026, seção A: reextrair sobrescrevia o CSV traduzido). */

const fs = require('fs');
const path = require('path');
const textfiles = require('./textfiles');

const parseCsvText = textfiles.parseCsvText;
const csvEscape = textfiles.csvEscape;

/* Lê um CSV de tradução e devolve { header, rows, byKey, duplicateKeys }.
   rows: objetos { key, source, Translation, ...colunas do arquivo },
   na ordem do arquivo, sem a linha de cabeçalho e sem linhas vazias.
   Lança erro com mensagem em pt-BR (quem chama transforma em retorno
   { ok:false }); `label` diz qual dos dois arquivos falhou. */
function readCsvForCompare(csvPath, label) {
  let text;
  try {
    text = fs.readFileSync(csvPath, 'utf8');
  } catch (e) {
    throw new Error('Não achei o ' + label + ' ("' + csvPath + '"). Confira o caminho e tente de novo.');
  }
  const table = parseCsvText(text);
  if (!table.length) {
    throw new Error('O ' + label + ' ("' + path.basename(csvPath) + '") está vazio — nem o cabeçalho tem.');
  }
  const header = table[0].map(function (h) { return String(h == null ? '' : h).trim(); });
  const keyIdx = header.indexOf('key');
  const sourceIdx = header.indexOf('source');
  if (keyIdx < 0 || sourceIdx < 0) {
    const faltando = [];
    if (keyIdx < 0) faltando.push('"key"');
    if (sourceIdx < 0) faltando.push('"source"');
    throw new Error('O ' + label + ' ("' + path.basename(csvPath) + '") não tem a(s) coluna(s) ' +
      faltando.join(' e ') + ' no cabeçalho. O formato esperado é key,source,Translation,... — confira se escolheu o CSV certo.');
  }
  const rows = [];
  const byKey = new Map();
  const duplicateKeys = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    /* Linha totalmente vazia (só vírgulas/espaços) não é tradução. */
    if (!cells.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
    const row = {};
    header.forEach(function (col, idx) {
      row[col] = cells[idx] == null ? '' : String(cells[idx]);
    });
    rows.push(row);
    const key = row.key;
    if (byKey.has(key)) {
      /* Chave repetida: a primeira ocorrência é a referência (é a que
         o jogo lê primeiro); a repetição é reportada, nunca fundida
         em silêncio. */
      if (duplicateKeys.indexOf(key) < 0) duplicateKeys.push(key);
    } else {
      byKey.set(key, row);
    }
  }
  return { header: header, rows: rows, byKey: byKey, duplicateKeys: duplicateKeys };
}

/* O arquivo de saída já tem tradução preenchida? Só então a cópia de
   segurança é obrigatória — sobrescrever um CSV vazio não perde nada. */
function existingOutHasTranslation(outCsvPath) {
  try {
    if (!fs.existsSync(outCsvPath)) return false;
    const table = parseCsvText(fs.readFileSync(outCsvPath, 'utf8'));
    if (!table.length) return false;
    const header = table[0].map(function (h) { return String(h == null ? '' : h).trim(); });
    const tIdx = header.indexOf('Translation');
    if (tIdx < 0) return false;
    for (let i = 1; i < table.length; i++) {
      if (String(table[i][tIdx] == null ? '' : table[i][tIdx]).trim() !== '') return true;
    }
    return false;
  } catch (e) {
    /* Não consegui ler o arquivo que já existe: tratar como se tivesse
       tradução (fazer a cópia) é o lado seguro do erro. */
    return true;
  }
}

/* Cópia datada ao lado do arquivo: nome-2026-12-19-235959.bak.csv
   Nunca sobrescreve uma cópia anterior (sufixo numérico se colidir). */
function datedBackupPath(filePath, now) {
  const d = now || new Date();
  function p2(n) { return String(n).padStart(2, '0'); }
  const stamp = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
    '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext);
  let candidate = path.join(dir, base + '-' + stamp + '.bak' + ext);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, base + '-' + stamp + '-' + n + '.bak' + ext);
    n++;
  }
  return candidate;
}

/* Compara CSV antigo (traduzido) × CSV novo (extraído da versão nova).
   Entrada: { oldCsvPath, newCsvPath, outCsvPath }
   Devolve { ok, counts: { novo, mudado, igual, removido,
             totalAntigo, totalNovo }, outPath, backupPath?,
             removedSamples: [{key, source, Translation}],
             duplicateKeys: [] }
   ou { ok:false, message } em pt-BR. Nunca lança por erro esperado. */
function compareCsvFiles(opts) {
  opts = opts || {};
  const oldCsvPath = opts.oldCsvPath;
  const newCsvPath = opts.newCsvPath;
  const outCsvPath = opts.outCsvPath;
  if (!oldCsvPath || !newCsvPath || !outCsvPath) {
    return { ok: false, message: 'Faltou escolher algum arquivo: preciso do CSV antigo traduzido, do CSV novo e de onde gravar o CSV de trabalho.' };
  }
  let oldCsv, newCsv;
  try {
    oldCsv = readCsvForCompare(oldCsvPath, 'CSV antigo');
    newCsv = readCsvForCompare(newCsvPath, 'CSV novo');
  } catch (e) {
    return { ok: false, message: e.message || String(e) };
  }

  const counts = { novo: 0, mudado: 0, igual: 0, removido: 0, totalAntigo: oldCsv.rows.length, totalNovo: newCsv.rows.length };
  const removedSamples = [];
  const outRows = [];

  for (const row of newCsv.rows) {
    const old = oldCsv.byKey.get(row.key);
    const out = {};
    newCsv.header.forEach(function (col) { out[col] = row[col] == null ? '' : row[col]; });
    if (!old) {
      counts.novo++;
      if ('Translation' in out) out.Translation = '';
    } else if (old.source !== row.source) {
      counts.mudado++;
      if ('Translation' in out) out.Translation = '';
    } else {
      counts.igual++;
      if ('Translation' in out) out.Translation = old.Translation == null ? '' : old.Translation;
    }
    outRows.push(out);
  }
  for (const row of oldCsv.rows) {
    if (!newCsv.byKey.has(row.key)) {
      counts.removido++;
      if (removedSamples.length < 10) {
        removedSamples.push({ key: row.key, source: row.source, Translation: row.Translation || '' });
      }
    }
  }

  /* Segurança primeiro: se a saída já tem tradução, copia antes. */
  let backupPath = null;
  if (existingOutHasTranslation(outCsvPath)) {
    try {
      backupPath = datedBackupPath(outCsvPath);
      fs.copyFileSync(outCsvPath, backupPath);
    } catch (e) {
      return { ok: false, message: 'O CSV de trabalho já existe com tradução preenchida e não consegui fazer a cópia de segurança antes de sobrescrever (' +
        (e.message || String(e)) + '). Nada foi sobrescrito.' };
    }
  }

  const lines = [newCsv.header.map(csvEscape).join(',')];
  for (const row of outRows) {
    lines.push(newCsv.header.map(function (col) { return csvEscape(row[col]); }).join(','));
  }
  try {
    fs.mkdirSync(path.dirname(path.resolve(outCsvPath)), { recursive: true });
    fs.writeFileSync(outCsvPath, lines.join('\n') + '\n', 'utf8');
  } catch (e) {
    return { ok: false, message: 'Não consegui gravar o CSV de trabalho em "' + outCsvPath + '": ' + (e.message || String(e)) };
  }

  const duplicateKeys = [];
  oldCsv.duplicateKeys.concat(newCsv.duplicateKeys).forEach(function (k) {
    if (duplicateKeys.indexOf(k) < 0) duplicateKeys.push(k);
  });

  const result = {
    ok: true,
    counts: counts,
    outPath: outCsvPath,
    removedSamples: removedSamples,
    duplicateKeys: duplicateKeys
  };
  if (backupPath) result.backupPath = backupPath;
  return result;
}

module.exports = {
  compareCsvFiles: compareCsvFiles,
  readCsvForCompare: readCsvForCompare,
  datedBackupPath: datedBackupPath
};
