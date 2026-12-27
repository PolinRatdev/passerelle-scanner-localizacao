'use strict';
/* Registro de detectores de motor/formato — Scanner v4.0.0.
   Tradução para o app da pesquisa de 20/12/2026
   (pesquisa-detector-2026-12-20.md, Judith Bertrand) e do protótipo
   dela. Direção do projeto: facilitador para o máximo de jogos e formatos, com confiança declarada
   possíveis — abrangente, não especificado. Por isso aqui não há
   cascata de ifs com retorno imediato: cada motor é um detector
   registrado que VOTA com evidências sobre o mesmo inventário
   limitado, e um agregador compara os votos e declara, sem fingir:
   certeza / alta / provável / baixa / desconhecido / múltiplo /
   pasta-mãe. Motor novo entra registrando um módulo (registerDetector)
   + testes — agregador, cartão e abas não mudam.

   Três eixos separados, sempre:
     - motor      (Unreal, Unity, Godot, Ren'Py, ...);
     - invólucro  (NW.js, Electron, nenhum) — empacota vários motores
       web e NÃO é motor (confundir os dois é o falso positivo clássico);
     - proteção   (aberto / parcial / criptografado / desconhecido).

   Regras de honestidade (valem para todo detector):
     - assinatura validada (magic/estrutura) > nome de arquivo > extensão;
       extensão sozinha quase nunca prova nada (.pak, .pck, data/*.json
       e package.json são genéricos e pontuam baixo de propósito);
     - versão se LÊ, não se chuta: `version` sempre acompanha
       `versionSource` dizendo de onde ela saiu; sem leitura, null.
       Correções em relação ao detector antigo: .utoc prova IoStore,
       NÃO prova UE5 (IoStore existe desde UE4.25/4.26); o cabeçalho
       GDPC do Godot traz major/minor/patch, e versão implausível
       (ex.: major=0) é recusada em vez de virar "Godot 0.0.0";
     - toda pontuação nasce de uma evidência em pt-BR que o usuário
       pode ler; se não dá para explicar, não pontua;
     - desconhecido é resposta válida, com orientação.

   Segurança/orçamento: somente leitura; nunca executa nada do jogo;
   nunca desserializa pickle/Marshal (o índice do .rpa é pickle — só a
   linha de cabeçalho ASCII é lida); inventário com profundidade e
   teto; leituras de cabeçalho/rodapé/amostra com tetos duros e um
   orçamento total por detecção; ZIP (package.nw, .love) só pelo
   índice central, sem extrair nada; symlink não é seguido.
   Node puro, sem Electron — testável em testes/testar-detectors.js. */

const fs = require('fs');
const path = require('path');
const pakindex = require('./pakindex');
const peversion = require('./peversion');

/* Versão do registro: sobe quando um detector/assinatura muda.
   Serve para invalidar cache de detecção (fingerprint + esta versão).
   v2 (v4.0.2, W1/W3/W6/W7/S7/S8): pak cifrado/assinado não é aberto,
   versão UE do recurso PE, CEF/_CommonRedist fora, ids Unity alinhados. */
const REGISTRY_VERSION = 4; // v4 (Estudo 10/FF1): detector Faith Engine (.pac PACK)

const MAX_DEPTH = 5;          // pastas abaixo da raiz do jogo
const MAX_ENTRIES = 4000;     // teto de arquivos no inventário
const MAX_HEAD = 65536;       // cabeçalho lido de um arquivo (64 KB)
const MAX_TAIL = 4096;        // rodapé lido de um arquivo (4 KB)
const MAX_TEXT = 262144;      // amostra de texto / string (256 KB)
const MAX_READS = 80;         // nº de leituras por detecção
const MAX_READ_BYTES = 4 * 1024 * 1024; // orçamento total de leitura
const MAX_ZIP_TAIL = 131072;  // rabo onde mora o fim do diretório ZIP
const MAX_ZIP_CENTRAL = 1024 * 1024;    // teto do diretório central ZIP
const MAX_ZIP_ENTRIES = 4000; // teto de nomes lidos do índice ZIP
const MAX_SUBFOLDERS = 24;    // subpastas testadas p/ pasta-mãe
const IGNORE_DIRS = /^(node_modules|\.git)$/i;

/* ---------- Inventário limitado ----------
   Mesmo espírito do quickFileList do gamedetect.js (que pode injetar
   o inventário dele em detect(root, { files }) para não listar duas
   vezes). Não segue symlink, não lê conteúdo, declara truncamento. */
function limitedInventory(root, opts) {
  opts = opts || {};
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : MAX_DEPTH;
  const maxEntries = opts.maxEntries != null ? opts.maxEntries : MAX_ENTRIES;
  const base = path.resolve(root);
  const out = [];
  let truncated = false;
  /* N9: omissão por PROFUNDIDADE é declarada à parte do truncamento
     por teto de entradas. Sem isto, "37 arquivos, truncated:false"
     parecia a pasta inteira quando a profundidade tinha cortado o
     resto (dogfooding num jogo comercial, 20/12/2026). depthOmitted=true quando
     existe subpasta além do limite (ela pode conter arquivos que o
     inventário não viu — não afirmamos quantos). */
  let depthOmitted = false;
  /* S7: profundidade só omite se houver arquivo de fato além do
     limite — subpasta vazia (ou só com pastas vazias) além do limite
     não omite nada e não gera nota. Sonda limitada: anda a subárvore
     até achar um arquivo ou estourar o teto de pastas visitadas
     (aí declara omissão, sem afirmar quantos arquivos). */
  function subtreeHasFile(dir) {
    const probe = [dir];
    let visited = 0;
    while (probe.length) {
      if (++visited > 200) return true;
      const curDir = probe.pop();
      let ents;
      try { ents = fs.readdirSync(curDir, { withFileTypes: true }); }
      catch (e) { continue; }
      for (const ent of ents) {
        if (ent.isFile()) return true;
        if (ent.isDirectory() && !IGNORE_DIRS.test(ent.name)) {
          probe.push(path.join(curDir, ent.name));
        }
      }
    }
    return false;
  }
  const stack = [{ dir: base, depth: 0 }];
  while (stack.length) {
    const cur = stack.pop();
    let ents;
    try { ents = fs.readdirSync(cur.dir, { withFileTypes: true }); }
    catch (e) { continue; }
    for (const ent of ents) {
      if (out.length >= maxEntries) { truncated = true; break; }
      const full = path.join(cur.dir, ent.name);
      if (ent.isDirectory()) {
        if (IGNORE_DIRS.test(ent.name)) continue;
        if (cur.depth < maxDepth) {
          stack.push({ dir: full, depth: cur.depth + 1 });
        } else if (!depthOmitted && subtreeHasFile(full)) {
          depthOmitted = true;
        }
      } else if (ent.isFile()) {
        let size = 0;
        try { size = fs.statSync(full).size; } catch (e) { /* ignora */ }
        out.push({ rel: path.relative(base, full).replace(/\\/g, '/'), full: full, size: size });
      }
      // Links simbólicos e outros tipos: ignorados de propósito.
    }
    if (truncated) break;
  }
  const notes = [];
  if (depthOmitted) {
    notes.push('Inventário limitado a ' + maxDepth + ' pastas de profundidade: ' +
      'subpastas mais fundas foram omitidas e podem conter arquivos não listados ' +
      '(' + out.length + ' arquivo(s) listados não são necessariamente a pasta inteira).');
  }
  if (truncated) {
    notes.push('Inventário truncado no teto de ' + maxEntries +
      ' arquivos: há arquivos além dos ' + out.length + ' listados.');
  }
  return { files: out, truncated: truncated,
    depthLimited: depthOmitted, depthOmitted: depthOmitted,
    maxDepth: maxDepth, maxEntries: maxEntries,
    inventoryNote: notes.length ? notes.join(' ') : null };
}

/* N1: caminho que NÃO é o jogo dentro de uma instalação Unreal —
   o CrashReportClient (programa de relatório de erros, com o
   próprio Content/Paks), qualquer coisa sob Engine/Programs/ e o
   redistribuível Engine/Extras/Redist. Contar isso como contêiner
   do jogo fazia o layout padrão UE virar "vários jogos"
   (XYZ + Engine) no scan completo. Só estes casos: uma pasta de
   projeto chamada Engine com Content/Paks próprio, fora de
   Programs/, continua contando (quem decide é o layout, ver
   subfolderHints em detect()). */
function isNonGamePath(rel) {
  const norm = String(rel == null ? '' : rel).replace(/\\/g, '/')
    .replace(/^\.\//, '').toLowerCase();
  if (!norm) return false;
  if (/(^|\/)crashreportclient(\/|[-_.]|$)/.test(norm)) return true;
  if (/(^|\/)engine\/programs\//.test(norm)) return true;
  if (/(^|\/)engine\/extras\/redist(\/|$)/.test(norm)) return true;
  // S6/B2 (v4.0.2): runtime Mono não é o jogo (browscap.ini etc.).
  if (/(^|\/)monobleedingedge(\/|$)/.test(norm)) return true;
  /* W7: redistribuível da Steam (DirectX/vcredist) não é o jogo —
     fora de contagem/manifesto/hash, como Engine/ e .DepotDownloader. */
  if (/(^|\/)_commonredist(\/|$)/.test(norm)) return true;
  /* W6: .pak de locale/recurso do CEF embutido no Engine não é
     contêiner do jogo (eram 58 no gabarito Wanderstop). */
  if (/(^|\/)engine\/.*\/cef3(\/|$)/.test(norm)) return true;
  if (/(^|\/)cef3\/.*\.pak$/.test(norm)) return true;
  return false;
}

/* Normaliza um inventário vindo de fora (gamedetect/scanner):
   rel com barras /, full absoluto, size quando conhecido. */
function normalizeFiles(root, files) {
  const base = path.resolve(root);
  return (files || []).map(function (f) {
    const rel = String(f.rel || '').replace(/\\/g, '/');
    return {
      rel: rel,
      full: f.full ? path.resolve(f.full) : path.join(base, rel),
      size: typeof f.size === 'number' ? f.size : null
    };
  }).filter(function (f) { return f.rel; });
}

/* ---------- Contexto de detecção ----------
   O detector NÃO recebe fs livre: recebe inventário + índices +
   leitores limitados. É o que garante que nenhum detector futuro
   leia um arquivo de 40 GB ou execute algo do jogo. */
function createContext(root, files, truncated) {
  const base = path.resolve(root);
  const list = files || [];
  const byRel = new Map();
  list.forEach(function (f) { byRel.set(f.rel.toLowerCase(), f); });
  let reads = 0;
  let readBytes = 0;

  function readRange(file, start, length) {
    if (!file || length <= 0) return Buffer.alloc(0);
    if (reads >= MAX_READS || readBytes >= MAX_READ_BYTES) return Buffer.alloc(0);
    const len = Math.min(length, MAX_READ_BYTES - readBytes);
    let fd = null;
    try {
      fd = fs.openSync(file.full, 'r');
      const size = fs.fstatSync(fd).size;
      const from = Math.max(0, Math.min(start, size));
      const want = Math.min(len, size - from);
      if (want <= 0) return Buffer.alloc(0);
      const buf = Buffer.alloc(want);
      const got = fs.readSync(fd, buf, 0, want, from);
      reads++;
      readBytes += got;
      return buf.slice(0, got);
    } catch (e) {
      return Buffer.alloc(0);
    } finally {
      if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } }
    }
  }

  function fileSize(file) {
    if (file && typeof file.size === 'number') return file.size;
    try { return fs.statSync(file.full).size; } catch (e) { return 0; }
  }

  const ctx = {
    root: base,
    files: list,
    truncated: !!truncated,
    /* Arquivos cujo rel casa com a regex (rel sempre com barras /). */
    has: function (re) { return list.filter(function (f) { return re.test(f.rel); }); },
    /* Arquivo exato por caminho relativo (sem diferenciar caixa). */
    get: function (rel) { return byRel.get(String(rel).toLowerCase()) || null; },
    /* Leituras limitadas — o teto é imposto aqui, não no detector. */
    head: function (file, n) {
      return readRange(file, 0, Math.min(n || MAX_HEAD, MAX_TEXT));
    },
    tail: function (file, n) {
      const size = fileSize(file);
      const len = Math.min(n || MAX_TAIL, MAX_TAIL, size);
      return readRange(file, size - len, len);
    },
    textHead: function (file) {
      return readRange(file, 0, MAX_TEXT).toString('utf8');
    },
    /* Nomes dentro de um ZIP (package.nw, .love) lendo SÓ o índice
       central — nada é extraído. Devolve null se não for ZIP legível
       dentro dos tetos. É o que destrava RPG Maker/Construct/Tyrano
       empacotados em package.nw sem abrir o pacote. */
    zipNames: function (file) {
      const size = fileSize(file);
      if (!size) return null;
      const tailLen = Math.min(size, MAX_ZIP_TAIL);
      const tail = readRange(file, size - tailLen, tailLen);
      // End of Central Directory: assinatura PK\x05\x06, 22 bytes + comentário.
      let eocd = -1;
      for (let i = tail.length - 22; i >= 0; i--) {
        if (tail[i] === 0x50 && tail[i + 1] === 0x4B && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
          eocd = i; break;
        }
      }
      if (eocd < 0) return null;
      const total = tail.readUInt16LE(eocd + 10);
      const centralSize = tail.readUInt32LE(eocd + 12);
      const centralOffset = tail.readUInt32LE(eocd + 16);
      if (!total || total > MAX_ZIP_ENTRIES) return null;
      if (centralSize > MAX_ZIP_CENTRAL || centralOffset + centralSize > size) return null;
      const central = readRange(file, centralOffset, centralSize);
      const names = [];
      let p = 0;
      while (p + 46 <= central.length && names.length < MAX_ZIP_ENTRIES) {
        if (!(central[p] === 0x50 && central[p + 1] === 0x4B &&
              central[p + 2] === 0x01 && central[p + 3] === 0x02)) break;
        const nameLen = central.readUInt16LE(p + 28);
        const extraLen = central.readUInt16LE(p + 30);
        const commentLen = central.readUInt16LE(p + 32);
        if (p + 46 + nameLen > central.length) break;
        names.push(central.slice(p + 46, p + 46 + nameLen).toString('utf8').replace(/\\/g, '/'));
        p += 46 + nameLen + extraLen + commentLen;
      }
      return names.length ? names : null;
    },
    /* Para diagnóstico/testes: quanto do orçamento foi gasto. */
    budget: function () { return { reads: reads, readBytes: readBytes }; }
  };
  return ctx;
}

/* Candidato padrão: todo detector devolve isto (ou null).
   score: soma de pesos — definitiva 45–65, forte 25–40, média 10–20,
   fraca 5 (teto de 100 aplicado no agregador). `definitive` = assinatura
   que sozinha identifica o motor (magic validado, estrutura exclusiva).
   A confiança final é do agregador, nunca do detector isolado. */
function candidate(det, fields) {
  return {
    id: det.id,
    label: det.label,
    tab: det.tab || null,
    tools: (fields.tools || det.tools || []).slice(),
    /* W6: pipeline pode ser específico do backend detectado (rota
       legada UE4 × IoStore/Zen), não só o texto genérico do detector. */
    pipeline: fields.pipeline || det.pipeline || null,
    textHint: det.textHint || null,
    score: fields.score || 0,
    definitive: !!fields.definitive,
    version: fields.version || null,
    versionSource: fields.version ? (fields.versionSource || null) : null,
    /* N2: geração provável é campo SEPARADO, nunca disfarçada de
       versão lida. Só existe quando version é null, e sempre com a
       fonte/faixa que a sustenta (versionProbableSource). */
    versionProbable: fields.version ? null : (fields.versionProbable || null),
    versionProbableSource: (!fields.version && fields.versionProbable)
      ? (fields.versionProbableSource || null) : null,
    backend: fields.backend || null,
    evidence: fields.evidence || [],
    warnings: fields.warnings || [],
    protection: fields.protection || { level: 'aberto', notes: [] },
    paths: fields.paths || {}
  };
}

/* ---------- Os detectores ----------
   tools[] referencia ids do toolmanager.js (licença respeitada lá:
   GPL só externo/manual, nunca embutido). Detectar não obriga a ter
   ferramenta nem pipeline pronto: "detectado, ainda sem pipeline" é
   estado de primeira classe — o cartão diz onde o texto mora. */
const DETECTORS = [

{ id: 'unreal', label: 'Unreal Engine', tab: 'unreal',
  tools: ['fmodel', 'retoc', 'repak', 'textextractor', 'ueextractor', 'unrealrezen'],
  pipeline: 'IoStore: FModel (Zen original) → tradução → UnrealReZen, com patch de controle; .pak clássico: repak/retoc → textos → patch .pak de controle',
  textHint: 'Texto dentro dos contêineres em Content/Paks (.pak/.utoc/.ucas) e nos .locres de localização.',
  detect: function (c) {
    const ev = [], warn = [], paths = {};
    let score = 0, def = false, version = null, versionSource = null, backend = null;
    let versionProbable = null, versionProbableSource = null;
    let protection = { level: 'aberto', notes: [] };
    /* N1: contêiner/exe/asset do CrashReportClient e de
       Engine/Programs|Extras/Redist NÃO é o jogo — fora de toda
       contagem e evidência deste detector. */
    const game = function (list) {
      return list.filter(function (f) { return !isNonGamePath(f.rel); });
    };
    const paks = game(c.has(/(^|\/)content\/paks\/[^/]+\.(pak|utoc|ucas)$/i));
    if (paks.length) {
      score += 45; def = true;
      ev.push(paks.length + ' contêiner(es) em Content/Paks');
      paths.paks = path.dirname(paks[0].full);
    }
    const shipping = game(c.has(/binaries\/(win64|win32)\/[^/]+-(win64|win32)-shipping\.exe$/i));
    if (shipping.length) {
      score += 30;
      ev.push('executável *-Shipping.exe em Binaries/');
      paths.exe = shipping[0].full;
    }
    /* W3 (Wanderstop): a string de versão mora no recurso de versão
       PE em UTF-16LE — no shipping a 62 MB, fora da amostra de
       cabeça; no bootstrap a 141 KB. Lê-se o recurso RT_VERSION do
       shipping E do bootstrap (exe do projeto/raiz), e a amostra de
       cabeça ASCII/UTF-16LE fica como reserva. N2: X.Y.Z quando
       existir, sempre com a fonte declarada. */
    const bootstrap = game(c.has(/\.exe$/i)).filter(function (f) {
      return shipping.indexOf(f) < 0 &&
        !/crashreport|unrealcef|cef/i.test(f.rel) &&
        f.rel.split('/').length <= 3;
    });
    const versionExes = shipping.slice(0, 3).concat(bootstrap.slice(0, 3));
    for (const exe of versionExes) {
      const info = peversion.readPeVersionInfo(exe.full);
      if (info.ueVersion) {
        version = info.ueVersion;
        versionSource = 'string ++' + info.ueGeneration + '+Release-' +
          info.ueVersion + ' no recurso de versão PE (' + info.encoding +
          ') do executável ' + exe.rel;
        score += 10;
        ev.push('versão ' + info.ueGeneration + ' ' + info.ueVersion +
          ' lida do recurso de versão do executável ' + exe.rel);
        break;
      }
    }
    if (!version) {
      for (const exe of versionExes) {
        const head = c.head(exe, MAX_TEXT);
        const m = head.toString('latin1')
            .match(/\+\+UE([45])\+Release-(\d+\.\d+(?:\.\d+)?)/) ||
          head.toString('utf16le')
            .match(/\+\+UE([45])\+Release-(\d+\.\d+(?:\.\d+)?)/);
        if (m) {
          version = m[2];
          versionSource = 'string ++UE' + m[1] + '+Release-' + m[2] +
            ' no executável ' + exe.rel + ' (amostra de 256 KB)';
          score += 10;
          ev.push('versão UE' + m[1] + ' ' + m[2] + ' lida do executável');
          break;
        }
      }
    }
    const utoc = game(c.has(/\.utoc$/i)), ucas = game(c.has(/\.ucas$/i));
    /* N2: cabeçalho IoStore — magic de 16 bytes "-==--==--==--==-"
       + byte de versão do TOC (Initial=1, DirectoryIndex=2,
       PartitionSize=3, PerfectHash=4, PerfectHashWithOverflow=5+).
       Só o cabeçalho é lido; nada do contêiner é aberto. */
    let tocVersion = null, tocRel = null;
    for (const t of utoc.slice(0, 4)) {
      const h = c.head(t, 32);
      if (h.length >= 24 &&
          h.slice(0, 16).toString('latin1') === '-==--==--==--==-') {
        tocVersion = h[16];
        tocRel = t.rel;
        ev.push('cabeçalho IoStore válido em ' + t.rel +
          ' (magic -==-…, versão do cabeçalho TOC: ' + tocVersion + ')');
        break;
      }
    }
    if ((utoc.length && ucas.length) || tocVersion != null) {
      backend = 'IoStore (Zen)';
      score += 15;
      ev.push('.utoc + .ucas: contêiner IoStore — isto NÃO prova UE5 (IoStore existe desde UE4.25/4.26)');
    } else if (paks.length) {
      backend = '.pak clássico (legado)';
    }
    // Magic do .pak fica no rodapé: 0x5A6F12E1 + versão do formato;
    // 1 byte antes (formatos ≥4) é a flag de índice criptografado.
    // W1: índice cifrado × entradas cifradas são fatos distintos —
    // lê-se rodapé+índice (pakindex) e a presença do .sig irmão.
    // Pak cifrado/assinado NÃO é "aberto"; sem prova, desconhecido.
    let pakFormatVersion = null, pakRel = null;
    const pakFiles = game(c.has(/\.pak$/i))
      .filter(function (f) { return /(^|\/)content\/paks\//i.test(f.rel); })
      .concat(game(c.has(/\.pak$/i))
        .filter(function (f) { return !/(^|\/)content\/paks\//i.test(f.rel); }));
    for (const p of pakFiles.slice(0, 8)) {
      const t = c.tail(p);
      const idx = t.lastIndexOf(Buffer.from([0xE1, 0x12, 0x6F, 0x5A]));
      if (idx >= 0 && idx + 8 <= t.length) {
        score += 20; def = true;
        pakFormatVersion = t.readUInt32LE(idx + 4);
        pakRel = p.rel;
        ev.push('magic do rodapé .pak 0x5A6F12E1 em ' + p.rel +
          ' (versão do formato do pak: ' + pakFormatVersion + ')');
        const info = pakindex.inspectPak(p.full);
        const sigRel = p.rel.replace(/\.pak$/i, '.sig');
        const signed = !!c.get(sigRel) || !!pakindex.findSignatureSibling(p.full);
        if (signed) {
          ev.push('arquivo .sig ao lado de ' + p.rel + ': pak assinado');
        }
        if (info.indexReadable) {
          ev.push('índice do .pak em claro lido sem chave: ' +
            info.entryCount + ' entrada(s)' +
            (info.locres && info.locres.cultures.length
              ? '; .locres do projeto em ' + info.locres.cultures.join(', ') +
                (info.locres.targets.length
                  ? ' (alvos: ' + info.locres.targets.join(', ') + ')' : '')
              : ''));
        }
        if (info.entriesEncrypted === false && info.indexReadable) {
          ev.push('entradas do .pak conferidas sem cifragem (' +
            info.entriesChecked + ' entrada(s))');
        }
        const prot = pakindex.protectionFromPak(info, { signed: signed });
        if (prot.level) {
          protection = { level: prot.level, notes: prot.notes };
          prot.notes.forEach(function (n) { warn.push(n); });
        } else if (idx >= 1 && t[idx - 1] === 1) {
          protection = { level: 'criptografado',
            notes: ['Índice do .pak marcado como criptografado (flag antes do magic): extração pode exigir chave AES.'] };
          warn.push(protection.notes[0]);
        }
        /* Resumo p/ a outra frente ligar riscos/envio no scanner.js
           (sem despejar caminhos do índice no candidato). */
        paths.pakInfo = {
          rel: p.rel, formatVersion: info.formatVersion,
          footerComplete: info.footerComplete,
          indexEncrypted: info.indexEncrypted,
          entriesEncrypted: info.entriesEncrypted,
          encryptedEntryCount: info.encryptedEntryCount,
          entriesChecked: info.entriesChecked,
          entryCount: info.entryCount,
          indexReadable: info.indexReadable,
          signed: signed,
          compressionMethods: info.compressionMethods,
          locres: info.locres,
          risks: prot.risks,
          warnings: info.warnings
        };
        break;
      }
    }
    const loose = game(c.has(/\.uasset$/i));
    if (loose.length && !paks.length) {
      score += 15;
      ev.push(loose.length + ' .uasset solto(s), sem Content/Paks');
    }
    if (game(c.has(/\.locres$/i)).length) {
      score += 10;
      ev.push('.locres presente (localização Unreal)');
    }
    if (!score) return null;
    /* N2: sem string no exe, geração PROVÁVEL em faixa defensável —
       nunca versão exata inventada. O que as fontes sustentam:
       pak v11 (Fnv64BugFix) é usado de UE4.26 a UE5.x (tabela de
       compatibilidade do repak) — NÃO prova UE5 sozinho; pak v10
       (PathHashIndex) é transitório e pouco comum. TOC ≥4
       (PerfectHash) só aparece na geração UE5; TOC 3
       (PartitionSize) é associado a UE4.27 e ao UE5 inicial;
       TOC 1–2, ao UE4.25/4.26. O TOC, quando lido, é a pista mais
       estreita; o pak corrobora a faixa. */
    if (!version) {
      const clues = [];
      if (tocVersion != null && tocVersion >= 4) {
        versionProbable = 'UE5.x';
        clues.push('cabeçalho TOC v' + tocVersion + ' (PerfectHash) em ' + tocRel +
          ' só aparece na geração UE5');
      } else if (tocVersion === 3) {
        versionProbable = 'UE4.27 ou UE5.x inicial';
        clues.push('cabeçalho TOC v3 (PartitionSize) em ' + tocRel +
          ' é associado a UE4.27 e ao UE5 inicial');
      } else if (tocVersion != null && tocVersion >= 1) {
        versionProbable = 'UE4.25/4.26';
        clues.push('cabeçalho TOC v' + tocVersion + ' em ' + tocRel +
          ' é da primeira geração IoStore (UE4.25/4.26)');
      }
      if (pakFormatVersion === 11) {
        if (!versionProbable) versionProbable = 'UE4.26+ ou UE5.x';
        clues.push('formato do pak v11 em ' + pakRel +
          ' é usado de UE4.26 a UE5.x e, sozinho, não distingue UE4 de UE5');
      } else if (pakFormatVersion === 10) {
        if (!versionProbable) versionProbable = 'UE4.26/4.27 ou UE5.x inicial';
        clues.push('formato do pak v10 (PathHashIndex) em ' + pakRel +
          ' é transitório/pouco comum, da virada UE4.26/4.27 para o UE5');
      }
      if (versionProbable) {
        versionProbableSource = clues.join('; ') +
          ' — faixa provável, não versão lida';
        ev.push('geração provável: ' + versionProbable +
          ' (' + versionProbableSource + ')');
      }
    }
    /* W6: ferramentas/rota por geração — legado sem IoStore não
       recebe narrativa Zen/UnrealReZen/UE5. */
    const isIoStore = backend === 'IoStore (Zen)';
    const declareWhere = isIoStore ? 'no FModel/UnrealReZen' : 'no repak/FModel';
    if (!version && (backend || paks.length)) {
      if (versionProbable) {
        warn.push('Versão exata do Unreal não lida do executável. ' +
          'Geração provável: ' + versionProbable + ' (' + versionProbableSource + '). ' +
          'Declare/confirme essa versão ' + declareWhere + ' antes de empacotar — provável não é certeza.');
      } else {
        warn.push('Geração do Unreal não lida: ' + (backend || 'contêineres') +
          ' não diz se é UE4 ou UE5, e nem uma faixa provável saiu do formato do pak/cabeçalho IoStore. ' +
          'Declare a versão ' + declareWhere + ': não consegui ler a versão do executável.');
      }
    }
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, versionProbable: versionProbable,
      versionProbableSource: versionProbableSource, backend: backend,
      tools: isIoStore
        ? ['fmodel', 'retoc', 'textextractor', 'ueextractor', 'unrealrezen']
        : ['repak', 'fmodel', 'textextractor', 'ueextractor'],
      pipeline: isIoStore
        ? 'IoStore: FModel (Zen original) → tradução → UnrealReZen, com patch de controle'
        : '.pak clássico (legado): repak/FModel → textos → patch .pak de controle' +
          (protection.level === 'criptografado'
            ? ' (contêiner cifrado: precisa da chave AES para abrir)' : '') +
          (paths.pakInfo && paths.pakInfo.signed
            ? ' (pak assinado: patch convive com o .sig)' : ''),
      evidence: ev, warnings: warn, protection: protection, paths: paths });
  } },
{ id: 'unity', label: 'Unity', tab: 'unity',
  /* S8: ids únicos, alinhados à lista recomendada do scanner.js
     (AssetRipper/UABEA/UnityPy); assetstudio aposentado aqui. */
  tools: ['assetripper', 'uabea', 'unitypy'],
  pipeline: 'Mono: assets + Managed (texto também em DLL); IL2CPP: assets/bundles (texto de código nativo fora do alcance)',
  textHint: 'Texto nos assets da pasta *_Data, nos bundles e em StreamingAssets/.',
  detect: function (c) {
    const ev = [], warn = [], paths = {};
    let score = 0, def = false, version = null, versionSource = null, backend = null;
    let protection = { level: 'aberto', notes: [] };
    const dataDirs = [...new Set(c.files.map(function (f) {
      return (f.rel.match(/^([^/]+)_data\//i) || [])[1];
    }).filter(Boolean))];
    for (const d of dataDirs) {
      const ggm = c.get(d + '_Data/globalgamemanagers');
      if (ggm) {
        score += 35; def = true;
        ev.push(d + '_Data/globalgamemanagers');
        paths.dataDir = path.dirname(ggm.full);
        const m = c.head(ggm, 8192).toString('latin1')
          .match(/\b(5|20\d\d|6000)\.\d+\.\d+[abfp]\d+\b/);
        if (m) {
          version = m[0]; versionSource = 'globalgamemanagers';
          score += 10;
          ev.push('versão ' + m[0] + ' lida de globalgamemanagers');
        } else {
          warn.push('Versão não lida de globalgamemanagers (pode estar fora da amostra ou ter sido removida da build).');
        }
      }
      if (c.get(d + '_Data/Managed/Assembly-CSharp.dll')) {
        backend = 'Mono'; score += 25;
        ev.push('Managed/Assembly-CSharp.dll: backend Mono');
      }
      const meta = c.get(d + '_Data/il2cpp_data/Metadata/global-metadata.dat');
      if (meta) {
        backend = 'IL2CPP'; score += 25;
        ev.push('il2cpp_data/Metadata/global-metadata.dat: backend IL2CPP');
        const h = c.head(meta, 8);
        if (h.length >= 8 && h.readUInt32LE(0) === 0xFAB11BAF) {
          ev.push('magic IL2CPP ok, metadata v' + h.readUInt32LE(4) +
            ' (corrobora a faixa de versão, não é a versão exata)');
        } else {
          protection = { level: 'parcial',
            notes: ['global-metadata.dat sem o magic esperado: pode estar criptografado/ofuscado.'] };
          warn.push(protection.notes[0]);
        }
      }
      const esc = d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (c.has(new RegExp('^' + esc + '_data/(level\\d+|sharedassets\\d+\\.assets|resources\\.assets)$', 'i')).length) {
        score += 15;
        ev.push('arquivos serializados Unity (level/sharedassets/resources)');
      }
    }
    if (c.get('UnityPlayer.dll')) {
      score += 30; def = true;
      ev.push('UnityPlayer.dll na raiz');
    }
    if (c.get('GameAssembly.dll')) {
      score += 20;
      ev.push('GameAssembly.dll (IL2CPP)');
      if (!backend) backend = 'IL2CPP';
    }
    // B6: DLLs de localização = evidência citada (score intacto).
    const locDlls = {
      'unity.localization.dll': 'Unity.Localization.dll em Managed/ — StringTables do Unity Localization prováveis',
      'unity.addressables.dll': 'Unity.Addressables.dll em Managed/ — conteúdo (incl. localização) servido por Addressables',
      'yarnspinner.unity.dll': 'YarnSpinner.Unity.dll em Managed/ — diálogo Yarn provável (linhas podem morar em StringTable)',
      'yarnspinner.dll': 'YarnSpinner.dll em Managed/ — diálogo Yarn provável'
    };
    c.files.forEach(function (f) {
      const base = f.rel.split('/').pop().toLowerCase();
      if (locDlls[base] && ev.indexOf(locDlls[base]) === -1) ev.push(locDlls[base]);
    });
    // S1: bundle UnityFS sem extensão também é evidência (magia).
    const bundleCands = c.has(/\.(assets|bundle|unity3d)$/i)
      .concat(c.files.filter(function (f) {
        return f.rel.split('/').pop().indexOf('.') === -1 &&
          /streamingassets\//i.test(f.rel);
      }));
    for (const b of bundleCands.slice(0, 16)) {
      const h = c.head(b, 128).toString('latin1');
      if (h.startsWith('UnityFS\0')) {
        score += 20; def = true;
        const m = h.match(/\b(5|20\d\d|6000)\.\d+\.\d+[abfp]\d+\b/);
        ev.push('bundle UnityFS em ' + b.rel +
          (m ? ' (versão no cabeçalho: ' + m[0] + ')' : ''));
        if (m && !version) { version = m[0]; versionSource = 'cabeçalho UnityFS de ' + b.rel; }
        break;
      }
    }
    if (c.has(/(^|\/)streamingassets\//i).length) {
      score += 5;
      ev.push('StreamingAssets/ (fraco sozinho: outros motores também usam o nome)');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, backend: backend, evidence: ev,
      warnings: warn, protection: protection, paths: paths });
  } },

{ id: 'godot', label: 'Godot', tab: 'godot',
  tools: ['gdre'],
  pipeline: 'GDRE Tools → projeto recuperado → .po/.csv → patch .pck',
  textHint: 'Texto dentro do pacote .pck (ou embutido no executável).',
  detect: function (c) {
    const ev = [], warn = [], paths = { pckFiles: [] };
    let score = 0, def = false, version = null, versionSource = null;
    let protection = { level: 'aberto', notes: [] };
    for (const p of c.has(/\.pck$/i)) {
      const h = c.head(p, 64);
      if (h.slice(0, 4).toString('latin1') === 'GDPC' && h.length >= 20) {
        score += 60; def = true;
        paths.pckFiles.push(p.full);
        const fmt = h.readUInt32LE(4), maj = h.readUInt32LE(8);
        const min = h.readUInt32LE(12), pat = h.readUInt32LE(16);
        ev.push('magic GDPC em ' + p.rel + ' (formato do pacote v' + fmt + ')');
        // Versão do motor mora no cabeçalho — mas implausível é recusada:
        // major=0 (arquivo fabricado/truncado) não vira "Godot 0.0.0".
        if (maj >= 1 && maj < 10 && min < 100 && pat < 1000) {
          version = maj + '.' + min + '.' + pat;
          versionSource = 'cabeçalho GDPC de ' + p.rel + ' (major/minor/patch)';
          ev.push('versão Godot ' + version + ' lida do cabeçalho do .pck');
        } else {
          warn.push('Cabeçalho GDPC sem versão de motor plausível (major=' + maj +
            ', minor=' + min + ', patch=' + pat +
            '): arquivo fabricado, truncado ou formato futuro — versão não inventada.');
        }
        if (fmt >= 2 && h.length >= 24 && (h.readUInt32LE(20) & 1)) {
          protection = { level: 'criptografado',
            notes: ['Flag de diretório criptografado no .pck: extração pode exigir chave.'] };
          warn.push(protection.notes[0]);
        }
      } else {
        score += 5;
        ev.push(p.rel + ' sem magic GDPC (extensão .pck é genérica!)');
      }
    }
    // PCK embutido: exportação self-contained anexa o pacote ao .exe
    // com trailer de 12 bytes (tamanho uint64 + magic GDPC no fim).
    for (const e of c.has(/\.exe$/i).slice(0, 6)) {
      const t = c.tail(e, 12);
      if (t.length === 12 && t.slice(8).toString('latin1') === 'GDPC') {
        score += 60; def = true;
        ev.push('PCK embutido no executável ' + e.rel + ' (trailer GDPC)');
        paths.exe = e.full;
        break;
      }
    }
    if (c.get('project.godot')) {
      score += 30;
      ev.push('project.godot (projeto-fonte, não build)');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource,
      backend: paths.pckFiles.length ? 'PCK separado' : 'PCK embutido',
      evidence: ev, warnings: warn, protection: protection, paths: paths });
  } },

{ id: 'renpy', label: "Ren'Py", tab: 'renpy',
  tools: ['unrpa', 'unrpyc', 'unren'],
  pipeline: 'criar game/tl/<idioma>/ novo (não editar o script original)',
  textHint: 'Diálogos nos scripts .rpy/.rpyc de game/ e dentro dos .rpa.',
  detect: function (c) {
    const ev = [], warn = [], paths = {};
    let score = 0, def = false, version = null, versionSource = null;
    const scripts = c.has(/^game\/.+\.(rpy|rpyc)$/i);
    if (scripts.length) {
      score += 35;
      ev.push(scripts.length + " script(s) .rpy/.rpyc em game/");
      paths.gameDir = path.join(c.root, 'game');
    }
    for (const r of c.has(/\.rpa$/i).slice(0, 8)) {
      // Só a linha de cabeçalho ASCII: o índice do .rpa é pickle
      // comprimido — desserializar pickle de jogo alheio é executar código.
      const h = c.head(r, 40).toString('latin1');
      if (/^RPA-[23]\.0 /.test(h)) {
        score += 45; def = true;
        ev.push('cabeçalho ' + h.slice(0, 7) + ' em ' + r.rel);
        break;
      } else if (/^game\//i.test(r.rel)) {
        score += 10;
        ev.push(r.rel + ' sem cabeçalho RPA válido na amostra (variante modificada?)');
      }
    }
    if (c.has(/^renpy\//i).length) {
      score += 30; def = true;
      ev.push("pasta renpy/ (motor distribuído junto)");
    }
    const sv = c.get('game/script_version.txt') || c.get('game/script_version.rpy');
    if (sv) {
      const m = c.textHead(sv).match(/(\d+\.\d+(\.\d+)?)/);
      if (m) {
        version = m[1]; versionSource = sv.rel;
        score += 10;
        ev.push('versão em ' + sv.rel);
      }
    }
    const vc = c.get('renpy/vc_version.py');
    if (vc && !version) {
      const m = c.textHead(vc).match(/(\d+,\s*\d+,\s*\d+)/);
      if (m) { version = m[1].replace(/,\s*/g, '.'); versionSource = 'renpy/vc_version.py'; }
    }
    if (c.has(/^game\/tl\/[^/]+\//i).length) {
      score += 15;
      ev.push("game/tl/<idioma>/ (traduções do Ren'Py)");
    }
    if (c.has(/^lib\/py[23]-/i).length) {
      score += 15;
      ev.push("lib/py2-*/py3-* (runtime Python do Ren'Py)");
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource,
      backend: scripts.some(function (s) { return /\.rpy$/i.test(s.rel); })
        ? 'scripts abertos (.rpy)' : 'compilado (.rpyc/.rpa)',
      evidence: ev, warnings: warn, paths: paths });
  } },

{ id: 'rpgmaker', label: 'RPG Maker', tab: 'rpgmaker',
  tools: [],
  pipeline: 'MV/MZ: JSON direto (preservar códigos \\V[ ] \\C[ ] etc.); XP/VX/VX Ace: extrair arquivo RGSS → Marshal → texto',
  textHint: 'MV/MZ: diálogos e dados nos JSON de data/; gerações RGSS: dentro do arquivo .rgssad/.rgss2a/.rgss3a.',
  detect: function (c) {
    const ev = [], warn = [], paths = {};
    let score = 0, def = false, version = null, versionSource = null, backend = null;
    let protection = { level: 'aberto', notes: [] };
    const sysMv = c.get('www/data/System.json'), sysMz = c.get('data/System.json');
    const dataJson = c.has(/^(www\/)?data\/(Actors|Items|Skills|Weapons|Armors|Enemies|Troops|States|Classes|CommonEvents|Map\d+|System)\.json$/i);
    if (sysMv || sysMz) {
      // A assinatura forte é a COMBINAÇÃO System.json + nomes do RPG
      // Maker; data/*.json genérico, sozinho, pontua baixo (armadilha).
      score += 55; def = true;
      backend = sysMv ? 'MV' : 'MZ';
      ev.push((sysMv ? 'www/data' : 'data') + '/System.json + ' + dataJson.length +
        ' JSON(s) de dados com nomes do RPG Maker');
      paths.dataJsonDir = path.dirname((sysMv || sysMz).full);
      try {
        const s = JSON.parse(c.textHead(sysMv || sysMz));
        if (s.gameTitle) ev.push('gameTitle: "' + String(s.gameTitle).slice(0, 60) + '"');
        if (s.hasEncryptedImages || s.hasEncryptedAudio) {
          protection = { level: 'parcial',
            notes: ['System.json marca imagens/áudio criptografados (.rpgmvp/.png_): o texto continua em JSON aberto.'] };
          warn.push(protection.notes[0]);
        }
      } catch (e) {
        warn.push('System.json não parseou como JSON na amostra.');
      }
      const core = c.get((sysMv ? 'www/' : '') + 'js/' + (sysMv ? 'rpg_core.js' : 'rmmz_core.js'));
      if (core) {
        const m = c.textHead(core).slice(0, 4096).match(/v(\d+\.\d+\.\d+)/);
        if (m) { version = m[1]; versionSource = 'cabeçalho de ' + core.rel; }
      }
    } else if (dataJson.length >= 3) {
      score += 15;
      ev.push(dataJson.length + ' JSON(s) com nomes típicos, sem System.json (fraco)');
    }
    // Empacotado em package.nw (ZIP): só o índice, sem extrair.
    const nw = c.get('package.nw');
    if (nw && !sysMv && !sysMz) {
      const names = c.zipNames(nw);
      if (names) {
        const inside = names.filter(function (n) {
          return /^(www\/)?data\/(System|Actors|Map\d+|CommonEvents)\.json$/i.test(n);
        });
        if (inside.length >= 2) {
          score += 50; def = true;
          backend = names.some(function (n) { return /^www\//i.test(n); }) ? 'MV' : 'MZ';
          ev.push('package.nw contém ' + inside.length +
            ' JSON(s) do RPG Maker (índice do ZIP, sem extrair)');
          paths.archive = nw.full;
        }
      }
    }
    for (const r of c.has(/\.(rgssad|rgss2a|rgss3a)$/i)) {
      const h = c.head(r, 16).toString('latin1');
      if (h.startsWith('RGSSAD')) {
        score += 60; def = true;
        backend = /rgss3a$/i.test(r.rel) ? 'VX Ace' : (/rgss2a$/i.test(r.rel) ? 'VX' : 'XP');
        ev.push('magic RGSSAD em ' + r.rel + ' → ' + backend);
        paths.archive = r.full;
        /* Frosty Leaves: arquivo RGSS é criptografado — proteção não é
           'aberto'. Algoritmo público conhecido, mas a chave inicial
           pode ser não-padrão (a do Frosty não é 0xDEADCAFE). */
        if (protection.level === 'aberto') {
          protection = { level: 'parcial',
            notes: ['Texto dentro de arquivo RGSS criptografado (' + r.rel + '): desempacotar (algoritmo público; chave inicial pode ser não-padrão) → Data/*.rxdata Marshal → texto.'] };
          warn.push(protection.notes[0]);
        }
        break;
      }
    }
    const rgssDll = c.has(/^RGSS\d.*\.dll$/i);
    if (rgssDll.length) {
      score += 35; def = true;
      ev.push(rgssDll[0].rel + ' (runtime RGSS)');
    }
    if (c.has(/^data\/.+\.(rvdata2|rvdata|rxdata)$/i).length) {
      score += 35; def = true;
      ev.push('Data/*.rvdata2/.rvdata/.rxdata soltos');
    }
    if (c.get('RPG_RT.ldb') || c.get('RPG_RT.exe')) {
      score += 45; def = true;
      backend = '2000/2003';
      ev.push('RPG_RT.ldb/.exe (RPG Maker 2000/2003)');
      warn.push('2000 × 2003 nem sempre se distinguem pelos arquivos; encoding Shift-JIS é comum.');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, backend: backend, evidence: ev,
      warnings: warn, protection: protection, paths: paths });
  } },

{ id: 'gamemaker', label: 'GameMaker', tab: 'gamemaker',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: rota conhecida é tabela de strings (STRG) → patch data.win com controle; UndertaleModTool é GPL-3.0, só externo/manual',
  textHint: 'Texto na tabela de strings (STRG) dentro de data.win.',
  detect: function (c) {
    const ev = [], warn = ['YYC: CODE vazio — strings continuam no STRG, código não decompila.'];
    let score = 0, def = false, version = null, versionSource = null, backend = null;
    for (const d of c.has(/(^|\/)(data\.win|game\.(unx|droid|ios|wad)|audiogroup\d+\.dat)$/i)) {
      const h = c.head(d, 128);
      if (h.slice(0, 4).toString('latin1') === 'FORM' &&
          h.slice(8, 12).toString('latin1') === 'GEN8') {
        score += 65; def = true;
        const bc = h[17];
        ev.push('FORM + GEN8 em ' + d.rel + ' (bytecode ' + bc + ')');
        if (h.length >= 76) {
          const v = [60, 64, 68, 72].map(function (o) { return h.readUInt32LE(o); });
          if (v[0] > 0 && v[0] < 3000) {
            version = v.join('.');
            versionSource = 'chunk GEN8 de ' + d.rel + ' (aproximado; offsets a validar em jogo real)';
          }
        }
        backend = bc >= 17 ? 'GMS2/GameMaker atual'
          : (bc >= 13 ? 'GameMaker: Studio 1.4' : 'antigo');
        break;
      } else {
        score += 5;
        ev.push(d.rel + ' sem FORM/GEN8 na amostra');
      }
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, backend: backend, evidence: ev, warnings: warn });
  } },

{ id: 'construct', label: 'Construct', tab: 'construct',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: strings de data.js/data.json → patch com controle',
  textHint: 'Texto dentro de data.js/data.json (lógica de eventos exportada, frequentemente minificada).',
  detect: function (c) {
    const ev = [], warn = ['Texto costuma estar dentro de data.js/data.json minificado: extração é por strings, escrita exige cuidado.'];
    let score = 0, def = false, version = null, versionSource = null;
    if (c.has(/(^|\/)c2runtime\.js$/i).length) {
      score += 50; def = true;
      version = '2'; versionSource = 'c2runtime.js';
      ev.push('c2runtime.js');
    }
    if (c.has(/(^|\/)(c3runtime\.js|scripts\/c3main\.js)$/i).length) {
      score += 50; def = true;
      version = '3'; versionSource = 'runtime Construct 3';
      ev.push('runtime Construct 3');
    }
    // Empacotado em package.nw: package.nw SOZINHO não é Construct
    // (qualquer NW.js usa) — só conta com o runtime dentro do índice.
    const nw = c.get('package.nw');
    if (nw && !score) {
      const names = c.zipNames(nw);
      if (names) {
        if (names.some(function (n) { return /(^|\/)c2runtime\.js$/i.test(n); })) {
          score += 50; def = true; version = '2';
          versionSource = 'c2runtime.js dentro de package.nw (índice do ZIP)';
          ev.push('c2runtime.js dentro de package.nw (índice do ZIP, sem extrair)');
        } else if (names.some(function (n) { return /(^|\/)(c3runtime\.js|scripts\/c3main\.js)$/i.test(n); })) {
          score += 50; def = true; version = '3';
          versionSource = 'runtime Construct 3 dentro de package.nw (índice do ZIP)';
          ev.push('runtime Construct 3 dentro de package.nw (índice do ZIP, sem extrair)');
        }
      }
    }
    if (c.get('data.js') && score) { score += 15; ev.push('data.js (lógica/eventos exportados)'); }
    if (c.get('data.json') && score) { score += 10; ev.push('data.json'); }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, backend: 'HTML5/NW.js', evidence: ev, warnings: warn });
  } },

{ id: 'tyrano', label: 'TyranoScript / TyranoBuilder', tab: 'tyrano',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: cenários .ks em texto claro (preservar [tags])',
  textHint: 'Diálogos nos cenários data/scenario/*.ks.',
  detect: function (c) {
    const ev = [];
    let score = 0, def = false;
    if (c.has(/(^|\/)tyrano\//i).length) {
      score += 40; def = true;
      ev.push('pasta tyrano/');
    }
    const ks = c.has(/(^|\/)data\/scenario\/.+\.ks$/i);
    if (ks.length) {
      score += 35;
      ev.push(ks.length + ' cenário(s) .ks em data/scenario/');
    }
    if (c.has(/(^|\/)data\/system\/Config\.tjs$/i).length && ks.length) {
      score += 10;
      ev.push('data/system/Config.tjs + .ks (também existe em KiriKiri: ver concorrente)');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def,
      backend: 'HTML5 (NW.js/Electron)', evidence: ev });
  } },

{ id: 'kirikiri', label: 'KiriKiri (KAG)', tab: 'kirikiri',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: .ks dentro do .xp3 → patch.xp3',
  textHint: 'Cenários .ks dentro dos arquivos .xp3.',
  detect: function (c) {
    const ev = [], warn = [];
    let score = 0, def = false;
    let protection = { level: 'desconhecido', notes: [] };
    for (const x of c.has(/\.xp3$/i).slice(0, 8)) {
      const h = c.head(x, 16);
      if (h.length >= 11 && h.slice(0, 3).toString('latin1') === 'XP3' &&
          h[3] === 0x0D && h[4] === 0x0A) {
        score += 60; def = true;
        ev.push('magic XP3 em ' + x.rel);
        break;
      }
    }
    if (c.get('startup.tjs')) { score += 30; ev.push('startup.tjs'); }
    if (c.has(/^krkr.*\.exe$/i).length) { score += 25; ev.push('executável krkr*.exe'); }
    if (c.has(/(^|\/)data\/system\/Config\.tjs$/i).length &&
        !c.has(/(^|\/)tyrano\//i).length) {
      score += 15;
      ev.push('Config.tjs sem tyrano/ (pende para KiriKiri)');
    }
    if (!score) return null;
    protection.notes.push('Entradas .xp3 podem estar criptografadas por jogo: detectar não garante conseguir ler.');
    warn.push(protection.notes[0]);
    return candidate(this, { score: score, definitive: def, backend: 'XP3',
      evidence: ev, warnings: warn, protection: protection });
  } },

{ id: 'wolf', label: 'Wolf RPG Editor', tab: 'wolf',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: extrair .wolf → textos (preservar encoding)',
  textHint: 'Texto dentro dos arquivos .wolf / BasicData/.',
  detect: function (c) {
    const ev = [];
    const warn = ['Versões Pro/senha: detectar não garante abrir. Encoding Shift-JIS comum.'];
    let score = 0, def = false;
    const wolf = c.has(/\.wolf$/i);
    if (wolf.length) {
      score += 45; def = true;
      ev.push(wolf.length + ' arquivo(s) .wolf');
    }
    if (c.has(/^GuruGuruSMF\d*\.dll$/i).length) {
      score += 35; def = true;
      ev.push('GuruGuruSMF*.dll');
    }
    if (c.has(/(^|\/)basicdata\/(game\.dat|.*\.project)$/i).length) {
      score += 25;
      ev.push('BasicData/ com dados do Wolf');
    }
    if (c.has(/\.mps$/i).length && score) { score += 10; ev.push('mapas .mps'); }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, backend: '.wolf (DXA)',
      evidence: ev, warnings: warn,
      protection: { level: 'desconhecido', notes: [warn[0]] } });
  } },

{ id: 'source', label: 'Source / Source 2', tab: 'source',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: resource/*_english.txt → *_brazilian.txt',
  textHint: 'Localização Valve em resource/*_<idioma>.txt (KeyValues).',
  detect: function (c) {
    const ev = [], warn = ['Versão do VPK (1/2) NÃO distingue Source 1 de Source 2 — quem distingue é o gameinfo.'];
    let score = 0, def = false, backend = null;
    if (c.has(/(^|\/)gameinfo\.gi$/i).length) {
      score += 45; def = true; backend = 'Source 2';
      ev.push('gameinfo.gi');
    } else if (c.has(/(^|\/)gameinfo\.txt$/i).length) {
      score += 40; def = true; backend = 'Source 1';
      ev.push('gameinfo.txt');
    }
    for (const v of c.has(/pak\d\d_dir\.vpk$/i).slice(0, 4)) {
      const h = c.head(v, 8);
      if (h.length >= 8 && h.readUInt32LE(0) === 0x55AA1234) {
        score += 40; def = true;
        ev.push('VPK válido (magic 0x55AA1234, v' + h.readUInt32LE(4) + ') em ' + v.rel);
        break;
      }
    }
    if (c.has(/(^|\/)resource\/[^/]+_(brazilian|english|portuguese)\.txt$/i).length) {
      score += 15;
      ev.push('resource/*_<idioma>.txt (localização Valve)');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, backend: backend,
      evidence: ev, warnings: warn });
  } },

{ id: 'monogame', label: 'MonoGame / FNA / XNA', tab: 'monogame',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: arquivos soltos primeiro; .xnb depois',
  textHint: 'Texto pode estar solto, em .xnb (Content Pipeline) ou compilado na DLL do jogo — caso a caso.',
  detect: function (c) {
    const ev = [], warn = ['Texto pode estar compilado em .xnb ou em DLL: caso a caso.'];
    let score = 0, def = false, backend = null;
    if (c.has(/(^|\/)MonoGame\.Framework.*\.dll$/i).length) {
      score += 50; def = true; backend = 'MonoGame';
      ev.push('MonoGame.Framework*.dll');
    }
    if (c.get('FNA.dll')) {
      score += 50; def = true; backend = 'FNA';
      ev.push('FNA.dll');
    }
    if (c.has(/(^|\/)Microsoft\.Xna\.Framework.*\.dll$/i).length) {
      score += 50; def = true; backend = 'XNA';
      ev.push('Microsoft.Xna.Framework*.dll');
    }
    const xnb = c.has(/\.xnb$/i);
    if (xnb.length) {
      score += 20;
      ev.push(xnb.length + ' .xnb (Content Pipeline)');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, backend: backend,
      evidence: ev, warnings: warn });
  } },

{ id: 'love', label: 'LÖVE', tab: 'love',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: .lua em texto claro',
  textHint: 'Texto nos arquivos .lua do jogo.',
  detect: function (c) {
    const ev = [];
    let score = 0, def = false, version = null, versionSource = null;
    const main = c.get('main.lua');
    if (main) {
      if (/love\.(load|draw|update|graphics)/.test(c.textHead(main))) {
        score += 45; def = true;
        ev.push('main.lua usando a API love.*');
      } else {
        score += 10;
        ev.push('main.lua sem API love.* na amostra');
      }
    }
    const conf = c.get('conf.lua');
    if (conf) {
      const m = c.textHead(conf).match(/t\.version\s*=\s*["']([\d.]+)["']/);
      if (m) {
        version = m[1]; versionSource = 'conf.lua (t.version)';
        score += 10;
        ev.push('conf.lua declara a versão');
      }
    }
    // .love é ZIP com main.lua na raiz — conferir o índice antes de
    // afirmar (ZIP qualquer renomeado não é jogo LÖVE).
    for (const lv of c.has(/\.love$/i).slice(0, 4)) {
      const names = c.zipNames(lv);
      if (names && names.some(function (n) { return n === 'main.lua'; })) {
        score += 60; def = true;
        ev.push(lv.rel + ' é ZIP com main.lua na raiz (índice conferido)');
        break;
      } else {
        score += 10;
        ev.push(lv.rel + ' sem main.lua na raiz do índice (ou índice ilegível nos tetos)');
      }
    }
    if (c.has(/^(love|lovec)\.exe$/i).length) {
      score += 25;
      ev.push('love.exe/lovec.exe');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, backend: 'Lua', evidence: ev });
  } },

{ id: 'nscripter', label: 'NScripter / ONScripter', tab: 'nscripter',
  tools: [],
  pipeline: 'detectado, ainda sem pipeline no app: script → texto (preservar comandos)',
  textHint: 'Texto no script (nscript.dat e arquivos .nsa/.ns2/.ns3).',
  detect: function (c) {
    const ev = [], warn = ['Encoding Shift-JIS comum.'];
    let score = 0, def = false;
    if (c.get('nscript.dat') || c.get('nscr_sec.dat')) {
      score += 50; def = true;
      ev.push('nscript.dat');
    }
    if (c.has(/\.(nsa|ns2|ns3)$/i).length && score) {
      score += 15;
      ev.push('arquivos .nsa/.ns2/.ns3');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, evidence: ev, warnings: warn });
  } },

{ id: 'neosphere', label: 'neoSphere', tab: 'neosphere',
  tools: [],
  pipeline: 'scripts .js em texto claro — tradução direta nos arquivos',
  textHint: 'Texto nos scripts .js do jogo.',
  detect: function (c) {
    const ev = [];
    let score = 0, def = false, version = null, versionSource = null;
    const gj = c.get('game.json');
    if (gj) {
      // game.json na raiz era a assinatura antiga; agora o conteúdo é
      // conferido (JSON válido com campos do neoSphere) para não
      // confundir com game.json de qualquer outro jogo web.
      let parsed = null;
      try { parsed = JSON.parse(c.textHead(gj)); } catch (e) { /* não parseou */ }
      if (parsed && (parsed.apiLevel != null || parsed.main || parsed.name)) {
        score += 55; def = true;
        ev.push('game.json na raiz com campos do neoSphere' +
          (parsed.name ? ' (name: "' + String(parsed.name).slice(0, 60) + '")' : ''));
        if (parsed.apiLevel != null) {
          version = 'API ' + parsed.apiLevel;
          versionSource = 'game.json (apiLevel)';
        }
      } else {
        score += 25;
        ev.push('game.json na raiz, mas sem campos reconhecíveis do neoSphere na amostra');
      }
    }
    if (score && c.has(/^scripts\/.+\.js$/i).length) {
      score += 15;
      ev.push('scripts/*.js');
    }
    if (!score) return null;
    return candidate(this, { score: score, definitive: def, version: version,
      versionSource: versionSource, evidence: ev });
  } },

{ id: 're-engine', label: 'RE Engine (Capcom)', tab: null,
  tools: [],
  pipeline: 'PAK RE Engine (KPKA): extrair os .msg (GMSG, todas as línguas num arquivo só) → tradução → patch .pak de controle (ainda sem pipeline no app)',
  textHint: 'Texto dentro dos re_chunk_*.pak, nos arquivos .msg (GMSG): cada .msg guarda todas as línguas lado a lado (33 slots via.Language).',
  detect: function (c) {
    /* SF1 (Estudo 9, Street Fighter 6): RE Engine não tinha detector
       — a demo inteira (re_chunk_000.pak de 17 GB) caía em
       "desconhecido" e o formatdetect chamava o .pak da Capcom de
       Unreal legado. Assinatura: magia 'KPKA' no INÍCIO do .pak
       (Unreal guarda a magia no rodapé) + versão/contagem coerentes
       com o tamanho (header 16 B + entradas de 48 B). Nome
       re_chunk_*.pak sozinho pontua, mas não prova. */
    const ev = [], warn = [], paths = { pakFiles: [] };
    let score = 0, def = false, backend = null;
    const paks = c.has(/\.pak$/i).filter(function (f) { return !isNonGamePath(f.rel); });
    let validated = 0;
    paks.slice(0, 8).forEach(function (f) {
      const head = c.head(f, 16);
      if (head.length < 16 || head.slice(0, 4).toString('latin1') !== 'KPKA') return;
      const pakVersion = head.readUInt32LE(4);
      const entryCount = head.readUInt32LE(8);
      const size = typeof f.size === 'number' ? f.size : 0;
      if (!entryCount || (size && 16 + entryCount * 48 > size)) return;
      validated++;
      paths.pakFiles.push(f.rel);
      ev.push('magia KPKA no início de ' + f.rel + ' (PAK RE Engine v' +
        pakVersion + ', ' + entryCount + ' entradas no índice em claro)');
      backend = 'PAK RE Engine (KPKA v' + pakVersion + ')';
    });
    if (validated) { score += 65; def = true; }
    const named = paks.filter(function (f) {
      return /(^|\/)re_chunk_\d+\.pak(\.patch_\d+\.pak)?$/i.test(f.rel);
    });
    if (named.length) {
      score += 20;
      ev.push(named.length + ' arquivo(s) re_chunk_*.pak na raiz (layout RE Engine)');
      named.forEach(function (f) {
        if (paths.pakFiles.indexOf(f.rel) === -1) paths.pakFiles.push(f.rel);
      });
    }
    if (!score) return null;
    if (!validated) {
      warn.push('Nome re_chunk_*.pak sem magia KPKA validada: pode ser renomeado/truncado — confirmar antes de agir.');
    }
    return candidate(this, {
      score: score, definitive: def, backend: backend, evidence: ev,
      warnings: warn, paths: paths,
      protection: { level: 'parcial', notes: [
        'Índice do .pak em claro, sem chave: entradas deflate cru ou armazenadas.',
        'O pool de strings dos .msg é ofuscado com XOR encadeado (formato conhecido) — presente não é texto legível sem decodificar.'
      ] }
    });
  } },

{ id: 'faith-engine', label: 'Faith Engine (Square Enix)', tab: null,
  tools: [],
  pipeline: 'PAC Faith Engine (PACK/GDeflate): extrair os pacotes de texto por língua (data/NNNN.<código>.pac, .nxd Nex + .pzd Panzer) → tradução → pacote .diff.pac de controle (ainda sem pipeline no app)',
  textHint: 'Texto nos pacotes por língua em data/ (ex.: 0001.pb.pac = pt-BR): tabelas .nxd (Nex) e diálogos .pzd (Panzer), um pacote por língua; voz em pacote separado (0002.<código>.pac).',
  detect: function (c) {
    /* FF1 (Estudo 10, Final Fantasy XVI demo): motor proprietário
       Square Enix sem detector — 52 arquivos/14 GB caíam em
       "desconhecido", findTextLocations vazio e risco falso de
       sem-pipeline, com 14 pacotes de texto nomeados por língua na
       pasta. Assinatura: magia 'PACK' no início do .pac + header
       coerente (headerSize, numFiles, packSize == tamanho do
       arquivo, índice 0x400 + numFiles*56 dentro do header).
       Nome data/NNNN(.código).pac sozinho pontua, mas não prova. */
    const ev = [], warn = [], paths = { pacFiles: [], textPacs: [], voicePacs: [] };
    let score = 0, def = false, backend = null;
    const pacs = c.has(/\.pac$/i).filter(function (f) { return !isNonGamePath(f.rel); });
    let validated = 0;
    pacs.slice(0, 8).forEach(function (f) {
      const head = c.head(f, 0x400);
      if (head.length < 32 || head.slice(0, 4).toString('latin1') !== 'PACK') return;
      const headerSize = head.readUInt32LE(4);
      const numFiles = head.readUInt32LE(8);
      const packSize = Number(head.readBigUInt64LE(16));
      const size = typeof f.size === 'number' ? f.size : 0;
      if (!numFiles || headerSize < 0x400 || (size && packSize !== size)) return;
      if (0x400 + numFiles * 56 > headerSize) return;
      validated++;
      paths.pacFiles.push(f.rel);
      ev.push('magia PACK no início de ' + f.rel + ' (PAC Faith Engine, ' +
        numFiles + ' arquivos no índice)');
      backend = 'PAC Faith Engine (PACK/GDeflate)';
    });
    if (validated) { score += 65; def = true; }
    const named = pacs.filter(function (f) {
      return /(^|\/)data\/\d{4}(\.[a-z]{2})?\.pac$/i.test(f.rel);
    });
    if (named.length) {
      score += 20;
      ev.push(named.length + ' pacote(s) data/NNNN(.código).pac (layout Faith Engine)');
      named.forEach(function (f) {
        if (paths.pacFiles.indexOf(f.rel) === -1) paths.pacFiles.push(f.rel);
      });
    }
    pacs.forEach(function (f) {
      const m = /(^|\/)0001\.([a-z]{2})\.pac$/i.exec(f.rel);
      if (m) paths.textPacs.push({ rel: f.rel, code: m[2].toLowerCase() });
      const v = /(^|\/)0002\.([a-z]{2})\.pac$/i.exec(f.rel);
      if (v) paths.voicePacs.push({ rel: f.rel, code: v[2].toLowerCase() });
    });
    if (paths.textPacs.length) {
      ev.push(paths.textPacs.length + ' pacote(s) de texto por língua (0001.<código>.pac: ' +
        paths.textPacs.map(function (x) { return x.code; }).join(', ') + ')' +
        (paths.voicePacs.length
          ? '; voz em ' + paths.voicePacs.length + ' pacote(s) (0002.<código>.pac: ' +
            paths.voicePacs.map(function (x) { return x.code; }).join(', ') + ')'
          : ''));
      warn.push('Pacote de língua presente não é língua traduzida nem alcançável: conte linhas preenchidas × vazias por língua depois de extrair (pb = pt-BR, ls = espanhol latino-americano, cs/ct = chinês simplificado/tradicional).');
    }
    if (!score) return null;
    if (!validated) {
      warn.push('Nome data/NNNN.pac sem magia PACK validada: pode ser renomeado/truncado — confirmar antes de agir.');
    }
    return candidate(this, {
      score: score, definitive: def, backend: backend, evidence: ev,
      warnings: warn, paths: paths,
      protection: { level: 'parcial', notes: [
        'Índice do .pac com tabela de nomes ofuscada por XOR (chave do formato conhecida) e dados em chunks GDeflate (DirectStorage) — sem chave de criptografia, mas exige decodificador GDeflate.',
        'Texto e voz são pacotes separados por língua: matriz texto×voz se lê dos nomes 0001/0002.<código>.pac.'
      ] }
    });
  } },

{ id: 'generic-text', label: 'Texto genérico (sem motor identificado)', tab: 'texto',
  tools: [],
  pipeline: 'revisão manual dos arquivos de texto',
  textHint: 'Arquivos de texto soltos candidatos a conter os textos do jogo.',
  detect: function (c) {
    const t = c.has(/\.(csv|json|xml|po|pot|txt|ini|yaml|yml|properties|resx)$/i)
      .filter(function (f) { return !isNonGamePath(f.rel); })
      .filter(function (f) { return !/(^|\/)(license|readme|changelog|credits)/i.test(f.rel); });
    if (t.length < 3) return null;
    return candidate(this, {
      score: Math.min(30, 10 + t.length), definitive: false,
      evidence: [t.length + ' arquivo(s) de texto candidatos (ex.: ' +
        t.slice(0, 3).map(function (f) { return f.rel; }).join(', ') + ')'],
      warnings: ['Isto NÃO é um motor: é um convite para olhar os arquivos de texto.']
    });
  } }
];

/* Registrar motor novo sem tocar no agregador (a arquitetura aberta
   da pesquisa §7). Valida o mínimo do checklist: id estável e único,
   label e detect(). Devolve true se registrou. */
function registerDetector(det) {
  if (!det || !det.id || !det.label || typeof det.detect !== 'function') return false;
  if (DETECTORS.some(function (d) { return d.id === det.id; })) return false;
  DETECTORS.push(det);
  return true;
}

function listDetectors() {
  return DETECTORS.map(function (d) {
    return { id: d.id, label: d.label, tab: d.tab || null,
      tools: (d.tools || []).slice(), pipeline: d.pipeline || null,
      textHint: d.textHint || null };
  });
}

/* ---------- Invólucro (eixo separado) ----------
   NW.js/Electron empacotam RPG Maker, Construct, Tyrano, Cocos e
   HTML5 genérico. package.json sozinho não prova nada. */
function detectWrapper(c) {
  const ev = [];
  let kind = null;
  if (c.get('nw.dll') || c.get('package.nw') || c.has(/^nw(_|\.)/i).length) {
    kind = 'NW.js';
    ev.push('nw.dll/package.nw');
  }
  if (c.get('resources/app.asar') ||
      (c.has(/^resources\/app\//i).length && c.has(/chrome_\d+_percent\.pak$/i).length)) {
    kind = kind ? kind + ' + Electron' : 'Electron';
    ev.push('resources/app.asar ou resources/app/ + chrome_*_percent.pak');
  }
  if (c.get('package.json')) ev.push('package.json (sozinho não prova nada)');
  return kind ? { kind: kind, evidence: ev } : null;
}

/* ---------- Agregador ----------
   Pontuação com teto de 100 (evidência repetida não pode esconder um
   concorrente definitivo — lição do protótipo) e margem sobre o 2º.
   Os números são ponto de partida calibrável com jogos reais, não
   verdade física. Ação automática só com certeza. */
function aggregate(cands) {
  const sorted = (cands || []).filter(Boolean)
    .map(function (x) { return Object.assign({}, x, { score: Math.min(100, x.score) }); })
    .sort(function (a, b) { return b.score - a.score; });
  if (!sorted.length) {
    return { status: 'desconhecido', confidence: 'nenhuma', winner: null,
      candidates: [], margin: 0, needsConfirmation: true,
      message: 'Nenhuma assinatura conhecida. Pode ser motor próprio, pasta errada ou jogo empacotado/protegido.' };
  }
  const top = sorted[0], second = sorted[1];
  const margin = top.score - (second ? second.score : 0);
  const genericOnly = top.id === 'generic-text';
  let confidence;
  if (genericOnly) confidence = 'baixa';
  else if (top.definitive && top.score >= 60 && margin >= 25) confidence = 'certeza';
  else if (top.score >= 45 && margin >= 15) confidence = 'alta';
  else if (top.score >= 25) confidence = 'provável';
  else confidence = 'baixa';
  // Segundo definitivo forte = múltiplo, mesmo com margem grande:
  // multi-motor de verdade, pasta com vários jogos ou resto de instalação.
  const multi = !!(second && second.id !== 'generic-text' &&
    second.definitive && second.score >= 55);
  return {
    status: multi ? 'multiplo'
      : (confidence === 'certeza' || confidence === 'alta' ? 'detectado' : 'provavel'),
    confidence: confidence,
    winner: top,
    candidates: sorted,
    margin: margin,
    needsConfirmation: !(confidence === 'certeza' && !multi),
    message: multi
      ? 'Mais de um motor com assinatura forte: pode ser jogo multi-motor, pasta com vários jogos, ou resto de outra instalação. Perguntar antes de agir.'
      : (confidence === 'certeza'
        ? 'Assinatura definitiva sem concorrente próximo.'
        : 'Evidência insuficiente para certeza: mostrar evidências e pedir confirmação.')
  };
}

/* Roda todos os detectores sobre um contexto. Exceção num detector
   vira candidato nulo + registro em detectorErrors — nunca derruba
   a detecção inteira (mesmo temperamento do formatdetect.js). */
function runDetectors(c) {
  const errors = [];
  const cands = DETECTORS.map(function (d) {
    try { return d.detect(c); }
    catch (e) {
      errors.push({ id: d.id, message: String((e && e.message) || e) });
      return null;
    }
  });
  return { candidates: cands, errors: errors };
}

/* Detecção "rasa" de uma pasta (sem pasta-mãe/pai): só o agregador.
   Devolve o resultado apenas se for alta/certeza — é o critério para
   uma subpasta contar como "um jogo" e para a dica de pasta-pai. */
function detectShallow(root, files) {
  try {
    const inv = files ? { files: files, truncated: false } : limitedInventory(root);
    const c = createContext(root, inv.files, inv.truncated);
    const r = aggregate(runDetectors(c).candidates);
    return r.status === 'detectado' &&
      (r.confidence === 'certeza' || r.confidence === 'alta') &&
      r.winner && r.winner.id !== 'generic-text' ? r : null;
  } catch (e) { return null; }
}

/* ---------- Detecção completa ----------
   opts: { files } inventário injetado (gamedetect/scanner);
         { checkParents: false } desliga a dica de pasta-pai.
   Devolve o resultado do agregador enriquecido com os 3 eixos:
   winner/candidates (motor), wrapper (invólucro), protection
   (proteção do vencedor), subfolderHints (pasta-mãe), parentHint
   (pasta errada para baixo), filesScanned/truncated, detectorErrors. */
function detect(root, opts) {
  opts = opts || {};
  const base = path.resolve(root || '');
  /* Inventário injetado pode trazer a própria declaração de omissão
     (opts.truncated/depthOmitted/inventoryNote, ou as propriedades
     que quickFileList/limitedInventory anexam). Sem declaração,
     inventário injetado é tratado como completo (scan completo). */
  const inv = opts.files
    ? { files: normalizeFiles(base, opts.files),
        truncated: !!(opts.truncated || opts.files.truncated),
        depthOmitted: !!(opts.depthOmitted || opts.files.depthOmitted),
        inventoryNote: opts.inventoryNote || opts.files.inventoryNote || null,
        maxDepth: opts.maxDepth != null ? opts.maxDepth
          : (opts.files.maxDepth != null ? opts.files.maxDepth : null) }
    : limitedInventory(base, opts);
  const c = createContext(base, inv.files, inv.truncated);
  const run = runDetectors(c);
  const result = aggregate(run.candidates);
  result.root = base;
  result.wrapper = detectWrapper(c);
  result.protection = result.winner ? result.winner.protection : null;
  result.filesScanned = c.files.length;
  result.truncated = c.truncated;
  /* N9: omissão por profundidade exposta sem quebrar os campos
     antigos (filesScanned/truncated continuam os mesmos). */
  result.depthLimited = !!inv.depthOmitted;
  result.depthOmitted = !!inv.depthOmitted;
  /* S7: mesma nota no caminho rápido e no completo — inventário
     injetado que declara depthOmitted sem nota ganha a nota padrão,
     em vez de omitir em silêncio num caminho e declarar no outro. */
  result.inventoryNote = inv.inventoryNote ||
    (inv.depthOmitted
      ? 'Inventário limitado em profundidade: subpastas mais fundas foram ' +
        'omitidas e podem conter arquivos não listados (' + c.files.length +
        ' arquivo(s) listados não são necessariamente a pasta inteira).'
      : null);
  result.inventoryMaxDepth = inv.maxDepth != null ? inv.maxDepth : null;
  result.detectorErrors = run.errors;
  result.registryVersion = REGISTRY_VERSION;
  result.parentHint = null;

  /* Pasta-mãe: 2+ subpastas, cada uma um jogo detectável (alta/
     certeza), vencem qualquer vencedor agregado — somar assinaturas
     de jogos diferentes na raiz engana (lição do protótipo). As
     subpastas são fatiadas do inventário já listado, sem reler o
     disco; custo limitado a MAX_SUBFOLDERS pastas. */
  const folders = [...new Set(c.files.map(function (f) {
    return f.rel.split('/')[0];
  }).filter(function (s) { return s && s.indexOf('.') === -1 && !IGNORE_DIRS.test(s); }))]
    .slice(0, MAX_SUBFOLDERS);
  /* N1: layout padrão Unreal = pasta do projeto (Content/Paks ou
     Binaries/*-Shipping.exe de jogo) ao lado de Engine/. Nesse
     layout Engine/ é parte do MESMO jogo, nunca um segundo jogo.
     E, em geral, subpasta que só "detecta" pelo CrashReportClient
     (ou Engine/Programs|Extras/Redist) não conta: os arquivos
     não-jogo saem da fatia antes do teste raso. */
  const standardUeLayout = c.files.some(function (f) {
    return !isNonGamePath(f.rel) &&
      (/^[^/]+\/content\/paks\/[^/]+\.(pak|utoc|ucas)$/i.test(f.rel) ||
       /^[^/]+\/binaries\/(win64|win32)\/[^/]+-(win64|win32)-shipping\.exe$/i.test(f.rel));
  });
  result.subfolderHints = folders.map(function (folder) {
    if (standardUeLayout && folder.toLowerCase() === 'engine') return null;
    const prefix = folder + '/';
    const subFiles = c.files
      .filter(function (f) { return f.rel.indexOf(prefix) === 0; })
      .map(function (f) {
        return { rel: f.rel.slice(prefix.length), full: f.full, size: f.size };
      })
      .filter(function (f) {
        return !isNonGamePath(folder + '/' + f.rel) && !isNonGamePath(f.rel);
      });
    if (!subFiles.length) return null;
    const r = detectShallow(path.join(base, folder), subFiles);
    return r ? { folder: folder, path: path.join(base, folder),
      engine: r.winner.label, engineId: r.winner.id, confidence: r.confidence } : null;
  }).filter(Boolean);
  if (result.subfolderHints.length >= 2) {
    result.status = 'pasta-mae';
    result.needsConfirmation = true;
    result.message = 'Esta pasta parece conter vários jogos (' +
      result.subfolderHints.map(function (h) {
        return h.folder + ' → ' + h.engine;
      }).join('; ') + '). Escolha um jogo.';
  }

  /* Pasta errada para baixo (apontou Content/Paks, game/ etc.):
     se o resultado é fraco, tenta os pais até 3 níveis e sugere
     onde o jogo provavelmente está. Só sugere — nunca troca sozinho. */
  if (opts.checkParents !== false && result.status !== 'pasta-mae' &&
      result.status !== 'multiplo' &&
      (result.confidence === 'baixa' || result.confidence === 'provável' ||
       result.confidence === 'nenhuma')) {
    // Entre os pais que detectam, sugere o de MAIOR pontuação
    // (empate: o mais perto) — Content/ também "detecta" Unreal
    // pelos .pak soltos, mas a raiz do jogo pontua mais.
    let dir = base;
    let best = null;
    for (let i = 0; i < 3; i++) {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
      const r = detectShallow(dir);
      if (r && (!best || r.winner.score > best.score)) {
        best = { folder: dir, engine: r.winner.label,
          engineId: r.winner.id, confidence: r.confidence, score: r.winner.score };
      }
    }
    if (best) {
      result.parentHint = { folder: best.folder, engine: best.engine,
        engineId: best.engineId, confidence: best.confidence };
      result.message += ' Parece que o jogo está na pasta acima: ' + best.folder +
        ' (' + best.engine + ').';
    }
  }
  return result;
}

module.exports = {
  REGISTRY_VERSION: REGISTRY_VERSION,
  DETECTORS: DETECTORS,
  registerDetector: registerDetector,
  listDetectors: listDetectors,
  detect: detect,
  aggregate: aggregate,
  detectWrapper: detectWrapper,
  isNonGamePath: isNonGamePath,
  limitedInventory: limitedInventory,
  createContext: createContext,
  _limits: { MAX_DEPTH: MAX_DEPTH, MAX_ENTRIES: MAX_ENTRIES,
    MAX_HEAD: MAX_HEAD, MAX_TAIL: MAX_TAIL, MAX_TEXT: MAX_TEXT,
    MAX_READS: MAX_READS, MAX_READ_BYTES: MAX_READ_BYTES }
};
