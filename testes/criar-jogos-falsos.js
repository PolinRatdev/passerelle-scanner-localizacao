'use strict';
/* Cria as pastas de jogos SIMULADAS para validar o scanner (v1).
   Nenhum arquivo é de um jogo real: tudo é fabricado aqui, com os
   formatos e magias típicos de cada engine. Uso: node criar-jogos-falsos.js */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OUT = path.join(__dirname);

function w(rel, content) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
function randBytes(n) { return crypto.randomBytes(n); }
// "MZ" de executável Windows falso.
function fakeExe() { const b = Buffer.alloc(512); b.write('MZ', 0); b.write('This program cannot be run in DOS mode.', 64); return b; }

function unity() {
  const R = 'jogo-falso-unity';
  w(R + '/FakeGame.exe', fakeExe());
  w(R + '/UnityPlayer.dll', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(1024)]));
  w(R + '/FakeGame_Data/Managed/Assembly-CSharp.dll', Buffer.concat([Buffer.from('MZ'), Buffer.from('FakeAssemblyCSharp')]));
  // globalgamemanagers com a versão do Unity embutida.
  const ggm = Buffer.alloc(512);
  ggm.write('UnityFS', 0);
  ggm.write('2022.3.10f1', 128);
  w(R + '/FakeGame_Data/globalgamemanagers', ggm);
  // AssetBundle com magia UnityFS + strings legíveis.
  w(R + '/FakeGame_Data/resources.assets', Buffer.concat([
    Buffer.from('UnityFS\x00\x00\x00\x00\x00'),
    Buffer.from('Welcome to the fake adventure. The old wizard greets you. '),
    Buffer.from('Find the golden key in the dark forest.'),
    Buffer.alloc(2048)
  ]));
  w(R + '/FakeGame_Data/sharedassets0.assets', Buffer.concat([
    Buffer.from('UnityFS'), Buffer.from('Main menu music starts here.'), Buffer.alloc(1024)
  ]));
  w(R + '/FakeGame_Data/StreamingAssets/dialogues.json', JSON.stringify({
    dialogues: [
      { id: 'intro_01', text: 'Hello, traveler. The village needs your help.' },
      { id: 'intro_02', text: 'Beware the forest at night, the wolves are hungry.' },
      { id: 'shop_01', text: 'Buy a potion? It costs only ten gold coins.' }
    ]
  }, null, 2));
  w(R + '/FakeGame_Data/StreamingAssets/lang/en.json', JSON.stringify({ ui: { play: 'Play', quit: 'Quit', options: 'Options' } }, null, 2));
  w(R + '/FakeGame_Data/StreamingAssets/lang/fr.json', JSON.stringify({ ui: { play: 'Jouer', quit: 'Quitter', options: 'Options' } }, null, 2));
  // Textura PNG (só a assinatura + lixo) e fonte falsa.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), randBytes(512)]);
  w(R + '/FakeGame_Data/StreamingAssets/textures/ui_title.png', png);
  w(R + '/FakeGame_Data/StreamingAssets/fonts/GameFont.ttf', Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), randBytes(256)]));
}

function ue5() {
  const R = 'jogo-falso-ue5';
  w(R + '/Game/Binaries/Win64/FakeUE5.exe', fakeExe());
  // .pak com magia UE no rodapé + strings legíveis.
  const pakBody = Buffer.concat([
    Buffer.from('The little harbour of the false game. The ferryman speaks in riddles. '),
    Buffer.from('Choose your lantern wisely, for the harbour remembers. '),
    randBytes(4096)
  ]);
  const footer = Buffer.alloc(64);
  footer.writeUInt32LE(0x5A6F12E1, 8); // magia do .pak (E1 12 6F 5A em little-endian)
  footer.writeUInt32LE(11, 12); // versão do pak
  w(R + '/Game/Content/Paks/pakchunk0-Windows.pak', Buffer.concat([pakBody, footer]));
  // .pak "criptografado": bytes aleatórios, sem magia no rodapé.
  w(R + '/Game/Content/Paks/pakchunk1-Windows.pak', randBytes(8192));
  // IoStore.
  w(R + '/Game/Content/Paks/pakchunk0-Windows.utoc', Buffer.concat([Buffer.from('IoStore container'), randBytes(512)]));
  w(R + '/Game/Content/Paks/pakchunk0-Windows.ucas', randBytes(2048));
  // .locres fabricado: primeiro byte 0x0E + strings.
  const locres = Buffer.concat([Buffer.from([0x0E, 0x00, 0x00, 0x00]), Buffer.from('Hello\0Goodbye\0The harbour town\0')]);
  w(R + '/Game/Content/Localization/en/Game.locres', locres);
  w(R + '/Game/Content/Localization/fr/Game.locres', Buffer.concat([Buffer.from([0x0E, 0x00, 0x00, 0x00]), Buffer.from('Bonjour\0Au revoir\0')]));
  w(R + '/Game/Content/Localization/de/Game.locres', Buffer.concat([Buffer.from([0x0E, 0x00, 0x00, 0x00]), Buffer.from('Hallo\0Auf Wiedersehen\0')]));
  w(R + '/Game/Content/UI/Title.uasset', Buffer.concat([Buffer.from('Title screen asset'), randBytes(256)]));
  w(R + '/Game/Content/Fonts/MainFont.ufont', randBytes(512));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), randBytes(256)]);
  w(R + '/Game/Content/Textures/Banner.png', png);
}

function godot() {
  const R = 'jogo-falso-godot';
  const head = Buffer.alloc(64);
  head.write('GDPC', 0);
  head.writeUInt32LE(3, 4); // versão do formato do pacote
  head.write('Fake Godot game files. Start a new game or continue.', 16);
  w(R + '/game.exe', fakeExe());
  w(R + '/game.pck', Buffer.concat([head, randBytes(1024)]));
  w(R + '/game.pck', Buffer.concat([head, randBytes(1024)]));
}

function renpy() {
  const R = 'jogo-falso-renpy';
  w(R + '/game/script.rpy', [
    'label start:',
    '    e "Hello, welcome to this fake visual novel."',
    '    e "The rain falls softly on the window tonight."',
    '    menu:',
    '        "Stay inside.":',
    '            jump inside',
    '        "Go out.":',
    '            jump outside',
    ''
  ].join('\n'));
  w(R + '/game/archive.rpa', Buffer.concat([Buffer.from('RPA-3.0 '), Buffer.from('renpy archive fake'), randBytes(512)]));
  w(R + '/game/tl/en/script.rpy', 'translate english start:\n    e "Hello, welcome."\n');
  w(R + '/game/options.rpy', 'define config.name = "Fake RenPy Game"\n');
}

function rpgmaker() {
  const R = 'jogo-falso-rpgmaker';
  w(R + '/data/Actors.json', JSON.stringify([{ id: 1, name: 'Eric', nickname: 'The Brave' }], null, 2));
  w(R + '/data/System.json', JSON.stringify({ gameTitle: 'Fake RPG Maker Game', locale: 'en_US' }, null, 2));
  w(R + '/data/Map001.json', JSON.stringify({ displayName: 'Village of Beginnings', events: [] }, null, 2));
  w(R + '/Game.exe', fakeExe());
}

unity(); ue5(); godot(); renpy(); rpgmaker();
console.log('Pastas de jogos falsos criadas em ' + OUT);
