'use strict';
/* Extração dos DIÁLOGOS — Passerelle v1.3 (fase 3).
   Os diálogos da história de um jogo Unreal quase nunca vivem no
   .locres (que só guarda interface/menus): eles vivem dentro dos
   arquivos .uasset/.uexp/.umap de diálogo, empacotados nos contêineres
   (.utoc/.ucas do IoStore ou .pak clássico). Este módulo faz o pipeline
   completo, em 3 passos, com ferramentas de linha de comando embutidas
   no aplicativo (pasta tools/, baixadas SÓ das releases oficiais no
   GitHub — ver LEIA-ME.txt):
     1. retoc to-legacy (só para jogos IoStore): converte os contêineres
        .utoc/.ucas (+ .pak) num .pak legado com os .uasset/.uexp dentro.
        (trumank/retoc v0.1.5, licença MIT)
     2. repak unpack: tira os .uasset/.uexp/.umap de dentro do .pak
        legado (ou direto dos .pak do jogo, se não for IoStore).
        (trumank/repak v0.2.3, licença dupla MIT + Apache-2.0)
     3. UE4TextExtractor: lê os textos localizáveis dos .uasset/.uexp/
        .umap e gera um .txt com a origem de cada texto (-src).
        (VD42/UE4TextExtractor 0.25, licença MIT NON-AI)
   O .txt é convertido para o mesmo formato de CSV da extração v1.2
   (key,source,Translation) com uma 4ª coluna "origem" (o arquivo
   .uasset de onde o texto veio) — o CSV final é o arquivo que a Polin
   usa para localizar.
   Tudo é Windows/.NET ou Windows nativo: NÃO pode ser executado nesta
   VM Linux; a execução real só é confirmada num PC Windows real. As
   chamadas ficam isoladas aqui (runDialogueExtraction, com spawn
   injetável) para os testes poderem simulá-las (mock) sem os binários.
   ATENÇÃO — espaço em disco: o pipeline cria intermediários grandes
   (o .pak legado tem ~o tamanho do jogo + a pasta desempacotada tem
   ~o tamanho do jogo de novo). O app avisa antes de começar e oferece
   um botão para apagar os intermediários depois (o CSV final fica). */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const toolmanager = require('./toolmanager');

const RETOC_VERSION = '0.1.5';
const RETOC_RELEASES_URL = 'https://github.com/trumank/retoc/releases';
const RETOC_ZIP_SHA256 = 'cc036b06ad3bdcf7003690b00d82719980c374e48a95bf0654f9959148d263aa';
const REPAK_VERSION = '0.2.3';
const REPAK_RELEASES_URL = 'https://github.com/trumank/repak/releases';
const REPAK_ZIP_SHA256 = '6720d602144d75df477a99d5bedb6ea780997546afc335901d4937cafeaa73fa';
const TEXTEXTRACTOR_VERSION = '0.25';
const TEXTEXTRACTOR_RELEASES_URL = 'https://github.com/VD42/UE4TextExtractor/releases';
const TEXTEXTRACTOR_SHA256 = '2797b731997bf4284d32d1dc7d07579c32fc51acfe2c2fef1092e24363f6b073';

function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }

/* Onde as ferramentas de diálogo podem estar:
   1. embutidas no app: <appDir>/tools/<nome>/<exe>
   2. soltas ao lado do app: <appDir>/<exe> (o usuário baixou da
      release oficial e colocou na pasta do aplicativo) */
const TOOL_DEFS = [
  { id: 'retoc', file: 'retoc.exe', dir: 'retoc', version: RETOC_VERSION, releasesUrl: RETOC_RELEASES_URL },
  { id: 'repak', file: 'repak.exe', dir: 'repak', version: REPAK_VERSION, releasesUrl: REPAK_RELEASES_URL },
  { id: 'textextractor', file: 'UE4TextExtractor.exe', dir: 'UE4TextExtractor', version: TEXTEXTRACTOR_VERSION, releasesUrl: TEXTEXTRACTOR_RELEASES_URL }
];

function findDialogueTools(appDir) {
  const tools = {};
  TOOL_DEFS.forEach(function (def) {
    // v4.0.0: ferramenta baixada mora em userData/tools — toolmanager sabe.
    try {
      const viaManager = toolmanager.findToolExe(appDir, def.id);
      if (viaManager && viaManager.found) {
        tools[def.id] = viaManager;
        tools[def.id].version = def.version;
        tools[def.id].releasesUrl = def.releasesUrl;
        return;
      }
    } catch (e) { /* cai para os candidatos legados */ }
    const candidates = [
      path.join(appDir, 'tools', def.dir, def.file),
      path.join(appDir, def.file)
    ];
    let found = null;
    for (const p of candidates) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          found = { found: true, exePath: p, bundled: p.indexOf(path.join('tools', def.dir)) >= 0 };
          break;
        }
      } catch (e) { /* ignora */ }
    }
    tools[def.id] = found || { found: false, exePath: null, bundled: false };
    tools[def.id].version = def.version;
    tools[def.id].releasesUrl = def.releasesUrl;
  });
  tools.allFound = TOOL_DEFS.every(function (def) { return tools[def.id].found; });
  return tools;
}

/* A extração de diálogos só funciona para jogos Unreal Engine. */
function isDialogueExtractable(engineName) {
  return engineName === 'Unreal Engine';
}

/* ---------- Localização da pasta Content/Paks ----------
   A partir do relatório do scan: pega a pasta do primeiro candidato
   cujo caminho contenha Content/Paks. Sem relatório, procura uma
   pasta Content/Paks dentro da pasta do jogo (até 3 níveis). */
function findPaksFolder(gameFolder, report) {
  if (report && Array.isArray(report.candidates)) {
    for (const c of report.candidates) {
      const rel = String(c.rel || '').replace(/\\/g, '/');
      const idx = rel.toLowerCase().indexOf('content/paks');
      if (idx >= 0) {
        return path.join(path.resolve(gameFolder), rel.slice(0, idx) + 'Content/Paks');
      }
    }
  }
  const root = path.resolve(gameFolder || '');
  const found = [];
  (function walk(dir, depth) {
    if (depth > 3 || found.length) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (e.name.toLowerCase() === 'content') {
        const paks = path.join(p, 'Paks');
        try { if (fs.existsSync(paks) && fs.statSync(paks).isDirectory()) { found.push(paks); return; } } catch (err) { /* ignora */ }
      }
      walk(p, depth + 1);
    }
  })(root, 0);
  return found.length ? found[0] : null;
}

/* O jogo usa IoStore (.utoc/.ucas)? Se sim, precisa do retoc antes
   do repak; se for só .pak clássico, o repak desempacota direto. */
function isIoStore(report) {
  if (!report || !Array.isArray(report.candidates)) return false;
  return report.candidates.some(function (c) {
    const ext = String(c.ext || '').toLowerCase();
    return ext === '.utoc' || ext === '.ucas';
  });
}

/* .pak legados na pasta Paks (para desempacotar direto quando não é
   IoStore). Ignora o CrashReportClient — não é texto do jogo. */
function listLegacyPaks(paksFolder) {
  let entries;
  try { entries = fs.readdirSync(paksFolder, { withFileTypes: true }); } catch (e) { return []; }
  return entries
    .filter(function (e) { return e.isFile() && e.name.toLowerCase().endsWith('.pak'); })
    .map(function (e) { return path.join(paksFolder, e.name); })
    .filter(function (p) { return p.toLowerCase().indexOf('crashreportclient') < 0; });
}

/* ---------- Leitura do .txt do UE4TextExtractor ----------
   Formato (documentado nas notas da release oficial):
     =>{}                              início do arquivo
     =># caminho\do\arquivo.uexp       comentário: os textos abaixo
                                        vieram deste arquivo
     =>[CHAVE32HEX][CRCDECIMAL]        cabeçalho de uma entrada
     <texto>                           o texto original (pode ocupar
                                        várias linhas, até o próximo =>)
     =>{[END]}                         fim do arquivo
   A chave (32 hex) é o identificador do texto; a origem é o arquivo
   do último comentário =>#. Entradas com texto vazio são ignoradas;
   chaves repetidas são deduplicadas (fica a primeira ocorrência). */
function parseUE4TextExtractorTxt(txt) {
  // A codificação (UTF-8 ou UTF-16LE) já foi resolvida por
  // readTextFileSmart antes de chegar aqui; aqui só tira o BOM.
  let text = String(txt || '').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const rows = [];
  const seen = {};
  let file = '';
  let current = null;
  function flush() {
    if (!current) return;
    const source = current.lines.join('\n').replace(/\s+$/, '');
    if (source.trim().length > 0 && !seen[current.key]) {
      seen[current.key] = true;
      rows.push({ key: current.key, source: source, file: current.file });
    }
    current = null;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.indexOf('=>') === 0) {
      flush();
      if (line.indexOf('=>#') === 0) {
        file = line.slice(3).trim();
      } else if (line.indexOf('=>{') === 0) {
        // =>{} (início) ou =>{[END]} (fim): nada a fazer.
      } else {
        const m = line.match(/^\s*=>\[([0-9A-Fa-f]{32})\]\[(\d+)\]/);
        if (m) current = { key: m[1].toUpperCase(), crc: m[2], file: file, lines: [] };
        // Linha => desconhecida: ignora.
      }
    } else if (current) {
      current.lines.push(line);
    }
  }
  flush();
  return {
    total: rows.length,
    rows: rows,
    files: Object.keys(rows.reduce(function (acc, r) { acc[r.file || '(sem origem)'] = true; return acc; }, {})).length,
    samples: rows.filter(function (r) { return r.source.trim().length > 0; }).slice(0, 5).map(function (r) { return r.source; })
  };
}

/* ---------- CSV de diálogos (mesmo formato do CSV de .locres) ----------
   Colunas: key,source,Translation,origem — as 3 primeiras são iguais
   às do CSV do UEExtractor; a 4ª diz de qual .uasset o texto veio. */
function csvEscape(field) {
  const s = String(field == null ? '' : field);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function dialoguesToCSV(parsed) {
  const rows = (parsed && parsed.rows) || [];
  const out = ['key,source,Translation,origem'];
  rows.forEach(function (r) {
    out.push([csvEscape(r.key), csvEscape(r.source), '', csvEscape(r.file || '')].join(','));
  });
  return out.join('\r\n') + '\r\n';
}

/* ---------- Leitura de arquivo de texto (UTF-8 ou UTF-16LE) ---------- */
function readTextFileSmart(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.toString('utf16le').replace(/^\uFEFF/, '');
  if (buf.indexOf(0) >= 0 && buf.indexOf(0) < 2000) {
    // Muitos NULs no começo = quase certo UTF-16LE sem BOM.
    let nulCount = 0;
    for (let i = 0; i < Math.min(buf.length, 2000); i++) { if (buf[i] === 0) nulCount++; }
    if (nulCount > 100) return buf.toString('utf16le').replace(/^\uFEFF/, '');
  }
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

/* ---------- Classificação de erros em linguagem simples ----------
   step: 'retoc' | 'repak' | 'textextractor' | 'setup' | 'csv'
   Tipos: missing-tool | cannot-run | aes | no-paks | no-uasset |
   no-dialogues | disk-space | unknown. */
function classifyDialogueError(info, step) {
  info = info || {};
  const err = info.spawnError;
  const out = String((info.stderr || '') + '\n' + (info.stdout || ''));
  const where = step === 'retoc' ? 'o retoc (conversão IoStore → .pak legado)'
    : step === 'repak' ? 'o repak (desempacotar o .pak)'
    : step === 'textextractor' ? 'o UE4TextExtractor (ler os textos dos .uasset)'
    : 'a extração de diálogos';

  if (err) {
    if (err.code === 'ENOENT') {
      return { kind: 'missing-tool',
        message: 'A ferramenta de diálogos não foi encontrada na pasta do aplicativo (' + where + '). Baixe-a na página oficial no GitHub (botões abaixo) ou baixe de novo o aplicativo (versão atual v4.1.0).' };
    }
    if (err.code === 'ENOEXEC' || err.code === 'EACCES') {
      return { kind: 'cannot-run',
        message: 'Não foi possível executar ' + where + ' neste sistema. As ferramentas de diálogo são programas de Windows — elas só rodam no Windows.' };
    }
    return { kind: 'unknown', message: 'Não consegui iniciar ' + where + ': ' + (err.message || String(err)) };
  }

  if (/aes/i.test(out) && /(key|encrypt|decrypt|0x[0-9a-f]{8,})/i.test(out)) {
    return { kind: 'aes',
      message: 'Os arquivos deste jogo estão cifrados (AES). O Passerelle não obtém nem distribui chaves: se você tem a chave da sua própria cópia por meios legítimos (por exemplo, fornecida pelo desenvolvedor para modding), cole-a no campo "Chave AES (opcional)" e tente de novo; sem ela, esta etapa não continua.' };
  }
  if (/usmap/i.test(out) && /(not found|could not|missing|failed|unable|no mapping|mapping)/i.test(out)) {
    return { kind: 'usmap-missing',
      message: 'Falta o arquivo .usmap deste jogo para ler os nomes dos arquivos. Gere-o a partir da sua própria instalação com uma ferramenta de mapeamento, ou use um arquivo que o desenvolvedor publique para esse fim; coloque-o na pasta principal do jogo e tente de novo.' };
  }
  if (/not enough space|no space left|disk full|espaço insuficiente/i.test(out)) {
    return { kind: 'disk-space',
      message: 'Faltou espaço em disco para os arquivos intermediários da extração de diálogos. Libere espaço (a extração cria uma cópia grande do jogo desempacotado) e tente de novo.' };
  }

  // v1.3.2: o UE4TextExtractor 0.25 quebra com 3221226505
  // (0xC0000409, STATUS_STACK_BUFFER_OVERRUN) ao varrer certos
  // .uasset — num jogo comercial foram os de áudio do Wwise. É um crash
  // DENTRO da ferramenta, não um erro de uso: a extração por pasta
  // (v1.3.2) isola a pasta que quebra e continua nas demais.
  if (step === 'textextractor' && info.code === 3221226505) {
    return { kind: 'unknown',
      message: 'O UE4TextExtractor quebrou (código 3221226505 — erro de memória dentro da ferramenta) ao ler os arquivos desta pasta. ' +
        (out.trim() ? 'Última mensagem da ferramenta: ' + out.trim().slice(-300) : 'A ferramenta não deixou nenhuma mensagem.') };
  }

  return { kind: 'unknown',
    message: 'O passo falhou em ' + where + ' (código ' + (info.code == null ? '?' : info.code) + '). ' +
      (out.trim() ? 'Última mensagem da ferramenta: ' + out.trim().slice(-300) : 'A ferramenta não deixou nenhuma mensagem.') };
}

/* ---------- Execução de uma ferramenta (spawn com Promise) ----------
   Cada passo guarda código de saída + as últimas linhas de stdout e
   stderr. NUNCA falhar em silêncio (v1.3.1): quando algo dá errado, o
   log do passo que falhou volta no resultado (campo `log`) e a
   interface mostra um botão "Copiar detalhes" para a pessoa usuária guardar o
   log. A pasta de trabalho é mantida após uma falha
   (nada é apagado automaticamente) para permitir o diagnóstico.
   v1.3.2 — o UE4TextExtractor 0.25 quebra (código 3221226505,
   STATUS_STACK_BUFFER_OVERRUN) ao varrer os .uasset de áudio do
   Wwise (XYZ\Content\WwiseAudio\Localized\en-US\Media\*.uasset):
   são invólucros de áudio, sem texto localizável. Por isso o passo 3
   agora roda o extrator UMA VEZ POR PASTA DE CONTEÚDO (subpastas
   imediatas de <raiz>/Content), PULA qualquer pasta WwiseAudio
   (qualquer nível, sem diferenciar maiúsculas) e CONTINUA nas demais
   pastas se uma delas quebrar — os .txt de cada pasta são mesclados
   num único dialogos.txt e convertidos para o CSV. Pastas de
   conteúdo sem nenhum .uasset/.uexp/.umap também são puladas (não
   há texto nelas). Se não houver nenhuma pasta de conteúdo (jogo
   com estrutura diferente), cai no comportamento antigo: uma única
   passada na pasta desempacotada inteira. */
function tailText(s, maxChars) {
  const t = String(s || '');
  if (t.length <= maxChars) return t;
  return '…(cortado)…\n' + t.slice(-maxChars);
}

/* Monta o log de diagnóstico a partir dos resultados dos passos já
   executados: código de saída + últimas linhas da saída de cada
   ferramenta. */
function buildStepLog(stepResults) {
  const lines = [];
  Object.keys(stepResults || {}).forEach(function (step) {
    const r = stepResults[step] || {};
    const out = tailText(((r.stderr || '') + '\n' + (r.stdout || '')).replace(/^\s+|\s+$/g, ''), 1500);
    lines.push('[' + step + '] código de saída: ' + (r.code == null ? '?' : r.code) +
      (r.spawnError ? ' (erro ao iniciar: ' + (r.spawnError.message || String(r.spawnError)) + ')' : ''));
    lines.push(out ? out : '(a ferramenta não deixou nenhuma mensagem)');
  });
  return lines.join('\n');
}

/* ---------- Abrir a pasta do CSV (o botão nunca fica sem fazer nada) --
   Se o CSV existir, o Explorador abre já com o arquivo selecionado;
   se não existir (a extração ainda não gerou nada), abre a pasta
   extracoes mesmo assim. */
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

function runTool(exePath, args, spawnFn, onData) {
  return new Promise(function (resolve) {
    let child;
    try {
      child = spawnFn(exePath, args, { windowsHide: true });
    } catch (e) {
      return resolve({ spawnError: e });
    }
    let stdout = '';
    let stderr = '';
    if (child.stdout && typeof child.stdout.on === 'function') {
      child.stdout.on('data', function (d) {
        stdout += d.toString();
        if (stdout.length > 200000) stdout = stdout.slice(-200000);
        if (typeof onData === 'function') { try { onData('stdout', d.toString()); } catch (e) { /* ignora */ } }
      });
    }
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', function (d) {
        stderr += d.toString();
        if (stderr.length > 200000) stderr = stderr.slice(-200000);
        if (typeof onData === 'function') { try { onData('stderr', d.toString()); } catch (e) { /* ignora */ } }
      });
    }
    if (typeof child.on === 'function') {
      child.on('error', function (e) { resolve({ spawnError: e }); });
      child.on('close', function (code) { resolve({ code: code, stdout: stdout, stderr: stderr }); });
    } else {
      resolve({ spawnError: new Error('O processo não devolveu um objeto válido (mock incompleto).') });
    }
  });
}

/* Conta os .uasset/.uexp/.umap de uma pasta (recursivo). */
function countAssetFiles(dir) {
  let count = 0;
  (function walk(d) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(uasset|uexp|umap)$/i.test(e.name)) count++;
    }
  })(dir);
  return count;
}

/* ---------- Pastas de conteúdo para o passo 3 (v1.3.2) ----------
   O UE4TextExtractor 0.25 quebra ao varrer os .uasset de áudio do
   Wwise (crash 3221226505): por isso o passo 3 roda o extrator uma
   vez por pasta de conteúdo, em vez de uma passada só na pasta
   desempacotada inteira.
   - Uma pasta é "de áudio" (e é PULADA) se qualquer parte do caminho
     dela for "WwiseAudio" (sem diferenciar maiúsculas, qualquer nível)
     — áudio não tem texto para traduzir.
   - Unidades: as subpastas imediatas de cada <raiz>/Content dentro da
     pasta desempacotada (ex.: XYZ/Content/Dialogue, Engine/Content/UI).
   - Arquivos .uasset/.uexp/.umap SOLTOS direto dentro de um Content
     (fora de qualquer subpasta) seriam perdidos pelas passadas por
     pasta: eles são copiados para uma pasta de apoio dentro do
     workDir (soltos-<raiz>-Content/) e viram uma unidade própria.
   - Pastas de conteúdo sem nenhum .uasset/.uexp/.umap são puladas
     (não há texto nelas — ex.: só texturas ou fontes).
   - Se não houver nenhuma pasta de conteúdo (jogo com estrutura
     diferente, ex.: assets direto na raiz), volta ao comportamento
     antigo: uma única passada na pasta desempacotada inteira
     (fallback: true).
   Retorna { units, skipped, fallback }:
   - units: [{ dir, rel, label }] — rel é relativo à pasta
     desempacotada; label é o nome mostrado na interface e no log.
   - skipped: [{ rel, reason }] — pastas puladas (áudio ou sem assets). */
const SKIPPED_AUDIO_DIR = 'wwiseaudio';

function isSkippedAudioDir(rel) {
  return String(rel || '').split(/[\\/]+/).some(function (part) {
    return part.toLowerCase() === SKIPPED_AUDIO_DIR;
  });
}

function listSubdirs(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  return entries.filter(function (e) { return e.isDirectory(); }).map(function (e) { return path.join(dir, e.name); });
}

function listLooseAssetFiles(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  return entries
    .filter(function (e) { return e.isFile() && /\.(uasset|uexp|umap)$/i.test(e.name); })
    .map(function (e) { return path.join(dir, e.name); });
}

function listExtractorFolders(unpackedDir, workDir) {
  const units = [];
  const skipped = [];
  const roots = listSubdirs(unpackedDir);
  roots.forEach(function (root) {
    const contentDir = path.join(root, 'Content');
    let isContent = false;
    try { isContent = fs.existsSync(contentDir) && fs.statSync(contentDir).isDirectory(); } catch (e) { /* não é */ }
    if (!isContent) return;
    const rootRel = path.relative(unpackedDir, root);
    listSubdirs(contentDir).forEach(function (sub) {
      const rel = path.relative(unpackedDir, sub);
      if (isSkippedAudioDir(rel)) {
        skipped.push({ rel: rel, reason: 'audio' });
        return;
      }
      if (!countAssetFiles(sub)) {
        skipped.push({ rel: rel, reason: 'sem-assets' });
        return;
      }
      units.push({ dir: sub, rel: rel, label: rel });
    });
    // Arquivos soltos direto no Content: copiados para uma pasta de
    // apoio (unidade própria) para não serem perdidos.
    const loose = listLooseAssetFiles(contentDir);
    if (loose.length) {
      const staging = path.join(workDir || '', 'soltos-' + safeName(rootRel) + '-Content');
      try {
        fs.mkdirSync(staging, { recursive: true });
        loose.forEach(function (f) { fs.copyFileSync(f, path.join(staging, path.basename(f))); });
        const rel = path.relative(unpackedDir, contentDir);
        units.push({ dir: staging, rel: rel, label: rel + ' (arquivos soltos)' });
      } catch (e) { /* sem a pasta de apoio, os soltos ficam de fora */ }
    }
  });
  if (!units.length) {
    // Sem pastas de conteúdo: comportamento antigo (uma passada só).
    return { units: [{ dir: unpackedDir, rel: '', label: '(pasta inteira)' }], skipped: skipped, fallback: true };
  }
  return { units: units, skipped: skipped, fallback: false };
}

/* Mescla os .txt de cada pasta num único texto no formato => do
   UE4TextExtractor, pronto para virar o dialogos.txt e o CSV.
   parts: [{ txt, unitRel }] — unitRel é o caminho da pasta relativo
   à pasta desempacotada ('' no modo fallback). As linhas de origem
   (=># arquivo.uexp) ganham o prefixo da pasta, para a coluna
   "origem" do CSV continuar dizendo onde cada fala mora de fato.
   As marcas =>{} e =>{[END]} de cada parte são descartadas; o texto
   mesclado ganha um só par delas. */
function mergeExtractorTxts(parts) {
  const lines = ['=>{}'];
  (parts || []).forEach(function (part) {
    let content;
    try { content = readTextFileSmart(part.txt); } catch (e) { return; }
    const prefix = part.unitRel ? String(part.unitRel).split(/[\\/]+/).join('\\') + '\\' : '';
    content.split(/\r?\n/).forEach(function (line) {
      if (line === '=>{}' || line === '=>{[END]}') return;
      if (line.indexOf('=>#') === 0 && prefix) {
        lines.push('=># ' + prefix + line.slice(3).trim());
      } else {
        lines.push(line);
      }
    });
  });
  lines.push('=>{[END]}');
  return lines.join('\n');
}

/* Estima o espaço livre (bytes) do disco onde fica o diretório.
   Melhor esforço: se não der para medir, devolve null. */
function freeSpaceBytes(dir) {
  try {
    if (typeof fs.statfsSync === 'function') {
      const s = fs.statfsSync(dir);
      return (s.bavail || 0) * (s.bsize || 0);
    }
  } catch (e) { /* sem suporte */ }
  return null;
}

/* ---------- Pipeline de extração de diálogos ----------
   opts: { tools, gameFolder, paksFolder, outDir, workDir, gameSize?,
           aesKey?, spawn? }
   - tools: resultado de findDialogueTools(appDir).
   - paksFolder: pasta Content/Paks do jogo (de findPaksFolder).
   - outDir: onde sai o CSV final <jogo>_dialogos.csv.
   - workDir: pasta dos intermediários (<jogo>_dialogos_work/):
     legacy.pak, unpacked/, dialogos.txt.
   - gameSize: tamanho total do jogo (do relatório) p/ checar espaço.
   - aesKey: chave AES opcional (hex com ou sem 0x, ou base64).
   - spawn: função compatível com child_process.spawn (injetável).
   onProgress(p): { phase, message } — phases: starting | retoc |
   repak | textextractor | csv | done | error.
   Retorna { ok, csvPath, total, samples, files, steps } ou
   { ok:false, kind, step, message }. */
/* ---------- Pré-requisitos comuns (diálogos e varredura profunda) ------
   Checa pasta do jogo, pasta Content/Paks e as 3 ferramentas de diálogo.
   Retorna { ok: true } ou a falha pronta (kind/step/message), no mesmo
   formato das outras falhas do pipeline. */
function checkDialoguePrereqs(opts) {
  opts = opts || {};
  const gameFolder = opts.gameFolder || '';
  const paksFolder = opts.paksFolder || '';
  const tools = opts.tools || {};
  const label = opts.contextLabel || 'a extração de diálogos';
  if (!gameFolder || !fs.existsSync(gameFolder)) {
    return { ok: false, kind: 'unknown', step: 'setup', message: 'Pasta do jogo não encontrada: ' + (gameFolder || '(nenhuma)') };
  }
  if (!paksFolder || !fs.existsSync(paksFolder)) {
    return { ok: false, kind: 'no-paks', step: 'setup',
      message: 'Não achei a pasta Content/Paks deste jogo. ' + (label === 'a varredura profunda' ? 'A varredura profunda precisa dela' : 'A extração de diálogos precisa dela') + ' — confira se a pasta escolhida é mesmo a do jogo Unreal instalado.' };
  }
  const missing = ['retoc', 'repak', 'textextractor'].filter(function (id) { return !(tools[id] && tools[id].found); });
  if (missing.length) {
    const names = { retoc: 'retoc.exe', repak: 'repak.exe', textextractor: 'UE4TextExtractor.exe' };
    return { ok: false, kind: 'missing-tool', step: 'setup',
      message: 'Falta uma ferramenta de diálogos na pasta do aplicativo: ' + missing.map(function (id) { return names[id]; }).join(', ') + '. Baixe-a na página oficial no GitHub (botões aqui na aba Unreal) ou baixe de novo o aplicativo (versão atual v4.1.0).' };
  }
  return { ok: true };
}

/* ---------- Preparar a pasta desempacotada (passos 1–2 do pipeline) -----
   v1.4: extraído do runDialogueExtraction para ser reutilizado pela
   varredura profunda (deepscan.js), que precisa dos mesmos .uasset
   desempacotados mas NÃO roda o UE4TextExtractor.
   opts: { tools, gameFolder, paksFolder, outDir, workDir, gameSize?,
           ioStore?, aesKey?, spawn?, contextLabel? }
   - contextLabel: texto usado na mensagem de falta de espaço
     ('a extração de diálogos' por padrão; 'a varredura profunda' na v1.4).
   Retorna { ok, unpackedDir, legacyPak, assetCount, ioStore, steps,
   stepResults } ou { ok:false, kind, step, message, log, stepResults }.
   Emite o progresso dos passos via onProgress, como antes. */
/* Frescor de arquivo (v3.0.0, P0): mtime antes × depois. Ferramenta
   que sai com código 0 sem reescrever a saída NÃO conta o arquivo
   antigo como resultado novo. */
function fileMtimeMs(filePath) {
  try { return fs.statSync(filePath).mtimeMs; } catch (e) { return null; }
}
function isFreshFile(filePath, mtimeBefore) {
  const after = fileMtimeMs(filePath);
  if (after == null) return false;
  if (mtimeBefore == null) return true;
  return after > mtimeBefore;
}

async function prepareUnpacked(opts, onProgress) {
  opts = opts || {};
  const spawnFn = opts.spawn || childProcess.spawn;
  const gameFolder = path.resolve(opts.gameFolder || '');
  const paksFolder = opts.paksFolder ? path.resolve(opts.paksFolder) : null;
  const outDir = path.resolve(opts.outDir || process.cwd());
  const workDir = path.resolve(opts.workDir || path.join(outDir, safeName(path.basename(gameFolder)) + '_dialogos_work'));
  const legacyPak = path.join(workDir, 'legacy.pak');
  const unpackedDir = path.join(workDir, 'unpacked');
  const tools = opts.tools || {};
  const aesKey = String(opts.aesKey || '').trim();
  const ioStore = !!opts.ioStore;
  const label = opts.contextLabel || 'a extração de diálogos';

  function progress(phase, message) {
    if (typeof onProgress === 'function') { try { onProgress({ phase: phase, message: message }); } catch (e) { /* ignora */ } }
  }

  // Espaço em disco (melhor esforço): intermediários ≈ 2× o jogo.
  if (opts.gameSize) {
    const free = freeSpaceBytes(outDir);
    if (free != null && free < opts.gameSize * 2) {
      return { ok: false, kind: 'disk-space', step: 'setup', stepResults: {}, log: '',
        message: 'Pouco espaço livre em disco para ' + label + ': ela cria intermediários grandes (o .pak legado + a pasta desempacotada, juntos ~2× o tamanho do jogo). Libere espaço e tente de novo.' };
    }
  }
  try {
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
  } catch (e) {
    return { ok: false, kind: 'unknown', step: 'setup', stepResults: {}, log: '', message: 'Não consegui criar a pasta de trabalho: ' + workDir };
  }

  const steps = {};
  const stepResults = {};

  // Passo 1 — retoc to-legacy (só IoStore): .utoc/.ucas → .pak legado.
  if (ioStore) {
    const legacyPakMtimeBefore = fileMtimeMs(legacyPak);
    progress('retoc', 'Passo 1 de 3: convertendo os contêineres IoStore (.utoc/.ucas) para .pak legado… isso pode levar vários minutos num jogo grande.');
    const args = [];
    if (aesKey) args.push('--aes-key', aesKey);
    args.push('to-legacy', paksFolder, legacyPak);
    const r1 = await runTool(tools.retoc.exePath, args, spawnFn);
    stepResults.retoc = r1;
    if (r1.spawnError || r1.code !== 0) {
      const c = classifyDialogueError(r1, 'retoc');
      progress('error', c.message);
      return { ok: false, kind: c.kind, step: 'retoc', message: c.message, stepResults: stepResults, log: buildStepLog(stepResults) };
    }
    steps.retoc = true;
    if (!isFreshFile(legacyPak, legacyPakMtimeBefore)) {
      progress('error', 'O retoc terminou, mas não gerou um .pak legado novo — nenhum asset foi convertido nesta execução.');
      return { ok: false, kind: 'no-uasset', step: 'retoc', stepResults: stepResults, log: buildStepLog(stepResults),
        message: 'O retoc terminou com código 0, mas não gerou um .pak legado novo — o arquivo que já estava na pasta de trabalho é de uma execução anterior e não conta como resultado. Confira se a pasta Content/Paks está correta e tente de novo; se repetir, copie os detalhes e guarde este relatório.' };
    }
  }

  // Passo 2 — repak unpack: .pak → pasta com .uasset/.uexp/.umap.
  progress('repak', ioStore
    ? 'Passo 2 de 3: desempacotando o .pak legado… isso pode levar vários minutos.'
    : 'Passo 1 de 2: desempacotando os .pak do jogo… isso pode levar vários minutos.');
  const pakInputs = ioStore ? [legacyPak] : listLegacyPaks(paksFolder);
  if (!pakInputs.length) {
    return { ok: false, kind: 'no-paks', step: 'repak', stepResults: stepResults, log: '',
      message: 'Não achei nenhum arquivo .pak na pasta Content/Paks deste jogo.' };
  }
  const repakArgs = [];
  if (aesKey) repakArgs.push('--aes-key', aesKey);
  repakArgs.push('unpack');
  pakInputs.forEach(function (p) { repakArgs.push(p); });
  repakArgs.push('--output', unpackedDir);
  const r2 = await runTool(tools.repak.exePath, repakArgs, spawnFn);
  stepResults.repak = r2;
  if (r2.spawnError || r2.code !== 0) {
    const c = classifyDialogueError(r2, 'repak');
    progress('error', c.message);
    return { ok: false, kind: c.kind, step: 'repak', message: c.message, stepResults: stepResults, log: buildStepLog(stepResults) };
  }
  steps.repak = true;
  const assetCount = countAssetFiles(unpackedDir);
  if (!assetCount) {
    progress('error', 'O .pak foi desempacotado, mas não achei nenhum arquivo .uasset/.uexp/.umap dentro dele.');
    return { ok: false, kind: 'no-uasset', step: 'repak', stepResults: stepResults, log: buildStepLog(stepResults),
      message: 'O .pak foi desempacotado, mas não achei nenhum arquivo .uasset/.uexp/.umap dentro dele. Os diálogos deste jogo podem estar guardados de outro jeito — veja o relatório do scan.' };
  }
  return { ok: true, unpackedDir: unpackedDir, legacyPak: legacyPak, assetCount: assetCount,
    ioStore: ioStore, steps: steps, stepResults: stepResults };
}

async function runDialogueExtraction(opts, onProgress) {
  opts = opts || {};
  const spawnFn = opts.spawn || childProcess.spawn;
  const gameFolder = path.resolve(opts.gameFolder || '');
  const gameName = path.basename(gameFolder);
  const paksFolder = opts.paksFolder ? path.resolve(opts.paksFolder) : null;
  const outDir = path.resolve(opts.outDir || process.cwd());
  const workDir = path.resolve(opts.workDir || path.join(outDir, safeName(gameName) + '_dialogos_work'));
  const csvPath = path.join(outDir, safeName(gameName) + '_dialogos.csv');
  const txtPath = path.join(workDir, 'dialogos.txt');
  const tools = opts.tools || {};
  const aesKey = String(opts.aesKey || '').trim();

  function progress(phase, message) {
    if (typeof onProgress === 'function') { try { onProgress({ phase: phase, message: message }); } catch (e) { /* ignora */ } }
  }

  const prereq = checkDialoguePrereqs({ gameFolder: gameFolder, paksFolder: paksFolder, tools: tools });
  if (!prereq.ok) return prereq;

  const steps = {};
  const stepResults = {};
  const ioStore = !!opts.ioStore;

  // Passos 1–2 (retoc + repak) — ver prepareUnpacked: desempacota o jogo
  // na pasta de trabalho (reutilizado pela varredura profunda v1.4).
  const prep = await prepareUnpacked({
    tools: tools, gameFolder: gameFolder, paksFolder: paksFolder,
    outDir: outDir, workDir: workDir, gameSize: opts.gameSize,
    ioStore: ioStore, aesKey: aesKey, spawn: spawnFn
  }, onProgress);
  if (!prep.ok) {
    return { ok: false, kind: prep.kind, step: prep.step, message: prep.message, log: prep.log };
  }
  Object.assign(steps, prep.steps);
  Object.assign(stepResults, prep.stepResults);
  const unpackedDir = prep.unpackedDir;
  const assetCount = prep.assetCount;

  // Passo 3 — UE4TextExtractor: .uasset → .txt com origem de cada texto.
  // v1.3.2: o extrator roda UMA VEZ POR PASTA DE CONTEÚDO (não uma
  // passada só na pasta desempacotada inteira) — a 0.25 quebra com
  // 3221226505 ao varrer os .uasset de áudio do Wwise, e as pastas de
  // áudio são puladas (listExtractorFolders). Se uma pasta quebrar, a
  // extração CONTINUA nas demais; só falha se TODAS falharem. Cada
  // passada escreve seu próprio .txt; no fim eles são mesclados num
  // único dialogos.txt e convertidos para o CSV.
  const stepLabel = ioStore ? '3 de 3' : '2 de 2';
  const folders = listExtractorFolders(unpackedDir, workDir);
  const failedFolders = [];
  const emptyFolders = [];
  const partTxts = [];
  for (let i = 0; i < folders.units.length; i++) {
    const unit = folders.units[i];
    const partTxt = path.join(workDir, 'dialogos_' + (safeName(unit.rel) || 'pasta-inteira') + '.txt');
    progress('textextractor', 'Passo ' + stepLabel + ': lendo os textos da pasta ' + unit.label +
      ' (' + (i + 1) + ' de ' + folders.units.length + ', ' + assetCount + ' arquivos .uasset/.uexp/.umap no total)…');
    const partTxtMtimeBefore = fileMtimeMs(partTxt);
    const r = await runTool(tools.textextractor.exePath,
      [unit.dir, partTxt, '-src', '-all-uexps'], spawnFn);
    // No modo fallback (uma passada só) a chave do log é a antiga,
    // 'textextractor' — os testes da v1.3.1 e o cartão de erro contam
    // com ela; nas passadas por pasta a chave leva o nome da pasta.
    const stepKey = folders.fallback ? 'textextractor' : 'textextractor:' + unit.label;
    stepResults[stepKey] = r;
    if (r.spawnError || r.code !== 0) {
      const c = classifyDialogueError(r, 'textextractor');
      failedFolders.push({ folder: unit.label, rel: unit.rel, code: r.code == null ? null : r.code,
        message: c.message, kind: c.kind });
      continue;
    }
    // .txt antigo não conta como resultado novo (P0): só entra se foi
    // reescrito nesta passada.
    if (isFreshFile(partTxt, partTxtMtimeBefore)) partTxts.push({ txt: partTxt, unitRel: unit.rel });
    else emptyFolders.push({ folder: unit.label, rel: unit.rel });
  }
  steps.textextractor = true;
  // Se TODAS as pastas falharam: erro, com o log completo no cartão.
  if (failedFolders.length === folders.units.length) {
    const last = failedFolders[failedFolders.length - 1];
    const lastKey = folders.fallback ? 'textextractor' : 'textextractor:' + last.folder;
    const c = classifyDialogueError(stepResults[lastKey] || {}, 'textextractor');
    const message = 'O UE4TextExtractor falhou em todas as ' + folders.units.length +
      ' pasta(s) de conteúdo' +
      (last.code === 3221226505 ? ' — a ferramenta quebrou (código 3221226505) ao ler os arquivos.' : '.') +
      ' ' + c.message;
    progress('error', message);
    return { ok: false, kind: c.kind, step: 'textextractor', message: message,
      log: buildStepLog(stepResults), failedFolders: failedFolders,
      skippedFolders: folders.skipped };
  }
  // Mescla os .txt das pastas que rodaram num único dialogos.txt.
  progress('csv', 'Juntando os textos das pastas e montando o CSV de diálogos…');
  if (!partTxts.length) {
    progress('error', 'O extrator de textos terminou, mas não gerou nenhum arquivo de textos — nenhum diálogo foi encontrado.');
    return { ok: false, kind: 'no-dialogues', step: 'textextractor',
      txtExists: false, txtSize: 0, txtPreview: '', log: buildStepLog(stepResults),
      failedFolders: failedFolders, skippedFolders: folders.skipped,
      message: 'O extrator de textos terminou, mas não gerou nenhum arquivo de textos — nenhum diálogo foi encontrado nestes arquivos.' };
  }
  let txtContent = '';
  try {
    txtContent = mergeExtractorTxts(partTxts);
    fs.writeFileSync(txtPath, txtContent, 'utf8');
  } catch (e) {
    return { ok: false, kind: 'unknown', step: 'csv', log: buildStepLog(stepResults),
      failedFolders: failedFolders, skippedFolders: folders.skipped,
      message: 'Não consegui juntar os arquivos de textos das pastas: ' + (e.message || String(e)) };
  }
  let txtSize = 0;
  try { txtSize = fs.statSync(txtPath).size; } catch (e) { /* ignora */ }

  // CSV final: mesmo formato do CSV de .locres + coluna "origem".
  let parsed;
  try {
    parsed = parseUE4TextExtractorTxt(txtContent);
  } catch (e) {
    return { ok: false, kind: 'unknown', step: 'csv', log: buildStepLog(stepResults),
      failedFolders: failedFolders, skippedFolders: folders.skipped,
      message: 'O arquivo de textos foi gerado, mas não consegui lê-lo: ' + (e.message || String(e)) };
  }
  if (!parsed.total) {
    progress('error', 'Nenhum texto de diálogo foi encontrado nos arquivos desempacotados.');
    return { ok: false, kind: 'no-dialogues', step: 'textextractor', csvPath: txtPath,
      txtExists: true, txtSize: txtSize, txtPreview: txtContent.slice(0, 500), log: buildStepLog(stepResults),
      failedFolders: failedFolders, skippedFolders: folders.skipped,
      message: 'O extrator de textos rodou, mas não achou nenhum texto de diálogo nestes arquivos. Os diálogos deste jogo podem estar em outro formato — veja as ferramentas recomendadas na aba Relatório.' };
  }
  try {
    fs.writeFileSync(csvPath, dialoguesToCSV(parsed), 'utf8');
  } catch (e) {
    return { ok: false, kind: 'unknown', step: 'csv', message: 'Não consegui escrever o CSV de diálogos: ' + (e.message || String(e)) };
  }
  let bytes = 0;
  try { bytes = fs.statSync(csvPath).size; } catch (e) { /* ignora */ }
  progress('done', 'Extração de diálogos concluída: ' + parsed.total + ' texto(s) em ' + parsed.files + ' arquivo(s).');
  return { ok: true, csvPath: csvPath, txtPath: txtPath, workDir: workDir, total: parsed.total,
    files: parsed.files, samples: parsed.samples, bytes: bytes, steps: steps,
    folders: folders.units.length, failedFolders: failedFolders,
    skippedFolders: folders.skipped, emptyFolders: emptyFolders,
    log: failedFolders.length ? buildStepLog(stepResults) : '' };
}

/* Apaga SÓ os intermediários conhecidos (legacy.pak, unpacked/,
   dialogos.txt — e, desde a v1.3.2, os .txt de cada pasta
   (dialogos_<pasta>.txt) e as pastas de apoio dos arquivos soltos
   (soltos-*)) dentro da pasta de trabalho e devolve quantos bytes
   foram liberados. GARANTIA (v1.3.1): arquivos *.csv NUNCA são
   apagados pela limpeza — se houver um .csv (ou qualquer outro arquivo
   inesperado) dentro da pasta de trabalho, ele é mantido e listado em
   `kept`. Por segurança, a limpeza recusa qualquer pasta cujo nome não
   termine em "_dialogos_work" — ela nunca apaga outra pasta. O CSV
   final fica fora da pasta de trabalho (na pasta extracoes), então a
   limpeza nunca chega perto dele. */
function cleanupDialogueWork(workDir) {
  const resolved = path.resolve(workDir || '');
  if (!path.basename(resolved).endsWith('_dialogos_work')) {
    return { ok: false, freed: 0, kept: [], error: 'Pasta de trabalho inválida — a limpeza só apaga pastas *_dialogos_work.' };
  }
  const kept = [];
  let freed = 0;
  function removeEntry(p) {
    // Remove um arquivo ou pasta, EXCETO arquivos .csv (sempre mantidos).
    let st;
    try { st = fs.statSync(p); } catch (e) { return; }
    if (st.isDirectory()) {
      let entries;
      try { entries = fs.readdirSync(p); } catch (e) { return; }
      entries.forEach(function (name) { removeEntry(path.join(p, name)); });
      try { fs.rmdirSync(p); } catch (e) { /* pasta não vazia (tem .csv mantido) */ }
      return;
    }
    if (/\.csv$/i.test(p)) return; // .csv nunca é apagado pela limpeza.
    try { freed += st.size; fs.unlinkSync(p); } catch (e) { /* ignora */ }
  }
  ['legacy.pak', 'unpacked', 'dialogos.txt'].forEach(function (name) {
    removeEntry(path.join(resolved, name));
  });
  // v1.3.2: os .txt de cada pasta (dialogos_<pasta>.txt) e as pastas
  // de apoio dos arquivos soltos (soltos-*) também são intermediários.
  (function () {
    let entries;
    try { entries = fs.readdirSync(resolved, { withFileTypes: true }); } catch (e) { return; }
    entries.forEach(function (e) {
      const p = path.join(resolved, e.name);
      if (!e.isDirectory() && /^dialogos_.*\.txt$/i.test(e.name)) removeEntry(p);
      else if (e.isDirectory() && e.name.indexOf('soltos-') === 0) removeEntry(p);
    });
  })();
  // Arquivos .csv que sobraram na pasta de trabalho (por exemplo, um
  // CSV copiado para lá por engano): nunca são apagados — só listados
  // em `kept` para o usuário saber que ficaram guardados.
  (function listKept(d) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    entries.forEach(function (e) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) listKept(p);
      else if (/\.csv$/i.test(p)) kept.push(p);
    });
  })(resolved);
  // Se sobrou só a pasta vazia, remove ela também.
  try { fs.rmdirSync(resolved); } catch (e) { /* ainda tem arquivo mantido */ }
  return { ok: true, freed: freed, kept: kept };
}

module.exports = {
  RETOC_VERSION: RETOC_VERSION,
  RETOC_RELEASES_URL: RETOC_RELEASES_URL,
  RETOC_ZIP_SHA256: RETOC_ZIP_SHA256,
  REPAK_VERSION: REPAK_VERSION,
  REPAK_RELEASES_URL: REPAK_RELEASES_URL,
  REPAK_ZIP_SHA256: REPAK_ZIP_SHA256,
  TEXTEXTRACTOR_VERSION: TEXTEXTRACTOR_VERSION,
  TEXTEXTRACTOR_RELEASES_URL: TEXTEXTRACTOR_RELEASES_URL,
  TEXTEXTRACTOR_SHA256: TEXTEXTRACTOR_SHA256,
  TOOL_DEFS: TOOL_DEFS,
  findDialogueTools: findDialogueTools,
  isDialogueExtractable: isDialogueExtractable,
  findPaksFolder: findPaksFolder,
  isIoStore: isIoStore,
  listLegacyPaks: listLegacyPaks,
  parseUE4TextExtractorTxt: parseUE4TextExtractorTxt,
  dialoguesToCSV: dialoguesToCSV,
  csvEscape: csvEscape,
  readTextFileSmart: readTextFileSmart,
  classifyDialogueError: classifyDialogueError,
  runDialogueExtraction: runDialogueExtraction,
  cleanupDialogueWork: cleanupDialogueWork,
  resolveOpenTarget: resolveOpenTarget,
  listExtractorFolders: listExtractorFolders,
  mergeExtractorTxts: mergeExtractorTxts,
  isSkippedAudioDir: isSkippedAudioDir,
  countAssetFiles: countAssetFiles,
  checkDialoguePrereqs: checkDialoguePrereqs,
  prepareUnpacked: prepareUnpacked,
  isFreshFile: isFreshFile,
  fileMtimeMs: fileMtimeMs
};
