'use strict';
/* Versão do Unreal a partir do recurso de versão do PE — Scanner
   v4.0.2, item W3 do dogfooding do Wanderstop (20/12/2026).

   No gabarito, `++UE4+Release-4.27-CL-0` existia só em UTF-16LE, no
   recurso de versão (VS_VERSIONINFO) dos dois executáveis: no
   bootstrap a 141 KB (dentro da amostra antiga, mas ela procurava
   ASCII no shipping) e no shipping a 62 MB (fora de qualquer amostra
   de cabeça razoável). Ler a cabeça maior não é a correção — o lugar
   certo é o diretório de recursos do PE: DOS → cabeçalho PE → seções
   → .rsrc → RT_VERSION. Lê-se só esse blob, com teto, sem executar
   nada. Fora do recurso, mantém-se a busca em amostra como reserva
   (quem chama decide); aqui dentro, nada é chutado: sem string, null. */

const fs = require('fs');

const MAX_VERSION_BLOB = 1024 * 1024;
const MAX_RESOURCE_ENTRIES = 4096;
const UE_VERSION_RE = /\+\+UE([45])\+Release-(\d+\.\d+(?:\.\d+)?)/;

function readRange(fd, start, length) {
  try {
    const buf = Buffer.alloc(length);
    const got = fs.readSync(fd, buf, 0, length, start);
    return buf.slice(0, got);
  } catch (e) { return null; }
}

/* Procura a string de versão UE num buffer, em UTF-16LE e ASCII.
   Devolve { generation: 'UE4'|'UE5', version: '4.27', encoding } ou null. */
function findUeVersionInBuffer(buf) {
  if (!buf || !buf.length) return null;
  let m = buf.toString('utf16le').match(UE_VERSION_RE);
  if (m) return { generation: 'UE' + m[1], version: m[2], encoding: 'UTF-16LE' };
  m = buf.toString('latin1').match(UE_VERSION_RE);
  if (m) return { generation: 'UE' + m[1], version: m[2], encoding: 'ASCII' };
  return null;
}

/* Extrai pares chave/valor do StringFileInfo (UTF-16LE) de forma
   tolerante: procura as chaves conhecidas seguidas do valor. Só para
   ProductName/CompanyName/FileVersion — diagnóstico, não veredito. */
function extractVersionStrings(buf) {
  const out = {};
  if (!buf || !buf.length) return out;
  const text = buf.toString('utf16le');
  for (const key of ['ProductName', 'CompanyName', 'FileVersion', 'ProductVersion', 'InternalName']) {
    const at = text.indexOf(key + '\0');
    if (at < 0) continue;
    let i = at + key.length + 1;
    while (i < text.length && text[i] === '\0') i++;
    let value = '';
    while (i < text.length && text[i] !== '\0' && value.length < 200) {
      value += text[i++];
    }
    value = value.trim();
    if (value) out[key] = value;
  }
  return out;
}

/* Lê o recurso RT_VERSION de um executável PE (32/64 bits).
   Devolve { ok, ueVersion, ueGeneration, encoding, productName,
   fileVersion, strings, source, error } — nunca lança. */
function readPeVersionInfo(filePath) {
  const out = { ok: false, ueVersion: null, ueGeneration: null, encoding: null,
    productName: null, fileVersion: null, strings: {}, source: null, error: null };
  let fd = null;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) { out.error = 'Não é um arquivo comum.'; return out; }
    fd = fs.openSync(filePath, 'r');
    const dos = readRange(fd, 0, 64);
    if (!dos || dos.length < 64 || dos[0] !== 0x4d || dos[1] !== 0x5a) {
      out.error = 'Sem assinatura MZ: não parece um executável PE.';
      return out;
    }
    const peOffset = dos.readUInt32LE(0x3c);
    if (peOffset <= 0 || peOffset + 24 > st.size) {
      out.error = 'Cabeçalho PE fora do arquivo.';
      return out;
    }
    const coff = readRange(fd, peOffset, 24);
    if (!coff || coff.length < 24 || coff.toString('latin1', 0, 4) !== 'PE\0\0') {
      out.error = 'Sem assinatura PE no offset declarado.';
      return out;
    }
    const sectionCount = coff.readUInt16LE(6);
    const optionalSize = coff.readUInt16LE(20);
    if (sectionCount > 96 || optionalSize < 96) {
      out.error = 'Cabeçalho PE implausível (seções ' + sectionCount +
        ', opcional ' + optionalSize + ').';
      return out;
    }
    const optional = readRange(fd, peOffset + 24, optionalSize);
    if (!optional || optional.length < optionalSize) {
      out.error = 'Cabeçalho opcional PE truncado.';
      return out;
    }
    const magic = optional.readUInt16LE(0);
    const is64 = magic === 0x20b;
    if (!is64 && magic !== 0x10b) {
      out.error = 'Magic do cabeçalho opcional desconhecido: 0x' + magic.toString(16) + '.';
      return out;
    }
    /* Diretórios de dados: 16 entradas de 8 bytes; recursos = índice 2.
       PE32+ começa em 112, PE32 em 96. */
    const dirsAt = is64 ? 112 : 96;
    if (optional.length < dirsAt + 3 * 8) {
      out.error = 'Sem diretório de recursos no cabeçalho opcional.';
      return out;
    }
    const rsrcRva = optional.readUInt32LE(dirsAt + 2 * 8);
    const rsrcSize = optional.readUInt32LE(dirsAt + 2 * 8 + 4);
    if (!rsrcRva || !rsrcSize) {
      out.error = 'Executável sem seção de recursos.';
      return out;
    }
    const sectionsAt = peOffset + 24 + optionalSize;
    const sections = readRange(fd, sectionsAt, sectionCount * 40);
    if (!sections || sections.length < sectionCount * 40) {
      out.error = 'Tabela de seções truncada.';
      return out;
    }
    function rvaToOffset(rva) {
      for (let i = 0; i < sectionCount; i++) {
        const at = i * 40;
        const virtualSize = sections.readUInt32LE(at + 8);
        const virtualAddress = sections.readUInt32LE(at + 12);
        const rawSize = sections.readUInt32LE(at + 16);
        const rawPointer = sections.readUInt32LE(at + 20);
        const span = Math.max(virtualSize, rawSize);
        if (rva >= virtualAddress && rva < virtualAddress + span) {
          return rawPointer + (rva - virtualAddress);
        }
      }
      return null;
    }
    const rsrcOffset = rvaToOffset(rsrcRva);
    if (rsrcOffset == null) {
      out.error = 'Recursos (RVA ' + rsrcRva + ') fora das seções.';
      return out;
    }
    /* Anda a árvore de recursos até RT_VERSION (tipo 16), com teto de
       entradas e profundidade fixa (tipo → nome → idioma → dado). */
    let entriesSeen = 0;
    function readDir(offset) {
      const head = readRange(fd, offset, 16);
      if (!head || head.length < 16) return null;
      const named = head.readUInt16LE(12);
      const ids = head.readUInt16LE(14);
      const total = named + ids;
      if (total > MAX_RESOURCE_ENTRIES) return null;
      const table = readRange(fd, offset + 16, total * 8);
      if (!table || table.length < total * 8) return null;
      const entries = [];
      for (let i = 0; i < total; i++) {
        entries.push({ name: table.readUInt32LE(i * 8),
          target: table.readUInt32LE(i * 8 + 4) });
      }
      entriesSeen += total;
      return entries;
    }
    function findVersionData(offset, depth) {
      if (depth > 3 || entriesSeen > MAX_RESOURCE_ENTRIES) return null;
      const entries = readDir(offset);
      if (!entries) return null;
      for (const entry of entries) {
        const isDir = (entry.target & 0x80000000) !== 0;
        const targetAt = rsrcOffset + (entry.target & 0x7fffffff);
        if (depth === 0 && entry.name !== 16) continue; /* só RT_VERSION */
        if (isDir) {
          const found = findVersionData(targetAt, depth + 1);
          if (found) return found;
        } else if (depth >= 1) {
          const dataEntry = readRange(fd, targetAt, 16);
          if (dataEntry && dataEntry.length === 16) {
            return { rva: dataEntry.readUInt32LE(0),
              size: dataEntry.readUInt32LE(4) };
          }
        }
      }
      return null;
    }
    const versionData = findVersionData(rsrcOffset, 0);
    if (!versionData) {
      out.error = 'Sem recurso de versão (RT_VERSION) neste executável.';
      return out;
    }
    if (versionData.size > MAX_VERSION_BLOB) {
      out.error = 'Recurso de versão grande demais (' + versionData.size +
        ' bytes) para o teto de leitura.';
      return out;
    }
    const dataOffset = rvaToOffset(versionData.rva);
    if (dataOffset == null || dataOffset + versionData.size > st.size) {
      out.error = 'Recurso de versão aponta para fora do arquivo.';
      return out;
    }
    const blob = readRange(fd, dataOffset, versionData.size);
    if (!blob || blob.length !== versionData.size) {
      out.error = 'Não consegui ler o recurso de versão inteiro.';
      return out;
    }
    out.ok = true;
    out.source = 'recurso de versão PE (RT_VERSION)';
    out.strings = extractVersionStrings(blob);
    out.productName = out.strings.ProductName || null;
    out.fileVersion = out.strings.FileVersion || null;
    const found = findUeVersionInBuffer(blob);
    if (found) {
      out.ueVersion = found.version;
      out.ueGeneration = found.generation;
      out.encoding = found.encoding;
    }
    return out;
  } catch (e) {
    out.error = 'Não consegui ler o recurso de versão: ' +
      (e && e.message ? e.message : String(e));
    return out;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } }
  }
}

module.exports = {
  readPeVersionInfo: readPeVersionInfo,
  findUeVersionInBuffer: findUeVersionInBuffer
};
