'use strict';
/* Testes do detector legado × Zen (src/formatdetect.js).
   Só Node, sem Electron, sem rede; fixtures temporárias próprias.
   Uso: node testes/testar-formatdetect.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const fd = require('../src/formatdetect');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'formatdetect-'));
let total = 0;
let passed = 0;

function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

/* .uasset falso: assinatura + enchimento até o tamanho pedido. */
function writeUasset(filePath, tag, size) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = Buffer.alloc(size || 64);
  buf.writeUInt32LE(tag, 0);
  fs.writeFileSync(filePath, buf);
}

function main() {
  console.log('[1] classifyUassetFile');
  const legacyFile = path.join(TMP, 'legado.uasset');
  const zenFile = path.join(TMP, 'zen.uasset');
  const unknownFile = path.join(TMP, 'estranho.uasset');
  writeUasset(legacyFile, 0x9e2a83c1, 128);
  writeUasset(zenFile, 0x00000000, 128);
  writeUasset(unknownFile, 0xdeadbeef, 128);

  check('tag 0x9E2A83C1 classifica como legacy', function () {
    const r = fd.classifyUassetFile(legacyFile);
    assert.strictEqual(r.format, 'legacy');
    assert.strictEqual(r.size, 128);
  });
  check('zeros com mais de 16 bytes classifica como zen', function () {
    assert.strictEqual(fd.classifyUassetFile(zenFile).format, 'zen');
  });
  check('assinatura desconhecida vira unknown com motivo', function () {
    const r = fd.classifyUassetFile(unknownFile);
    assert.strictEqual(r.format, 'unknown');
    assert.ok(r.reason.length > 0);
  });
  check('zeros mas curto demais (<=16) não é zen', function () {
    const curto = path.join(TMP, 'curto.uasset');
    writeUasset(curto, 0x00000000, 16);
    assert.strictEqual(fd.classifyUassetFile(curto).format, 'unknown');
  });
  check('arquivo com menos de 4 bytes vira unknown sem lançar', function () {
    const mini = path.join(TMP, 'mini.uasset');
    fs.writeFileSync(mini, Buffer.from([1, 2]));
    assert.strictEqual(fd.classifyUassetFile(mini).format, 'unknown');
  });
  check('arquivo inexistente vira unknown com motivo, sem lançar', function () {
    const r = fd.classifyUassetFile(path.join(TMP, 'nao-existe.uasset'));
    assert.strictEqual(r.format, 'unknown');
    assert.ok(/Não consegui ler/.test(r.reason));
  });
  check('pasta no lugar de arquivo vira unknown', function () {
    assert.strictEqual(fd.classifyUassetFile(TMP).format, 'unknown');
  });

  console.log('[2] detectFolder');
  const jogoLegado = path.join(TMP, 'jogo-legado');
  writeUasset(path.join(jogoLegado, 'Content', 'A.uasset'), 0x9e2a83c1);
  writeUasset(path.join(jogoLegado, 'Content', 'Sub', 'B.uasset'), 0x9e2a83c1);
  fs.writeFileSync(path.join(jogoLegado, 'Content', 'ignorar.txt'), 'não é uasset');
  fs.writeFileSync(path.join(jogoLegado, 'Content', 'C.uexp'), Buffer.alloc(64));

  check('pasta só legada: contagens, rota legacy e avisos das lições', function () {
    const r = fd.detectFolder(jogoLegado);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.total, 2);
    assert.strictEqual(r.legacy, 2);
    assert.strictEqual(r.zen, 0);
    assert.strictEqual(r.truncated, false);
    assert.strictEqual(r.route.kind, 'legacy');
    const texto = r.route.steps.concat(r.route.warnings).join(' ');
    assert.ok(/UnrealPak/.test(texto) && /crasha/.test(texto), 'aviso do UnrealPak');
    assert.ok(/to-zen/.test(texto) && /StringTable/.test(texto), 'aviso do retoc to-zen');
    assert.ok(/FModel/.test(texto) && /UnrealReZen/.test(texto), 'rota FModel + UnrealReZen');
    assert.ok(/controle/.test(texto), 'patch de controle');
    assert.strictEqual(r.samples.legacy.length, 2);
  });

  const jogoZen = path.join(TMP, 'jogo-zen');
  writeUasset(path.join(jogoZen, 'A.uasset'), 0x00000000);
  writeUasset(path.join(jogoZen, 'B.UASSET'), 0x00000000);
  check('pasta só Zen (extensão maiúscula conta): rota zen com UnrealReZen/UnrealPak', function () {
    const r = fd.detectFolder(jogoZen);
    assert.strictEqual(r.total, 2);
    assert.strictEqual(r.zen, 2);
    assert.strictEqual(r.route.kind, 'zen');
    assert.ok(/UnrealReZen/.test(r.route.steps.join(' ')));
  });

  const jogoMisto = path.join(TMP, 'jogo-misto');
  writeUasset(path.join(jogoMisto, 'A.uasset'), 0x9e2a83c1);
  writeUasset(path.join(jogoMisto, 'B.uasset'), 0x00000000);
  writeUasset(path.join(jogoMisto, 'C.uasset'), 0x12345678);
  check('pasta mista: rota mixed mandando separar os grupos', function () {
    const r = fd.detectFolder(jogoMisto);
    assert.deepStrictEqual([r.legacy, r.zen, r.unknown], [1, 1, 1]);
    assert.strictEqual(r.route.kind, 'mixed');
    assert.ok(/Separe/.test(r.route.steps.join(' ')));
  });

  const vazio = path.join(TMP, 'vazio');
  fs.mkdirSync(vazio, { recursive: true });
  check('pasta sem .uasset: rota none dizendo o próximo passo', function () {
    const r = fd.detectFolder(vazio);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.total, 0);
    assert.strictEqual(r.route.kind, 'none');
    assert.ok(r.route.steps.length > 0);
  });
  check('pasta inexistente: ok false com mensagem, sem lançar', function () {
    const r = fd.detectFolder(path.join(TMP, 'sumiu'));
    assert.strictEqual(r.ok, false);
    assert.ok(r.message.length > 0);
    assert.strictEqual(r.route.kind, 'none');
  });
  check('teto de arquivos corta e reporta truncated', function () {
    const muitos = path.join(TMP, 'muitos');
    for (let i = 0; i < 5; i++) writeUasset(path.join(muitos, 'F' + i + '.uasset'), 0x00000000);
    const r = fd.detectFolder(muitos, { maxFiles: 3 });
    assert.strictEqual(r.total, 3);
    assert.strictEqual(r.truncated, true);
  });
  check('amostras respeitam o limite por formato', function () {
    const r = fd.detectFolder(jogoLegado, { sampleLimit: 1 });
    assert.strictEqual(r.samples.legacy.length, 1);
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main();
