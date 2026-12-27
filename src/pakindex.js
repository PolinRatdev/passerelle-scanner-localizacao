'use strict';
/* Leitor somente-leitura do rodapé/índice de .pak legado do Unreal —
   Scanner v4.0.2, item W1 do dogfooding do Wanderstop (20/12/2026).

   Por que existe: no gabarito, o .pak V11 tinha índice EM CLARO e
   entradas cifradas com AES, mais um .sig de assinatura ao lado — e o
   Scanner dizia proteção "aberto", porque só lia a magia do rodapé.
   Índice cifrado × entradas cifradas são fatos distintos e os dois
   são legíveis sem chave: a flag do índice mora no rodapé e o bit de
   cifrado de cada entrada mora no índice (quando ele é claro). Este
   módulo lê exatamente isso — rodapé, índice primário e, quando
   presente, o full directory index (caminhos p/ citar .locres e
   culturas, item W2) — com tetos duros, sem extrair nada, sem chave,
   sem executar nada do jogo. O formato foi estudado a partir da
   documentação pública do repak/CUE4Parse (referência de leitura);
   o código aqui é nosso, nenhum GPL embutido.

   Honestidade: o que não dá para provar sai como null/desconhecido
   com o motivo em pt-BR — falha de parser NUNCA vira "aberto". */

const fs = require('fs');
const path = require('path');

const PAK_MAGIC = 0x5A6F12E1;
const DEFAULT_MAX_INDEX_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_DIRECTORY_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 2000000;
const DEFAULT_MAX_PATHS = 200000;

/* Tamanho total do rodapé por versão do formato (ver PLANO-v402).
   v8 tem dois layouts: 4 nomes de compressão (189) e 5 nomes (221). */
function footerSizes(version) {
  if (version >= 1 && version <= 3) return [44];
  if (version >= 4 && version <= 6) return [45];
  if (version === 7) return [61];
  if (version === 8) return [189, 221];
  if (version === 9) return [222];
  if (version === 10 || version === 11) return [221];
  return [];
}
function footerPrefixBytes(version) {
  /* GUID da chave (16, v>=7) + flag de índice cifrado (1, v>=4). */
  return (version >= 7 ? 16 : 0) + (version >= 4 ? 1 : 0);
}

/* Lê um intervalo do arquivo com teto; devolve Buffer (pode ser menor
   no EOF) ou null em erro. Nunca lança. */
function readRange(fd, start, length) {
  try {
    const buf = Buffer.alloc(length);
    const got = fs.readSync(fd, buf, 0, length, start);
    return buf.slice(0, got);
  } catch (e) { return null; }
}

/* Cursor de leitura sobre um Buffer com falhas declaradas (throw
   interno capturado por quem chama — nunca escapa do módulo). */
function cursor(buf) {
  let pos = 0;
  function need(n) {
    if (pos + n > buf.length) throw new Error('fim inesperado do índice');
  }
  return {
    get pos() { return pos; },
    get remaining() { return buf.length - pos; },
    u8: function () { need(1); return buf[pos++]; },
    u32: function () { need(4); const v = buf.readUInt32LE(pos); pos += 4; return v; },
    i32: function () { need(4); const v = buf.readInt32LE(pos); pos += 4; return v; },
    i64: function () {
      need(8);
      const v = buf.readBigInt64LE(pos); pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(-Number.MAX_SAFE_INTEGER)) {
        throw new Error('valor de 64 bits fora da faixa segura: ' + v.toString());
      }
      return Number(v);
    },
    u64: function () {
      need(8);
      const v = buf.readBigUInt64LE(pos); pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('valor de 64 bits fora da faixa segura: ' + v.toString());
      }
      return Number(v);
    },
    bytes: function (n) { need(n); const b = buf.slice(pos, pos + n); pos += n; return b; },
    /* FString do Unreal: i32 de comprimento com o terminador; negativo
       = UTF-16LE (comprimento em caracteres), positivo = bytes. */
    fstring: function () {
      const len = this.i32();
      if (len === 0) return '';
      if (len > 0) {
        if (len > 1024 * 1024) throw new Error('FString longa demais: ' + len);
        const raw = this.bytes(len);
        const end = raw.length && raw[raw.length - 1] === 0 ? raw.length - 1 : raw.length;
        return raw.slice(0, end).toString('utf8');
      }
      const chars = -len;
      if (chars > 1024 * 1024) throw new Error('FString longa demais: ' + chars);
      const raw = this.bytes(chars * 2);
      const text = raw.toString('utf16le');
      return text.endsWith('\0') ? text.slice(0, -1) : text;
    }
  };
}

/* FPakEntry clássico (índice v<=9 e entradas não codificadas v10+).
   Devolve { offset, compressedSize, uncompressedSize, compressionIndex,
   encrypted, deleted }. Lança em estrutura inválida (capturado fora). */
function readPakEntry(cur, version, compressionIndexBytes) {
  const offset = cur.i64();
  const compressedSize = cur.i64();
  const uncompressedSize = cur.i64();
  const compressionIndex = compressionIndexBytes === 1 ? cur.u8() : cur.u32();
  if (version === 1) cur.i64(); /* timestamp, só v1 */
  cur.bytes(20); /* SHA-1 */
  if (version >= 3 && compressionIndex !== 0) {
    const blocks = cur.u32();
    if (blocks > 1000000) throw new Error('blocos de compressão demais: ' + blocks);
    cur.bytes(blocks * 16);
  }
  let encrypted = false, deleted = false;
  if (version >= 3) {
    const flags = cur.u8();
    encrypted = (flags & 1) !== 0;
    deleted = (flags & 2) !== 0;
    cur.u32(); /* tamanho do bloco de compressão */
  }
  return { offset: offset, compressedSize: compressedSize,
    uncompressedSize: uncompressedSize, compressionIndex: compressionIndex,
    encrypted: encrypted, deleted: deleted };
}

/* Anda o blob de entradas codificadas (v10+) só para contar o bit de
   cifrado. Só aceita o resultado se o consumo fechar EXATAMENTE no
   tamanho do blob e a contagem bater com o esperado — senão devolve
   null (desconhecido), porque um salto errado aqui viraria veredito
   errado sobre cifragem. */
function walkEncodedEntries(blob, expectedCount) {
  const cur = cursor(blob);
  let count = 0, encryptedCount = 0;
  try {
    while (cur.remaining > 0) {
      const bits = cur.u32();
      const blockSizeField = bits & 0x3f;
      const blockCount = (bits >>> 6) & 0xffff;
      const encrypted = ((bits >>> 22) & 1) !== 0;
      const method = (bits >>> 23) & 0x3f;
      if (blockSizeField === 0x3f) cur.u32(); /* tamanho do bloco fora da faixa */
      if ((bits >>> 31) & 1) cur.u32(); else cur.u64();       /* offset */
      if ((bits >>> 30) & 1) cur.u32(); else cur.u64();       /* uncompressed */
      if (method !== 0) {
        if ((bits >>> 29) & 1) cur.u32(); else cur.u64();     /* compressed */
        /* Tamanhos de bloco: um bloco só sem cifragem é derivável e
           não é gravado; nos demais casos vem um u32 por bloco. */
        if (!(blockCount === 1 && !encrypted)) cur.bytes(blockCount * 4);
      } else if (encrypted && blockCount > 1) {
        cur.bytes(blockCount * 4);
      }
      count++;
      if (encrypted) encryptedCount++;
      if (count > expectedCount) return null;
    }
  } catch (e) { return null; }
  if (cur.pos !== blob.length || count !== expectedCount) return null;
  return { count: count, encryptedCount: encryptedCount };
}

/* Metadados de um índice secundário (path-hash / full-directory):
   bool (i32 ou u8 — quem chama tenta os dois) + offset/tamanho/SHA-1. */
function readSecondaryMeta(cur, boolBytes, fileSize) {
  const present = boolBytes === 4 ? cur.i32() !== 0 : cur.u8() !== 0;
  if (!present) return null;
  const offset = cur.i64();
  const size = cur.i64();
  cur.bytes(20);
  if (offset < 0 || size < 0 || offset + size > fileSize) {
    throw new Error('índice secundário fora do arquivo (offset ' + offset +
      ', tamanho ' + size + ', arquivo ' + fileSize + ')');
  }
  return { offset: offset, size: size };
}

/* Índice primário v10/v11. Tenta bool de 4 bytes e depois de 1 byte;
   só aceita a leitura estruturalmente fechada. */
function parseIndexV10(buf, fileSize, maxEntries) {
  let lastError = null;
  for (const boolBytes of [4, 1]) {
    try {
      const cur = cursor(buf);
      const mountPoint = cur.fstring();
      const entryCount = cur.i32();
      if (entryCount < 0 || entryCount > maxEntries) {
        throw new Error('contagem de entradas implausível: ' + entryCount);
      }
      cur.u64(); /* seed do path-hash */
      const pathHashIndex = readSecondaryMeta(cur, boolBytes, fileSize);
      const fullDirectoryIndex = readSecondaryMeta(cur, boolBytes, fileSize);
      const blobSize = cur.i32();
      if (blobSize < 0 || blobSize > cur.remaining) {
        throw new Error('blob de entradas codificadas implausível: ' + blobSize);
      }
      const blob = cur.bytes(blobSize);
      const nonEncodedCount = cur.i32();
      if (nonEncodedCount < 0 || nonEncodedCount > entryCount) {
        throw new Error('entradas não codificadas implausíveis: ' + nonEncodedCount);
      }
      const nonEncoded = [];
      for (let i = 0; i < nonEncodedCount; i++) {
        nonEncoded.push(readPakEntry(cur, 11, 4));
      }
      if (cur.remaining !== 0) {
        throw new Error('sobraram ' + cur.remaining + ' byte(s) no índice');
      }
      return { mountPoint: mountPoint, entryCount: entryCount,
        pathHashIndex: pathHashIndex, fullDirectoryIndex: fullDirectoryIndex,
        encodedBlob: blob, nonEncoded: nonEncoded };
    } catch (e) { lastError = e; }
  }
  throw lastError || new Error('índice v10/v11 ilegível');
}

/* Índice primário v<=9: caminho + FPakEntry por entrada. */
function parseIndexClassic(buf, version, compressionIndexBytes, maxEntries) {
  const cur = cursor(buf);
  const mountPoint = cur.fstring();
  const entryCount = cur.i32();
  if (entryCount < 0 || entryCount > maxEntries) {
    throw new Error('contagem de entradas implausível: ' + entryCount);
  }
  const entries = [];
  for (let i = 0; i < entryCount; i++) {
    const entryPath = cur.fstring();
    const entry = readPakEntry(cur, version, compressionIndexBytes);
    entry.path = entryPath;
    entries.push(entry);
  }
  if (cur.remaining !== 0) {
    throw new Error('sobraram ' + cur.remaining + ' byte(s) no índice');
  }
  return { mountPoint: mountPoint, entryCount: entryCount, entries: entries };
}

/* Full directory index: pastas → arquivos → offset na blob codificada
   (negativo = entrada não codificada; 0x80000000 = apagada). */
function parseFullDirectoryIndex(buf, maxEntries) {
  const cur = cursor(buf);
  const dirCount = cur.i32();
  if (dirCount < 0 || dirCount > maxEntries) {
    throw new Error('pastas demais no índice de diretório: ' + dirCount);
  }
  const files = [];
  for (let d = 0; d < dirCount; d++) {
    const dir = cur.fstring();
    const fileCount = cur.i32();
    if (fileCount < 0 || fileCount > maxEntries) {
      throw new Error('arquivos demais numa pasta do índice: ' + fileCount);
    }
    for (let f = 0; f < fileCount; f++) {
      const name = cur.fstring();
      const offset = cur.i32();
      files.push({ path: dir + name, encodedOffset: offset });
      if (files.length > maxEntries) throw new Error('entradas demais no índice de diretório');
    }
  }
  return files;
}

/* Resumo .locres a partir de caminhos do índice (W2): alvos e culturas
   do PROJETO separados do ruído de motor (Engine/ICU). Cultura é o
   segmento de código (en, fr, pt-BR…) antes do arquivo; alvo é a pasta
   acima da cultura dentro de Localization/. */
const CULTURE_RE = /^[a-z]{2,3}(-[a-zA-Z]{2,4})?$/;
function summarizeLocresPaths(paths) {
  const project = [], engine = [];
  const cultures = new Set(), targets = new Set();
  for (const raw of paths || []) {
    const p = String(raw).replace(/\\/g, '/');
    if (!/\.locres$/i.test(p)) continue;
    const parts = p.split('/').filter(Boolean);
    const isEngine = /(^|\/)engine\//i.test(p) ||
      /internationalization/i.test(p);
    let culture = null, target = null;
    for (let i = parts.length - 2; i >= 0; i--) {
      if (CULTURE_RE.test(parts[i])) {
        culture = parts[i];
        if (i > 0) target = parts[i - 1];
        break;
      }
    }
    const item = { path: p, culture: culture, target: target };
    if (isEngine) { engine.push(item); continue; }
    project.push(item);
    if (culture) cultures.add(culture);
    if (target && !/^localization$/i.test(target)) targets.add(target);
  }
  return {
    project: project,
    engineCount: engine.length,
    cultures: Array.from(cultures).sort(),
    targets: Array.from(targets).sort()
  };
}

/* Inspeciona um .pak legado: rodapé + índice claro (se houver).
   opts: { maxIndexBytes, maxDirectoryBytes, maxEntries,
           listPaths (devolve caminhos, com teto), maxPaths }
   Devolve sempre um objeto (nunca lança):
   { ok, filePath, fileSize, formatVersion, footerComplete,
     indexEncrypted (true/false/null), encryptionKeyGuid (hex|null),
     compressionMethods [], indexOffset, indexSize, mountPoint,
     entryCount, indexReadable, entriesEncrypted (true/false/null),
     encryptedEntryCount, entriesChecked, paths (só se pedido),
     locres (resumo W2 ou null), truncated, warnings [], error } */
function inspectPak(filePath, opts) {
  opts = opts || {};
  const maxIndexBytes = opts.maxIndexBytes > 0 ? opts.maxIndexBytes : DEFAULT_MAX_INDEX_BYTES;
  const maxDirectoryBytes = opts.maxDirectoryBytes > 0
    ? opts.maxDirectoryBytes : DEFAULT_MAX_DIRECTORY_BYTES;
  const maxEntries = opts.maxEntries > 0 ? opts.maxEntries : DEFAULT_MAX_ENTRIES;
  const maxPaths = opts.maxPaths > 0 ? opts.maxPaths : DEFAULT_MAX_PATHS;
  const out = {
    ok: false, filePath: filePath, fileSize: null, formatVersion: null,
    footerComplete: false, indexEncrypted: null, encryptionKeyGuid: null,
    compressionMethods: [], indexOffset: null, indexSize: null,
    mountPoint: null, entryCount: null, indexReadable: false,
    entriesEncrypted: null, encryptedEntryCount: null, entriesChecked: 0,
    paths: null, locres: null, truncated: false, warnings: [], error: null
  };
  let fd = null;
  try {
    const st = fs.statSync(filePath);
    out.fileSize = st.size;
    if (!st.isFile()) { out.error = 'Não é um arquivo comum.'; return out; }
    fd = fs.openSync(filePath, 'r');
    const tailLen = Math.min(st.size, 1024);
    const tail = readRange(fd, st.size - tailLen, tailLen);
    if (!tail || tail.length < 8) {
      out.error = 'Arquivo curto demais para ter rodapé de .pak.';
      return out;
    }
    /* Acha a magia do rodapé perto do EOF (o rodapé tem no máximo
       222 bytes; 1 KB de rabo cobre com folga). */
    let magicAt = -1;
    for (let i = tail.length - 8; i >= 0; i--) {
      if (tail.readUInt32LE(i) === PAK_MAGIC) { magicAt = i; break; }
    }
    if (magicAt < 0) {
      out.error = 'Magia do rodapé .pak (0x5A6F12E1) não encontrada perto do fim do arquivo — pode não ser um .pak do Unreal, estar truncado ou usar magia customizada.';
      return out;
    }
    const version = tail.readUInt32LE(magicAt + 4);
    out.formatVersion = version;
    const magicAbs = (st.size - tailLen) + magicAt;
    const prefix = footerPrefixBytes(version);
    if (version >= 4 && magicAt >= 1) {
      out.indexEncrypted = tail[magicAt - 1] !== 0;
    } else if (version >= 1 && version < 4) {
      out.indexEncrypted = false; /* flag nem existia */
    }
    if (version >= 7 && magicAt >= 17) {
      const guid = tail.slice(magicAt - 17, magicAt - 1);
      out.encryptionKeyGuid = guid.every(function (b) { return b === 0; })
        ? null : guid.toString('hex');
    }
    const sizes = footerSizes(version);
    const footerStart = magicAbs - prefix;
    const matchedSize = sizes.find(function (s) { return footerStart + s === st.size; });
    if (!matchedSize) {
      out.warnings.push('Rodapé .pak incompleto ou de versão não reconhecida ' +
        '(formato v' + version + '): a magia existe, mas o rodapé não fecha no ' +
        'fim do arquivo — índice não lido, cifragem das entradas desconhecida.');
      return out;
    }
    out.footerComplete = true;
    const footer = readRange(fd, footerStart, matchedSize);
    if (!footer || footer.length !== matchedSize) {
      out.error = 'Não consegui reler o rodapé do .pak.';
      return out;
    }
    const fcur = cursor(footer);
    if (version >= 7) fcur.bytes(16);
    if (version >= 4) fcur.u8();
    fcur.u32(); /* magia */
    fcur.u32(); /* versão */
    out.indexOffset = fcur.i64();
    out.indexSize = fcur.i64();
    fcur.bytes(20); /* SHA-1 do índice */
    if (version === 9) fcur.u8(); /* frozen index */
    const methodSlots = version >= 8 ? (matchedSize === 189 ? 4 : 5) : 0;
    for (let i = 0; i < methodSlots; i++) {
      const raw = fcur.bytes(32);
      const nul = raw.indexOf(0);
      const name = raw.slice(0, nul >= 0 ? nul : 32).toString('latin1').trim();
      out.compressionMethods.push(name || null);
    }
    out.ok = true;
    if (out.indexEncrypted) {
      out.warnings.push('Índice do .pak cifrado (flag no rodapé): sem a chave AES ' +
        'não dá para listar nem extrair as entradas.');
      return out;
    }
    if (out.indexOffset < 0 || out.indexSize < 0 ||
        out.indexOffset + out.indexSize > st.size) {
      out.warnings.push('Índice do .pak aponta para fora do arquivo (offset ' +
        out.indexOffset + ', tamanho ' + out.indexSize + ') — arquivo truncado ' +
        'ou rodapé de outro formato; entradas desconhecidas.');
      return out;
    }
    if (out.indexSize > maxIndexBytes) {
      out.truncated = true;
      out.warnings.push('Índice do .pak tem ' + out.indexSize + ' bytes, acima do ' +
        'teto de leitura de ' + maxIndexBytes + ' — índice não lido, cifragem ' +
        'das entradas desconhecida.');
      return out;
    }
    const indexBuf = readRange(fd, out.indexOffset, out.indexSize);
    if (!indexBuf || indexBuf.length !== out.indexSize) {
      out.warnings.push('Não consegui ler o índice do .pak inteiro.');
      return out;
    }
    let paths = null;
    if (version >= 10) {
      const idx = parseIndexV10(indexBuf, st.size, maxEntries);
      out.mountPoint = idx.mountPoint;
      out.entryCount = idx.entryCount;
      out.indexReadable = true;
      const nonEncodedEncrypted = idx.nonEncoded
        .filter(function (e) { return e.encrypted && !e.deleted; }).length;
      let directoryFiles = null;
      if (idx.fullDirectoryIndex) {
        if (idx.fullDirectoryIndex.size > maxDirectoryBytes) {
          out.truncated = true;
          out.warnings.push('Índice de diretório do .pak acima do teto de leitura — ' +
            'caminhos não listados.');
        } else {
          const dirBuf = readRange(fd, idx.fullDirectoryIndex.offset,
            idx.fullDirectoryIndex.size);
          if (dirBuf && dirBuf.length === idx.fullDirectoryIndex.size) {
            try {
              directoryFiles = parseFullDirectoryIndex(dirBuf, maxEntries);
            } catch (e) {
              out.warnings.push('Índice de diretório do .pak ilegível: ' + e.message);
            }
          }
        }
      }
      if (directoryFiles) {
        paths = directoryFiles.map(function (f) { return f.path; });
        /* Bit de cifrado direto na blob, pelo offset de cada arquivo —
           sem depender de andar a blob inteira. */
        let checked = 0, enc = 0;
        for (const f of directoryFiles) {
          if (f.encodedOffset === -2147483648) continue; /* apagada */
          if (f.encodedOffset >= 0) {
            if (f.encodedOffset + 4 <= idx.encodedBlob.length) {
              const bits = idx.encodedBlob.readUInt32LE(f.encodedOffset);
              checked++;
              if (((bits >>> 22) & 1) !== 0) enc++;
            }
          } else {
            const entry = idx.nonEncoded[-f.encodedOffset - 1];
            if (entry) { checked++; if (entry.encrypted) enc++; }
          }
        }
        out.entriesChecked = checked;
        out.encryptedEntryCount = enc;
        out.entriesEncrypted = checked > 0 ? enc > 0 : null;
        if (checked < idx.entryCount) {
          out.warnings.push('Confira de cifragem cobriu ' + checked + ' de ' +
            idx.entryCount + ' entradas do índice.');
        }
      } else {
        /* Sem índice de diretório (podado): anda a blob com validação. */
        const expected = idx.entryCount - idx.nonEncoded.length;
        const walked = walkEncodedEntries(idx.encodedBlob, expected);
        if (walked) {
          out.entriesChecked = walked.count + idx.nonEncoded.length;
          out.encryptedEntryCount = walked.encryptedCount + nonEncodedEncrypted;
          out.entriesEncrypted = out.encryptedEntryCount > 0;
        } else {
          out.warnings.push('Índice sem diretório completo e blob de entradas ' +
            'não fechou na conferência — cifragem das entradas desconhecida.');
        }
      }
    } else {
      const idx = parseIndexClassic(indexBuf, version,
        matchedSize === 189 ? 1 : 4, maxEntries);
      out.mountPoint = idx.mountPoint;
      out.entryCount = idx.entryCount;
      out.indexReadable = true;
      paths = idx.entries.map(function (e) { return e.path; });
      const live = idx.entries.filter(function (e) { return !e.deleted; });
      out.entriesChecked = live.length;
      out.encryptedEntryCount = live.filter(function (e) { return e.encrypted; }).length;
      out.entriesEncrypted = live.length > 0 ? out.encryptedEntryCount > 0 : null;
    }
    if (paths) {
      out.locres = summarizeLocresPaths(paths);
      if (opts.listPaths) {
        out.paths = paths.slice(0, maxPaths);
        if (paths.length > maxPaths) out.truncated = true;
      }
    }
    return out;
  } catch (e) {
    out.error = 'Não consegui inspecionar o .pak: ' + (e && e.message ? e.message : String(e));
    return out;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } }
  }
}

/* .sig irmão do .pak (mesmo nome, extensão trocada): pak assinado. */
function findSignatureSibling(pakPath) {
  if (!pakPath || !/\.pak$/i.test(pakPath)) return null;
  const sig = pakPath.replace(/\.pak$/i, '.sig');
  try {
    const st = fs.statSync(sig);
    if (st.isFile()) return { path: sig, size: st.size };
  } catch (e) { /* sem .sig */ }
  return null;
}

/* Eixo proteção a partir da inspeção (W1). signed: há .sig irmão.
   Devolve { level, notes, risks: [{type, detail}] } — nível só sobe
   com prova; rodapé incompleto não prova nada (level null = manter o
   anterior de quem chama). */
function protectionFromPak(info, opts) {
  opts = opts || {};
  const signed = !!opts.signed;
  const notes = [], risks = [];
  if (!info || !info.footerComplete) {
    if (signed) {
      notes.push('Há arquivo .sig ao lado do .pak: o pak é assinado. Se a ' +
        'verificação de assinatura estiver ligada no jogo, um patch precisa ' +
        'de controle para conviver com ela.');
      risks.push({ type: 'pak-assinado', detail: notes[notes.length - 1] });
      return { level: 'parcial', notes: notes, risks: risks };
    }
    return { level: null, notes: notes, risks: risks };
  }
  if (info.indexEncrypted) {
    notes.push('Índice do .pak cifrado: precisa da chave AES para listar e ' +
      'extrair — repak/FModel sem a chave não abrem este contêiner.');
    risks.push({ type: 'criptografia', detail: notes[notes.length - 1] });
  } else if (info.entriesEncrypted) {
    notes.push('Índice do .pak em claro, mas ' +
      (info.encryptedEntryCount != null
        ? info.encryptedEntryCount + ' de ' + info.entriesChecked + ' entradas conferidas estão'
        : 'as entradas estão') +
      ' cifradas com AES: listar dá sem chave, extrair não — precisa da chave ' +
      'AES, e o patch de volta precisa de controle.');
    risks.push({ type: 'criptografia', detail: notes[notes.length - 1] });
  } else if (info.entriesEncrypted === null && info.indexReadable) {
    notes.push('Índice do .pak lido, mas a cifragem das entradas não pôde ser ' +
      'conferida — não afirmo que o contêiner está aberto.');
  } else if (info.entriesEncrypted === null && !info.indexReadable) {
    notes.push('Índice do .pak não lido (' +
      (info.warnings[0] || 'motivo não declarado') +
      ') — cifragem das entradas desconhecida, não afirmo que está aberto.');
  }
  if (signed) {
    notes.push('Pak assinado (arquivo .sig ao lado): se a verificação de ' +
      'assinatura estiver ligada no jogo, o patch precisa de controle para ' +
      'conviver com cifragem e assinatura — não foi provado se ela está ligada.');
    risks.push({ type: 'pak-assinado', detail: notes[notes.length - 1] });
  }
  let level;
  if (info.indexEncrypted || info.entriesEncrypted) level = 'criptografado';
  else if (info.entriesEncrypted === null) level = 'desconhecido';
  else if (signed) level = 'parcial';
  else level = 'aberto';
  return { level: level, notes: notes, risks: risks };
}

module.exports = {
  PAK_MAGIC: PAK_MAGIC,
  inspectPak: inspectPak,
  findSignatureSibling: findSignatureSibling,
  protectionFromPak: protectionFromPak,
  summarizeLocresPaths: summarizeLocresPaths,
  _footerSizes: footerSizes,
  _walkEncodedEntries: walkEncodedEntries
};
