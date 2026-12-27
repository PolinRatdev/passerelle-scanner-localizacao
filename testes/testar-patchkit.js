'use strict';
/* Testes da validação + instalador de um clique (src/patchkit.js).
   Só Node, sem Electron, sem rede; fixtures temporárias próprias.
   O texto dos .bat é testado aqui; a EXECUÇÃO no Windows real não é
   provada por esta suíte (declarado, lição 31).
   Uso: node testes/testar-patchkit.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const pk = require('../src/patchkit');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'patchkit-'));
let total = 0;
let passed = 0;

function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

function makePatch() {
  const patch = path.join(TMP, 'patch');
  fs.mkdirSync(path.join(patch, 'Content', 'Localization'), { recursive: true });
  fs.mkdirSync(path.join(patch, 'Content', 'Paks'), { recursive: true });
  fs.writeFileSync(path.join(patch, 'Content', 'Localization', 'Game.locres'), 'locres traduzido');
  fs.writeFileSync(path.join(patch, 'Content', 'Paks', 'traducao_P.pak'), 'pak da tradução');
  return patch;
}

function main() {
  const patch = makePatch();
  const csvBom = path.join(TMP, 'bom.csv');
  fs.writeFileSync(csvBom, 'key,source,Translation\nK1,Hello {name}.,Olá {name}.\nK2,Bye.,Tchau.\n', 'utf8');

  console.log('[1] validatePackage');
  check('patch + CSV bons: ok, contagens e bytes', function () {
    const r = pk.validatePackage({ patchFolder: patch, csvPath: csvBom });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.fileCount, 2);
    assert.ok(r.totalBytes > 0);
    assert.deepStrictEqual(r.csv, { linhas: 2, traduzidas: 2, vazias: 0 });
  });
  check('pasta inexistente é problema, nunca ok', function () {
    const r = pk.validatePackage({ patchFolder: path.join(TMP, 'sumiu') });
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems.length > 0);
  });
  check('pasta vazia é problema', function () {
    const vazia = path.join(TMP, 'vazia');
    fs.mkdirSync(vazia, { recursive: true });
    assert.strictEqual(pk.validatePackage({ patchFolder: vazia }).ok, false);
  });
  check('placeholder divergente no CSV é problema que bloqueia', function () {
    const csvRuim = path.join(TMP, 'placeholder.csv');
    fs.writeFileSync(csvRuim, 'key,source,Translation\nK1,Hello {name}.,Olá.\n', 'utf8');
    const r = pk.validatePackage({ patchFolder: patch, csvPath: csvRuim });
    assert.strictEqual(r.ok, false);
    assert.ok(/placeholder/i.test(r.problems.join(' ')));
  });
  check('CSV sem colunas esperadas é problema; linha vazia é só aviso', function () {
    const csvSemColuna = path.join(TMP, 'sem-coluna.csv');
    fs.writeFileSync(csvSemColuna, 'nome,texto\na,b\n', 'utf8');
    assert.strictEqual(pk.validatePackage({ patchFolder: patch, csvPath: csvSemColuna }).ok, false);
    const csvParcial = path.join(TMP, 'parcial.csv');
    fs.writeFileSync(csvParcial, 'key,source,Translation\nK1,Hello.,Olá.\nK2,Bye.,\n', 'utf8');
    const r = pk.validatePackage({ patchFolder: patch, csvPath: csvParcial });
    assert.strictEqual(r.ok, true);
    assert.ok(r.warnings.some(function (w) { return /sem tradução/.test(w); }));
  });

  console.log('[2] Texto dos .bat e do LEIA-ME (puro)');
  const manifest = [
    { rel: 'Content/Localization/Game.locres', size: 17 },
    { rel: 'Content/Paks/traducao_P.pak', size: 16 }
  ];
  check('INSTALAR.bat: caminho editável pré-preenchido na linha set JOGO', function () {
    const bat = pk.buildInstallBat({ gameName: 'Jogo Falso', gameFolder: 'C:\\Jogos\\Jogo Falso', manifest: manifest });
    assert.ok(bat.indexOf('set "JOGO=C:\\Jogos\\Jogo Falso"') >= 0);
  });
  check('INSTALAR.bat: backup datado só do que sobrescreve + mescla sem apagar', function () {
    const bat = pk.buildInstallBat({ gameName: 'Jogo Falso', gameFolder: 'C:\\Jogos', manifest: manifest });
    assert.ok(/backup-traducao-/.test(bat));
    assert.ok(/\.existiam-antes\.txt/.test(bat));
    assert.ok(/xcopy .* \/E \/Y/.test(bat));
    assert.ok(!/\brmdir\b|\brd \/s\b/.test(bat), 'instalador nunca apaga pasta do jogo');
  });
  check('INSTALAR.bat: log em arquivo e sucesso só após verificar existência+tamanho', function () {
    const bat = pk.buildInstallBat({ gameName: 'Jogo Falso', gameFolder: 'C:\\Jogos', manifest: manifest });
    assert.ok(/instalar-traducao\.log/.test(bat));
    assert.ok(bat.indexOf('%%~zF') >= 0 && bat.indexOf('"17"') >= 0, 'confere tamanho esperado');
    assert.ok(bat.indexOf('FALHAS') < bat.indexOf('Pronto!'), 'verificação vem antes do sucesso');
    assert.ok(/NAO foi concluida/.test(bat), 'falha é impressa, não escondida');
  });
  check('DESINSTALAR.bat: backup mais recente, confirmação e remoção só do manifesto novo', function () {
    const bat = pk.buildUninstallBat({ gameName: 'Jogo Falso', gameFolder: 'C:\\Jogos', manifest: manifest });
    assert.ok(/backup-traducao-\*/.test(bat));
    assert.ok(/set \/p "CONFIRMA=/.test(bat));
    assert.ok(/findstr .*\.existiam-antes\.txt/.test(bat));
    assert.ok(bat.indexOf('del /q "%JOGO%\\Content\\Paks\\traducao_P.pak"') >= 0);
  });
  check('LEIA-ME: crédito de tradutor/revisor e aviso de atualização', function () {
    const readme = pk.buildReadme({ gameName: 'Jogo Falso', translator: 'Tradutora Original', reviewer: 'Revisora da Casa', fileCount: 2 });
    assert.ok(/Tradução: Tradutora Original/.test(readme));
    assert.ok(/Revisão: Revisora da Casa/.test(readme));
    assert.ok(/Atualização do jogo pode sobrescrever/.test(readme));
    assert.ok(/INSTALAR\.bat/.test(readme) && /DESINSTALAR\.bat/.test(readme));
  });
  check('safeName tira acento/espaço e nunca devolve vazio', function () {
    assert.strictEqual(pk.safeName('A Ponte de Vidro: O Farol'), 'A-Ponte-de-Vidro-O-Farol');
    assert.strictEqual(pk.safeName('Tradução PT-BR'), 'Traducao-PT-BR');
    assert.strictEqual(pk.safeName(''), 'jogo');
  });

  console.log('[3] generateInstaller — pasta pronta');
  check('gera arquivos/, manifesto, .bat e LEIA-ME com cópia espelhada conferida', function () {
    const out = path.join(TMP, 'saida');
    const r = pk.generateInstaller({
      patchFolder: patch,
      gameFolder: 'C:\\Jogos\\Jogo Falso',
      outFolder: out,
      gameName: 'Jogo Falso',
      translator: 'Tradutora Original',
      reviewer: 'Revisora da Casa',
      csvPath: csvBom
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(path.basename(r.outFolder), 'Jogo-Falso-traducao-ptbr');
    ['INSTALAR.bat', 'DESINSTALAR.bat', 'LEIA-ME.txt', 'manifesto.txt',
     'arquivos/Content/Localization/Game.locres', 'arquivos/Content/Paks/traducao_P.pak']
      .forEach(function (rel) {
        assert.ok(r.files.indexOf(rel) >= 0, 'faltou ' + rel + ' em ' + JSON.stringify(r.files));
        assert.ok(fs.existsSync(path.join(r.outFolder, rel.split('/').join(path.sep))), rel);
      });
    const manifesto = fs.readFileSync(path.join(r.outFolder, 'manifesto.txt'), 'utf8');
    assert.ok(manifesto.indexOf('Content/Localization/Game.locres') >= 0);
    const copiado = fs.readFileSync(path.join(r.outFolder, 'arquivos', 'Content', 'Localization', 'Game.locres'), 'utf8');
    assert.strictEqual(copiado, 'locres traduzido');
    assert.ok(r.log.length > 0);
  });
  check('patch inválido não vira instalador', function () {
    const r = pk.generateInstaller({
      patchFolder: path.join(TMP, 'sumiu'),
      gameFolder: 'C:\\Jogos',
      outFolder: path.join(TMP, 'saida2'),
      gameName: 'Jogo Falso'
    });
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems && r.problems.length > 0);
  });
  check('sem patchFolder/outFolder: ok false sem lançar', function () {
    assert.strictEqual(pk.generateInstaller({}).ok, false);
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main();
