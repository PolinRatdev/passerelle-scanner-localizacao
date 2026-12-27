'use strict';
/* Validação de pacote + instalador de um clique — Scanner de
   Localização (núcleo puro, sem Electron; lições 19 e 31 do Caderno
   de Engenharia).

   Por que existe: instalação manual já quebrou jogo neste projeto
   (pasta substituída em vez de mesclada, Pocket Mirror 19/12/2026) e
   "Pronto!" sem prova já escondeu correção que não armou (lição 31).
   Então:
     - validatePackage confere 100% antes de empacotar (método da
       Odile, etapa 6): pasta existe e tem arquivos, CSV parseia com
       as colunas esperadas, contagens e placeholders conferem.
       Nunca diz ok com problema.
     - generateInstaller gera a "pasta pronta": arquivos/ (cópia
       espelhada do patch), manifesto.txt, INSTALAR.bat,
       DESINSTALAR.bat e LEIA-ME.txt com crédito de tradutor/revisor.
   O INSTALAR.bat mescla sem apagar (xcopy /E /Y), faz backup datado
   SÓ do que será sobrescrito, grava log em arquivo e só imprime
   sucesso depois de reler existência+tamanho de cada arquivo
   copiado — "Pronto" é afirmação que precisa de prova.
   O DESINSTALAR.bat restaura o backup mais recente e remove só os
   arquivos do manifesto que não existiam antes (com confirmação).
   A geração de texto dos .bat é separada e testável fora do Windows
   (buildInstallBat/buildUninstallBat/buildReadme); a execução no
   Windows real continua sendo prova em Windows real — declarado, não
   fingido. */

const fs = require('fs');
const path = require('path');
const textfiles = require('./textfiles');
const glossary = require('./glossary');

const parseCsvText = textfiles.parseCsvText;

/* Nome seguro para pasta/arquivo: sem acento, sem espaço, sem
   caractere que o Windows recuse. "A Ponte: O Farol" vira
   "A-Ponte-O-Farol". Vazio vira "jogo" (nunca pasta sem nome). */
function safeName(s) {
  const clean = String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.{2,}/g, '.');
  return clean || 'jogo';
}

/* Lista recursiva de arquivos com caminho relativo em '/' (igual no
   Windows e no Linux) e tamanho. Ordem alfabética: manifesto estável. */
function listFilesRecursive(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].isDirectory()) stack.push(path.join(dir, entries[i].name));
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(dir, entry.name);
      let size = 0;
      try { size = fs.statSync(full).size; } catch (e) { /* tamanho desconhecido vira 0 */ }
      out.push({ rel: path.relative(root, full).split(path.sep).join('/'), full: full, size: size });
    }
  }
  out.sort(function (a, b) { return a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0); });
  return out;
}

/* ---------- Validação do pacote (100%, sem amostra) ---------- */

/* Entrada: { patchFolder, csvPath? }
   Devolve { ok, problems: [], warnings: [], fileCount, totalBytes,
             csv?: { linhas, traduzidas, vazias } }.
   ok só é true sem nenhum problema — aviso não bloqueia, problema
   bloqueia. Placeholder divergente é problema (quebra o jogo);
   linha vazia é aviso (tradução parcial pode ser escolha). */
function validatePackage(opts) {
  opts = opts || {};
  const problems = [];
  const warnings = [];
  let fileCount = 0;
  let totalBytes = 0;
  let csvInfo = null;

  const patchFolder = opts.patchFolder;
  if (!patchFolder) {
    problems.push('Nenhuma pasta de patch foi escolhida.');
  } else {
    let st = null;
    try { st = fs.statSync(patchFolder); } catch (e) { /* tratado abaixo */ }
    if (!st) {
      problems.push('A pasta do patch não existe: "' + patchFolder + '".');
    } else if (!st.isDirectory()) {
      problems.push('"' + patchFolder + '" não é uma pasta.');
    } else {
      const files = listFilesRecursive(patchFolder);
      fileCount = files.length;
      totalBytes = files.reduce(function (sum, f) { return sum + f.size; }, 0);
      if (fileCount === 0) {
        problems.push('A pasta do patch está vazia — não há arquivo nenhum para instalar.');
      }
      const empty = files.filter(function (f) { return f.size === 0; });
      if (empty.length) {
        warnings.push(empty.length + ' arquivo(s) com 0 bytes no patch (ex.: ' + empty[0].rel + ') — confira se é intencional.');
      }
    }
  }

  if (opts.csvPath) {
    let text = null;
    try {
      text = fs.readFileSync(opts.csvPath, 'utf8');
    } catch (e) {
      problems.push('Não achei o CSV da tradução: "' + opts.csvPath + '".');
    }
    if (text !== null) {
      const table = parseCsvText(text);
      if (!table.length) {
        problems.push('O CSV da tradução está vazio — nem o cabeçalho tem.');
      } else {
        const header = table[0].map(function (h) { return String(h == null ? '' : h).trim(); });
        const keyIdx = header.indexOf('key');
        const sourceIdx = header.indexOf('source');
        const transIdx = header.indexOf('Translation');
        if (keyIdx < 0 || sourceIdx < 0 || transIdx < 0) {
          const faltando = [];
          if (keyIdx < 0) faltando.push('"key"');
          if (sourceIdx < 0) faltando.push('"source"');
          if (transIdx < 0) faltando.push('"Translation"');
          problems.push('O CSV não tem a(s) coluna(s) ' + faltando.join(', ') +
            ' no cabeçalho (esperado: key,source,Translation,...).');
        } else {
          csvInfo = { linhas: 0, traduzidas: 0, vazias: 0 };
          let placeholderProblems = 0;
          let firstPlaceholderKey = null;
          const seenKeys = new Set();
          let duplicateKeys = 0;
          for (let i = 1; i < table.length; i++) {
            const cells = table[i];
            if (!cells.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
            const key = cells[keyIdx] == null ? '' : String(cells[keyIdx]);
            const source = cells[sourceIdx] == null ? '' : String(cells[sourceIdx]);
            const translation = cells[transIdx] == null ? '' : String(cells[transIdx]);
            csvInfo.linhas++;
            if (seenKeys.has(key)) duplicateKeys++;
            else seenKeys.add(key);
            if (translation.trim() === '') {
              csvInfo.vazias++;
            } else {
              csvInfo.traduzidas++;
              if (glossary.placeholdersDiffer(source, translation).differ) {
                placeholderProblems++;
                if (!firstPlaceholderKey) firstPlaceholderKey = key;
              }
            }
          }
          if (csvInfo.linhas === 0) {
            problems.push('O CSV da tradução não tem nenhuma linha de texto.');
          }
          if (placeholderProblems > 0) {
            problems.push(placeholderProblems + ' linha(s) com placeholder divergente entre original e tradução' +
              (firstPlaceholderKey ? ' (ex.: chave "' + firstPlaceholderKey + '")' : '') +
              ' — placeholder que some ou muda quebra o jogo. Corrija antes de empacotar.');
          }
          if (duplicateKeys > 0) {
            warnings.push(duplicateKeys + ' chave(s) duplicada(s) no CSV — o jogo pode ler só a primeira ocorrência.');
          }
          if (csvInfo.vazias > 0) {
            warnings.push(csvInfo.vazias + ' de ' + csvInfo.linhas + ' linha(s) ainda sem tradução (Translation vazia).');
          }
        }
      }
    }
  }

  const result = {
    ok: problems.length === 0,
    problems: problems,
    warnings: warnings,
    fileCount: fileCount,
    totalBytes: totalBytes
  };
  if (csvInfo) result.csv = csvInfo;
  return result;
}

/* ---------- Texto dos .bat e do LEIA-ME (puro, testável) ---------- */

/* Escape para texto dentro de um .bat: % vira %% (senão o cmd tenta
   expandir variável) e aspas são removidas (caminho do Windows não
   pode conter aspas mesmo). */
function batText(s) {
  return String(s == null ? '' : s).replace(/"/g, '').replace(/%/g, '%%');
}

function relToBat(rel) {
  return rel.split('/').join('\\');
}

/* INSTALAR.bat — o coração da lição 31:
   - caminho do jogo editável na primeira linha útil (pré-preenchido);
   - backup datado SÓ dos arquivos que serão sobrescritos, guardado
     ao lado do instalador em backup-traducao-<data-hora>\, com um
     arquivo .existiam-antes.txt listando o que já existia (é o que o
     desinstalador usa para saber o que remover);
   - cópia por mescla (xcopy /E /Y): nunca apaga arquivo do jogo;
   - log em instalar-traducao.log ao lado do .bat;
   - verificação relendo existência+tamanho de cada arquivo copiado;
   - sucesso só é impresso se a verificação passar; senão imprime
     exatamente o que falhou.
   manifest: [{rel, size}] — tamanhos esperados vêm do patch real. */
function buildInstallBat(opts) {
  opts = opts || {};
  const gameName = batText(opts.gameName || 'jogo');
  const gameFolder = opts.gameFolder || '';
  const manifest = Array.isArray(opts.manifest) ? opts.manifest : [];
  const lines = [];
  lines.push('@echo off');
  lines.push('setlocal EnableDelayedExpansion');
  lines.push('rem ============================================================');
  lines.push('rem  Instalar traducao PT-BR - ' + gameName);
  lines.push('rem  Se o caminho do jogo estiver errado, edite a linha abaixo');
  lines.push('rem  (a do "set JOGO=") com a pasta onde o jogo esta instalado.');
  lines.push('rem ============================================================');
  lines.push('set "JOGO=' + String(gameFolder).replace(/"/g, '').replace(/%/g, '%%') + '"');
  lines.push('');
  lines.push('set "AQUI=%~dp0"');
  lines.push('set "ORIGEM=%AQUI%arquivos"');
  lines.push('set "LOG=%AQUI%instalar-traducao.log"');
  lines.push('for /f %%I in (\'powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss" 2^>nul\') do set "CARIMBO=%%I"');
  lines.push('if not defined CARIMBO set "CARIMBO=%RANDOM%-%RANDOM%"');
  lines.push('set "BACKUP=%AQUI%backup-traducao-%CARIMBO%"');
  lines.push('');
  lines.push('echo [%DATE% %TIME%] Instalacao da traducao PT-BR de ' + gameName + ' > "%LOG%"');
  lines.push('echo Pasta do jogo: %JOGO% >> "%LOG%"');
  lines.push('');
  lines.push('if not exist "%JOGO%" (');
  lines.push('  echo ERRO: nao achei a pasta do jogo: "%JOGO%"');
  lines.push('  echo Edite a linha "set JOGO=" no comeco deste arquivo com o caminho certo e rode de novo.');
  lines.push('  echo ERRO: pasta do jogo nao encontrada: %JOGO% >> "%LOG%"');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('if not exist "%ORIGEM%" (');
  lines.push('  echo ERRO: nao achei a pasta "arquivos" ao lado deste instalador.');
  lines.push('  echo Extraia o pacote inteiro antes de instalar ^(nao rode de dentro do ZIP^).');
  lines.push('  echo ERRO: pasta arquivos nao encontrada >> "%LOG%"');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('');
  lines.push('rem --- Backup datado: so dos arquivos que serao sobrescritos ---');
  lines.push('mkdir "%BACKUP%" 2>nul');
  lines.push('echo Backup em: %BACKUP% >> "%LOG%"');
  for (const item of manifest) {
    const relBat = relToBat(item.rel);
    lines.push('if exist "%JOGO%\\' + relBat + '" (');
    lines.push('  echo ' + relBat + '>> "%BACKUP%\\.existiam-antes.txt"');
    lines.push('  for %%D in ("%BACKUP%\\' + relBat + '") do if not exist "%%~dpD" mkdir "%%~dpD"');
    lines.push('  copy /Y "%JOGO%\\' + relBat + '" "%BACKUP%\\' + relBat + '" >nul');
    lines.push('  if errorlevel 1 echo AVISO: backup falhou: ' + relBat + ' >> "%LOG%"');
    lines.push('  echo Backup: ' + relBat + ' >> "%LOG%"');
    lines.push(')');
  }
  lines.push('');
  lines.push('rem --- Copia por mescla: xcopy /E /Y nunca apaga arquivo do jogo ---');
  lines.push('xcopy "%ORIGEM%\\*" "%JOGO%\\" /E /Y /I >> "%LOG%" 2>&1');
  lines.push('if errorlevel 1 (');
  lines.push('  echo ERRO: a copia dos arquivos falhou. Veja o log: "%LOG%"');
  lines.push('  echo ERRO: xcopy falhou >> "%LOG%"');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('');
  lines.push('rem --- Verificacao: reler existencia e tamanho de cada arquivo ---');
  lines.push('set "FALHAS=0"');
  for (const item of manifest) {
    const relBat = relToBat(item.rel);
    lines.push('if not exist "%JOGO%\\' + relBat + '" (');
    lines.push('  echo FALHOU: nao foi copiado: ' + relBat);
    lines.push('  echo FALHOU: nao foi copiado: ' + relBat + ' >> "%LOG%"');
    lines.push('  set /a FALHAS+=1');
    lines.push(') else (');
    lines.push('  for %%F in ("%JOGO%\\' + relBat + '") do if not "%%~zF"=="' + item.size + '" (');
    lines.push('    echo FALHOU: tamanho diferente do esperado ^(' + item.size + ' bytes^): ' + relBat);
    lines.push('    echo FALHOU: tamanho diferente ^(esperado ' + item.size + '^): ' + relBat + ' >> "%LOG%"');
    lines.push('    set /a FALHAS+=1');
    lines.push('  )');
    lines.push(')');
  }
  lines.push('');
  lines.push('if not "%FALHAS%"=="0" (');
  lines.push('  echo.');
  lines.push('  echo A instalacao NAO foi concluida: %FALHAS% arquivo^(s^) falharam na verificacao ^(lista acima^).');
  lines.push('  echo O backup dos arquivos originais esta em: "%BACKUP%"');
  lines.push('  echo Detalhes no log: "%LOG%"');
  lines.push('  echo RESULTADO: FALHOU com %FALHAS% arquivo^(s^) >> "%LOG%"');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('');
  lines.push('echo.');
  lines.push('echo Pronto! Traducao PT-BR instalada e verificada ^(' + manifest.length + ' arquivo^(s^) conferidos^).');
  lines.push('echo Backup dos arquivos originais: "%BACKUP%"');
  lines.push('echo Para desfazer, rode o DESINSTALAR.bat desta pasta.');
  lines.push('echo RESULTADO: OK, ' + manifest.length + ' arquivo^(s^) verificados >> "%LOG%"');
  lines.push('pause');
  lines.push('endlocal');
  return lines.join('\r\n') + '\r\n';
}

/* DESINSTALAR.bat:
   - acha o backup mais recente (backup-traducao-*) ao lado dele;
   - pede confirmação antes de mexer;
   - restaura os arquivos do backup por mescla;
   - remove SÓ os arquivos do manifesto que NÃO existiam antes
     (não estão no .existiam-antes.txt do backup);
   - log em desinstalar-traducao.log. */
function buildUninstallBat(opts) {
  opts = opts || {};
  const gameName = batText(opts.gameName || 'jogo');
  const gameFolder = opts.gameFolder || '';
  const manifest = Array.isArray(opts.manifest) ? opts.manifest : [];
  const lines = [];
  lines.push('@echo off');
  lines.push('setlocal EnableDelayedExpansion');
  lines.push('rem ============================================================');
  lines.push('rem  Desinstalar traducao PT-BR - ' + gameName);
  lines.push('rem  Restaura o backup mais recente e remove so os arquivos');
  lines.push('rem  da traducao que nao existiam antes da instalacao.');
  lines.push('rem  Se o caminho do jogo estiver errado, edite a linha abaixo.');
  lines.push('rem ============================================================');
  lines.push('set "JOGO=' + String(gameFolder).replace(/"/g, '').replace(/%/g, '%%') + '"');
  lines.push('');
  lines.push('set "AQUI=%~dp0"');
  lines.push('set "LOG=%AQUI%desinstalar-traducao.log"');
  lines.push('set "BACKUP="');
  lines.push('for /f "delims=" %%D in (\'dir /b /ad /o-n "%AQUI%backup-traducao-*" 2^>nul\') do if not defined BACKUP set "BACKUP=%AQUI%%%D"');
  lines.push('');
  lines.push('echo [%DATE% %TIME%] Desinstalacao da traducao PT-BR de ' + gameName + ' > "%LOG%"');
  lines.push('echo Pasta do jogo: %JOGO% >> "%LOG%"');
  lines.push('');
  lines.push('if not exist "%JOGO%" (');
  lines.push('  echo ERRO: nao achei a pasta do jogo: "%JOGO%"');
  lines.push('  echo Edite a linha "set JOGO=" no comeco deste arquivo com o caminho certo e rode de novo.');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('if not defined BACKUP (');
  lines.push('  echo ERRO: nao achei nenhum backup ^(pasta backup-traducao-*^) ao lado deste arquivo.');
  lines.push('  echo Sem backup nao da para restaurar com seguranca. Nada foi alterado.');
  lines.push('  echo ERRO: nenhum backup encontrado >> "%LOG%"');
  lines.push('  pause');
  lines.push('  exit /b 1');
  lines.push(')');
  lines.push('echo Backup mais recente: %BACKUP%');
  lines.push('echo Backup usado: %BACKUP% >> "%LOG%"');
  lines.push('set /p "CONFIRMA=Desinstalar a traducao e restaurar os arquivos originais? [S/N] "');
  lines.push('if /i not "%CONFIRMA%"=="S" (');
  lines.push('  echo Cancelado. Nada foi alterado.');
  lines.push('  pause');
  lines.push('  exit /b 0');
  lines.push(')');
  lines.push('');
  lines.push('rem --- Restaurar o backup por mescla (nunca apaga o resto) ---');
  lines.push('xcopy "%BACKUP%\\*" "%JOGO%\\" /E /Y /I /EXCLUDE:"%AQUI%desinstalar-excluir.txt" >> "%LOG%" 2>&1');
  lines.push('');
  lines.push('rem --- Remover so o que a traducao criou (nao existia antes) ---');
  for (const item of manifest) {
    const relBat = relToBat(item.rel);
    lines.push('findstr /i /x /c:"' + relBat + '" "%BACKUP%\\.existiam-antes.txt" >nul 2>&1');
    lines.push('if errorlevel 1 (');
    lines.push('  if exist "%JOGO%\\' + relBat + '" (');
    lines.push('    del /q "%JOGO%\\' + relBat + '"');
    lines.push('    echo Removido ^(nao existia antes^): ' + relBat + ' >> "%LOG%"');
    lines.push('  )');
    lines.push(')');
  }
  lines.push('');
  lines.push('echo.');
  lines.push('echo Pronto! Traducao desinstalada e arquivos originais restaurados do backup.');
  lines.push('echo O backup continua guardado em: "%BACKUP%"');
  lines.push('echo RESULTADO: OK >> "%LOG%"');
  lines.push('pause');
  lines.push('endlocal');
  return lines.join('\r\n') + '\r\n';
}

/* LEIA-ME.txt — crédito de quem traduziu fica de pé (método da Odile,
   etapa 5): tradutor e revisor nomeados, instalar/desinstalar em
   linguagem simples e o aviso de que atualização do jogo pode
   sobrescrever a tradução. */
function buildReadme(opts) {
  opts = opts || {};
  const gameName = opts.gameName || 'jogo';
  const translator = opts.translator || '';
  const reviewer = opts.reviewer || '';
  const fileCount = opts.fileCount != null ? opts.fileCount : null;
  const lines = [];
  lines.push('Tradução PT-BR — ' + gameName);
  lines.push('='.repeat(Math.min(60, 18 + gameName.length)));
  lines.push('');
  if (translator) lines.push('Tradução: ' + translator);
  if (reviewer) lines.push('Revisão: ' + reviewer);
  if (translator || reviewer) lines.push('');
  lines.push('COMO INSTALAR');
  lines.push('1. Extraia este pacote inteiro para uma pasta (não rode de dentro do ZIP).');
  lines.push('2. Feche o jogo, se ele estiver aberto.');
  lines.push('3. Dê dois cliques em INSTALAR.bat.');
  lines.push('   - Se ele disser que não achou a pasta do jogo, abra o INSTALAR.bat');
  lines.push('     no Bloco de Notas e corrija a linha "set JOGO=" com o caminho');
  lines.push('     onde o jogo está instalado, depois rode de novo.');
  lines.push('4. Ele faz backup dos arquivos originais, copia a tradução por mescla');
  lines.push('   (sem apagar nada do jogo) e confere arquivo por arquivo.');
  lines.push('   Só diz "Pronto!" se a conferência passar.');
  if (fileCount !== null) lines.push('   Arquivos da tradução: ' + fileCount + '.');
  lines.push('');
  lines.push('COMO DESINSTALAR');
  lines.push('Dê dois cliques em DESINSTALAR.bat e confirme. Ele restaura o backup');
  lines.push('mais recente e remove só os arquivos que a tradução criou.');
  lines.push('Também dá para desfazer verificando a integridade dos arquivos do');
  lines.push('jogo na Steam (Propriedades > Arquivos instalados).');
  lines.push('');
  lines.push('AVISO IMPORTANTE');
  lines.push('Atualização do jogo pode sobrescrever a tradução (o jogo volta ao');
  lines.push('idioma original ou mistura os dois). Se isso acontecer, rode o');
  lines.push('INSTALAR.bat de novo — guarde este pacote para reinstalar.');
  lines.push('');
  lines.push('Os registros do que foi feito ficam em instalar-traducao.log e');
  lines.push('desinstalar-traducao.log, nesta pasta.');
  return lines.join('\r\n') + '\r\n';
}

/* ---------- Geração da pasta pronta ---------- */

/* Entrada: { patchFolder, gameFolder, outFolder, gameName,
              translator?, reviewer? }
   Cria outFolder/<NomeSeguro>-traducao-ptbr/ com arquivos/ (cópia
   espelhada do patch), manifesto.txt, INSTALAR.bat, DESINSTALAR.bat,
   LEIA-ME.txt e desinstalar-excluir.txt (para o xcopy do
   desinstalador não copiar o arquivo de controle para o jogo).
   Valida o pacote antes: patch inválido não vira instalador.
   Devolve { ok, outFolder, files: [relativos gerados], log: [] }
   ou { ok:false, message, problems? }. */
function generateInstaller(opts) {
  opts = opts || {};
  const log = [];
  if (!opts.patchFolder || !opts.outFolder) {
    return { ok: false, message: 'Faltou escolher a pasta do patch ou a pasta onde gerar o instalador.' };
  }
  const validation = validatePackage({ patchFolder: opts.patchFolder, csvPath: opts.csvPath });
  if (!validation.ok) {
    return { ok: false, message: 'O pacote não passou na validação: ' + validation.problems.join(' '), problems: validation.problems };
  }
  validation.warnings.forEach(function (w) { log.push('Aviso: ' + w); });

  const gameName = opts.gameName || path.basename(path.resolve(opts.patchFolder));
  const packageName = safeName(gameName) + '-traducao-ptbr';
  const destRoot = path.join(opts.outFolder, packageName);
  const destFiles = path.join(destRoot, 'arquivos');
  const manifest = listFilesRecursive(opts.patchFolder);

  try {
    fs.mkdirSync(destFiles, { recursive: true });
    for (const item of manifest) {
      const dest = path.join(destFiles, item.rel.split('/').join(path.sep));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(item.full, dest);
      /* Prova da cópia (lição 31): reler tamanho do que foi escrito. */
      const written = fs.statSync(dest).size;
      if (written !== item.size) {
        return { ok: false, message: 'A cópia de "' + item.rel + '" saiu com tamanho diferente (' + written + ' ≠ ' + item.size + ' bytes). Pacote não gerado.' };
      }
    }
    log.push(manifest.length + ' arquivo(s) do patch copiados para arquivos/ e conferidos por tamanho.');

    const manifestText = manifest.map(function (f) { return f.rel; }).join('\r\n') + '\r\n';
    fs.writeFileSync(path.join(destRoot, 'manifesto.txt'), manifestText, 'utf8');
    fs.writeFileSync(path.join(destRoot, 'INSTALAR.bat'), buildInstallBat({
      gameName: gameName, gameFolder: opts.gameFolder || '', manifest: manifest
    }), 'utf8');
    fs.writeFileSync(path.join(destRoot, 'DESINSTALAR.bat'), buildUninstallBat({
      gameName: gameName, gameFolder: opts.gameFolder || '', manifest: manifest
    }), 'utf8');
    fs.writeFileSync(path.join(destRoot, 'LEIA-ME.txt'), buildReadme({
      gameName: gameName, translator: opts.translator, reviewer: opts.reviewer, fileCount: manifest.length
    }), 'utf8');
    /* O .existiam-antes.txt é controle do backup, não arquivo do jogo:
       o /EXCLUDE do xcopy do desinstalador usa esta lista. */
    fs.writeFileSync(path.join(destRoot, 'desinstalar-excluir.txt'), '.existiam-antes.txt\r\n', 'utf8');
    log.push('INSTALAR.bat, DESINSTALAR.bat, LEIA-ME.txt e manifesto.txt gerados.');
    log.push('A execução dos .bat no Windows real ainda precisa ser provada na máquina do jogador.');
  } catch (e) {
    return { ok: false, message: 'Não consegui gerar o instalador: ' + (e.message || String(e)) };
  }

  const files = listFilesRecursive(destRoot).map(function (f) { return f.rel; });
  return { ok: true, outFolder: destRoot, files: files, log: log };
}

module.exports = {
  validatePackage: validatePackage,
  generateInstaller: generateInstaller,
  buildInstallBat: buildInstallBat,
  buildUninstallBat: buildUninstallBat,
  buildReadme: buildReadme,
  safeName: safeName,
  listFilesRecursive: listFilesRecursive
};
