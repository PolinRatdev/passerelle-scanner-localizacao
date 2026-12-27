'use strict';
/* Passerelle — Passerelle para Tradutores de Jogos (v1.2).
   Núcleo PURO em Node (sem Electron): escaneia a pasta de um jogo e
   devolve um objeto de relatório. NUNCA modifica nenhum arquivo do jogo:
   só lê. Usado pelo main.js do app e pelos testes em Node.
   Passos do plano v1:
   1. inventário recursivo; 2. detecção de engine; 3. classificação
   ALTA/MÉDIA/BAIXA; 4. magic bytes; 5. pastas de idioma; 6. amostragem
   de strings; 7. detecção de criptografia (.pak); 8. fontes/texturas;
   9. manifesto SHA-256 + diff com o manifesto anterior; 10. relatório.
   v1.1: manifesto hasheia TODOS os arquivos (sem limite de tamanho) e
   arquivos do CrashReportClient são ignorados (não são texto do jogo).
   v4.0.1 (dogfooding num jogo comercial, itens N3/N4/N5/N9): línguas, riscos,
   contagem e manifesto só do jogo — Engine/, redistribuível, pastas
   ocultas/de ferramenta e staging são resíduo (isNonGamePath), fora
   do hash e declarados em manifestExcluded/ignored; texto que mora
   em contêiner sem texto solto suficiente = esforço "Desconhecido
   até extrair" (totalStrings null, nunca amostra de cabeça de
   contêiner virando total); envio IoStore = trio .pak+.utoc+.ucas
   do mesmo basename + global.utoc/global.ucas; progresso
   intra-arquivo durante o hash de arquivo grande.
   v4.0.2 (dogfooding Sennaar S1–S6 + Bloodless B1–B7): bundle UnityFS
   sem extensão é contêiner (magia, não extensão); línguas por evidência
   (nome de bundle Addressables, catalog/settings de aa/, pasta/arquivo
   de localização, campos na Assembly-CSharp.dll) — ausência de pasta de
   idioma nunca vira "sem pipeline" havendo evidência; esforço não conta
   tabela Wwise/config gerada/resíduo Mono; estStrings de bundle
   comprimido é null (não contável sem extrair); MonoBleedingEdge é
   resíduo de runtime; gameName pelo app.info.
   v4.0.4 (estudo nº 5 Halls of Torment, H1–H12): segundo pipeline do
   Godot (gettext .po) lido no índice/registro, esforço/auditoria a
   partir do .po, nota de compatibilidade fora da evidência de língua,
   máscara/fonte dupla/camada/printf/crédito/paradigma na auditoria. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const detectors = require('./detectors');
const csvlangs = require('./csvlangs');
const pakindex = require('./pakindex');
const godotPck = require('./godot-pck');
const languageAudit = require('./language-audit');

const VERSION = '4.1.0';
const SAMPLE_BYTES = 131072;      // amostra lida de cada binário candidato
const MAX_SAMPLE_STRINGS = 200;   // teto de strings amostradas por arquivo
// v1.1: NÃO há mais limite de tamanho para o manifesto (o antigo
// HASH_STREAM_LIMIT de 512 MB deixava o .ucas de 4,45 GB de um jogo comercial
// fora do hash). O hash já é por stream, então arquivos grandes só
// levam alguns segundos — o progresso (onProgress) cobre isso.

const LANG_DIRS = ['en', 'fr', 'de', 'es', 'it', 'ja', 'ko', 'zh', 'zh-cn',
  'zh-tw', 'pt', 'pt-br', 'pt_br', 'ru', 'pl', 'nl', 'localization',
  'locale', 'locales', 'tl', 'lang', 'langs', 'languages', 'language'];
const LANG_CODE_RE = /^(en|fr|de|es|it|ja|ko|zh|pt|ru|pl|nl|cs|tr|ar|uk|sv|da|fi|no|nb|hu|ro|bg|hr|sr|sk|sl|el|he|id|ms|th|vi)([-_]([a-z]{2,4}|\d{3}))?$/i;
/* Nome de língua por extenso (bundle Addressables, campo de DLL,
   arquivo de localização) -> código. Inclui o erro de digitação real
   "czesh" visto em campo de tradução (S3) — farejar não é corrigir. */
const LANG_NAME_TO_CODE = {
  english: 'en', french: 'fr', german: 'de', spanish: 'es',
  'spanish-european': 'es-ES', 'spanish-latin-american': 'es-419',
  spanisheuropean: 'es-ES', spanishlatineuropean: 'es-ES',
  spanishlatinamerican: 'es-419', italian: 'it', portuguese: 'pt',
  'portuguese-brazil': 'pt-BR', 'portuguese-brazilian': 'pt-BR',
  japanese: 'ja', korean: 'ko', russian: 'ru', polish: 'pl',
  dutch: 'nl', czech: 'cs', czesh: 'cs', turkish: 'tr',
  ukrainian: 'uk', arabic: 'ar', swedish: 'sv', danish: 'da',
  finnish: 'fi', norwegian: 'no', hungarian: 'hu', romanian: 'ro',
  bulgarian: 'bg', croatian: 'hr', serbian: 'sr', slovak: 'sk',
  slovenian: 'sl', greek: 'el', hebrew: 'he', indonesian: 'id',
  malay: 'ms', thai: 'th', vietnamese: 'vi',
  'chinese-simplified': 'zh-Hans', chinesesimplified: 'zh-Hans',
  'chinese-traditional': 'zh-Hant', chinesetraditional: 'zh-Hant',
  chinese: 'zh'
};
/* Aliases não-ISO vistos em catálogo real (estudo nº 6, Against the
   Storm): ua = ucraniano, zh-CT = chinês tradicional, es-LATAM =
   espanhol latino-americano. O código bruto fica citado na fonte. */
const LANG_CODE_ALIASES = { ua: 'uk', 'zh-ct': 'zh-Hant',
  'es-latam': 'es-419', 'pt-br': 'pt-BR' };
function normalizeLangCode(raw) {
  if (!raw) return null;
  let t = String(raw).trim().toLowerCase().replace(/_/g, '-');
  if (LANG_CODE_ALIASES[t]) return LANG_CODE_ALIASES[t];
  if (LANG_NAME_TO_CODE[t]) return LANG_NAME_TO_CODE[t];
  const compact = t.replace(/-/g, '');
  if (LANG_NAME_TO_CODE[compact]) return LANG_NAME_TO_CODE[compact];
  if (!LANG_CODE_RE.test(t)) return null;
  const parts = t.split('-');
  if (parts.length === 1) return parts[0];
  const region = parts.slice(1).join('-');
  if (/^[a-z]{2}$/.test(region)) return parts[0] + '-' + region.toUpperCase();
  if (region === 'hans') return parts[0] + '-Hans';
  if (region === 'hant') return parts[0] + '-Hant';
  return parts[0] + '-' + region;
}

const HIGH_EXT = new Set(['.locres', '.po', '.rpy']);
const MEDIUM_EXT = new Set(['.assets', '.pak', '.pac', '.uasset', '.uexp', '.ubulk',
  '.bundle', '.pck', '.rpa', '.rpyc', '.spk', '.utoc', '.ucas', '.usmap',
  '.umap', '.uplugin', '.res', '.resource', '.bundle']);
const LOW_EXT = new Set(['.dll', '.exe', '.png', '.jpg', '.jpeg', '.dds',
  '.tga', '.bmp', '.mp3', '.ogg', '.wav', '.mp4', '.webm', '.ttf', '.otf',
  '.ufont', '.font', '.fnt', '.so', '.dylib', '.pdb', '.lib', '.a']);
const TEXT_HINT_PATHS = ['localization', 'locale', 'lang', 'languages',
  'streamingassets', 'data', 'dialog', 'dialogue', 'text', 'string',
  'strings', 'translation', 'translations', 'tl', 'content/text'];
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.dds', '.tga', '.bmp']);
const FONT_EXT = new Set(['.ttf', '.otf', '.ufont', '.font', '.fnt']);

// UE .pak: a magia fica no rodapé (últimos bytes): 0x5A6F12E1 little-endian.
const PAK_MAGIC = Buffer.from([0xE1, 0x12, 0x6F, 0x5A]);

function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

/* Hash por stream; onChunk(bytesLidos) é chamado a cada ~16 MB
   para o progresso intra-arquivo (N9) não deixar a interface muda
   durante o hash de um .ucas de vários GB. */
function sha256File(filePath, onChunk) {
  return new Promise(function (resolve) {
    const hash = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    let read = 0, lastReported = 0;
    s.on('data', function (d) {
      hash.update(d);
      read += d.length;
      if (onChunk && read - lastReported >= 16 * 1024 * 1024) {
        lastReported = read;
        onChunk(read);
      }
    });
    s.on('end', function () { resolve(hash.digest('hex')); });
    s.on('error', function () { resolve(null); });
  });
}

function readHead(filePath, bytes) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(Math.min(bytes, fs.fstatSync(fd).size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return buf;
  } catch (e) { return Buffer.alloc(0); }
}

function readTail(filePath, bytes) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(bytes, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, Math.max(0, size - len));
    fs.closeSync(fd);
    return buf;
  } catch (e) { return Buffer.alloc(0); }
}

/* Magic bytes -> formato provável. Retorna { format, note }. */
function detectMagic(buf, tail, ext) {
  const head = buf;
  function starts(s) {
    return head.length >= s.length && head.slice(0, s.length).equals(Buffer.from(s));
  }
  if (starts('UnityFS')) return { format: 'UnityFS (AssetBundle Unity)', note: 'Pacote de assets Unity' };
  if (starts('GDPC')) return { format: 'GDPC (Godot .pck)', note: 'Pacote Godot' };
  if (starts('RGSSAD')) return { format: 'RGSSAD (arquivo RPG Maker XP/VX/VX Ace)', note: 'Contêiner criptografado do RPG Maker — Data/*.rxdata (Marshal) e Graphics dentro dele' };
  if (ext === '.ini') return { format: 'INI (texto)', note: 'Configuração INI — não é JSON nem texto traduzível' };
  if (starts('RPA-')) {
    const ver = head.slice(0, 12).toString('latin1').replace(/[^\x20-\x7E]/g, '');
    return { format: 'RPA (Ren\'Py ' + ver.trim() + ')', note: 'Arquivo Ren\'Py' };
  }
  if (starts('PK\x03\x04') || starts('PK\x05\x06')) return { format: 'ZIP (PK)', note: 'Arquivo ZIP — pode ser .spk neoSphere' };
  if (head.length && (head[0] === 0x7B || head[0] === 0x5B)) {
    // { ou [ no início (ignorando BOM/whitespace simples)
    return { format: 'JSON (texto)', note: 'Texto legível, provável JSON' };
  }
  if (head.length && head[0] === 0x0E && ext === '.locres') {
    return { format: 'LOCRES (Unreal)', note: 'Arquivo de localização Unreal' };
  }
  if (ext === '.pak') {
    /* SF3 (Estudo 9): .pak KPKA é RE Engine (Capcom) — magia no
       INÍCIO. Sem isto virava "cabeçalho ilegível / POSSÍVEL AES /
       encrypted" e risco de criptografia com chave FModel, tudo
       falso: o índice é em claro. */
    if (starts('KPKA')) {
      return { format: 'PAK RE Engine (KPKA)', note: 'Contêiner Capcom RE Engine — texto nos .msg (GMSG) dentro dele; não é Unreal' };
    }
    if (tail.indexOf(PAK_MAGIC) >= 0) {
      return { format: 'PAK (Unreal, rodapé íntegro)', note: 'Pacote Unreal com magia no rodapé' };
    }
    return { format: 'PAK (cabeçalho ilegível)', note: 'POSSÍVEL AES — magia do rodapé não encontrada' };
  }
  if (ext === '.pac') {
    /* FF3 (Estudo 10): .pac PACK é Faith Engine (Square Enix) —
       sem isto era BAIXA sem formato, 0 strings e fora do envio. */
    if (starts('PACK')) {
      return { format: 'PAC Faith Engine (PACK)', note: 'Contêiner Square Enix — texto nos .nxd/.pzd dentro dos pacotes por língua; não é Unreal' };
    }
    return { format: 'PAC (magia não conferida)', note: 'Arquivo .pac sem magia PACK no início' };
  }
  if (ext === '.utoc') return { format: 'UTOC (Unreal IoStore)', note: 'Contêiner IoStore do UE5' };
  if (ext === '.ucas') return { format: 'UCAS (Unreal IoStore)', note: 'Dados IoStore do UE5' };
  if (ext === '.locres') return { format: 'LOCRES (Unreal, magia não conferida)', note: 'Arquivo de localização Unreal' };
  return { format: null, note: null };
}

/* Extrai sequências legíveis de um buffer (UTF-8 e UTF-16LE). */
function extractStrings(buf, minLen) {
  const found = [];
  const seen = new Set();
  function push(s) {
    const t = s.trim();
    if (t.length < minLen) return;
    if (seen.has(t)) return;
    seen.add(t);
    found.push(t);
  }
  // UTF-8 / ASCII: imprimíveis + acentos latinos.
  let cur = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    const ok = (b >= 0x20 && b <= 0x7E) || b === 0x09 || b === 0x0A || b === 0x0D ||
      b >= 0xC0; // bytes altos (UTF-8 multibyte) contam como parte da sequência
    if (ok) cur += String.fromCharCode(b);
    else { if (cur.length >= minLen) push(cur); cur = ''; }
  }
  if (cur.length >= minLen) push(cur);
  // UTF-16LE: pares [char][0x00].
  let cur16 = '';
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const lo = buf[i], hi = buf[i + 1];
    if (hi === 0 && lo >= 0x20 && lo <= 0x7E) cur16 += String.fromCharCode(lo);
    else { if (cur16.length >= minLen) push(cur16); cur16 = ''; }
  }
  if (cur16.length >= minLen) push(cur16);
  return found.slice(0, MAX_SAMPLE_STRINGS);
}

function looksLikeSentence(s) {
  return /[a-zA-Z]{3,}/.test(s) && /[\s.,!?'"’-]/.test(s);
}

/* Amostra exibível (N3): critério conservador para não mostrar
   gibberish binário (">xÊhAJ", "1w]p9Q") como se fosse texto do
   jogo. Aceita frase legível, palavra única plausível (incl.
   camelCase de nome de asset) e rejeita símbolo/dígito demais,
   caixa misturada aleatória e token curto sem vogal. */
function isReadableSample(s) {
  const t = String(s == null ? '' : s).trim();
  if (t.length < 4) return false;
  const letters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
  const nonSpace = t.replace(/\s/g, '').length;
  if (!nonSpace || letters / nonSpace < 0.7) return false;
  if (!/[aeiouàáâãéêíóôõúAEIOU]/.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    return /^[A-ZÀ-Þ]?[a-zà-öø-ÿ]+([A-Z][a-zà-öø-ÿ]+)*[.!?]?$/.test(t) ||
      /^[A-Z]{3,}[.!?]?$/.test(t);
  }
  const goodWords = words.filter(function (w) {
    return /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’-]*[.,!?;:'")\]]?$/.test(w) &&
      !/[A-Z]{2,}[a-z]|[a-z][A-Z]{2,}/.test(w);
  }).length;
  return goodWords >= 2 && goodWords / words.length >= 0.7 &&
    looksLikeSentence(t);
}

const PLAIN_TEXT_EXT = new Set(['.json', '.csv', '.txt', '.po', '.rpy',
  '.xml', '.js', '.ini', '.yaml', '.yml']);
/* Contêineres/binários onde o texto mora dentro: amostra da cabeça
   não é contagem de textos (N3). */
const CONTAINER_EXT = new Set(['.pak', '.pac', '.utoc', '.ucas', '.assets',
  '.bundle', '.pck', '.rpa', '.spk', '.uasset', '.uexp', '.ubulk',
  '.umap', '.res', '.resource', '.rgssad', '.rgss2a', '.rgss3a']);

/* S2/B3: tabela de ferramenta e config gerada NÃO é texto traduzível
   (Wwise, catálogo Addressables, configs do Unity/Steamworks). O
   catálogo aa/ vira evidência de pipeline (B1), não candidato ALTA. */
const TOOL_CONFIG_BASENAMES = new Set(['scriptingassemblies.json',
  'runtimeinitializeonloads.json', 'unityservicesprojectconfiguration.json',
  'steamworks.net.txt', 'browscap.ini']);
function toolConfigReason(rel) {
  const norm = String(rel || '').replace(/\\/g, '/').toLowerCase();
  const base = norm.split('/').pop();
  if (/(^|\/)generatedsoundbanks\//.test(norm) ||
      /(^|\/)wwiseaudio\//.test(norm)) {
    return 'Tabela/banco de áudio Wwise — eventos de som, não texto do jogo';
  }
  if (TOOL_CONFIG_BASENAMES.has(base)) {
    return 'Configuração gerada pelo motor/SDK — não é texto do jogo';
  }
  if (/(^|\/)aa\/(catalog[^/]*|settings)\.json$/.test(norm)) {
    return 'Catálogo/config do Addressables — mapa de endereços e evidência de pipeline, não texto traduzível';
  }
  if (/streamingassets\/version\.txt$/.test(norm)) {
    return 'Versão da build em StreamingAssets — não é texto do jogo';
  }
  if (/\.manifest$/.test(norm)) {
    return 'Manifest de AssetBundle — acompanha o bundle no envio, não é texto solto';
  }
  return null;
}

/* RK1 (estudo nº 11, Reverie Knights): config com credencial embutida
   (ex.: StreamingAssets/GoogleDocs.json com client_secret do OAuth)
   NÃO é texto traduzível — era o único ALTA da demo, a amostra do
   relatório exibia o segredo e o arquivo entrava na lista de envio.
   Detectado pelo conteúdo, vira BAIXA com nota, sem amostra, fora do
   esforço e do envio. O valor nunca é copiado para o relatório. */
const CREDENTIAL_RE = /(client_secret|api[_-]?key|access_token|refresh_token|private_key|secret_key|password|passwd)\s*["']?\s*[:=]\s*["'][^"'\s]{4,}["']|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;
function credentialReason(text) {
  if (!text || !CREDENTIAL_RE.test(String(text))) return null;
  return 'Configuração com credencial embutida (segredo de API/OAuth) — não é texto do jogo, não enviar; amostra omitida para não vazar o segredo no relatório';
}

function classifyFile(rel, ext, size) {
  const relLower = rel.toLowerCase().replace(/\\/g, '/');
  if (toolConfigReason(rel)) return 'BAIXA';
  /* A3 (estudo nº 6): arquivo de 0 bytes não guarda texto nenhum —
     nunca é candidato ALTA nem entra na lista de envio. */
  if (size === 0) return 'BAIXA';
  const inTextPath = TEXT_HINT_PATHS.some(function (p) { return relLower.indexOf(p) !== -1; });
  if (HIGH_EXT.has(ext)) return 'ALTA';
  if (ext === '.json' && (inTextPath || relLower.indexOf('/data/') !== -1)) return 'ALTA';
  if (ext === '.csv' && (inTextPath || /loc|lang|translat|string|dialog/i.test(rel))) return 'ALTA';
  if (ext === '.txt' && inTextPath) return 'ALTA';
  if (ext === '.json' || ext === '.csv' || ext === '.xml' || ext === '.yaml' || ext === '.yml' || ext === '.ini') return 'MÉDIA';
  if (MEDIUM_EXT.has(ext)) return 'MÉDIA';
  if (ext === '.assets' || ext === '.resource') return 'MÉDIA';
  return 'BAIXA';
}

/* Arquivos do programa de relatório de erros da Unreal
   (CrashReportClient): NÃO são texto do jogo. */
function isCrashReporter(rel) {
  return rel.toLowerCase().replace(/\\/g, '/').indexOf('crashreportclient') !== -1;
}

/* N5/N9 — caminho que NÃO é do jogo: Engine/ da instalação Unreal
   (incl. Programs/CrashReportClient e Extras/Redist, o
   redistribuível de pré-requisitos), pastas ocultas e de ferramenta
   (.DepotDownloader, .git, node_modules, staging de download).
   Esses arquivos não contam como língua/fonte/textura/contagem do
   jogo, não entram no manifesto nem na lista de envio — mas são
   declarados (ignored/manifestExcluded), nunca escondidos em
   silêncio. O exe e os paks do jogo (ex.: XYZ/...) nunca caem aqui:
   só o segmento Engine/ na raiz da pasta escaneada é motor. */
const TOOL_DIRS = new Set(['staging', 'node_modules', '__pycache__']);
function nonGameReason(rel) {
  const norm = String(rel == null ? '' : rel).replace(/\\/g, '/')
    .replace(/^\.\//, '');
  const parts = norm.split('/').filter(function (p) { return p && p !== '.'; });
  const lower = parts.map(function (p) { return p.toLowerCase(); });
  if (lower.indexOf('crashreportclient') !== -1 ||
      norm.toLowerCase().indexOf('crashreportclient') !== -1) {
    return 'CrashReportClient — programa de relatório de erros da Unreal, não é texto do jogo';
  }
  if (norm.toLowerCase().indexOf('engine/extras/redist') !== -1) {
    return 'Engine/Extras/Redist — redistribuível de pré-requisitos da Unreal, não é o jogo';
  }
  if (lower[0] === 'engine') {
    return 'Engine/ — arquivos do motor Unreal, não do jogo';
  }
  if (lower.indexOf('_commonredist') !== -1) {
    return '_CommonRedist/ — redistribuível da Steam (DirectX/vcredist), não é o jogo';
  }
  if (lower.indexOf('cef3') !== -1) {
    return 'CEF3 — navegador embutido da Unreal (locales/resources), não é contêiner do jogo';
  }
  if (lower.indexOf('monobleedingedge') !== -1) {
    return 'MonoBleedingEdge/ — runtime Mono do Unity (browscap.ini, configs), resíduo, não é texto do jogo';
  }
  for (let i = 0; i < lower.length - 1; i++) {
    if (lower[i].length > 1 && lower[i][0] === '.') {
      return 'Pasta oculta/de ferramenta (' + parts[i] + ') — resíduo, não é o jogo';
    }
    if (TOOL_DIRS.has(lower[i])) {
      return 'Pasta de ferramenta (' + parts[i] + ') — resíduo, não é o jogo';
    }
  }
  return null;
}
function isNonGamePath(rel) {
  return nonGameReason(rel) !== null;
}

function walkDir(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ent.isFile()) {
        let size = 0;
        try { size = fs.statSync(full).size; } catch (e) { /* ignora */ }
        out.push({ full: full, rel: path.relative(root, full), size: size });
      }
    }
  }
  return out;
}

/* ---------- Detecção de engine ----------
   v4.0.0: a cascata de ifs com retorno imediato (Unity → Unreal →
   Godot → ...) virou um ADAPTADOR fino sobre o registro de
   detectores de detectors.js — todos os motores votam com
   evidências, o agregador declara certeza/alta/provável/baixa/
   desconhecido/múltiplo/pasta-mãe, e invólucro (NW.js/Electron) e
   proteção são eixos separados. Os campos antigos (name, backend,
   version, confidence, evidence) continuam existindo com os mesmos
   valores de sempre ('alta'/'média'/'baixa'); o retorno enriquecido
   traz também id, status, confidenceLevel (a declaração real),
   score, versionSource, wrapper, protection, candidates,
   needsConfirmation, subfolderHints, parentHint, warnings, tools,
   pipeline e tab. Correções de honestidade: .utoc prova IoStore,
   não UE5; versão do Godot vem do cabeçalho GDPC e implausível é
   recusada. */
function detectEngine(root, files) {
  const result = detectors.detect(root, { files: files });
  const winner = result.winner;
  const isEngine = winner && winner.id !== 'generic-text';
  const confidenceMap = { certeza: 'alta', alta: 'alta',
    'provável': 'média', baixa: 'baixa', nenhuma: 'baixa' };
  const evidence = winner ? winner.evidence.slice() : [result.message];
  if (winner) {
    winner.warnings.forEach(function (w) { evidence.push('⚠ ' + w); });
  }
  if (result.wrapper) {
    evidence.push('Invólucro: ' + result.wrapper.kind +
      ' (' + result.wrapper.evidence.join('; ') + ')');
  }
  return {
    name: isEngine ? winner.label : 'Desconhecida',
    backend: isEngine ? winner.backend : null,
    version: isEngine ? winner.version : null,
    // N2 (contrato com detectors.js): geração provável declarada à
    // parte — version continua null quando não foi lida de verdade.
    versionProbable: isEngine ? (winner.versionProbable || null) : null,
    versionProbableSource: isEngine ? (winner.versionProbableSource || null) : null,
    confidence: confidenceMap[result.confidence] || 'baixa',
    evidence: evidence,
    // --- enriquecido v4 (aditivo; chamadores antigos ignoram) ---
    id: isEngine ? winner.id : null,
    status: result.status,
    confidenceLevel: result.confidence,
    score: winner ? winner.score : 0,
    versionSource: isEngine ? winner.versionSource : null,
    wrapper: result.wrapper,
    protection: result.protection,
    candidates: result.candidates,
    needsConfirmation: result.needsConfirmation,
    subfolderHints: result.subfolderHints,
    parentHint: result.parentHint,
    message: result.message,
    warnings: winner ? winner.warnings : [],
    tools: isEngine ? winner.tools : [],
    pipeline: isEngine ? winner.pipeline : null,
    tab: isEngine ? winner.tab : null,
    textHint: isEngine ? winner.textHint : null,
    truncated: result.truncated,
    // N9: nota de omissão por profundidade do inventário raso,
    // quando detectors.js a entregar (nome tolerante).
    inventoryNote: result.inventoryNote || result.depthNote ||
      result.omissionNote || null,
    filesScanned: result.filesScanned != null ? result.filesScanned : null,
    detectorErrors: result.detectorErrors
  };
}

/* ---------- Línguas e pipeline de localização ----------
   N5: só língua do jogo — resíduo não conta, diretório vazio também
   não (língua só existe se houver arquivo dentro).
   v4.0.2 (S3/B1): pasta de idioma é só UMA evidência. Também contam:
   bundle Addressables localization-string-tables-<língua>, catalog/
   settings de aa/, pasta/arquivo de localização com código no nome
   (slot vazio distinguido quando o arquivo está vazio/só cabeçalho),
   campos de tradução farejados na Assembly-CSharp.dll e DLLs de
   localização em Managed/. Havendo evidência, nunca languages: [] +
   "sem pipeline": no pior caso declara-se que as línguas estão
   embutidas e não são detectáveis sem extrair. */
const LOCALIZATION_DLLS = {
  'unity.localization.dll': 'Unity.Localization.dll em Managed/ — StringTables do Unity Localization prováveis',
  'unity.addressables.dll': 'Unity.Addressables.dll em Managed/ — conteúdo (incl. localização) servido por Addressables',
  'yarnspinner.unity.dll': 'YarnSpinner.Unity.dll em Managed/ — diálogo Yarn provável (linhas podem morar em StringTable)',
  'yarnspinner.dll': 'YarnSpinner.dll em Managed/ — diálogo Yarn provável'
};

/* Língua a partir de um nome de bundle/arquivo de StringTable:
   localization-string-tables-portuguese(brazil)(pt-br)_assets_all.bundle
   localization-string-tables-english(en)_assets_all.bundle
   SA1 (Estudo 7, Strange Antiquities): os bundles irmãos
   localization-asset-tables-<língua> e localization-assets-<língua>
   nomeiam a MESMA língua — sem isto, o caminho genérico de "arquivo
   de idioma" emitia o código curto (ko/pt/zh/pl) ao lado do código
   completo das string-tables (ko-KR/pt-BR/zh-CN/pl-PL): 18 línguas
   onde há 14. O código entre parênteses final vence. */
function langFromStringTableName(name) {
  const m = String(name || '').toLowerCase()
    .match(/localization-(?:string-tables|asset-tables|assets)-([^_]+?)(?:_assets|_all|\.bundle|$)/);
  if (!m) return null;
  const inside = m[1];
  const parens = inside.match(/\(([^)]+)\)/g) || [];
  for (const paren of parens) {
    const code = normalizeLangCode(paren.slice(1, -1));
    if (code && code.indexOf('-') !== -1) return code;
  }
  const bare = inside.replace(/\([^)]*\)/g, '').replace(/-+$/, '');
  if (bare === 'portuguese' && /brazil/.test(inside)) return 'pt-BR';
  if (bare === 'spanish' && /latin/.test(inside)) return 'es-419';
  const byName = normalizeLangCode(bare);
  if (byName) return byName;
  for (const paren of parens) {
    const code = normalizeLangCode(paren.slice(1, -1));
    if (code) return code;
  }
  return null;
}

/* Slot vazio: arquivo de língua existe mas não guarda texto (0 bytes,
   só whitespace/{} /[] ou CSV só com cabeçalho). Só lê arquivo pequeno;
   arquivo grande é presumido preenchido. */
function isEmptyLanguageFile(full, size) {
  if (size === 0) return true;
  if (size > 65536) return false;
  try {
    const text = fs.readFileSync(full, 'utf8').trim();
    if (!text) return true;
    if (text === '{}' || text === '[]' || text === 'null') return true;
    const lines = text.split(/\r?\n/).filter(function (l) { return l.trim(); });
    // CSV só com cabeçalho (extensão decide: XML/JSON de 1 linha não é).
    if (/\.(csv|tsv)$/i.test(full) && lines.length <= 1 &&
        /[,;\t]/.test(text) &&
        /(key|id|source|text|string|translation)/i.test(text)) return true;
    return false;
  } catch (e) { return false; }
}

/* Fareja a Assembly-CSharp.dll (leitura limitada, nunca executa):
   campos <língua>Translation e classes de i18n são a assinatura do
   pipeline próprio embutido (S3 — Sennaar: I18nEntry + 14 campos). */
function sniffAssemblyLanguages(root, files) {
  const dll = files.find(function (f) {
    return /(^|\/)managed\/assembly-csharp\.dll$/i.test(f.rel.replace(/\\/g, '/')) &&
      !isNonGamePath(f.rel);
  });
  if (!dll) return { codes: [], evidence: [], generic: false };
  const buf = readHead(dll.full || path.join(root, dll.rel), 8 * 1024 * 1024);
  const ascii = buf.toString('latin1');
  const utf16 = buf.toString('utf16le');
  const codes = [];
  const fields = [];
  const fieldRe = /\b(french|english|spanishEuropean|spanishLatinAmerican|spanish|portuguese|german|italian|chineseSimplified|chineseTraditional|chinese|japanese|korean|russian|czesh|czech|polish|dutch|turkish|ukrainian|arabic)Translation\b/g;
  [ascii, utf16].forEach(function (text) {
    let m;
    fieldRe.lastIndex = 0;
    while ((m = fieldRe.exec(text)) !== null) {
      const code = normalizeLangCode(m[1]);
      if (code && codes.indexOf(code) === -1) codes.push(code);
      if (fields.indexOf(m[0]) === -1) fields.push(m[0]);
    }
  });
  const generic = /\b(I18nEntry|I18nText|LocalizationManager|LocalisationManager|LanguageManager)\b/
    .test(ascii) || /\b(I18nEntry|I18nText)\b/.test(utf16);
  const evidence = [];
  if (fields.length) {
    evidence.push('Assembly-CSharp.dll: campos de tradução farejados (' +
      fields.slice(0, 6).join(', ') + (fields.length > 6 ? ', …' : '') +
      ') — pipeline de localização próprio embutido nos componentes');
  } else if (generic) {
    evidence.push('Assembly-CSharp.dll: classe de localização farejada ' +
      '(I18nEntry/I18nText/LocalizationManager) — línguas embutidas prováveis');
  }
  return { codes: codes, evidence: evidence, generic: generic };
}

/* D1/D5/D6 (v4.0.3, Dome Keeper): evidência Godot mora dentro do
   diretório do .pck — índice em claro, sem extrair nem executar.
   Lê só cabeçalho+diretório e entradas pequenas nomeadas
   (project.godot/project.binary, completion_rates.json, CSV-fonte de
   localização) sob teto; .translation binário (hash→mensagem) NÃO é
   medido aqui — completion declarado sem mensagem acessível é
   declarado não-confrontável, nunca aceito (D6). */
function parseDeclaredRates(text) {
  try {
    const data = JSON.parse(String(text || ''));
    const rates = {};
    function visit(obj, prefix) {
      if (!obj || typeof obj !== 'object') return;
      Object.keys(obj).forEach(function (k) {
        const v = obj[k];
        if (typeof v === 'number' && isFinite(v)) {
          const code = normalizeLangCode(k) || k;
          rates[code] = v;
        } else if (v && typeof v === 'object') {
          const inner = v.completion_rate != null ? v.completion_rate
            : (v.completionRate != null ? v.completionRate
              : (v.rate != null ? v.rate : v.completion));
          if (typeof inner === 'number' && isFinite(inner)) {
            rates[normalizeLangCode(k) || k] = inner;
          } else visit(v, k);
        }
      });
    }
    visit(data, '');
    return Object.keys(rates).length ? rates : null;
  } catch (e) { return null; }
}

function embeddedPckBase(full, size) {
  if (!size || size < 12) return null;
  const tail = readTail(full, 12);
  if (tail.length !== 12 || tail.slice(8).toString('latin1') !== 'GDPC') return null;
  const pckSize = Number(tail.readBigUInt64LE(0));
  const base = size - 12 - pckSize;
  return base >= 0 && pckSize > 0 ? base : null;
}


/* H11: créditos legíveis -> códigos creditados. Conservador: só conta
   menção de locale/nome de língua em texto que também fala de
   crédito/localização/tradução; papel de adaptação só com "adapt"
   perto da menção. Sem isso, crédito não se inventa. */
function extractCreditsFromText(text, registeredLocales) {
  const raw = String(text || '');
  if (!/(credit|locali[sz]|translat|tradu|adapt)/i.test(raw)) return [];
  const out = [];
  const seen = new Set();
  const locales = registeredLocales && registeredLocales.length
    ? registeredLocales : [];
  locales.forEach(function (locale) {
    const variants = [locale, String(locale).replace(/_/g, '-'),
      String(locale).replace(/_/g, ' ')];
    let idx = -1;
    variants.forEach(function (v) {
      const i = raw.toLowerCase().indexOf(v.toLowerCase());
      if (i !== -1 && (idx === -1 || i < idx)) idx = i;
    });
    if (idx === -1) return;
    const windowText = raw.slice(Math.max(0, idx - 160), idx + 220);
    const code = String(locale).replace(/_/g, '-')
      .replace(/-([a-z]{2})$/i, function (m, r) { return '-' + r.toUpperCase(); });
    if (seen.has(code)) return;
    seen.add(code);
    out.push({ code: code,
      role: /adapt/i.test(windowText) ? 'adaptation' : 'translation' });
  });
  return out;
}

function slimLanguageAudit(audit) {
  if (!audit || !audit.ok) return audit;
  const slim = Object.assign({}, audit, {
    perLanguage: (audit.perLanguage || []).map(function (l) {
      const copy = Object.assign({}, l);
      delete copy.residueKeys; delete copy.absentKeys; delete copy.maskedKeys;
      return copy;
    }),
    placeholders: (audit.placeholders || []).slice(0, 50),
    mojibake: (audit.mojibake || []).slice(0, 50)
  });
  if (slim.dualSource && slim.dualSource.perLanguage) {
    slim.dualSource = Object.assign({}, slim.dualSource, {
      perLanguage: slim.dualSource.perLanguage.map(function (l) {
        const byBase = {};
        Object.keys(l.byBase || {}).forEach(function (base) {
          const copy = Object.assign({}, l.byBase[base]);
          delete copy.residueKeys; delete copy.placeholderKeys;
          byBase[base] = copy;
        });
        return Object.assign({}, l, { byBase: byBase });
      })
    });
  }
  if (slim.semanticLayer && slim.semanticLayer.candidates) {
    slim.semanticLayer = Object.assign({}, slim.semanticLayer, {
      candidates: slim.semanticLayer.candidates.slice(0, 50)
    });
  }
  return slim;
}

/* H1/H4/H7–H12: lê os .po de língua do índice sob teto, monta a
   tabela alinhada (msgid = fonte pré-edição) e audita. Conjunto
   atual = chaves presentes em pelo menos metade dos .po registrados
   lidos (fóssil de língua congelada não infla o esforço); com um só
   arquivo, as chaves dele. */
function buildGettextAudit(full, rel, analysis, confronted, byPath, opts) {
  opts = opts || {};
  const langByFile = new Map();
  (confronted.languages || []).forEach(function (l) {
    (l.files || []).forEach(function (f) {
      if (/\.po$/i.test(f)) langByFile.set(f, l);
    });
  });
  const files = [];
  const parsedByLocale = new Map();
  langByFile.forEach(function (lang, file) {
    const entry = byPath.get(file);
    if (!entry) return;
    const buf = godotPck.readPckEntry(full, entry,
      { maxBytes: 16 * 1024 * 1024 });
    if (!buf) {
      files.push({ path: file, locale: lang.locale, code: lang.code,
        status: lang.status, ok: false,
        error: 'entrada não lida (cifrada ou acima do teto de leitura)' });
      return;
    }
    const parsed = godotPck.parseGettextPo(buf);
    files.push({ path: file, locale: lang.locale, code: lang.code,
      status: lang.status, ok: parsed.ok, error: parsed.error || null,
      uniqueKeys: parsed.uniqueKeys, emptyCount: parsed.emptyCount,
      identicalCount: parsed.identicalCount,
      maskedCount: parsed.maskedCount,
      obsoleteCount: parsed.obsoleteCount,
      duplicateCount: parsed.duplicateCount,
      declaredLocale: parsed.declaredLocale || null });
    if (parsed.ok && !parsedByLocale.has(lang.locale)) {
      parsedByLocale.set(lang.locale, { lang: lang, parsed: parsed, file: file });
    }
  });
  if (!parsedByLocale.size) {
    return { files: files, currentKeys: null, audit: null,
      partial: files.length > 0 };
  }
  const registeredParsed = Array.from(parsedByLocale.values())
    .filter(function (x) { return x.lang.status !== 'morta'; });
  const basis = registeredParsed.length ? registeredParsed
    : Array.from(parsedByLocale.values());
  const keyOf = function (m) {
    return (m.msgctxt ? m.msgctxt + '\u0004' : '') + m.msgid;
  };
  const keyCounts = new Map();
  const sourceTextByKey = new Map();
  basis.forEach(function (x) {
    const seen = new Set();
    x.parsed.messages.forEach(function (m) {
      const k = keyOf(m);
      if (!sourceTextByKey.has(k)) sourceTextByKey.set(k, m.msgid);
      if (!seen.has(k)) {
        seen.add(k);
        keyCounts.set(k, (keyCounts.get(k) || 0) + 1);
      }
    });
  });
  const threshold = Math.max(1, Math.ceil(basis.length / 2));
  const currentKeys = Array.from(keyCounts.keys())
    .filter(function (k) { return keyCounts.get(k) >= threshold; });
  const currentSet = new Set(currentKeys);
  const sourceMessages = {};
  currentKeys.forEach(function (k) { sourceMessages[k] = sourceTextByKey.get(k); });
  const languages = Array.from(parsedByLocale.values()).map(function (x) {
    const messages = {};
    x.parsed.messages.forEach(function (m) {
      const k = keyOf(m);
      if (currentSet.has(k) && messages[k] === undefined) {
        messages[k] = m.msgstr;
      }
    });
    return { code: x.lang.code, locale: x.lang.locale, messages: messages };
  });
  const editedEntry = Array.from(parsedByLocale.values()).find(function (x) {
    return /^en($|_)/i.test(x.lang.locale || '');
  });
  const editedMessages = {};
  if (editedEntry) {
    editedEntry.parsed.messages.forEach(function (m) {
      const k = keyOf(m);
      if (currentSet.has(k) && editedMessages[k] === undefined) {
        editedMessages[k] = m.msgstr;
      }
    });
  }
  const audit = languageAudit.auditLanguages({
    source: { code: 'msgid', messages: sourceMessages },
    languages: languages,
    dualSource: editedEntry ? {
      msgid: { code: 'msgid', messages: sourceMessages },
      edited: { code: editedEntry.lang.code, messages: editedMessages }
    } : undefined,
    semanticLayer: { discriminants: opts.semanticDiscriminants },
    credits: opts.credits,
    registeredCodes: (confronted.languages || [])
      .filter(function (l) { return l.status === 'registrada'; })
      .map(function (l) { return l.code; })
  });
  return { files: files, currentKeys: currentKeys.length,
    audit: audit && audit.ok ? slimLanguageAudit(audit) : null,
    partial: files.some(function (f) { return !f.ok; }) ||
      basis.some(function (x) { return x.parsed.messagesTruncated; }),
    editedLocale: editedEntry ? editedEntry.lang.locale : null,
    rel: rel };
}

function analyzeGodotPcks(root, gameFiles, add, evidence, opts) {
  const result = { pcks: [], fonts: [], compatibilityNotes: [],
    declaredCompletion: null, hasPipelineEvidence: false,
    gettextAudits: [] };
  const looseProject = gameFiles.find(function (f) {
    return /(^|\/)project\.godot$/i.test(f.rel.replace(/\\/g, '/'));
  });
  let looseRegistered = null;
  if (looseProject && looseProject.size <= 4 * 1024 * 1024) {
    try {
      looseRegistered = godotPck.parseProjectTranslations(
        fs.readFileSync(looseProject.full || path.join(root, looseProject.rel), 'utf8'));
    } catch (e) { /* projeto ilegível: registro segue não lido */ }
  }
  // D6: completion solto ao lado do jogo também é declaração a confrontar.
  gameFiles.forEach(function (f) {
    const rel = f.rel.replace(/\\/g, '/');
    if (!/(^|\/)completion[_-]?rates?\.json$/i.test(rel) || f.size > 4 * 1024 * 1024) return;
    try {
      const rates = parseDeclaredRates(
        fs.readFileSync(f.full || path.join(root, rel), 'utf8'));
      if (rates && !result.declaredCompletion) {
        result.declaredCompletion = { rates: rates, source: rel, confrontable: false,
          note: 'Taxa de conclusão declarada em ' + rel + ' — só entra como fato depois de confrontada com o medido (idênticas + ausentes + vazias).' };
        result.hasPipelineEvidence = true;
      }
    } catch (e) { /* declaração ilegível não vira fato */ }
  });

  const carriers = gameFiles.filter(function (f) {
    return /\.pck$/i.test(f.rel) || /\.exe$/i.test(f.rel);
  });
  for (const f of carriers) {
    const rel = f.rel.replace(/\\/g, '/');
    const full = f.full || path.join(root, rel);
    let baseOffset = 0;
    if (/\.exe$/i.test(rel)) {
      baseOffset = embeddedPckBase(full, f.size);
      if (baseOffset == null) continue;
    } else {
      const head = readHead(full, 4);
      if (head.toString('latin1') !== 'GDPC') continue;
    }
    const parsed = godotPck.parsePckIndex(full, { baseOffset: baseOffset });
    const info = { rel: rel, embedded: baseOffset > 0, ok: parsed.ok,
      formatVersion: parsed.formatVersion, engineVersion: parsed.engineVersion,
      directoryEncrypted: !!parsed.directoryEncrypted,
      sparseBundle: !!parsed.sparseBundle,
      fileCount: parsed.fileCount || 0,
      encryptedEntries: parsed.encryptedEntries || 0,
      removalEntries: parsed.removalEntries || 0,
      error: parsed.error || null, counts: null, languages: [],
      deadLocales: [], registeredCount: null, sourceKeys: null,
      sourceKeysBasis: null, localizationCsvs: [], completionFiles: [],
      poFiles: [], unregisteredPoCandidates: [], deadFiles: [],
      missingFiles: [], registryRead: false, fontDetails: [],
      gettext: null };
    result.pcks.push(info);
    if (!parsed.ok) {
      evidence.push(rel + ': cabeçalho GDPC presente, mas o diretório do .pck não pôde ser lido (' +
        (parsed.error || 'motivo não declarado') + ') — línguas internas não afirmadas nem negadas.');
      result.hasPipelineEvidence = true;
      continue;
    }
    if (parsed.directoryEncrypted) {
      evidence.push(rel + ': diretório do .pck cifrado (pack_flags) — índice não legível sem chave; línguas internas desconhecidas, não ausentes.');
      result.hasPipelineEvidence = true;
      continue;
    }
    const analysis = godotPck.analyzePckEntries(parsed.entries);
    info.counts = analysis.counts;
    info.localizationCsvs = analysis.localizationCsvs;
    info.completionFiles = analysis.completionFiles;
    info.poFiles = analysis.poFiles || [];
    info.unregisteredPoCandidates = analysis.unregisteredPoCandidates || [];
    info.fontDetails = analysis.fontDetails || [];
    const byPath = new Map(parsed.entries.map(function (e) { return [e.path, e]; }));

    // Registro do projeto: texto solto ou dentro do pacote.
    let registered = looseRegistered;
    if (!registered || !registered.registeredLocales.length) {
      for (const projPath of analysis.projectFiles) {
        const entry = byPath.get(projPath);
        if (!entry) continue;
        const buf = godotPck.readPckEntry(full, entry, { maxBytes: 4 * 1024 * 1024 });
        if (!buf) continue;
        const text = /\.binary$/i.test(projPath)
          ? godotPck.extractPrintableStrings(buf, 4).join('\n')
          : buf.toString('utf8');
        const reg = godotPck.parseProjectTranslations(text);
        if (reg.registeredLocales.length) { registered = reg; break; }
      }
    }
    const confronted = godotPck.confrontRegistered(analysis, registered || { registeredLocales: [] });
    info.languages = confronted.languages;
    info.deadLocales = confronted.deadLocales;
    info.registeredCount = confronted.registeredCount;
    info.registryRead = !!confronted.registryRead;
    info.deadFiles = confronted.deadFiles || [];
    info.missingFiles = confronted.missingFiles || [];
    confronted.languages.forEach(function (l) {
      add(l.code, rel, 'índice do .pck Godot (' + rel + '): ' +
        (l.files && l.files[0] ? l.files[0] : '.translation') +
        (l.status === 'morta' ? ' — arquivo morto, fora do registro do projeto'
          : l.status === 'registrada' ? ' — registrada no projeto'
            : ' — registro do projeto não lido'), false,
        { status: l.status, locale: l.locale || null,
          sources: l.sources || (l.source ? [l.source] : []) });
    });

    if (analysis.counts.translation || analysis.counts.po ||
        analysis.localizationCsvs.length) {
      result.hasPipelineEvidence = true;
      evidence.push(rel + ': índice do .pck em claro — ' +
        analysis.counts.translation + ' arquivo(s) .translation' +
        (analysis.counts.po
          ? ', ' + analysis.counts.po + ' arquivo(s) .po (gettext)' : '') +
        (confronted.languages.length
          ? ' (' + confronted.languages.map(function (l) { return l.locale || l.code; }).join(', ') + ')'
          : '') +
        (analysis.localizationCsvs.length
          ? ', CSV de localização ' + analysis.localizationCsvs.join(', ') : '') +
        (analysis.counts.gd ? ', ' + analysis.counts.gd + ' script(s) .gd' : '') +
        (analysis.counts.gdc ? ', ' + analysis.counts.gdc + ' script(s) .gdc compilado(s)' : '') +
        (analysis.counts.fontdata ? ', ' + analysis.counts.fontdata + ' fonte(s) .fontdata' : '') +
        ' — pipeline de localização do Godot presente' +
        (analysis.counts.po && !analysis.counts.translation
          ? ' (gettext .po em texto claro)' : '') + '.');
    }
    if ((confronted.deadPoCandidates || []).length) {
      evidence.push(rel + ': .po fora do registro do projeto (candidato a arquivo morto/de trabalho): ' +
        confronted.deadPoCandidates.join(', ') + '.');
    }
    if (confronted.deadLocales.length) {
      evidence.push(rel + ': língua(s) morta(s) no pacote, fora do registro do projeto: ' +
        confronted.deadLocales.join(', ') + ' — peso no .pck, não são línguas jogáveis.');
    }
    if (parsed.encryptedEntries) {
      evidence.push(rel + ': ' + parsed.encryptedEntries +
        ' entrada(s) cifrada(s) no índice do .pck (flags por entrada) — listar dá, extrair essas exige chave.');
    }
    analysis.fontFiles.forEach(function (fontPath) {
      const entry = byPath.get(fontPath);
      result.fonts.push({ rel: rel + '!' + fontPath,
        size: entry ? entry.size : 0, internal: true, container: rel });
    });
    // CSV-fonte: chaves contáveis sem extrair o pacote inteiro.
    for (const csvPath of analysis.localizationCsvs) {
      const entry = byPath.get(csvPath);
      if (!entry) continue;
      const buf = godotPck.readPckEntry(full, entry, { maxBytes: 16 * 1024 * 1024 });
      if (!buf) continue;
      const csvInfo = csvlangs.analyzeCsvText(buf.toString('utf8'), csvPath);
      if (csvInfo.uniqueKeys > 0) {
        info.sourceKeys = csvInfo.uniqueKeys;
        evidence.push(rel + '!' + csvPath + ': ' + csvInfo.uniqueKeys +
          ' chave(s) única(s) no CSV-fonte de localização (contadas no índice, sem extrair).');
        break;
      }
    }
    // H1/H4: .po de língua lidos sob teto -> esforço exato + auditoria.
    if (analysis.counts.po) {
      let credits = opts && opts.credits;
      if (credits === undefined) {
        const found = [];
        parsed.entries.forEach(function (entry) {
          if (found.length || entry.size > 4 * 1024 * 1024) return;
          if (!/credit/i.test(entry.path) ||
              !/\.(tscn|tres|txt|csv|json|md)$/i.test(entry.path)) return;
          const buf = godotPck.readPckEntry(full, entry,
            { maxBytes: 4 * 1024 * 1024 });
          if (!buf) return;
          extractCreditsFromText(buf.toString('utf8'),
            confronted.registeredLocales).forEach(function (c) {
              if (!found.some(function (x) { return x.code === c.code; })) {
                found.push(c);
              }
            });
        });
        credits = found.length ? found : undefined;
      }
      const gettext = buildGettextAudit(full, rel, analysis, confronted,
        byPath, { semanticDiscriminants: opts && opts.semanticDiscriminants,
          credits: credits });
      info.gettext = gettext;
      if (gettext.currentKeys != null) {
        info.sourceKeys = gettext.currentKeys;
        info.sourceKeysBasis = 'gettext-po';
        evidence.push(rel + ': ' + gettext.currentKeys +
          ' chave(s) do conjunto atual contadas nos .po registrados' +
          ' (msgid é a fonte pré-edição; base declarada, sem extrair o pacote).');
      }
      if (gettext.audit) {
        result.gettextAudits.push({ rel: rel + '!translation/*.po',
          kind: 'gettext', audit: gettext.audit });
        const maskedLangs = (gettext.audit.perLanguage || [])
          .filter(function (l) { return l.masked > 0; });
        maskedLangs.forEach(function (l) {
          evidence.push(rel + ': ' + l.code + ' tem ' + l.masked +
            ' entrada(s) mascarada(s) (pseudo-localização) — cobertura real ' +
            Math.round(l.realCoveragePct || 0) + '%, não a contagem de presentes.');
        });
      }
    }
    // D6: completion declarado dentro do pacote.
    for (const compPath of analysis.completionFiles) {
      const entry = byPath.get(compPath);
      if (!entry) continue;
      const buf = godotPck.readPckEntry(full, entry, { maxBytes: 4 * 1024 * 1024 });
      if (!buf) continue;
      const rates = parseDeclaredRates(buf.toString('utf8'));
      if (rates && !result.declaredCompletion) {
        result.declaredCompletion = { rates: rates,
          source: rel + '!' + compPath, confrontable: false,
          note: 'Taxa de conclusão declarada em ' + compPath +
            ' dentro do .pck — as mensagens .translation são binárias (hash→mensagem), então o declarado NÃO foi confrontado com o medido sem extração; não aceitar a taxa como fato.' };
        evidence.push(result.declaredCompletion.note);
      }
    }
    if (analysis.counts.gdextension) {
      result.compatibilityNotes.push(rel + ': ' + analysis.counts.gdextension +
        ' extensão(ões) GDExtension declarada(s) no pacote — compatibilidade de biblioteca nativa a conferir no patch, sem virar bloqueio.');
    }
  }

  // D5: build customizada / GodotSteam na string do exe + .dll ao lado.
  const dlls = gameFiles.filter(function (f) { return /\.dll$/i.test(f.rel); });
  const gdextDlls = dlls.filter(function (f) {
    return !/steam_api/i.test(f.rel) && !isNonGamePath(f.rel);
  });
  if (result.pcks.length && gdextDlls.length) {
    result.compatibilityNotes.push('DLL(s) ao lado do .pck (' +
      gdextDlls.map(function (f) { return f.rel.replace(/\\/g, '/'); }).join(', ') +
      ') — provável GDExtension/biblioteca nativa; nota de compatibilidade, não risco.');
  }
  for (const f of gameFiles.filter(function (x) { return /\.exe$/i.test(x.rel); }).slice(0, 4)) {
    if (!result.pcks.length || f.size > 128 * 1024 * 1024) continue;
    try {
      const buf = fs.readFileSync(f.full || path.join(root, f.rel));
      const custom = buf.includes(Buffer.from('custom_build'));
      const steam = buf.includes(Buffer.from('GodotSteam'));
      if (custom || steam) {
        result.compatibilityNotes.push(f.rel.replace(/\\/g, '/') +
          ': build Godot customizada detectada na string de versão' +
          (steam ? ' (GodotSteam)' : '') +
          ' — template não-oficial; bytecode/RSRC podem variar do Godot padrão (nota de compatibilidade, não risco).');
      }
    } catch (e) { /* exe ilegível: sem nota inventada */ }
  }
  /* H3: compatibilidade NÃO entra em evidence (canal de língua). */
  return result;
}

function analyzeLanguages(root, files, opts) {
  const byCode = new Map();
  const evidence = [];
  function add(code, dir, source, empty, extra) {
    if (!code) return;
    const prev = byCode.get(code);
    if (!prev) {
      byCode.set(code, Object.assign({ dir: dir, name: code, code: code,
        source: source, empty: !!empty }, extra || {}));
    } else {
      if (prev.empty && !empty) {
        prev.empty = false; prev.dir = dir; prev.source = source;
      }
      if (extra) Object.assign(prev, extra);
    }
  }
  const gameFiles = files.filter(function (f) { return !isNonGamePath(f.rel); });

  gameFiles.forEach(function (f) {
    const rel = f.rel.replace(/\\/g, '/');
    const parts = rel.split('/');
    const base = parts[parts.length - 1];
    const ext = path.extname(base).toLowerCase();
    // B1: nome do bundle Addressables grita a língua.
    const bundleCode = langFromStringTableName(base);
    if (bundleCode) {
      add(bundleCode, rel, 'bundle Addressables ' + base, false);
      return;
    }
    // Pasta de código (en/, pt-BR/...) com arquivo dentro.
    for (let i = 0; i < parts.length - 1; i++) {
      const code = normalizeLangCode(parts[i]);
      if (code && LANG_CODE_RE.test(parts[i])) {
        const empty = isEmptyLanguageFile(f.full || path.join(root, rel), f.size);
        add(code, parts.slice(0, i + 1).join('/'),
          'pasta de idioma ' + parts[i] + '/', empty);
      }
    }
    // Arquivo por idioma: en.json, pt-BR.po, strings_fr.xml,
    // dialogue.en.csv, localization/pt.json — código no nome com
    // contexto de localização, ou código com região (pt-BR/en-US).
    const stem = base.replace(/\.[^.]+$/, '');
    const locContext = /(localization|localisation|locale|lang|strings?|translation|dialog)/i
      .test(rel);
    if (PLAIN_TEXT_EXT.has(ext) || ext === '.locres' || ext === '.bundle') {
      const tokens = stem.split(/[._\-() ]+/).filter(Boolean);
      // código com região colado (pt-BR, en_US, zh-Hans)
      const regionMatch = stem.match(/(?:^|[._\- ])([a-z]{2,3}[-_](?:[a-z]{2,4}|\d{3}))(?:$|[._\- ])/i);
      let code = regionMatch ? normalizeLangCode(regionMatch[1]) : null;
      if (!code && locContext) {
        for (const tok of tokens) {
          code = normalizeLangCode(tok);
          if (code) break;
        }
        if (!code) code = normalizeLangCode(stem);
      }
      if (!code && LANG_CODE_RE.test(stem)) code = normalizeLangCode(stem);
      if (code) {
        const empty = isEmptyLanguageFile(f.full || path.join(root, rel), f.size);
        add(code, rel, 'arquivo de idioma ' + base + (empty ? ' (slot vazio)' : ''), empty);
      }
    }
  });

  // B1: catalog/settings de aa/ — ler o mapa, não só o nome do bundle.
  gameFiles.forEach(function (f) {
    const rel = f.rel.replace(/\\/g, '/');
    if (!/(^|\/)aa\/(catalog[^/]*|settings)\.json$/i.test(rel)) return;
    evidence.push(rel + ' — Addressables presente (catálogo/config de localização provável)');
    if (f.size > 4 * 1024 * 1024) return;
    try {
      const text = fs.readFileSync(f.full || path.join(root, rel), 'utf8');
      const re = /localization-(?:string-tables|asset-tables|assets)-[^"\\]+/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        const code = langFromStringTableName(m[0]);
        if (code) add(code, rel, 'catálogo Addressables ' + rel, false);
      }
      /* A1 (estudo nº 6, Against the Storm): sistema próprio via
         Resources — o catálogo lista os endereços "Texts/<código>"
         em m_InternalIds em texto claro. Ler o mapa inteiro: cada
         endereço de pasta de textos com código de língua válido é
         uma língua presente (o texto mora em resources.assets,
         não no bundle). "Texts/Last Release Version" não é código
         e fica fora sozinho. */
      const idRe = /"(?:Texts|Localization|Localisation|Languages|Lang|Strings)\/([A-Za-z]{2,3}(?:[-_][A-Za-z]{2,5})?)"/g;
      while ((m = idRe.exec(text)) !== null) {
        const code = normalizeLangCode(m[1]);
        if (code) {
          add(code, rel, 'catálogo Addressables ' + rel +
            ' (endereço Texts/' + m[1] + ' — texto em Resources/resources.assets)',
            false);
        }
      }
    } catch (e) { /* catálogo ilegível: a evidência do nome fica */ }
  });

  // B6: DLLs de localização como evidência citada.
  const dllEvidence = [];
  gameFiles.forEach(function (f) {
    const base = f.rel.replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (LOCALIZATION_DLLS[base] && dllEvidence.indexOf(LOCALIZATION_DLLS[base]) === -1) {
      dllEvidence.push(LOCALIZATION_DLLS[base]);
    }
  });
  dllEvidence.forEach(function (e) { evidence.push(e); });

  // S3: pipeline próprio embutido na Assembly-CSharp.
  const sniff = sniffAssemblyLanguages(root, gameFiles);
  sniff.codes.forEach(function (code) {
    add(code, 'Managed/Assembly-CSharp.dll',
      'campo de tradução na Assembly-CSharp.dll', false);
  });
  sniff.evidence.forEach(function (e) { evidence.push(e); });

  // D1: índice do .pck Godot (línguas/fontes/pipeline sem extrair).
  const godot = analyzeGodotPcks(root, gameFiles, add, evidence, opts || {});

  const languages = Array.from(byCode.values())
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
  const filled = languages.filter(function (l) { return !l.empty; });
  const hasPipelineEvidence = languages.length > 0 || evidence.length > 0 || godot.hasPipelineEvidence;
  let note = null;
  if (!filled.length && hasPipelineEvidence) {
    note = languages.length && languages.every(function (l) { return l.empty; })
      ? 'Há slot(s) de idioma vazio(s) (' +
        languages.map(function (l) { return l.name; }).join(', ') +
        ') — o pipeline de localização existe, mas nenhum texto foi encontrado nesses arquivos.'
      : 'Línguas embutidas não detectáveis sem extrair: há evidência de ' +
        'pipeline de localização (' + evidence.join('; ') + '), mas nenhuma ' +
        'língua nomeada saiu dos nomes de arquivo — o texto provavelmente ' +
        'mora dentro de contêiner/componente.';
  }
  return { languages: languages, filled: filled, evidence: evidence,
    dllEvidence: dllEvidence, hasPipelineEvidence: hasPipelineEvidence,
    note: note, godot: godot,
    declaredCompletion: godot.declaredCompletion,
    internalFonts: godot.fonts,
    compatibilityNotes: godot.compatibilityNotes };
}

function findLanguages(root, files) {
  return analyzeLanguages(root, files).languages;
}

/* B7: nome do jogo pelo app.info do Unity (linha 1 = publicadora,
   linha 2 = nome do jogo), quando existir e for plausível. */
function gameNameFromAppInfo(root, files) {
  const infos = files.filter(function (f) {
    return /(^|\/)app\.info$/i.test(f.rel.replace(/\\/g, '/')) && !isNonGamePath(f.rel);
  }).sort(function (a, b) { return a.rel.length - b.rel.length; });
  for (const info of infos) {
    try {
      const lines = fs.readFileSync(info.full || path.join(root, info.rel), 'utf8')
        .split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      const name = lines.length >= 2 ? lines[1] : lines[0];
      if (name && name.length >= 2 && name.length <= 100 &&
          !/[\\/:*?"<>|]/.test(name)) {
        return { name: name, source: info.rel.replace(/\\/g, '/') };
      }
    } catch (e) { /* app.info ilegível: nome da pasta */ }
  }
  return null;
}

/* ---------- Ferramentas recomendadas por engine ---------- */
function recommendedTools(engineName, backend) {
  const tools = [];
  if (engineName === 'Unreal Engine') {
    // N4: ferramentas alinhadas ao backend detectado, com os ids do
    // toolmanager (fmodel/unrealrezen/retoc/repak/ueextractor/
    // textextractor). UEExtractor extrai; a escrita de volta do
    // .locres traduzido NÃO é automatizada — nada de prometer
    // reconversão que o app não faz.
    const isZen = /iostore|zen/i.test(backend || '');
    const isClassicPak = /cl[aá]ssico|legado/i.test(backend || '');
    const ueExtractor = { id: 'ueextractor', name: 'UEExtractor', url: 'https://github.com/SolicenTEAM/UEExtractor', why: 'Extrai os textos dos .locres, DataTables e StringTables para CSV. A escrita de volta do .locres traduzido não é automatizada por esta rota — ela entra no empacotamento (UnrealReZen/patch).' };
    if (isZen) {
      tools.push({ id: 'fmodel', name: 'FModel', url: 'https://github.com/4sval/FModel', why: 'Explora o contêiner IoStore/Zen (.utoc/.ucas) e extrai os arquivos Zen originais, .locres e assets.' });
      tools.push({ id: 'unrealrezen', name: 'UnrealReZen', url: 'https://github.com/Nuked88/UnrealReZen/releases', why: 'Empacota o contêiner IoStore (.utoc/.ucas) a partir dos arquivos Zen originais extraídos com o FModel, já com a tradução aplicada (patch de controle antes).' });
      tools.push({ id: 'retoc', name: 'retoc', url: 'https://github.com/trumank/retoc', why: 'Lê/converte contêineres IoStore (.utoc/.ucas) — leitura e diagnóstico da rota Zen.' });
      tools.push(ueExtractor);
      tools.push({ id: 'textextractor', name: 'UE4TextExtractor', url: 'https://github.com/VD42/UE4TextExtractor', why: 'Lê os textos localizáveis dos .uasset/.uexp/.umap extraídos.' });
    } else if (isClassicPak) {
      tools.push({ id: 'repak', name: 'repak', url: 'https://github.com/trumank/repak', why: 'Desempacota e reempacota .pak clássico (legado) do Unreal Engine.' });
      tools.push({ id: 'retoc', name: 'retoc', url: 'https://github.com/trumank/retoc', why: 'Também lê .pak e contêineres IoStore — útil para conferir o conteúdo.' });
      tools.push({ id: 'fmodel', name: 'FModel', url: 'https://github.com/4sval/FModel', why: 'Explora o .pak e extrai .locres e assets do Unreal 4/5.' });
      tools.push(ueExtractor);
    } else {
      tools.push({ id: 'fmodel', name: 'FModel', url: 'https://github.com/4sval/FModel', why: 'Explora .pak/.utoc e extrai .locres e assets do Unreal 4/5.' });
      tools.push({ id: 'repak', name: 'repak', url: 'https://github.com/trumank/repak', why: 'Se o jogo for .pak clássico: desempacota e reempacota o .pak.' });
      tools.push({ id: 'retoc', name: 'retoc', url: 'https://github.com/trumank/retoc', why: 'Se houver IoStore (.utoc/.ucas): lê/converte o contêiner Zen.' });
      tools.push({ id: 'unrealrezen', name: 'UnrealReZen', url: 'https://github.com/Nuked88/UnrealReZen/releases', why: 'Se houver IoStore: empacota o .utoc/.ucas a partir dos Zen originais do FModel, com a tradução aplicada.' });
      tools.push(ueExtractor);
    }
  } else if (engineName === 'Unity') {
    tools.push({ id: 'assetripper', name: 'AssetRipper', url: 'https://github.com/AssetRipper/AssetRipper', why: 'Extrai assets e textos de jogos Unity (Mono e IL2CPP).' });
    tools.push({ id: 'uabea', name: 'UABEA', url: 'https://github.com/nesrak1/UABEA', why: 'Edita AssetBundles in-place — útil para reinstalar textos traduzidos.' });
    tools.push({ id: 'unitypy', name: 'UnityPy', url: 'https://github.com/K0lb3/UnityPy', why: 'Biblioteca Python para ler e editar bundles Unity.' });
    if (backend === 'IL2CPP') {
      tools.push({ name: 'Il2CppDumper / Cpp2IL', url: 'https://github.com/Perfare/Il2CppDumper', why: 'Recupera metadados de builds IL2CPP (strings do código nativo não são traduzíveis por assets).' });
      tools.push({ name: 'BepInEx 6 + XUnity.AutoTranslator', url: 'https://github.com/bbepis/XUnity.AutoTranslator', why: 'Tradução em tempo de execução — útil para testar, não para localização final.' });
    }
  } else if (engineName === 'Godot') {
    tools.push({ id: 'gdre', name: 'GDRE Tools (gdsdecomp)', url: 'https://github.com/GDRETools/gdsdecomp', why: 'Descompila .pck de Godot e extrai/recupera os arquivos do jogo (repositório oficial atual).' });
  } else if (engineName === 'Ren\'Py') {
    tools.push({ name: 'unrpyc', url: 'https://github.com/CensoredUsername/unrpyc', why: 'Converte .rpyc compilado de volta em .rpy legível.' });
    tools.push({ name: 'rpatool', url: 'https://github.com/shizmob/rpatool', why: 'Extrai arquivos .rpa do Ren\'Py.' });
  } else if (engineName === 'RPG Maker') {
    tools.push({ name: 'RPG Maker Trans', url: 'https://github.com/vgvgf/RPGMakerTrans', why: 'Extrai e reinjeta textos de jogos RPG Maker.' });
  } else if (engineName === 'neoSphere') {
    tools.push({ name: 'Editor de texto', url: '', why: 'Scripts neoSphere são .js de texto claro — a tradução é direta nos arquivos.' });
  } else if (engineName === 'GameMaker') {
    tools.push({ name: 'UndertaleModTool (GPL-3.0, externo/manual)', url: '', why: 'Lê a tabela de strings (STRG) do data.win. GPL: nunca embutido nem baixado sozinho — baixe manualmente e coloque na pasta de ferramentas do usuário.' });
  } else if (engineName === 'Construct' || engineName === 'TyranoScript / TyranoBuilder' ||
             engineName === 'KiriKiri (KAG)' || engineName === 'Wolf RPG Editor' ||
             engineName === 'Source / Source 2' || engineName === 'MonoGame / FNA / XNA' ||
             engineName === 'LÖVE' || engineName === 'NScripter / ONScripter') {
    // Detectado com rota conhecida, ainda sem pipeline no app:
    // dizer isso é melhor que fingir suporte ou cair em "desconhecido".
    tools.push({ name: 'Ainda sem pipeline no app', url: '', why: 'Motor reconhecido e rota de tradução conhecida (ver o cartão de detecção), mas o pipeline ainda não foi construído nesta versão.' });
  }
  tools.push({ name: 'game-l10n-tools (índice)', url: 'https://github.com/kakala99/game-l10n-tools', why: 'Guia curado de ferramentas de localização por engine.' });
  return tools;
}

/* N3: totalStrings null = desconhecido até extrair (texto em
   contêiner sem texto solto suficiente). Nunca transformar amostra
   de cabeça de contêiner em total, nem chamar isso de rápido. */
function effortEstimate(totalStrings, risks, opts) {
  opts = opts || {};
  let level, note;
  if (totalStrings == null) {
    level = 'Desconhecido até extrair';
    note = opts.note || 'O texto mora dentro de contêiner(es) e não há texto solto suficiente para estimar — o volume só aparece depois de extrair. Nenhum número é exibido porque amostra de cabeça de contêiner não é total de textos.';
  } else if (totalStrings < 500) { level = 'Pequeno'; note = 'Poucos textos — tradução rápida.'; }
  else if (totalStrings < 5000) { level = 'Médio'; note = 'Volume moderado — algumas semanas de trabalho.'; }
  else if (totalStrings < 20000) { level = 'Grande'; note = 'Volume alto — projeto de meses, vale dividir em lotes.'; }
  else { level = 'Muito grande'; note = 'Volume muito alto — projeto longo, priorize por capítulos/áreas.'; }
  if (opts.note && totalStrings != null) note = opts.note;
  if (opts.partial && totalStrings != null) {
    note += ' Estimativa só dos textos soltos contáveis; o contêiner pode guardar mais texto do que isso.';
  }
  if (risks.length) note += ' Atenção: ' + risks.length + ' bloqueio(s) detectado(s) (ver riscos).';
  return { level: level, totalStrings: totalStrings, note: note,
    unknown: totalStrings == null, partial: !!opts.partial,
    basis: opts.basis || (totalStrings == null ? 'conteiner-sem-texto-solto' : 'textos-contaveis') };
}

/* ---------- Scan principal ---------- */
async function scanGame(gameFolder, opts) {
  opts = opts || {};
  const startedAt = new Date().toISOString();
  const root = path.resolve(gameFolder);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('Pasta não encontrada ou não é uma pasta: ' + gameFolder);
  }
  const files = walkDir(root);
  if (opts.onProgress) opts.onProgress({ phase: 'inventario', done: files.length, total: files.length });
  const engine = detectEngine(root, files);
  const langAnalysis = analyzeLanguages(root, files, opts);
  const languages = langAnalysis.languages;
  /* FL1 (Floral Aroma, RPG Maker XP): texto dentro do .rgssad
     criptografado — languages: [] sem nota lia como "jogo sem línguas"
     (padrão SA4/SB1). Aqui [] significa "não lido sem desempacotar". */
  if (!languages.length && !langAnalysis.note &&
      engine.id === 'rpgmaker' && /^(XP|VX|VX Ace)$/.test(engine.backend || '')) {
    langAnalysis.note = 'Línguas não determináveis sem desempacotar o ' +
      'arquivo RGSS: o texto mora dentro do contêiner criptografado ' +
      '(Data/*.rxdata) — languages: [] aqui é "não lido", não "sem línguas".';
  }
  // B6: evidência de localização citada também no cartão da engine.
  langAnalysis.dllEvidence.forEach(function (e) {
    if (engine.evidence.indexOf(e) === -1) engine.evidence.push(e);
  });
  // D1/D5: evidência do índice .pck e notas de compatibilidade no cartão.
  (langAnalysis.evidence || []).forEach(function (e) {
    if (/\.pck|completion/i.test(e) &&
        engine.evidence.indexOf(e) === -1) engine.evidence.push(e);
  });
  // B7: app.info manda no nome; pasta é o fallback.
  const appInfo = gameNameFromAppInfo(root, files);
  const gameName = appInfo ? appInfo.name : path.basename(root);
  const gameNameSource = appInfo ? appInfo.source : 'nome da pasta';
  // S2: .txt irmão de banco .bnk é tabela Wwise, não diálogo.
  const wwiseDirs = new Set(files.filter(function (f) {
    return /\.bnk$/i.test(f.rel);
  }).map(function (f) {
    const rel = f.rel.replace(/\\/g, '/');
    return rel.slice(0, rel.lastIndexOf('/')).toLowerCase();
  }));

  const candidates = [];
  const fonts = [];
  const textures = [];
  const ignored = [];
  let totalBytes = 0;      // só arquivos do jogo (N5)
  let totalBytesAll = 0;   // tudo que estava na pasta

  for (const f of files) {
    totalBytesAll += f.size;
    const ext = path.extname(f.rel).toLowerCase();
    const reason = nonGameReason(f.rel);
    const nonGame = reason !== null;
    if (!nonGame) totalBytes += f.size;
    let category = classifyFile(f.rel, ext, f.size);
    let toolNote = toolConfigReason(f.rel);
    const relNorm = f.rel.replace(/\\/g, '/');
    const parentDir = relNorm.slice(0, relNorm.lastIndexOf('/')).toLowerCase();
    if (!toolNote && ext === '.txt' && wwiseDirs.has(parentDir)) {
      toolNote = 'Tabela de eventos Wwise (irmã de banco .bnk) — áudio, não texto do jogo';
      category = 'BAIXA';
    }
    if (nonGame) category = 'BAIXA'; // Engine/resíduo: não é texto do jogo
    // D4: contêiner que o detector já sabe ser morada do texto é ALTA.
    let isGodotPck = false;
    if (!nonGame && ext === '.pck') {
      isGodotPck = readHead(f.full, 4).toString('latin1') === 'GDPC';
      if (isGodotPck) category = 'ALTA';
    }
    /* Frosty Leaves (RPG Maker XP): o .rgssad é onde mora TODO o texto
       (Data/*.rxdata dentro do arquivo criptografado) — era BAIXA,
       encrypted=false e 0 strings, apesar de o detector já conhecer o
       arquivo. Mesmo padrão D4 do .pck: magia confere -> ALTA. */
    let isRgssArchive = false;
    if (!nonGame && (ext === '.rgssad' || ext === '.rgss2a' || ext === '.rgss3a')) {
      isRgssArchive = readHead(f.full, 6).toString('latin1') === 'RGSSAD';
      if (isRgssArchive) category = 'ALTA';
    }
    if (!nonGame && ext === '.exe' && embeddedPckBase(f.full, f.size) != null) {
      isGodotPck = true;
      category = 'ALTA';
    }
    // S1: bundle UnityFS sem extensão é contêiner — magia, não extensão.
    let isUnityBundle = false;
    if (!nonGame && ext === '' && f.size > 7) {
      const head8 = readHead(f.full, 8);
      if (head8.slice(0, 7).toString('latin1') === 'UnityFS') {
        isUnityBundle = true;
        category = 'MÉDIA';
      }
    }
    if (nonGame) ignored.push({ rel: f.rel.replace(/\\/g, '/'), size: f.size,
      sizeHuman: fmtBytes(f.size), reason: reason });
    const isTextLike = !nonGame && (category === 'ALTA' || category === 'MÉDIA');
    let magic = { format: null, note: null };
    let samples = [];
    let samplesNote = null;
    let estStrings = 0;
    let estStringsNote = null;
    let encrypted = false;

    if (isTextLike) {
      const head = readHead(f.full, SAMPLE_BYTES);
      const tail = (ext === '.pak') ? readTail(f.full, 256) : Buffer.alloc(0);
      magic = detectMagic(head, tail, ext);
      if (ext === '.pak' && magic.format === 'PAK (cabeçalho ilegível)') encrypted = true;
      if (isRgssArchive) encrypted = true;
      if (PLAIN_TEXT_EXT.has(ext)) {
        try {
          const text = fs.readFileSync(f.full, 'utf8').slice(0, 200000);
          const credReason = credentialReason(text);
          if (credReason) {
            category = 'BAIXA';
            toolNote = credReason;
            estStrings = 0;
            samples = [];
            samplesNote = 'amostra omitida: arquivo com credencial embutida (RK1)';
          } else {
            const lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l.length >= 4; });
            estStrings = lines.length;
            samples = lines.slice(0, 5);
          }
        } catch (e) { samples = []; }
      } else if (f.size > 0) {
        const strings = extractStrings(head, 4);
        // B5: bundle UnityFS é comprimido — amostragem da cabeça NÃO
        // conta as entradas (43–78 estimadas p/ 4.631 reais). Honesto:
        // estStrings null = não contável sem extrair, mesmo se pequeno.
        if (magic.format && magic.format.indexOf('UnityFS') === 0) {
          isUnityBundle = true;
          estStrings = null;
          estStringsNote = 'não contável sem extrair (bundle UnityFS comprimido)';
        } else if (magic.format === 'PAC Faith Engine (PACK)') {
          /* FF4: .pac pequeno de língua cabia na amostra e contava
             0 strings -> esforço "Pequeno" falso. Texto mora nos
             .nxd/.pzd em chunks GDeflate: não contável sem extrair. */
          estStrings = null;
          estStringsNote = 'não contável sem extrair (texto nos .nxd/.pzd dentro do .pac Faith Engine)';
        } else if (isRgssArchive) {
          /* Texto cifrado dentro do arquivo RGSS: contagem da cabeça
             seria gibberish/0 — honesto é null (não contável sem
             desempacotar; a chave inicial pode ser não-padrão). */
          estStrings = null;
          estStringsNote = 'não contável sem desempacotar (texto nos Data/*.rxdata dentro do arquivo RGSS criptografado)';
        } else if (magic.format === 'PAK RE Engine (KPKA)') {
          /* SF4 (Estudo 9): .pak KPKA pequeno cabia na amostra e
             contava 0 strings -> esforço "Pequeno". Texto mora nos
             .msg comprimidos/ofuscados: não contável sem extrair,
             qualquer que seja o tamanho do contêiner. */
          estStrings = null;
          estStringsNote = 'não contável sem extrair (texto nos .msg dentro do .pak RE Engine)';
        } else {
          // N3: binário maior que a amostra = cabeça só; a contagem da
          // amostra NÃO é total (estStrings null = desconhecido).
          // Binário inteiro dentro da amostra pode ser contado.
          estStrings = f.size <= SAMPLE_BYTES
            ? strings.filter(looksLikeSentence).length : null;
          if (estStrings == null) {
            estStringsNote = 'não contável sem extrair (contêiner maior que a amostra)';
          }
        }
        // D2/N3: amostra de cabeça de contêiner binário é gibberish
        // (Æøli, úzTñ no Dome Keeper) — nunca exibida como texto.
        if (CONTAINER_EXT.has(ext) || isUnityBundle || isGodotPck) {
          samples = [];
          samplesNote = 'amostra de contêiner binário não exibida como texto — o conteúdo só aparece depois de extrair';
          if (isGodotPck) {
            const pckInfo = (langAnalysis.godot.pcks || []).find(function (x) {
              return x.rel === relNorm;
            });
            if (pckInfo && pckInfo.sourceKeys != null) {
              estStrings = pckInfo.sourceKeys;
              estStringsNote = pckInfo.sourceKeysBasis === 'gettext-po'
                ? 'chaves do conjunto atual contadas nos .po registrados dentro do .pck (msgid = fonte pré-edição, sem extrair)'
                : 'chaves únicas contadas no CSV-fonte dentro do .pck (índice em claro, sem extrair)';
            } else if (estStrings == null) {
              estStringsNote = 'não contável sem extrair (texto dentro do .pck)';
            }
          }
        } else {
          samples = strings.filter(isReadableSample)
            .filter(function (s) { return !CREDENTIAL_RE.test(s); })
            .slice(0, 5);
        }
      }
    }

    if (!nonGame && FONT_EXT.has(ext)) fonts.push({ rel: f.rel.replace(/\\/g, '/'), size: f.size });
    if (!nonGame && IMAGE_EXT.has(ext)) textures.push({ rel: f.rel.replace(/\\/g, '/'), size: f.size });

    candidates.push({
      rel: f.rel.replace(/\\/g, '/'), size: f.size, sizeHuman: fmtBytes(f.size),
      category: category, ext: ext,
      format: magic.format, magicNote: magic.note,
      estStrings: estStrings, estStringsNote: estStringsNote,
      samples: samples, samplesNote: samplesNote, encrypted: encrypted, isGodotPck: isGodotPck,
      isUnityBundle: isUnityBundle, toolNote: toolNote,
      nonGame: nonGame, ignoreReason: reason
    });
  }

  candidates.sort(function (a, b) {
    const rank = { ALTA: 0, 'MÉDIA': 1, BAIXA: 2 };
    return rank[a.category] - rank[b.category] || b.size - a.size;
  });
  // D1: fontes .fontdata dentro do .pck entram no inventário de fontes.
  (langAnalysis.internalFonts || []).forEach(function (font) {
    if (!fonts.some(function (x) { return x.rel === font.rel; })) fonts.push(font);
  });

  /* v4.0.2 (W2/W4/W5 + W1): CSV solto com colunas de língua, conjunto
     legado (.script/.sig/DT) e índice do .pak clássico. A lógica pura
     mora em csvlangs.js/pakindex.js; aqui ela entra no relatório:
     línguas preenchidas × slots vazios, esforço exato sem duplicata,
     proteção honesta do pak cifrado/assinado. */
  const csvAnalyses = new Map();
  candidates.forEach(function (c) {
    if (c.nonGame || c.ext !== '.csv' || c.toolNote) return;
    if (c.category !== 'ALTA' && c.category !== 'MÉDIA') return;
    csvAnalyses.set(c.rel, csvlangs.analyzeCsvFile(path.join(root, c.rel), { rel: c.rel }));
  });
  const csvAgg = csvlangs.aggregateCsvLanguages(Array.from(csvAnalyses.values()));
  const pakInfoByRel = {};
  let locresSummary = null;
  candidates.forEach(function (c) {
    if (c.nonGame || c.ext !== '.pak') return;
    if (c.format === 'PAK RE Engine (KPKA)') return; // SF3: pakindex é Unreal
    try {
      const info = pakindex.inspectPak(path.join(root, c.rel), { listPaths: true });
      const signed = !!pakindex.findSignatureSibling(path.join(root, c.rel));
      const protection = pakindex.protectionFromPak(info, { signed: signed });
      pakInfoByRel[c.rel] = { info: info, signed: signed, protection: protection };
      c.pakInfo = { version: info.version, encryptedIndex: info.encryptedIndex,
        entriesEncrypted: info.entriesEncrypted, signed: signed,
        protectionLevel: protection.level };
      if (info.encryptedIndex || info.entriesEncrypted) c.encrypted = true;
      if (info.paths && info.paths.length) {
        const sum = pakindex.summarizeLocresPaths(info.paths);
        if (sum && (sum.cultures.length || sum.targets.length)) locresSummary = sum;
      }
    } catch (e) { /* pak ilegível: proteção segue a do detector, sem inventar */ }
  });
  const csvReport = csvlangs.languagesForReport(csvAgg, locresSummary);
  // W2: línguas do cabeçalho do CSV entram no relatório (preenchidas e
  // slots vazios); havendo pipeline, sem-pipeline nunca aparece.
  csvReport.languages.forEach(function (l) {
    const prev = languages.find(function (x) { return x.code === l.code; });
    if (prev) { prev.empty = false; prev.filled = l.filled; }
    else languages.push({ dir: 'CSV solto', name: l.code, code: l.code,
      source: l.source, empty: false, filled: l.filled });
  });
  csvReport.emptySlots.forEach(function (l) {
    if (!languages.some(function (x) { return x.code === l.code; })) {
      languages.push({ dir: 'CSV solto', name: l.code, code: l.code,
        source: l.source, empty: true });
    }
  });
  // SB1 (Estudo 8, Stellar Blade): culturas .locres lidas do índice do
  // .pak são línguas do jogo — entram em languages com a fonte declarada,
  // em vez de languages: [] ao lado da evidência que as lista.
  (csvReport.locresCultures || []).forEach(function (culture) {
    const code = normalizeLangCode(culture) || culture;
    if (!languages.some(function (x) { return x.code === code; })) {
      languages.push({ dir: '.locres no índice do .pak', name: code,
        code: code, source: '.locres do projeto no índice do .pak',
        empty: false });
    }
  });
  // FF5 (Estudo 10): pacotes Faith por língua nomeiam a língua no
  // arquivo (0001.<código>.pac texto, 0002.<código>.pac voz) — entram
  // em languages com a fonte declarada, sem afirmar cobertura:
  // filled fica null (presente != traduzido, contar depois de extrair).
  const FAITH_LANG = { ar: 'ar', cs: 'zh-CN', ct: 'zh-TW', de: 'de',
    en: 'en', es: 'es', fr: 'fr', it: 'it', ja: 'ja', ko: 'ko',
    ls: 'es-419', pb: 'pt-BR', pl: 'pl', ru: 'ru' };
  candidates.forEach(function (c) {
    if (c.nonGame || c.format !== 'PAC Faith Engine (PACK)') return;
    const m = /(^|\/)0001\.([a-z]{2})\.pac$/i.exec(c.rel);
    if (!m) return;
    const raw = m[2].toLowerCase();
    const code = FAITH_LANG[raw] || raw;
    if (!languages.some(function (x) { return x.code === code; })) {
      languages.push({ dir: 'pacote Faith por língua', name: code,
        code: code, source: 'pacote de texto 0001.' + raw + '.pac (cobertura não lida)',
        empty: false, filled: null });
    }
  });
  languages.sort(function (a, b) { return a.name.localeCompare(b.name); });
  if (csvReport.pipelineReady) {
    langAnalysis.hasPipelineEvidence = true;
    langAnalysis.filled = languages.filter(function (l) { return !l.empty; });
    if (csvReport.note) langAnalysis.note = csvReport.note;
    if (csvReport.languages.length || csvReport.emptySlots.length) {
      langAnalysis.evidence.push('CSV(s) de diálogo com colunas de língua: ' +
        csvReport.languages.map(function (l) { return l.code; }).join(', ') +
        (csvReport.emptySlots.length
          ? ' preenchidas; slot(s) vazio(s): ' +
            csvReport.emptySlots.map(function (l) { return l.code; }).join(', ')
          : ''));
    }
    if (locresSummary && locresSummary.cultures.length) {
      langAnalysis.evidence.push('Índice do .pak: .locres do projeto em ' +
        locresSummary.cultures.join(', ') +
        (locresSummary.targets.length
          ? ' (alvos: ' + locresSummary.targets.join(', ') + ')' : ''));
    }
  }

  /* D6–D11 (v4.0.3): auditoria sobre tabela de línguas ACESSÍVEL
     (CSV solto multilíngue). Completion declarado é confrontado com
     o medido; sem tabela acessível, declarado fica não-confrontável
     (declarado em declaredCompletion, nunca aceito como fato). */
  const languageAuditTables = [];
  if (typeof languageAudit.auditCsvTable === 'function') {
    csvAnalyses.forEach(function (analysis, rel) {
      if (!analysis || !analysis.isLanguageTable) return;
      const cand = candidates.find(function (c) { return c.rel === rel; });
      if (!cand || cand.size > 32 * 1024 * 1024) return;
      try {
        const parsed = csvlangs.parseCsv(fs.readFileSync(path.join(root, rel), 'utf8'));
        const audit = languageAudit.auditCsvTable({
          headers: parsed.headers, rows: parsed.rows,
          declaredRates: langAnalysis.declaredCompletion
            ? langAnalysis.declaredCompletion.rates : undefined
        });
        if (audit && audit.ok) {
          // Relatório não carrega conjuntos inteiros de chaves.
          const slim = Object.assign({}, audit, {
            perLanguage: (audit.perLanguage || []).map(function (l) {
              const copy = Object.assign({}, l);
              delete copy.residueKeys; delete copy.absentKeys;
              return copy;
            }),
            placeholders: (audit.placeholders || []).slice(0, 50),
            mojibake: (audit.mojibake || []).slice(0, 50)
          });
          languageAuditTables.push({ rel: rel, audit: slim });
          if (langAnalysis.declaredCompletion) {
            langAnalysis.declaredCompletion.confrontable = true;
            langAnalysis.declaredCompletion.confrontedIn = rel;
          }
        }
      } catch (e) { /* tabela ilegível: auditoria ausente declarada pela falta */ }
    });
  }
  (langAnalysis.godot.gettextAudits || []).forEach(function (t) {
    languageAuditTables.push(t);
  });
  const languageAuditReport = languageAuditTables.length
    ? { tables: languageAuditTables,
        declaredCompletion: langAnalysis.declaredCompletion }
    : null;
  // Categorias do conjunto legado: .script com CSV ALTA irmão é ALTA
  // (estrutura do diálogo); .sig com pak irmão é MÉDIA (W5).
  const altaCsvStems = new Set(candidates.filter(function (c) {
    return !c.nonGame && c.ext === '.csv' && c.category === 'ALTA';
  }).map(function (c) { return c.rel.replace(/\.csv$/i, '').toLowerCase(); }));
  const pakStems = new Set(candidates.filter(function (c) {
    return !c.nonGame && c.ext === '.pak';
  }).map(function (c) { return c.rel.replace(/\.pak$/i, '').toLowerCase(); }));
  candidates.forEach(function (c) {
    if (c.nonGame) return;
    if (c.ext === '.script' &&
        altaCsvStems.has(c.rel.replace(/\.script$/i, '').toLowerCase())) {
      c.category = 'ALTA';
      c.legacyRole = 'estrutura do diálogo (.script) — acompanha o CSV ALTA irmão';
    } else if (c.ext === '.sig' &&
        pakStems.has(c.rel.replace(/\.sig$/i, '').toLowerCase())) {
      c.category = 'MÉDIA';
      c.legacyRole = 'assinatura do .pak irmão — acompanha o contêiner no envio';
    }
  });
  candidates.sort(function (a, b) {
    const rank = { ALTA: 0, 'MÉDIA': 1, BAIXA: 2 };
    return rank[a.category] - rank[b.category] || b.size - a.size;
  });

  const gameCandidates = candidates.filter(function (c) { return !c.nonGame; });
  const alta = gameCandidates.filter(function (c) { return c.category === 'ALTA'; });
  const media = gameCandidates.filter(function (c) { return c.category === 'MÉDIA'; });
  const baixa = gameCandidates.filter(function (c) { return c.category === 'BAIXA'; });
  const gameFiles = gameCandidates.length;
  const empty = files.length === 0;

  /* N3 — esforço: só conta o que é contável (texto solto e binário
     lido inteiro). Contêiner grande sem ALTA/texto solto suficiente
     = desconhecido até extrair, totalStrings null. */
  const countable = alta.concat(media).filter(function (c) { return c.estStrings != null; });
  let countableStrings = countable.reduce(function (s, c) { return s + c.estStrings; }, 0);
  // W4: tabela de línguas em CSV conta exato (chaves únicas, sem
  // duplicata DT/entrega) e substitui a amostragem desses arquivos.
  const exactEffort = csvAgg.tables
    ? csvlangs.exactEffortFromCsvs(gameCandidates.map(function (c) {
        return { rel: c.rel, ext: c.ext, category: c.category,
          analysis: csvAnalyses.get(c.rel) || null };
      }))
    : null;
  if (exactEffort && exactEffort.floorStrings > 0) {
    const csvSampled = countable.filter(function (c) { return c.ext === '.csv'; })
      .reduce(function (sum, c) { return sum + c.estStrings; }, 0);
    countableStrings = countableStrings - csvSampled + exactEffort.floorStrings;
  }
  const unsampledContainers = alta.concat(media).filter(function (c) {
    return (CONTAINER_EXT.has(c.ext) || c.isUnityBundle || c.isGodotPck) &&
      c.estStrings == null;
  });
  const looseAlta = alta.filter(function (c) {
    return c.estStrings != null && c.estStrings > 0 &&
      !CONTAINER_EXT.has(c.ext) && !c.isGodotPck;
  });
  let effortTotal, effortOpts;
  if (empty || gameFiles === 0) {
    effortTotal = null;
    effortOpts = { basis: 'pasta-vazia',
      note: empty
        ? 'A pasta está vazia — não há jogo para estimar. Escolha a pasta do jogo e escaneie de novo.'
        : 'Só há resíduo/arquivos do motor nesta pasta, nenhum arquivo do jogo — confira se a pasta escolhida é mesmo a do jogo.' };
  } else if (unsampledContainers.length && !looseAlta.length) {
    effortTotal = null;
    effortOpts = { basis: 'conteiner-sem-texto-solto' };
  } else if (unsampledContainers.length && !exactEffort &&
      countableStrings < 500) {
    /* RK2 (estudo nº 11; família do SA2 do estudo nº 7): contêiner não
       amostrado + punhado de texto solto (config em StreamingAssets)
       virava esforço "Pequeno, 35 strings — tradução rápida" ao lado
       de 4.963 chaves reais dentro dos .assets. Texto solto abaixo do
       piso de "Pequeno" não sustenta estimativa havendo contêiner por
       extrair: desconhecido até extrair, com o solto declarado. */
    effortTotal = null;
    effortOpts = { basis: 'conteiner-texto-solto-insuficiente',
      note: 'O texto mora dentro de contêiner(es) ainda não extraído(s); os ' +
        countableStrings + ' texto(s) solto(s) contável(is) são config/resíduo ' +
        'perto disso e não sustentam estimativa — o volume só aparece depois de extrair.' };
  } else if (!alta.length && !media.length) {
    effortTotal = null;
    effortOpts = { basis: 'sem-candidatos',
      note: 'Nenhum arquivo candidato a texto foi encontrado — não há base para estimar esforço.' };
  } else {
    effortTotal = countableStrings;
    effortOpts = { partial: unsampledContainers.length > 0 ||
        !!(exactEffort && exactEffort.partial),
      basis: exactEffort && exactEffort.floorStrings > 0
        ? 'csv-cabecalho-exato'
        : (unsampledContainers.length ? 'textos-soltos-parcial' : 'textos-contaveis'),
      note: exactEffort && exactEffort.floorStrings > 0 ? exactEffort.note : undefined };
  }

  // N5 (dogfooding): com layout Unreal (projeto/Content/...), imagem/fonte
  // solta fora da pasta do projeto é resíduo de quem baixou (ex.: PNG de
  // QR na raiz), não textura do jogo — fora dos riscos.
  const projectRoots = [...new Set(gameCandidates.map(function (c) {
    const m = c.rel.match(/^([^/]+)\/Content\//i); return m ? m[1] : null;
  }).filter(Boolean))];
  const inProject = function (rel) {
    return !projectRoots.length || projectRoots.some(function (r) { return rel.indexOf(r + '/') === 0; });
  };
  const gameTextures = textures.filter(function (x) { return inProject(x.rel); });
  const gameFonts = fonts.filter(function (x) { return inProject(x.rel); });

  // Riscos / bloqueios (só do jogo — N5).
  const risks = [];
  if (empty) risks.push({ type: 'pasta-vazia', detail: 'A pasta escolhida está vazia — nenhum arquivo encontrado. Confira se é mesmo a pasta do jogo (a que contém o executável e os dados).' });
  else if (gameFiles === 0) risks.push({ type: 'sem-arquivos-do-jogo', detail: 'Só foram encontrados arquivos do motor/resíduo (' + ignored.length + ' ignorado(s)) — nenhum arquivo do jogo. Confira se a pasta escolhida é mesmo a do jogo.' });
  const encPaks = gameCandidates.filter(function (c) { return c.encrypted; });
  if (encPaks.length) risks.push({ type: 'criptografia', detail: encPaks.length + ' arquivo(s) .pak com cabeçalho ilegível — possível criptografia AES. O Passerelle não obtém nem distribui chaves; sem a chave da sua própria cópia, obtida por meios legítimos, esta etapa não continua. Arquivos: ' + encPaks.map(function (c) { return c.rel; }).join(', ') });
  Object.keys(pakInfoByRel).forEach(function (rel) {
    pakInfoByRel[rel].protection.risks.forEach(function (r) {
      risks.push({ type: r.type, detail: rel + ': ' + r.detail });
    });
  });
  if (engine.name === 'Unity' && engine.backend === 'IL2CPP') risks.push({ type: 'il2cpp', detail: 'Build IL2CPP: strings dentro do código nativo não são traduzíveis por extração de assets — só o que estiver em TextAssets/bundles.' });
  // S5: um único PNG de ícone não é texto-em-imagem do jogo.
  const riskTextures = gameTextures.filter(function (t) {
    return !/icon/i.test(t.rel.split('/').pop());
  });
  if (riskTextures.length) risks.push({ type: 'texto-em-imagem', detail: riskTextures.length + ' arquivo(s) de textura do jogo encontrados (' + riskTextures.slice(0, 3).map(function (t) { return t.rel; }).join(', ') + (riskTextures.length > 3 ? ', …' : '') + '). Texto embutido em imagem precisa ser redesenhado, não basta trocar arquivo de texto.' });
  if (gameFonts.length) risks.push({ type: 'fonte', detail: gameFonts.length + ' arquivo(s) de fonte do jogo encontrados (' + gameFonts.slice(0, 3).map(function (t) { return t.rel; }).join(', ') + (gameFonts.length > 3 ? ', …' : '') + '). Verificar se a fonte cobre os acentos do português (ã, ç, é, ê, í, ó, ô, õ, ú) — fonte sem acento é bloqueio clássico de PT-BR.' });
  // S5: Unity sem fonte solta — fontes podem estar embutidas nos
  // .assets/bundles; declarar, nunca afirmar ausência.
  if (!empty && engine.name === 'Unity' && !gameFonts.length) {
    risks.push({ type: 'fontes-embutidas', detail: 'Nenhuma fonte solta (.ttf/.otf) encontrada — em Unity as fontes podem estar embutidas nos .assets/bundles (objetos Font/TMP_FontAsset). Conferir a cobertura de acentos do português depois de extrair.' });
  }
  // S3/B1: sem-pipeline só sem NENHUMA evidência de localização.
  // Havendo evidência sem língua nomeada (ou só slot vazio), declara-se
  // o que se sabe — nunca "criar o caminho do zero".
  if (!empty && gameFiles > 0 && !langAnalysis.filled.length) {
    if (engine.id === 'faith-engine') {
      /* FF5 (Estudo 10): pipeline Faith é conhecido (pacote por
         língua .nxd/.pzd) — languages [] aqui é "não lido ainda",
         nunca sem-pipeline. Código no nome não é cobertura. */
      risks.push({ type: 'linguas-embutidas',
        detail: 'Faith Engine: as línguas moram em pacotes próprios (data/0001.<código>.pac, .nxd/.pzd) e a voz em pacotes separados (0002.<código>.pac) — pacote presente não é língua traduzida; conte linhas preenchidas × vazias por língua e monte a matriz texto×voz.' });
    } else if (engine.id === 're-engine') {
      /* SF5 (Estudo 9): pipeline RE Engine é conhecido (.msg GMSG,
         33 slots) mas as línguas moram dentro do .pak — languages []
         aqui é "não lido ainda", nunca sem-pipeline. */
      risks.push({ type: 'linguas-embutidas',
        detail: 'RE Engine: as línguas moram dentro dos .msg (GMSG) no re_chunk_*.pak e só aparecem depois de extrair — slot presente não é língua traduzida; conte preenchidas × vazias por língua.' });
    } else if (langAnalysis.hasPipelineEvidence) {
      risks.push({ type: languages.length ? 'lingua-slot-vazio' : 'linguas-embutidas',
        detail: langAnalysis.note });
    } else {
      risks.push({ type: 'sem-pipeline', detail: 'Nenhuma evidência de localização encontrada (pasta/arquivo de idioma, bundle de StringTable, catálogo Addressables, DLL/campo de localização) — o jogo pode não ter pipeline de localização pronto (o texto pode morar dentro de contêiner); a tradução terá de criar o caminho do zero.' });
    }
  }
  // D6: declarado × medido; declarado sem confronto nunca vira fato.
  if (langAnalysis.declaredCompletion) {
    const dc = langAnalysis.declaredCompletion;
    let divergent = [];
    languageAuditTables.forEach(function (t) {
      (t.audit.completion || []).forEach(function (c) {
        if (c.divergent) divergent.push(c);
      });
    });
    if (divergent.length) {
      risks.push({ type: 'completion-declarado-divergente',
        detail: 'Completion declarado (' + dc.source + ') diverge do medido em >5 pontos: ' +
          divergent.map(function (c) {
            return c.code + ' declarado ' + Math.round(c.declaredPct) +
              '% × medido ' + Math.round(c.measuredPct) + '%';
          }).join('; ') +
          '. Vale o medido (idênticas + ausentes + vazias), não a taxa do jogo.' });
    } else if (!dc.confrontable) {
      risks.push({ type: 'completion-declarado-nao-confrontavel',
        detail: dc.note });
    }
  }
  // D8/D10: placeholder quebrado e mojibake na tabela acessível.
  languageAuditTables.forEach(function (t) {
    const ph = t.audit.placeholders || [];
    if (ph.length) {
      risks.push({ type: 'placeholder-divergente',
        detail: ph.length + ' divergência(s) de placeholder em ' + t.rel +
          ' (placeholder é código: ' +
          ph.slice(0, 3).map(function (x) {
            return x.code + ' ' + x.key + ' ' + x.kind;
          }).join('; ') + (ph.length > 3 ? '; …' : '') + ').' });
    }
    const moji = t.audit.mojibake || [];
    if (moji.length) {
      const pipeline = (t.audit.mojibakeByKey || []).filter(function (x) {
        return x.pipelineSuspect;
      });
      risks.push({ type: 'mojibake',
        detail: moji.length + ' artefato(s) de codificação (mojibake) em ' + t.rel +
          (pipeline.length
            ? ' — mesma chave quebrada em ≥2 línguas (' +
              pipeline.map(function (x) { return x.key; }).join(', ') +
              '): defeito de pipeline, não do tradutor.'
            : '.') });
    }
  });
  // H7/H10/H11/H12: máscara, printf alterado, crédito, paradigma.
  languageAuditTables.forEach(function (t) {
    (t.audit.perLanguage || []).forEach(function (l) {
      if (l.masked > 0) {
        risks.push({ type: 'pseudo-localizacao-mascarada',
          detail: l.code + ' em ' + t.rel + ': ' + l.masked +
            ' entrada(s) mascarada(s) sem letras fora de código' +
            ' (pseudo-localização registrada como língua) — cobertura real ' +
            Math.round(l.realCoveragePct || 0) +
            '%, não a contagem de entradas presentes.' });
      }
    });
    const printfAltered = (t.audit.placeholders || [])
      .filter(function (x) { return x.kind === 'printf-alterado'; });
    if (printfAltered.length) {
      risks.push({ type: 'printf-alterado',
        detail: printfAltered.length + ' especificação(ões) printf alterada(s) por dentro em ' +
          t.rel + ' (' + printfAltered.slice(0, 3).map(function (x) {
            return x.code + ' ' + x.key;
          }).join('; ') + ') — formato não se localiza por dentro (%0,2f, %%→%).' });
    }
    (t.audit.portugueseRegister || []).forEach(function (l) {
      if (l.mixedCount > 0) {
        risks.push({ type: 'registro-misturado',
          detail: l.code + ' em ' + t.rel + ': ' + l.mixedCount +
            ' frase(s) com mistura de registro você×tu pelo paradigma' +
            ' (flexão/possessivo, não só pronome).' });
      }
    });
    const credit = t.audit.creditRegime;
    if (credit && credit.confrontable) {
      (credit.perLanguage || []).forEach(function (l) {
        if (l.signal === 'registrada-sem-crédito') {
          risks.push({ type: 'lingua-registrada-sem-credito',
            detail: l.code + ' está registrada mas não aparece nos créditos legíveis de ' +
              t.rel + ' — sinal externo de regime anômalo (máscara/congelada), não prova.' });
        }
        if (l.confrontation ===
            'adaptação-creditada-mas-divergência-alta') {
          risks.push({ type: 'credito-adaptacao-divergencia-alta',
            detail: l.code + ' é creditada como adaptação, mas a divergência de irmãs medida é alta em ' +
              t.rel + ' — reescrita, não adaptação leve.' });
        }
      });
    }
    const semantic = t.audit.semanticLayer;
    if (semantic && semantic.layerAsserted) {
      (semantic.perLanguage || []).forEach(function (l) {
        if (l.layer === 'antiga') {
          risks.push({ type: 'camada-semantica-datada',
            detail: l.code + ' em ' + t.rel +
              ' segue o sentido antigo da fonte pelos discriminantes' +
              ' — completa em chaves, atrasada em sentido.' });
        }
      });
    }
  });
  if (effortTotal == null && unsampledContainers.length) risks.push({ type: 'texto-em-conteiner', detail: 'O texto mora dentro de contêiner(es) (' + unsampledContainers.slice(0, 3).map(function (c) { return c.rel; }).join(', ') + (unsampledContainers.length > 3 ? ', …' : '') + ') — o volume de textos só aparece depois de extrair; nenhuma estimativa é exibida antes disso.' });
  if (!empty && engine.confidence !== 'alta') risks.push({ type: 'engine-incerta', detail: 'Engine detectada com confiança ' + (engine.confidenceLevel || engine.confidence) + ' — confira manualmente antes de decidir as ferramentas.' });

  /* Lista exata do que guardar para quem for traduzir (N4).
     IoStore: trio .pak+.utoc+.ucas do mesmo basename, mais
     global.utoc/global.ucas nomeados (o global acompanha o trio).
     Arquivos fora do jogo nunca entram aqui. */
  const toSend = [];
  const sent = new Set();
  function pushSend(c, why) {
    if (sent.has(c.rel)) return;
    sent.add(c.rel);
    toSend.push({ rel: c.rel, size: c.size, sizeHuman: c.sizeHuman, why: why });
  }
  const isUnity = engine.name === 'Unity';
  if (!isUnity) {
    alta.forEach(function (c) {
      pushSend(c, c.isGodotPck
        ? 'Pacote Godot (.pck GDPC) — o texto mora dentro; enviar o .pck inteiro (índice já lido pelo Passerelle, extração com GDRE Tools)'
        : 'Texto traduzível direto (prioridade ALTA)');
    });
  }
  const ioGroups = {};
  media.forEach(function (c) {
    if (['.pak', '.pac', '.utoc', '.ucas'].indexOf(c.ext) === -1) return;
    const base = c.rel.slice(0, c.rel.length - c.ext.length);
    (ioGroups[base] = ioGroups[base] || []).push(c);
  });
  Object.keys(ioGroups).sort().forEach(function (base) {
    const group = ioGroups[base];
    const exts = group.map(function (c) { return c.ext; });
    const isIoStore = exts.indexOf('.utoc') !== -1 || exts.indexOf('.ucas') !== -1;
    const isGlobal = /(^|\/)global$/i.test(base);
    const order = { '.pak': 0, '.utoc': 1, '.ucas': 2 };
    group.slice().sort(function (a, b) { return order[a.ext] - order[b.ext]; })
      .forEach(function (c) {
        if (isGlobal && isIoStore) {
          pushSend(c, 'global' + c.ext + ' — o par global acompanha o trio IoStore; enviar junto, senão o contêiner não abre direito');
        } else if (isIoStore) {
          pushSend(c, 'Parte do trio IoStore (.pak + .utoc + .ucas do mesmo nome) — o texto mora dentro; enviar o trio inteiro, não só o .pak');
        } else if (c.format === 'PAC Faith Engine (PACK)') {
          pushSend(c, 'Contêiner Faith Engine (PACK) — o texto mora nos .nxd/.pzd dentro dele; enviar o .pac da língua inteiro (não é Unreal: repak/FModel não abrem)');
        } else if (c.format === 'PAK RE Engine (KPKA)') {
          pushSend(c, 'Contêiner RE Engine (KPKA) — o texto mora nos .msg (GMSG) dentro dele; enviar o .pak inteiro (não é Unreal: repak/FModel não abrem)');
        } else {
          const pInfo = pakInfoByRel[c.rel];
          pushSend(c, 'Contêiner .pak clássico com textos dentro — precisa de extração (' + (c.format || c.ext) + ')' +
            (pInfo && pInfo.protection.notes.length
              ? ' — ' + pInfo.protection.notes.join(' ') : ''));
        }
      });
  });
  media.filter(function (c) {
    return ['.assets', '.bundle', '.pck', '.rpa', '.locres'].indexOf(c.ext) >= 0 ||
      c.isUnityBundle;
  }).forEach(function (c) {
    pushSend(c, c.isUnityBundle
      ? 'AssetBundle UnityFS' + (c.ext === '' ? ' sem extensão' : '') +
        ' — o texto pode morar dentro; precisa de extração (UnityPy/UABEA/AssetRipper)'
      : 'Contêiner com textos dentro — precisa de extração (' + (c.format || c.ext) + ')');
    // S1: o .manifest irmão acompanha o bundle no envio.
    if (c.isUnityBundle) {
      const manifestRel = c.rel + '.manifest';
      const sibling = gameCandidates.find(function (x) { return x.rel === manifestRel; });
      if (sibling) {
        pushSend(sibling, 'Manifest irmão do bundle ' + c.rel.split('/').pop() +
          ' — lista os assets de origem do bundle; enviar junto');
      }
    }
  });
  // W5: conjunto legado completo — .sig/.script/DT acompanham pak+CSV.
  gameCandidates.forEach(function (c) {
    if (c.ext === '.sig' && c.category === 'MÉDIA') {
      const pakRel = c.rel.replace(/\.sig$/i, '.pak');
      const info = pakInfoByRel[pakRel];
      pushSend(c, 'Assinatura do .pak irmão — enviar junto do contêiner' +
        (info && info.protection.notes.length
          ? ' (' + info.protection.notes.join(' ') + ')' : ''));
    } else if (c.ext === '.script' && c.category === 'ALTA') {
      pushSend(c, 'Estrutura do diálogo (.script: chunks/escolhas/eventos) — sem ela não se sabe o que é alcançável no CSV irmão');
    } else if (c.ext === '.uasset' && /^dt_/i.test(c.rel.split('/').pop())) {
      pushSend(c, 'DataTable de diálogo — pode guardar texto que não está no CSV irmão; enviar junto');
    }
  });
  if (isUnity) {
    // S4: no Mono o texto também mora na Assembly-CSharp.dll.
    const assembly = gameCandidates.find(function (c) {
      return /(^|\/)managed\/assembly-csharp\.dll$/i.test(c.rel);
    });
    if (assembly) {
      pushSend(assembly, 'Assembly-CSharp.dll (Mono) — campos/classes de localização e textos podem morar no código; enviar junto dos bundles');
    }
    alta.forEach(function (c) { pushSend(c, 'Texto traduzível direto (prioridade ALTA)'); });
  }
  if (!toSend.length) toSend.push({ rel: '(nenhum arquivo candidato encontrado)', size: 0, sizeHuman: '—', why: empty ? 'A pasta está vazia — escolha a pasta do jogo.' : 'Guarde este relatório para avaliação manual.' });

  const tools = recommendedTools(engine.name, engine.backend);
  const effort = effortEstimate(effortTotal, risks, effortOpts);

  /* Manifesto SHA-256 + diff com o anterior (N9).
     Só arquivos do jogo são hasheados — Engine/resíduo/ferramenta
     ficam fora por padrão e são declarados em manifestExcluded
     (hash de resíduo só gerava custo e diff falso de log). Sem
     limite de tamanho para arquivo do jogo. Progresso antes de
     cada arquivo e intra-arquivo a cada ~16 MB (onChunk). */
  const manifest = {};
  const hashTargets = gameCandidates;
  const manifestExcluded = {
    count: ignored.length,
    files: ignored.map(function (i) { return i.rel; }),
    note: ignored.length
      ? ignored.length + ' arquivo(s) fora do jogo (Engine/resíduo/ferramenta) não foram hasheados nem contados — ver a lista de ignorados.'
      : 'Nenhum arquivo excluído do manifesto.'
  };
  let hashed = 0;
  for (const c of hashTargets) {
    if (opts.onProgress) opts.onProgress({ phase: 'manifesto', done: hashed, total: hashTargets.length });
    const h = await sha256File(path.join(root, c.rel), opts.onProgress ? function (bytesRead) {
      opts.onProgress({ phase: 'manifesto', done: hashed, total: hashTargets.length,
        file: c.rel, fileBytesRead: bytesRead, fileSize: c.size, intraFile: true });
    } : null);
    if (h) manifest[c.rel] = { sha256: h, size: c.size };
    hashed++;
  }
  if (opts.onProgress) opts.onProgress({ phase: 'manifesto', done: hashed, total: hashTargets.length });
  let manifestDiff = null;
  if (opts.previousManifest) {
    const prev = opts.previousManifest;
    const added = [], removed = [], modified = [];
    let excludedFromPrevious = 0;
    Object.keys(manifest).forEach(function (k) {
      if (!prev[k]) added.push(k);
      else if (prev[k].sha256 !== manifest[k].sha256) modified.push(k);
    });
    Object.keys(prev).forEach(function (k) {
      if (manifest[k]) return;
      // Entrada antiga que hoje é resíduo excluído não é "removido".
      if (isNonGamePath(k)) { excludedFromPrevious++; return; }
      removed.push(k);
    });
    manifestDiff = { added: added, removed: removed, modified: modified,
      excludedFromPrevious: excludedFromPrevious,
      summary: added.length + ' novo(s), ' + removed.length + ' removido(s), ' + modified.length + ' modificado(s)' +
        (excludedFromPrevious ? ' (' + excludedFromPrevious + ' entrada(s) antiga(s) de resíduo/Engine fora do manifesto atual)' : '') };
  }

  return {
    app: 'Passerelle — Passerelle para Tradutores de Jogos',
    version: VERSION,
    scannedAt: startedAt,
    gameFolder: root,
    gameName: gameName,
    gameNameSource: gameNameSource,
    empty: empty,
    engine: engine,
    inventoryNote: engine.inventoryNote || null,
    languages: languages,
    languageEvidence: langAnalysis.evidence,
    languagesNote: langAnalysis.note,
    csvLanguages: csvReport,
    godot: langAnalysis.godot,
    declaredCompletion: langAnalysis.declaredCompletion,
    languageAudit: languageAuditReport,
    compatibilityNotes: langAnalysis.compatibilityNotes,
    exactEffort: exactEffort,
    locresSummary: locresSummary,
    localizationEvidence: langAnalysis.evidence,
    stats: { totalFiles: gameFiles, totalFilesAll: files.length,
      excludedFiles: ignored.length,
      totalBytes: totalBytes, totalHuman: fmtBytes(totalBytes),
      totalBytesAll: totalBytesAll, totalHumanAll: fmtBytes(totalBytesAll),
      alta: alta.length, media: media.length, baixa: baixa.length },
    candidates: candidates,
    fonts: fonts,
    textures: textures,
    risks: risks,
    ignored: ignored,
    tools: tools,
    toSend: toSend,
    effort: effort,
    manifest: manifest,
    manifestExcluded: manifestExcluded,
    manifestDiff: manifestDiff
  };
}

module.exports = { scanGame: scanGame, detectEngine: detectEngine, classifyFile: classifyFile,
  detectMagic: detectMagic, extractStrings: extractStrings, fmtBytes: fmtBytes, VERSION: VERSION,
  isNonGamePath: isNonGamePath, isReadableSample: isReadableSample,
  recommendedTools: recommendedTools, detectors: detectors,
  analyzeLanguages: analyzeLanguages, findLanguages: findLanguages,
  langFromStringTableName: langFromStringTableName,
  toolConfigReason: toolConfigReason, credentialReason: credentialReason,
  normalizeLangCode: normalizeLangCode,
  godotPck: godotPck, languageAudit: languageAudit };
