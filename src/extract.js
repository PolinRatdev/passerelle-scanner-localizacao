'use strict';
/* Extração de textos — Passerelle v3.0.0.
   Módulo PURO em Node (sem Electron): chama o UEExtractor (SolicenTEAM,
   .NET 10, UE 4.0–6.0, licença MIT) para extrair os textos de jogos
   Unreal Engine (.locres, DataTable, StringTable) para um CSV
   (key,source,Translation), pronto para localizar.
   O UEExtractor.exe vem EMBUTIDO no aplicativo (pasta tools/UEExtractor,
   v1.0.8.8, baixado da release oficial no GitHub — ver LEIA-ME.txt).
   Ele é um programa Windows/.NET: NÃO pode ser executado nesta VM Linux;
   a execução real só é confirmada num PC Windows real.
   A chamada ao .exe fica isolada aqui (runExtraction, com spawn
   injetável) para os testes poderem simulá-la (mock) sem o binário. */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
/* Parser CSV multilinha de verdade (sem ciclo: textfiles não importa
   extract). Campo com quebra de linha dentro de aspas é comum em texto
   de jogo e o parser por linha antigo partia a linha em duas. */
const parseCsvText = require('./textfiles').parseCsvText;
const toolmanager = require('./toolmanager');

const UEEXTRACTOR_VERSION = '1.0.8.8';
const UEEXTRACTOR_RELEASES_URL = 'https://github.com/SolicenTEAM/UEExtractor/releases';
const UEEXTRACTOR_RELEASE_URL = 'https://github.com/SolicenTEAM/UEExtractor/releases/tag/v.1.0.8.8';
const UEEXTRACTOR_ZIP_SHA256 = '8f76b455553e9a75c4070eae68eb95f24f461934f0769ed36b8505b5e4dbce93';
const DOTNET_URL = 'https://dotnet.microsoft.com/download/dotnet/10.0';

function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }

/* Onde o UEExtractor.exe pode estar:
   1. embutido no app: <appDir>/tools/UEExtractor/UEExtractor.exe
   2. solto ao lado do app: <appDir>/UEExtractor.exe (o usuário baixou
      da release oficial e colocou na pasta do aplicativo) */
function findUEExtractor(appDir) {
  // v4.0.0: ferramenta baixada mora em userData/tools — toolmanager sabe.
  try {
    const viaManager = toolmanager.findToolExe(appDir, 'ueextractor');
    if (viaManager && viaManager.found) return viaManager;
  } catch (e) { /* cai para os candidatos legados */ }
  const candidates = [
    path.join(appDir, 'tools', 'UEExtractor', 'UEExtractor.exe'),
    path.join(appDir, 'UEExtractor.exe')
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return { found: true, exePath: p, bundled: p.indexOf(path.join('tools', 'UEExtractor')) >= 0 };
      }
    } catch (e) { /* ignora */ }
  }
  return { found: false, exePath: null, bundled: false };
}

/* A extração com UEExtractor só funciona para jogos Unreal Engine. */
function isExtractable(engineName) {
  return engineName === 'Unreal Engine';
}

/* ---------- Diagnóstico e abrir pasta (v1.3.1) ----------
   Nunca falhar em silêncio: as falhas devolvem o `log` (últimas
   linhas da saída do extrator) para a interface mostrar e a pessoa usuária
   poder copiar e guardar este relatório. O botão "Abrir pasta do CSV"
   nunca fica sem fazer nada: se o CSV existir, revela o arquivo; se
   não existir, abre a pasta extracoes mesmo assim. */
function tailText(s, maxChars) {
  const t = String(s || '');
  if (t.length <= maxChars) return t;
  return '…(cortado)…\n' + t.slice(-maxChars);
}
function resolveOpenTarget(dir, csvPath) {
  const folder = path.resolve(dir || '');
  if (csvPath) {
    try {
      if (fs.existsSync(csvPath) && fs.statSync(csvPath).isFile()) {
        return { action: 'reveal', path: csvPath, folder: folder };
      }
    } catch (e) { /* ignora */ }
  }
  return { action: 'open', path: folder, folder: folder };
}

/* ---------- Leitura do CSV LocresCSV (key,source,Translation) ----------
   O UEExtractor escapa os campos de forma consistente (vírgulas e aspas
   dentro do texto vêm entre aspas duplas, com "" para aspas literais).
   Conta as linhas de texto extraídas e devolve algumas amostras. */
function parseCSVLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { fields.push(cur); cur = ''; }
    else cur += ch;
  }
  fields.push(cur);
  return fields;
}

function parseUEExtractorCSV(csvText) {
  const table = parseCsvText(String(csvText || ''))
    .filter(function (row) { return row.some(function (c) { return String(c || '').trim().length > 0; }); });
  if (!table.length) return { total: 0, rows: [], samples: [] };
  // Primeira linha é o cabeçalho (key,source,Translation) — pula se for.
  let start = 0;
  const head = table[0].map(function (f) { return String(f || '').trim().toLowerCase(); });
  const sourceIdx = head.indexOf('source');
  const translationIdx = head.indexOf('translation');
  if (head[0] === 'key' && sourceIdx >= 0) start = 1;
  const rows = [];
  for (let i = start; i < table.length; i++) {
    const f = table[i];
    if (f.length < 2) continue;
    rows.push({
      key: (f[0] || '').trim(),
      source: f[start ? sourceIdx : 1] || '',
      translation: f[start && translationIdx >= 0 ? translationIdx : 2] || ''
    });
  }
  return {
    total: rows.length,
    rows: rows,
    samples: rows.filter(function (r) { return r.source.trim().length > 0; }).slice(0, 5).map(function (r) { return r.source; })
  };
}

/* ---------- Proteção do CSV já traduzido (v3.0.0, P0) ----------
   Reextrair NUNCA apaga tradução em silêncio: se o CSV de saída já
   existe e tem a coluna Translation preenchida, uma cópia datada de
   segurança é gerada ANTES de sobrescrever e o caminho volta no
   resultado (campo csvBackup + aviso) para a tela mostrar. */
function backupTranslatedCsv(csvPath) {
  let text;
  try {
    if (!fs.existsSync(csvPath) || !fs.statSync(csvPath).isFile()) return null;
    text = fs.readFileSync(csvPath, 'utf8');
  } catch (e) { return null; }
  let table;
  try { table = parseCsvText(text); } catch (e) { return null; }
  if (!table.length) return null;
  const header = table[0].map(function (h) { return String(h || '').trim().toLowerCase(); });
  const idx = header.indexOf('translation');
  if (idx < 0) return null;
  const filled = table.slice(1).some(function (row) {
    return row[idx] != null && String(row[idx]).trim() !== '';
  });
  if (!filled) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = path.extname(csvPath);
  const base = csvPath.slice(0, csvPath.length - ext.length);
  let backupPath = base + '.seguranca-' + stamp + ext;
  let n = 2;
  while (fs.existsSync(backupPath)) { backupPath = base + '.seguranca-' + stamp + '-' + n + ext; n++; }
  fs.copyFileSync(csvPath, backupPath);
  return backupPath;
}
function csvBackupWarning(backupPath) {
  return backupPath
    ? 'O CSV anterior já tinha tradução preenchida: guardei uma cópia de segurança em ' + backupPath + ' antes de gerar o novo. Próximo passo: compare as versões na aba Projeto para reaproveitar a tradução antiga.'
    : null;
}

/* ---------- Classificação de erros em linguagem simples ----------
   Recebe o que o processo devolveu (código de saída, stderr, erro de
   spawn) e devolve um tipo conhecido + mensagem para o usuário.
   Tipos: missing-exe | dotnet-missing | cannot-run | usmap-missing |
   aes | no-texts | unknown. */
function classifyExtractError(info) {
  info = info || {};
  const code = info.code;
  const err = info.spawnError;
  const out = String((info.stderr || '') + '\n' + (info.stdout || ''));

  if (err) {
    if (err.code === 'ENOENT') {
      return { kind: 'missing-exe',
        message: 'O UEExtractor.exe não foi encontrado na pasta do aplicativo. Baixe-o na página oficial (GitHub do SolicenTEAM) e coloque o UEExtractor.exe na pasta do aplicativo, ou baixe de novo o aplicativo (versão atual v4.1.0) e tente outra vez.' };
    }
    if (err.code === 'ENOEXEC' || err.code === 'EACCES') {
      return { kind: 'cannot-run',
        message: 'Não foi possível executar o UEExtractor neste sistema. O extrator é um programa de Windows — ele só roda no Windows com o .NET 10 instalado.' };
    }
    return { kind: 'unknown', message: 'Não consegui iniciar o extrator: ' + (err.message || String(err)) };
  }

  // .NET 10 ausente: o host do .NET sai com 0x80008096 e avisa no stderr.
  if (code === 2147450774 || code === -2147450730 ||
      /you must install \.net/i.test(out) ||
      /framework.*microsoft\.netcore\.app.*was not found/i.test(out) ||
      /it was not possible to find any compatible framework version/i.test(out)) {
    return { kind: 'dotnet-missing',
      message: 'Falta o .NET 10 no computador. O UEExtractor precisa do runtime .NET 10 da Microsoft para rodar. Instale o ".NET Runtime 10.0" na página oficial da Microsoft e tente de novo.' };
  }

  // .usmap ausente (jogos IoStore/UE5): o CUE4Parse não consegue ler os
  // nomes dos arquivos sem o mapa de assets.
  if (/usmap/i.test(out) && /(not found|could not|missing|failed|unable|no mapping|mapping)/i.test(out)) {
    return { kind: 'usmap-missing',
      message: 'Falta o arquivo .usmap deste jogo para ler os nomes dos arquivos. Gere-o a partir da sua própria instalação com uma ferramenta de mapeamento, ou use um arquivo que o desenvolvedor publique para esse fim; coloque-o na pasta principal do jogo e tente de novo.' };
  }

  // AES: pacote criptografado sem chave.
  if (/aes/i.test(out) && /(key|encrypt|decrypt)/i.test(out)) {
    return { kind: 'aes',
      message: 'Os arquivos deste jogo estão cifrados (AES). O Passerelle não obtém nem distribui chaves: se você tem a chave da sua própria cópia por meios legítimos (por exemplo, fornecida pelo desenvolvedor para modding), cole-a no campo "Chave AES (opcional)" e tente de novo; sem ela, esta etapa não continua.' };
  }

  return { kind: 'unknown',
    message: 'O extrator terminou com erro (código ' + (code == null ? '?' : code) + '). ' +
      (out.trim() ? 'Última mensagem dele: ' + out.trim().slice(-300) : 'Ele não deixou nenhuma mensagem.') };
}

/* ---------- Execução da extração ----------
   opts: { exePath, gameFolder, outDir, extraArgs?, spawn? }
   - spawn: função compatível com child_process.spawn (injetável p/ testes).
   - Saída: <outDir>/<nome-do-jogo>_locres.csv (caminho fixo por jogo,
     para a mesclagem automática do UEExtractor funcionar nas próximas
     extrações do mesmo jogo).
   - onProgress(p): { phase: 'starting'|'running'|'done'|'error', message }
   Retorna { ok, csvPath, total, samples, bytes } ou
   { ok:false, kind, message }. */
function runExtraction(opts, onProgress) {
  opts = opts || {};
  const spawnFn = opts.spawn || childProcess.spawn;
  const gameFolder = path.resolve(opts.gameFolder || '');
  const gameName = path.basename(gameFolder);
  const outDir = path.resolve(opts.outDir || process.cwd());
  const csvPath = path.join(outDir, safeName(gameName) + '_locres.csv');
  const exePath = opts.exePath;

  function progress(phase, message) {
    if (typeof onProgress === 'function') { try { onProgress({ phase: phase, message: message }); } catch (e) { /* ignora */ } }
  }

  return new Promise(function (resolve) {
    if (!exePath || !fs.existsSync(exePath)) {
      return resolve({ ok: false, kind: 'missing-exe',
        message: 'O UEExtractor.exe não foi encontrado na pasta do aplicativo. Baixe-o na página oficial (GitHub do SolicenTEAM) e coloque o UEExtractor.exe na pasta do aplicativo, ou baixe de novo o aplicativo (versão atual v4.1.0) e tente outra vez.' });
    }
    if (!gameFolder || !fs.existsSync(gameFolder) || !fs.statSync(gameFolder).isDirectory()) {
      return resolve({ ok: false, kind: 'unknown', message: 'Pasta do jogo não encontrada: ' + (opts.gameFolder || '(nenhuma)') });
    }
    try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {
      return resolve({ ok: false, kind: 'unknown', message: 'Não consegui criar a pasta de saída: ' + outDir });
    }

    // P0: cópia de segurança do CSV traduzido ANTES de o extrator
    // sobrescrever, e mtime de antes para provar que o CSV é novo.
    let csvBackup = null;
    try { csvBackup = backupTranslatedCsv(csvPath); } catch (e) {
      return resolve({ ok: false, kind: 'unknown', log: '',
        message: 'O CSV anterior já tem tradução preenchida e não consegui guardar a cópia de segurança dele, então não rodei a extração para não apagar seu trabalho. Confira o espaço em disco e as permissões da pasta de extrações e tente de novo.' });
    }
    let mtimeBefore = null;
    try { mtimeBefore = fs.statSync(csvPath).mtimeMs; } catch (e) { mtimeBefore = null; }
    progress('starting', 'Iniciando a extração…');
    // UEExtractor.exe <pasta_do_jogo> [saida.csv] --auto-exit
    // (--auto-exit: sai sozinho ao terminar, sem esperar tecla.)
    const args = [gameFolder, csvPath, '--auto-exit'].concat(opts.extraArgs || []);
    let child;
    try {
      child = spawnFn(exePath, args, { windowsHide: true });
    } catch (e) {
      return resolve({ ok: false, kind: 'cannot-run', message: 'Não consegui iniciar o extrator: ' + (e.message || String(e)) });
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    function finish(result) { if (!settled) { settled = true; resolve(result); } }
    if (child.stdout && typeof child.stdout.on === 'function') {
      child.stdout.on('data', function (d) {
        stdout += d.toString();
        if (stdout.length > 200000) stdout = stdout.slice(-200000);
        progress('running', 'Extraindo textos… isso pode levar alguns minutos num jogo grande.');
      });
    }
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', function (d) {
        stderr += d.toString();
        if (stderr.length > 200000) stderr = stderr.slice(-200000);
      });
    }
    if (typeof child.on === 'function') {
      child.on('error', function (e) {
        const c = classifyExtractError({ spawnError: e });
        progress('error', c.message);
        finish({ ok: false, kind: c.kind, message: c.message, log: '' });
      });
      child.on('close', function (code) {
        // Log de diagnóstico (últimas linhas da saída do extrator):
        // vai junto em qualquer falha, para nunca falhar em silêncio.
        const log = tailText(((stderr || '') + '\n' + (stdout || '')).trim(), 2000);
        if (code !== 0) {
          const c = classifyExtractError({ code: code, stdout: stdout, stderr: stderr });
          progress('error', c.message);
          return finish({ ok: false, kind: c.kind, message: c.message, code: code, log: log });
        }
        let parsed;
        try {
          // P0 ("Pronto!" precisa de prova): código 0 sem CSV novo não
          // é sucesso — o CSV antigo não conta como resultado desta
          // execução.
          let mtimeAfter = null;
          try { mtimeAfter = fs.statSync(csvPath).mtimeMs; } catch (e) { mtimeAfter = null; }
          if (mtimeAfter != null && mtimeBefore != null && mtimeAfter <= mtimeBefore) {
            progress('error', 'O extrator terminou sem gerar um CSV novo.');
            return finish({ ok: false, kind: 'no-new-csv', csvPath: csvPath, log: log, csvBackup: csvBackup,
              warning: csvBackupWarning(csvBackup),
              message: 'O extrator terminou com código 0, mas não gerou um CSV novo — o arquivo que já estava na pasta é de uma extração anterior e não conta como resultado. Confira se a pasta escolhida é mesmo a do jogo instalado e tente de novo; se repetir, copie os detalhes e guarde este relatório.' });
          }
          if (!fs.existsSync(csvPath)) {
            progress('error', 'O extrator terminou, mas não gerou o CSV — nenhum texto foi encontrado neste jogo.');
            return finish({ ok: false, kind: 'no-texts', csvPath: csvPath, log: log,
              message: 'O extrator terminou, mas não gerou o CSV — nenhum texto foi encontrado neste jogo. Confira se a pasta escolhida é mesmo a do jogo instalado.' });
          }
          parsed = parseUEExtractorCSV(fs.readFileSync(csvPath, 'utf8'));
        } catch (e) {
          return finish({ ok: false, kind: 'unknown', message: 'O CSV foi gerado, mas não consegui lê-lo: ' + (e.message || String(e)), log: log });
        }
        if (!parsed.total) {
          progress('error', 'O CSV foi gerado, mas veio vazio — nenhum texto foi encontrado neste jogo.');
          return finish({ ok: false, kind: 'no-texts', csvPath: csvPath, log: log,
            message: 'O CSV foi gerado, mas veio vazio — nenhum texto foi encontrado neste jogo.' });
        }
        let bytes = 0;
        try { bytes = fs.statSync(csvPath).size; } catch (e) { /* ignora */ }
        progress('done', 'Extração concluída: ' + parsed.total + ' texto(s).');
        finish({ ok: true, csvPath: csvPath, total: parsed.total, samples: parsed.samples, bytes: bytes,
          csvBackup: csvBackup, warning: csvBackupWarning(csvBackup),
          nextStep: 'Próximo passo: preencha a coluna Translation do CSV (ou guarde o CSV para quem for traduzir) e depois confira o resultado na aba Projeto, cartão 2.' });
      });
    } else {
      finish({ ok: false, kind: 'unknown', message: 'O extrator não devolveu um processo válido (mock incompleto).' });
    }
  });
}

module.exports = {
  UEEXTRACTOR_VERSION: UEEXTRACTOR_VERSION,
  UEEXTRACTOR_RELEASES_URL: UEEXTRACTOR_RELEASES_URL,
  UEEXTRACTOR_RELEASE_URL: UEEXTRACTOR_RELEASE_URL,
  UEEXTRACTOR_ZIP_SHA256: UEEXTRACTOR_ZIP_SHA256,
  DOTNET_URL: DOTNET_URL,
  findUEExtractor: findUEExtractor,
  isExtractable: isExtractable,
  parseUEExtractorCSV: parseUEExtractorCSV,
  parseCSVLine: parseCSVLine,
  classifyExtractError: classifyExtractError,
  runExtraction: runExtraction,
  resolveOpenTarget: resolveOpenTarget,
  backupTranslatedCsv: backupTranslatedCsv,
  parseCsvText: parseCsvText
};
