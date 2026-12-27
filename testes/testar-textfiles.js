'use strict';
/* Testes do módulo de texto aberto (src/textfiles.js) — Scanner v3.0.0.
   Só Node, sem Electron. Cria jogos falsos em pastas temporárias
   dentro de testes/saida/textfiles/ (apagadas no começo de cada
   rodada) e valida detecção, extração por formato, resumo JSON,
   erros e a devolução com backup.
   Uso: node testes/testar-textfiles.js  (sai com código 1 se falhar) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const tf = require('../src/textfiles');

const T = path.join(__dirname, 'saida', 'textfiles');
const GAME = path.join(T, 'jogo-texto');
const APPLY = path.join(T, 'jogo-apply');

function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); return true; }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); return false; }
}

function write(rel, content, base) {
  const full = path.join(base || GAME, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function buildGame() {
  write('data/config.json', JSON.stringify({
    title: 'Hello World',
    menu: { start: 'Start Game', quit: 'Quit' },
    actors: [{ name: 'Alice', greeting: 'Good morning, traveler!' }],
    hash: 'abcdef0123456789abcdef0123456789',
    path: 'Content/Paks/game.pak',
    code: 'ABC_DEF_123'
  }, null, 2));
  write('data/strings.csv', 'Name,Text\r\nAlice,"Hello, traveler"\r\nBob,Goodbye\r\n');
  write('data/strings.po', [
    'msgid ""',
    'msgstr "Project-Id-Version: fake\\n"',
    '',
    'msgid "Hello"',
    'msgstr ""',
    '',
    'msgid "Goodbye"',
    'msgstr "Au revoir"',
    '',
    'msgid "Long "',
    '"text here"',
    'msgstr ""',
    '',
    'msgctxt "menu"',
    'msgid "Start"',
    'msgstr ""',
    ''
  ].join('\n'));
  write('script.rpy', [
    '# comentário — deve ser ignorado',
    'label start:',
    '    define e = Character("Eileen")',
    '    e "Hello, Eileen!"',
    '    "Narration line here."',
    '    menu:',
    '        "Choice one":',
    '            jump end',
    '    show eileen happy',
    '    $ x = "not dialogue"',
    '    e "Second line with {name}!"',
    ''
  ].join('\n'));
  write('scene.tscn', [
    '[gd_scene load_steps=2 format=3]',
    '[ext_resource type="Script" path="res://player.gd" id="1"]',
    '[node name="Player" type="Node2D"]',
    'text = "Hello, hero!"',
    '[node name="Label" type="Label" parent="."]',
    'text = "Welcome to town"',
    '[node name="Panel" type="Panel" parent="Canvas"]',
    'title = "Settings"',
    ''
  ].join('\n'));
  write('data/strings.xml', [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Rows>',
    '  <Row><Cell>Hello world</Cell><Cell>Second cell</Cell></Row>',
    '  <Row><Cell>Another row</Cell></Row>',
    '</Rows>',
    ''
  ].join('\n'));
  write('notes.txt', [
    'Hello there, traveler.',
    'title = The Great Adventure',
    'Just a loose line here.',
    ''
  ].join('\n'));
  write('config.ini', [
    '[General]',
    'title = My Game',
    'language = English',
    '; comentário ignorado',
    '# outro comentário',
    'version = 1.0',
    ''
  ].join('\n'));
  write('junk.txt', [
    'abcdef0123456789',
    'C:\\Users\\Usuario\\game\\file.txt',
    '12345',
    'Hello there',
    ''
  ].join('\n'));
}

function buildApplyGame() {
  write('data.json', JSON.stringify({ title: 'Hello', menu: { start: 'Start' } }, null, 2), APPLY);
  write('strings.po', 'msgid "Hello"\nmsgstr ""\n\nmsgid "Bye"\nmsgstr ""\n', APPLY);
  write('data.csv', 'Name,Text\nAlice,"Hello, friend"\nBob,Goodbye\n', APPLY);
  write('strings.xml', '<Rows><Row><Cell>Hello world</Cell></Row></Rows>\n', APPLY);
  write('script.rpy', 'label start:\n    e "Hello, Eileen!"\n    "Narration here."\n', APPLY);
  write('scene.tscn', '[node name="Player" type="Node2D"]\ntext = "Hello, hero!"\n', APPLY);
  write('notes.txt', 'Hello there.\ntitle = The Adventure\n', APPLY);
}

function rowsByKey(rows) {
  const map = {};
  rows.forEach(function (r) { map[r.key] = r; });
  return map;
}

async function main() {
  let ok = true;
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  fs.mkdirSync(GAME, { recursive: true });
  fs.mkdirSync(APPLY, { recursive: true });
  buildGame();
  buildApplyGame();

  console.log('[1] detectTextFormat por extensão');
  const byExt = {
    'a.json': 'json', 'a.csv': 'csv', 'a.xml': 'xml', 'a.po': 'po',
    'a.rpy': 'rpy', 'a.tscn': 'tscn', 'a.tres': 'tres', 'a.txt': 'txt',
    'a.ini': 'ini', 'a.int': 'int'
  };
  Object.keys(byExt).forEach(function (name) {
    ok = check('extensão .' + name.split('.')[1] + ' → ' + byExt[name], function () {
      assert.strictEqual(tf.detectTextFormat(path.join(T, name)), byExt[name]);
    }) && ok;
  });
  ok = check('extensão desconhecida → unknown', function () {
    assert.strictEqual(tf.detectTextFormat(path.join(T, 'a.bin')), 'unknown');
  }) && ok;

  console.log('[2] detectTextFormat por conteúdo');
  ok = check('.txt com msgid → po', function () {
    assert.strictEqual(tf.detectTextFormat('x.txt', Buffer.from('msgid "Hello"\nmsgstr ""\n')), 'po');
  }) && ok;
  ok = check('.txt com < → xml', function () {
    assert.strictEqual(tf.detectTextFormat('x.txt', Buffer.from('<Rows><Row>x</Row></Rows>')), 'xml');
  }) && ok;
  ok = check('extensão desconhecida com JSON → json', function () {
    assert.strictEqual(tf.detectTextFormat('x.dat', Buffer.from('{"a": "b"}')), 'json');
  }) && ok;
  ok = check('extensão desconhecida sem pista → unknown', function () {
    assert.strictEqual(tf.detectTextFormat('x.dat', Buffer.from('blablabla sem formato')), 'unknown');
  }) && ok;

  console.log('[3] Extração do jogo falso');
  const outDir = path.join(T, 'saida');
  const res = tf.extractTextFiles({ gameFolder: GAME, outDir: outDir, gameName: 'jogo-texto' });
  ok = check('extração ok, total 27', function () {
    assert.strictEqual(res.ok, true, JSON.stringify(res));
    assert.strictEqual(res.total, 27, 'total=' + res.total);
  }) && ok;
  ok = check('CSV e JSON escritos', function () {
    assert.ok(fs.existsSync(res.csvPath));
    assert.ok(fs.existsSync(res.jsonPath));
    assert.ok(res.csvPath.endsWith('jogo-texto_texto.csv'));
  }) && ok;
  const rows = tf.readTranslationCsv(res.csvPath);
  const byKey = rowsByKey(rows);
  ok = check('JSON aninhado: key com caminho e origem registrada', function () {
    assert.ok(byKey['Actors[0].name'] || byKey['actors[0].name'], JSON.stringify(Object.keys(byKey)));
    const r = byKey['actors[0].name'] || byKey['Actors[0].name'];
    assert.strictEqual(r.source, 'Alice');
    assert.strictEqual(r.origem, 'data/config.json');
    assert.strictEqual(r.Translation, '');
    assert.ok(byKey['menu.start'] && byKey['menu.start'].source === 'Start Game');
    assert.ok(byKey['title'] && byKey['title'].source === 'Hello World');
  }) && ok;
  ok = check('CSV: célula com vírgula entre aspas (e a coluna Name também é texto)', function () {
    const r = byKey['data/strings.csv:2:2'];
    assert.ok(r, 'chave data/strings.csv:2:2 não achada');
    assert.strictEqual(r.source, 'Hello, traveler');
    assert.strictEqual(byKey['data/strings.csv:3:2'].source, 'Goodbye');
    assert.strictEqual(byKey['data/strings.csv:2:1'].source, 'Alice');
  }) && ok;
  ok = check('PO: msgid/msgstr, msgid vazio ignorado', function () {
    assert.ok(byKey['Hello'] && byKey['Hello'].source === 'Hello');
    assert.ok(byKey['Goodbye']);
    assert.ok(byKey['Long text here'], 'msgid com continuação não juntado');
    assert.ok(!byKey[''], 'msgid vazio não devia virar linha');
    assert.ok(Object.keys(byKey).some(function (k) { return k.indexOf('Start') >= 0; }), 'msgctxt Start não achado');
  }) && ok;
  ok = check('RPY: fala com personagem, narrador, comentário e código ignorados', function () {
    const rpy = rows.filter(function (r) { return r.origem === 'script.rpy'; });
    assert.strictEqual(rpy.length, 3, JSON.stringify(rpy.map(function (r) { return r.source; })));
    const withSpeaker = rpy.filter(function (r) { return r.falante === 'e'; });
    assert.strictEqual(withSpeaker.length, 2);
    assert.ok(rpy.some(function (r) { return r.falante === '' && r.source === 'Narration line here.'; }));
    assert.ok(!rpy.some(function (r) { return r.source.indexOf('Choice one') >= 0; }), 'título de escolha não devia virar fala');
    assert.ok(!rpy.some(function (r) { return r.source.indexOf('Eileen")') >= 0 || r.source === 'Eileen'; }), 'define não devia virar fala');
    assert.ok(!rpy.some(function (r) { return r.source === 'not dialogue'; }));
  }) && ok;
  ok = check('TSCN: pares chave = valor com caminho do nó', function () {
    assert.ok(byKey['Player/text'] && byKey['Player/text'].source === 'Hello, hero!');
    assert.ok(byKey['Label/text'] && byKey['Label/text'].source === 'Welcome to town');
    assert.ok(byKey['Canvas/Panel/title'] && byKey['Canvas/Panel/title'].source === 'Settings');
  }) && ok;
  ok = check('XML: nós de texto com caminho dos elementos', function () {
    assert.ok(byKey['Rows[1]/Row[1]/Cell[1]'] && byKey['Rows[1]/Row[1]/Cell[1]'].source === 'Hello world');
    assert.ok(byKey['Rows[1]/Row[1]/Cell[2]'].source === 'Second cell');
    assert.ok(byKey['Rows[1]/Row[2]/Cell[1]'].source === 'Another row');
  }) && ok;
  ok = check('TXT/INI: chave = valor e linha solta, seção e comentário ignorados', function () {
    assert.ok(byKey['notes.txt:1'] && byKey['notes.txt:1'].source === 'Hello there, traveler.');
    assert.ok(byKey['notes.txt:2'] && byKey['notes.txt:2'].source === 'The Great Adventure');
    assert.ok(byKey['config.ini:2'] && byKey['config.ini:2'].source === 'My Game');
    assert.ok(byKey['config.ini:3'] && byKey['config.ini:3'].source === 'English');
    assert.ok(!byKey['config.ini:6'], 'version = 1.0 (só número) não devia virar linha');
  }) && ok;
  ok = check('hash/caminho/código ignorados e contados', function () {
    assert.ok(res.ignored >= 4, 'ignored=' + res.ignored);
    assert.ok(!rows.some(function (r) { return r.source.indexOf('abcdef0123456789') >= 0; }));
    assert.ok(!rows.some(function (r) { return r.source.indexOf('Content/Paks') >= 0; }));
    assert.ok(!rows.some(function (r) { return r.source === 'ABC_DEF_123'; }));
    assert.ok(!rows.some(function (r) { return r.source === '12345'; }));
  }) && ok;
  ok = check('resumo JSON com byFormat', function () {
    const summary = JSON.parse(fs.readFileSync(res.jsonPath, 'utf8'));
    assert.strictEqual(summary.total, 27);
    assert.strictEqual(summary.byFormat.json, 5, JSON.stringify(summary.byFormat));
    assert.strictEqual(summary.byFormat.csv, 3);
    assert.strictEqual(summary.byFormat.po, 4);
    assert.strictEqual(summary.byFormat.rpy, 3);
    assert.strictEqual(summary.byFormat.tscn, 3);
    assert.strictEqual(summary.byFormat.xml, 3);
    assert.strictEqual(summary.byFormat.txt, 4);
    assert.strictEqual(summary.byFormat.ini, 2);
    assert.ok(summary.ignored >= 4);
  }) && ok;

  console.log('[4] Erros da extração');
  ok = check('erro sem pasta (kind no-folder)', function () {
    const r = tf.extractTextFiles({ gameFolder: path.join(T, 'nao-existe'), outDir: outDir });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'no-folder');
  }) && ok;
  ok = check('erro sem arquivos de texto (kind no-text-files)', function () {
    const empty = path.join(T, 'jogo-vazio');
    fs.mkdirSync(empty, { recursive: true });
    fs.writeFileSync(path.join(empty, 'x.bin'), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(empty, 'y.png'), Buffer.from([0x89, 0x50, 0x4E, 0x47]));
    const r = tf.extractTextFiles({ gameFolder: empty, outDir: outDir });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'no-text-files');
  }) && ok;

  console.log('[5] listTextFiles e arquivos explícitos');
  ok = check('listTextFiles lista 9 arquivos com formato', function () {
    const list = tf.listTextFiles(GAME);
    assert.strictEqual(list.length, 9, JSON.stringify(list.map(function (l) { return l.file; })));
    assert.ok(list.some(function (l) { return l.file === 'script.rpy' && l.format === 'rpy'; }));
  }) && ok;
  ok = check('listTextFiles sem pasta lança no-folder', function () {
    assert.throws(function () { tf.listTextFiles(path.join(T, 'nao-existe')); }, function (e) { return e.kind === 'no-folder'; });
  }) && ok;
  ok = check('extração com files explícitos só pega os listados', function () {
    const r = tf.extractTextFiles({
      gameFolder: GAME, outDir: outDir, gameName: 'so-json',
      files: ['data/config.json']
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.total, 5, 'total=' + r.total);
    assert.deepStrictEqual(Object.keys(r.byFormat), ['json']);
  }) && ok;

  console.log('[6] CSV de tradução: round-trip com vírgula, aspas e multilinha');
  ok = check('write + read preserva os campos', function () {
    const csvPath = path.join(T, 'roundtrip.csv');
    const input = [
      { key: 'k1', source: 'Hello, "friend"', Translation: 'Olá, "amigo"', falante: '', cena: '', origem: 'a.json', idioma: 'en' },
      { key: 'k2', source: 'linha1\nlinha2', Translation: 'linha1\nlinha2', falante: 'Ana', cena: 'c1', origem: 'b.po', idioma: 'fr' }
    ];
    tf.writeTranslationCsv(csvPath, input);
    const back = tf.readTranslationCsv(csvPath);
    assert.strictEqual(back.length, 2);
    assert.strictEqual(back[0].source, 'Hello, "friend"');
    assert.strictEqual(back[0].Translation, 'Olá, "amigo"');
    assert.strictEqual(back[1].source, 'linha1\nlinha2');
    assert.strictEqual(back[1].falante, 'Ana');
  }) && ok;

  console.log('[7] Devolução (apply) com backup');
  function makeApplyCsv(rows, name) {
    const csvPath = path.join(T, name || 'traducao.csv');
    tf.writeTranslationCsv(csvPath, rows);
    return csvPath;
  }
  const backupDir = path.join(T, 'backup');

  ok = check('apply JSON: volta o valor, .bak criado, original preservado no backup', function () {
    const before = fs.readFileSync(path.join(APPLY, 'data.json'), 'utf8');
    const csvPath = makeApplyCsv([
      { key: 'title', source: 'Hello', Translation: 'Olá', falante: '', cena: '', origem: 'data.json', idioma: 'en' },
      { key: 'menu.start', source: 'Start', Translation: 'Começar', falante: '', cena: '', origem: 'data.json', idioma: 'en' }
    ], 'traducao-json.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 2);
    const after = JSON.parse(fs.readFileSync(path.join(APPLY, 'data.json'), 'utf8'));
    assert.strictEqual(after.title, 'Olá');
    assert.strictEqual(after.menu.start, 'Começar');
    assert.strictEqual(r.backups.length, 1);
    assert.ok(fs.existsSync(r.backups[0]));
    assert.strictEqual(fs.readFileSync(r.backups[0], 'utf8'), before);
    assert.ok(r.filesChanged.some(function (f) { return f.endsWith('data.json'); }));
  }) && ok;
  ok = check('apply PO: preenche o msgstr', function () {
    const csvPath = makeApplyCsv([
      { key: 'Hello', source: 'Hello', Translation: 'Olá', falante: '', cena: '', origem: 'strings.po', idioma: 'en' },
      { key: 'Bye', source: 'Bye', Translation: 'Tchau', falante: '', cena: '', origem: 'strings.po', idioma: 'en' }
    ], 'traducao-po.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 2);
    const text = fs.readFileSync(path.join(APPLY, 'strings.po'), 'utf8');
    assert.ok(text.indexOf('msgstr "Olá"') >= 0, text);
    assert.ok(text.indexOf('msgstr "Tchau"') >= 0, text);
    assert.ok(text.indexOf('msgid "Hello"') >= 0);
  }) && ok;
  ok = check('apply CSV: reescreve a célula (com vírgula)', function () {
    const csvPath = makeApplyCsv([
      { key: 'data.csv:2:2', source: 'Hello, friend', Translation: 'Olá, amigo', falante: '', cena: '', origem: 'data.csv', idioma: 'en' }
    ], 'traducao-csv.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1);
    const table = tf.parseCsvText(fs.readFileSync(path.join(APPLY, 'data.csv'), 'utf8'));
    assert.strictEqual(table[1][1], 'Olá, amigo');
    assert.strictEqual(table[1][0], 'Alice');
    assert.strictEqual(table[2][1], 'Goodbye');
  }) && ok;
  ok = check('apply XML: reescreve o nó', function () {
    const csvPath = makeApplyCsv([
      { key: 'Rows[1]/Row[1]/Cell[1]', source: 'Hello world', Translation: 'Olá mundo', falante: '', cena: '', origem: 'strings.xml', idioma: 'en' }
    ], 'traducao-xml.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1);
    const text = fs.readFileSync(path.join(APPLY, 'strings.xml'), 'utf8');
    assert.ok(text.indexOf('<Cell>Olá mundo</Cell>') >= 0, text);
  }) && ok;
  ok = check('apply RPY: reescreve a fala, falante preservado', function () {
    const csvPath = makeApplyCsv([
      { key: 'script.rpy:2', source: 'Hello, Eileen!', Translation: 'Olá, Eileen!', falante: 'e', cena: '', origem: 'script.rpy', idioma: 'en' },
      { key: 'script.rpy:3', source: 'Narration here.', Translation: 'Narração aqui.', falante: '', cena: '', origem: 'script.rpy', idioma: 'en' }
    ], 'traducao-rpy.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 2);
    const text = fs.readFileSync(path.join(APPLY, 'script.rpy'), 'utf8');
    assert.ok(text.indexOf('e "Olá, Eileen!"') >= 0, text);
    assert.ok(text.indexOf('"Narração aqui."') >= 0, text);
    assert.ok(text.indexOf('label start:') >= 0);
  }) && ok;
  ok = check('apply TSCN: reescreve o valor da chave', function () {
    const csvPath = makeApplyCsv([
      { key: 'Player/text', source: 'Hello, hero!', Translation: 'Olá, herói!', falante: '', cena: 'Player', origem: 'scene.tscn', idioma: 'en' }
    ], 'traducao-tscn.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1);
    const text = fs.readFileSync(path.join(APPLY, 'scene.tscn'), 'utf8');
    assert.ok(text.indexOf('text = "Olá, herói!"') >= 0, text);
    assert.ok(text.indexOf('[node name="Player" type="Node2D"]') >= 0);
  }) && ok;
  ok = check('apply TXT: linha solta e chave = valor', function () {
    const csvPath = makeApplyCsv([
      { key: 'notes.txt:1', source: 'Hello there.', Translation: 'Olá.', falante: '', cena: '', origem: 'notes.txt', idioma: 'en' },
      { key: 'notes.txt:2', source: 'The Adventure', Translation: 'A Aventura', falante: '', cena: '', origem: 'notes.txt', idioma: 'en' }
    ], 'traducao-txt.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 2);
    const lines = fs.readFileSync(path.join(APPLY, 'notes.txt'), 'utf8').split('\n');
    assert.strictEqual(lines[0], 'Olá.');
    assert.strictEqual(lines[1], 'title = A Aventura');
  }) && ok;
  ok = check('apply com key inexistente: vai para skipped e o lote continua', function () {
    const csvPath = makeApplyCsv([
      { key: 'nope.missing', source: 'x', Translation: 'y', falante: '', cena: '', origem: 'data.json', idioma: 'en' },
      { key: 'title', source: 'Olá', Translation: 'Oi', falante: '', cena: '', origem: 'data.json', idioma: 'en' }
    ], 'traducao-missing.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1, JSON.stringify(r));
    assert.strictEqual(r.skipped.length, 1);
    assert.strictEqual(r.skipped[0].key, 'nope.missing');
    assert.ok(r.skipped[0].reason);
    const after = JSON.parse(fs.readFileSync(path.join(APPLY, 'data.json'), 'utf8'));
    assert.strictEqual(after.title, 'Oi');
  }) && ok;
  ok = check('apply sem CSV: erro no-csv', function () {
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: path.join(T, 'nao-existe.csv'), backupDir: backupDir });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'no-csv');
  }) && ok;
  ok = check('backup existente não é sobrescrito', function () {
    const bakPath = path.join(backupDir, 'data.json.bak');
    assert.ok(fs.existsSync(bakPath), 'o .bak do teste JSON devia existir');
    fs.writeFileSync(bakPath, 'SENTINELA — backup antigo', 'utf8');
    const csvPath = makeApplyCsv([
      { key: 'title', source: 'Oi', Translation: 'Olá de novo', falante: '', cena: '', origem: 'data.json', idioma: 'en' }
    ], 'traducao-bak.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1);
    assert.strictEqual(fs.readFileSync(bakPath, 'utf8'), 'SENTINELA — backup antigo');
    const after = JSON.parse(fs.readFileSync(path.join(APPLY, 'data.json'), 'utf8'));
    assert.strictEqual(after.title, 'Olá de novo');
  }) && ok;
  ok = check('linhas sem tradução: 0 aplicadas NÃO é sucesso (aviso claro)', function () {
    const csvPath = makeApplyCsv([
      { key: 'title', source: 'Olá de novo', Translation: '', falante: '', cena: '', origem: 'data.json', idioma: 'en' }
    ], 'traducao-vazia.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.strictEqual(r.kind, 'nothing-applied');
    assert.strictEqual(r.warning, true);
    assert.ok(r.message.indexOf('0 linhas aplicadas') >= 0, r.message);
    assert.strictEqual(r.applied, 0);
    assert.ok(r.skipped.length >= 1);
    const after = JSON.parse(fs.readFileSync(path.join(APPLY, 'data.json'), 'utf8'));
    assert.strictEqual(after.title, 'Olá de novo');
  }) && ok;

  console.log('[8] Confiança v3.0.0 (P0: contenção, source, readHead, tetos, backup)');
  ok = check('versão 4.1.0 e tetos exportados', function () {
    assert.strictEqual(tf.VERSION, '4.1.0');
    assert.strictEqual(tf.DEFAULT_MAX_FILES, 500);
    assert.strictEqual(tf.DEFAULT_MAX_BYTES_PER_FILE, 10 * 1024 * 1024);
  }) && ok;

  ok = check('origem com ../ escapando da pasta do jogo é recusada', function () {
    const fora = path.join(T, 'fora-do-jogo.txt');
    fs.writeFileSync(fora, 'Hello outside.\n', 'utf8');
    const csvPath = makeApplyCsv([
      { key: '../fora-do-jogo.txt:1', source: 'Hello outside.', Translation: 'Olá fora.', falante: '', cena: '', origem: '../fora-do-jogo.txt', idioma: 'en' }
    ], 'traducao-fuga.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.applied, 0, JSON.stringify(r));
    assert.strictEqual(r.ok, false);
    assert.ok(r.skipped.some(function (sk) { return sk.reason.indexOf('fora da pasta do jogo') >= 0; }),
      JSON.stringify(r.skipped));
    assert.strictEqual(fs.readFileSync(fora, 'utf8'), 'Hello outside.\n', 'arquivo fora do jogo intacto');
  }) && ok;

  ok = check('source divergente pula a linha (nunca aplica na linha errada)', function () {
    // notes.txt linha 1 hoje é "Olá." (aplicado no teste [7]); o CSV
    // abaixo finge que o source ainda é o texto antigo de outra linha.
    const csvPath = makeApplyCsv([
      { key: 'notes.txt:1', source: 'Texto que não está mais aqui.', Translation: 'ERRADO', falante: '', cena: '', origem: 'notes.txt', idioma: 'en' },
      { key: 'notes.txt:2', source: 'The Adventure', Translation: 'A Aventura 2', falante: '', cena: '', origem: 'notes.txt', idioma: 'en' }
    ], 'traducao-divergente.csv');
    // Linha 2 atual é "title = A Aventura": source divergente também.
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.applied, 0, JSON.stringify(r));
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.kind, 'nothing-applied');
    assert.ok(r.skipped.filter(function (sk) {
      return sk.reason.indexOf('source divergente') >= 0;
    }).length === 2, JSON.stringify(r.skipped));
    const lines = fs.readFileSync(path.join(APPLY, 'notes.txt'), 'utf8').split('\n');
    assert.strictEqual(lines[0], 'Olá.', 'linha 1 não foi tocada');
    assert.strictEqual(lines[1], 'title = A Aventura', 'linha 2 não foi tocada');
  }) && ok;

  ok = check('source conferindo aplica normalmente (controle positivo)', function () {
    const csvPath = makeApplyCsv([
      { key: 'notes.txt:1', source: 'Olá.', Translation: 'Olá, viajante.', falante: '', cena: '', origem: 'notes.txt', idioma: 'en' }
    ], 'traducao-confere.csv');
    const r = tf.applyTextFiles({ gameFolder: APPLY, csvPath: csvPath, backupDir: backupDir });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.applied, 1);
    assert.ok(r.nextStep && r.nextStep.indexOf('abra o jogo') >= 0);
    assert.strictEqual(fs.readFileSync(path.join(APPLY, 'notes.txt'), 'utf8').split('\n')[0], 'Olá, viajante.');
  }) && ok;

  ok = check('readHead lê só os primeiros 4 KB (arquivo grande)', function () {
    const big = path.join(T, 'grande.txt');
    fs.writeFileSync(big, 'msgid "Hello"\n' + 'x'.repeat(200000), 'utf8');
    const head = tf.readHead(big);
    assert.ok(head.length <= 4096, 'head=' + head.length);
    assert.strictEqual(tf.detectTextFormat(big), 'po');
    // Binário gigante com extensão desconhecida: fareja só o começo.
    const bin = path.join(T, 'grande.bin');
    const buf = Buffer.alloc(300000, 0);
    buf.write('{"a":"b"}', 0, 'utf8');
    fs.writeFileSync(bin, buf);
    assert.strictEqual(tf.detectTextFormat(bin), 'json');
  }) && ok;

  ok = check('tetos reportados: arquivo grande demais entra em skipped com motivo', function () {
    const gameBig = path.join(T, 'jogo-grande');
    fs.mkdirSync(gameBig, { recursive: true });
    fs.writeFileSync(path.join(gameBig, 'pequeno.txt'), 'Hello there, traveler.\n', 'utf8');
    fs.writeFileSync(path.join(gameBig, 'enorme.txt'), 'Hello '.repeat(100) + '\n', 'utf8');
    const list = tf.listTextFiles(gameBig);
    assert.strictEqual(list.limits.maxFiles, 500);
    assert.strictEqual(list.limits.maxBytesPerFile, 10 * 1024 * 1024);
    const r = tf.extractTextFiles({
      gameFolder: gameBig, outDir: path.join(T, 'saida-grande'),
      gameName: 'jogo-grande', maxBytesPerFile: 100
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.limits.maxBytesPerFile, 100);
    assert.ok(r.skipped.some(function (sk) {
      return sk.file === 'enorme.txt' && sk.reason.indexOf('teto') >= 0;
    }), JSON.stringify(r.skipped));
  }) && ok;

  ok = check('reextrair texto aberto guarda cópia datada do CSV traduzido', function () {
    const outRe = path.join(T, 'saida-reextrair');
    const r1 = tf.extractTextFiles({ gameFolder: GAME, outDir: outRe, gameName: 'jogo-texto' });
    assert.strictEqual(r1.ok, true, JSON.stringify(r1));
    assert.strictEqual(r1.csvBackup, null, 'primeira extração não tem o que guardar');
    const rowsRe = tf.readTranslationCsv(r1.csvPath);
    rowsRe[0].Translation = 'Tradução preciosa';
    tf.writeTranslationCsv(r1.csvPath, rowsRe);
    const r2 = tf.extractTextFiles({ gameFolder: GAME, outDir: outRe, gameName: 'jogo-texto' });
    assert.strictEqual(r2.ok, true, JSON.stringify(r2));
    assert.ok(r2.csvBackup && fs.existsSync(r2.csvBackup), String(r2.csvBackup));
    assert.ok(fs.readFileSync(r2.csvBackup, 'utf8').indexOf('Tradução preciosa') >= 0);
    assert.ok(r2.warning && r2.warning.indexOf('cópia de segurança') >= 0);
    assert.ok(r2.nextStep && r2.nextStep.indexOf('Devolver tradução') >= 0);
  }) && ok;

  console.log(ok ? 'TODOS OS TESTES PASSARAM' : 'HOUVE FALHAS');
  process.exit(ok ? 0 : 1);
}

main().catch(function (e) {
  console.log('  FAIL erro inesperado — ' + (e && e.stack || e));
  process.exit(1);
});
