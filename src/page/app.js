'use strict';
/* Página do Passerelle — Passerelle para Tradutores de Jogos (v4.0.0).
   Trilho lateral, faixa de contexto, stepper, papel de parede, escolha da pasta, detecção da Steam, scan,
   relatório e manifestos. Toda a lógica de disco passa pelo main
   (window.electronAPI). */
(function () {
  var api = window.electronAPI;
  var $ = function (id) { return document.getElementById(id); };

  var state = { folder: null, report: null, settings: {} };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

/* ---------- Navegação v4.0.0: trilho lateral + contexto + stepper ----------
     Registro de motores (dados): motor novo entra aqui e no trilho sem
     redesenhar o layout. HONESTO: os painéis por motor da v3.0.0 seguem
     existindo atrás desta navegação (a fusão das 5 telas iguais num
     painel "Textos" único gerado por módulo ficou adiada — ver relatório). */
  var ENGINE_NAV = [
    { panel: 'unreal', match: /unreal/i },
    { panel: 'unity', match: /unity/i },
    { panel: 'godot', match: /godot/i },
    { panel: 'renpy', match: /ren.?py/i },
    { panel: 'rpgmaker', match: /rpg\s*maker/i },
    { panel: 'texto', match: /texto|neospher|desconhecid/i }
  ];
  var ENGINE_PANELS = ENGINE_NAV.map(function (e) { return e.panel; });
  var detectedPanel = null; // painel do motor detectado (null = sem scan)
  var flow = { extracted: false, checked: false, installer: false };
  var railItems = Array.prototype.slice.call(document.querySelectorAll('.rail-item'));
  railItems.forEach(function (item) {
    var name = item.getAttribute('data-tab');
    if (name) {
      item.id = 'rail-' + name;
      var panel = $('panel-' + name);
      if (panel) { panel.setAttribute('role', 'region'); panel.setAttribute('aria-labelledby', item.id); }
    }
  });
  document.querySelectorAll('.status').forEach(function (el) {
    el.setAttribute('aria-live', 'polite');
  });
  function enginePanelFor(engineName) {
    if (!engineName) return 'texto';
    for (var i = 0; i < ENGINE_NAV.length; i++) {
      if (ENGINE_NAV[i].match.test(engineName)) return ENGINE_NAV[i].panel;
    }
    return 'texto'; // formato desconhecido não é beco: texto genérico
  }
  function currentPanelName() {
    var active = document.querySelector('.tab-panel.active');
    return active ? active.id.replace('panel-', '') : 'scan';
  }
  function activatePanel(name, focusItem) {
    document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
    var panel = $('panel-' + name);
    if (panel) panel.classList.add('active');
    railItems.forEach(function (item) {
      var isActive = item.getAttribute('data-tab') === name;
      var isTextos = item.getAttribute('data-nav') === 'textos';
      item.classList.toggle('active', isActive);
      item.classList.toggle('in-flow', isTextos && ENGINE_PANELS.indexOf(name) >= 0);
      if (isActive) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    if (focusItem) {
      var target = document.querySelector('.rail-item[data-tab="' + name + '"]');
      if (target) target.focus();
    }
    if (name === 'manifest') loadManifests();
    if (name === 'unreal') { refreshExtractStatus(); refreshDialoguesStatus(); refreshDeepScanStatus(); refreshTranslateStatus(); }
    if (name === 'config') refreshToolsStatus();
    if (typeof ENGINE_TABS !== 'undefined' && ENGINE_TABS.some(function (t) { return t.prefix === name; })) refreshEngineTab(name);
    updateStepper();
  }
  function goTextos(focusItem) { activatePanel(detectedPanel || 'texto', focusItem); }
  railItems.forEach(function (item) {
    item.addEventListener('click', function () {
      if (item.getAttribute('data-nav') === 'textos') goTextos(false);
      else activatePanel(item.getAttribute('data-tab'), false);
    });
    item.addEventListener('keydown', function (ev) {
      var visible = railItems.filter(function (i) { return i.offsetParent !== null; });
      var idx = visible.indexOf(item);
      var next = null;
      if (ev.key === 'ArrowDown') next = visible[(idx + 1) % visible.length];
      else if (ev.key === 'ArrowUp') next = visible[(idx - 1 + visible.length) % visible.length];
      else if (ev.key === 'Home') next = visible[0];
      else if (ev.key === 'End') next = visible[visible.length - 1];
      if (next) { ev.preventDefault(); next.focus(); }
      // Enter/Espaço: ativação nativa do <button>.
    });
  });
  document.addEventListener('keydown', function (ev) {
    if (!ev.ctrlKey || ev.altKey || ev.metaKey) return;
    var map = { '1': 'scan', '2': 'report', '4': 'projeto' };
    if (map[ev.key]) { ev.preventDefault(); activatePanel(map[ev.key], false); }
    else if (ev.key === '3') { ev.preventDefault(); goTextos(false); }
  });
  /* Stepper: estado derivado de fatos reais (pasta, relatório, extrações);
     clicar só navega — nunca bloqueia. */
  function flowStep() {
    if (flow.installer) return 5;
    if (flow.checked) return 5;
    if (flow.extracted) return 4;
    if (state.report) return 3;
    if (state.folder) return 2;
    return 1;
  }
  function updateStepper() {
    var cur = flowStep();
    document.querySelectorAll('.step-btn').forEach(function (btn) {
      var n = Number(btn.getAttribute('data-step'));
      var done = n < cur || (n === 5 && flow.installer);
      btn.classList.toggle('done', done);
      btn.classList.toggle('current', n === cur && !flow.installer);
      if (n === cur && !flow.installer) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
      var label = btn.querySelector('.step-label');
      if (label && done && label.textContent.indexOf('✓') < 0) label.textContent += ' ✓';
      if (label && !done) label.textContent = label.textContent.replace(' ✓', '');
    });
  }
  document.querySelectorAll('.step-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var n = Number(btn.getAttribute('data-step'));
      if (n === 1 || n === 2) activatePanel(n === 2 && state.report ? 'report' : 'scan', false);
      else if (n === 3) goTextos(false);
      else {
        activatePanel('projeto', false);
        var card = $(n === 4 ? 'glossary-card' : 'patchkit-card');
        if (card) card.scrollIntoView({ block: 'start' });
      }
    });
  });
  function setBadge(id, text, warn) {
    var b = $(id); if (!b) return;
    b.hidden = !text; b.textContent = text || '';
    b.classList.toggle('warn-badge', !!warn);
  }
  function updateContext() {
    var el = $('context-state');
    if (!state.folder) {
      el.textContent = 'Nenhum jogo escolhido ainda — escolha a pasta para começar.';
    } else if (state.report) {
      var eng = state.report.engine || {};
      el.innerHTML = '<b>' + esc(state.report.gameName || '') + '</b> · ' +
        '<span class="engine-gold">★ ' + esc(eng.name || 'motor?') +
        (eng.version ? ' ' + esc(eng.version) : '') + '</span>' +
        ((eng.confidenceLevel || eng.confidence) ? ' · confiança ' + esc(eng.confidenceLevel || eng.confidence) : '');
    } else {
      el.innerHTML = '<b>' + esc(state.folder.split(/[\\/]/).pop()) + '</b> · pasta escolhida, aguardando scan';
    }
    updateStepper();
  }
  /* Motor detectado sobe para "Este jogo" (dourado ★); os outros ficam
     recolhidos em "Outros motores" — nunca somem. */
  function placeEngineItems(engineName) {
    detectedPanel = engineName ? enginePanelFor(engineName) : null;
    var este = $('este-jogo-list'), outros = $('other-engines-list');
    ENGINE_PANELS.forEach(function (panel) {
      var item = document.querySelector('.rail-item[data-tab="' + panel + '"]');
      if (!item) return;
      var isDetected = panel === detectedPanel;
      item.classList.toggle('detected', isDetected);
      var label = item.querySelector('.rail-label');
      if (label) {
        var base = label.textContent.replace(/^★ /, '');
        label.innerHTML = isDetected ? '<span class="star">★</span> ' + esc(base) : esc(base);
      }
      (isDetected ? este : outros).appendChild(item);
    });
    $('este-jogo-note').hidden = !!detectedPanel;
    var sumLabel = detectedPanel ? 'Outros motores' : 'Motores suportados';
    $('other-engines-summary').innerHTML = '<span class="rail-label">' + sumLabel + '</span><span class="rail-short">Motores</span>';
  }
  /* N3/N7: esforço desconhecido não vira número; amostra gibberish
     não é exibida como texto do jogo. */
  function effortStringsText(rep) {
    return rep.effort && rep.effort.totalStrings != null
      ? String(rep.effort.totalStrings) : 'desconhecido até extrair';
  }
  function readableSample(s) {
    var t = String(s == null ? '' : s).trim();
    if (t.length < 4) return false;
    var letters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
    var nonSpace = t.replace(/\s/g, '').length;
    if (!nonSpace || letters / nonSpace < 0.7) return false;
    if (!/[aeiouàáâãéêíóôõúAEIOU]/.test(t)) return false;
    var words = t.split(/\s+/).filter(Boolean);
    if (words.length === 1) {
      return /^[A-ZÀ-Þ]?[a-zà-öø-ÿ]+([A-Z][a-zà-öø-ÿ]+)*[.!?]?$/.test(t) ||
        /^[A-Z]{3,}[.!?]?$/.test(t);
    }
    var good = words.filter(function (w) {
      return /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’-]*[.,!?;:'")\]]?$/.test(w) &&
        !/[A-Z]{2,}[a-z]|[a-z][A-Z]{2,}/.test(w);
    }).length;
    return good >= 2 && good / words.length >= 0.7;
  }
  /* Cartão de detecção: mostra o que o backend devolver e degrada com
     graça — campos novos (candidates/wrapper/protection/
     needsConfirmation) são opcionais e lidos de rep, rep.detection ou
     rep.engine, conforme a frente do detector os entregar. */
  function renderDetection(rep) {
    var card = $('detection-card'), body = $('detection-body');
    if (!rep) { card.hidden = true; return; }
    var det = rep.detection || {};
    var eng = rep.engine || {};
    var name = det.name || eng.name || det.engine || 'Motor não reconhecido';
    var version = det.version || eng.version || '';
    var versionProbable = det.versionProbable || eng.versionProbable || '';
    var versionProbableSource = det.versionProbableSource || eng.versionProbableSource || '';
    var backend = det.backend || eng.backend || '';
    // N7: o nível real (confidenceLevel) manda — certeza não vira
    // "alta" pelo campo legado confidence.
    var confidence = det.confidenceLevel || eng.confidenceLevel ||
      det.confidence || eng.confidence || '';
    var score = det.score != null ? det.score : (eng.score != null ? eng.score : null);
    var inventoryNote = det.inventoryNote || eng.inventoryNote || rep.inventoryNote || '';
    var evidence = det.evidence || eng.evidence || [];
    var candidates = det.candidates || eng.candidates || rep.candidatesDeteccao || null;
    // rep.candidates é a lista de ARQUIVOS do relatório — não é candidato de motor.
    if (candidates === rep.candidates) candidates = null;
    var wrapper = det.wrapper || eng.wrapper || rep.wrapper || null;
    var protection = det.protection || eng.protection || rep.protection || null;
    var needsConfirmation = det.needsConfirmation != null ? det.needsConfirmation
      : (eng.needsConfirmation != null ? eng.needsConfirmation : rep.needsConfirmation);
    // Certeza com score 100 não pede confirmação (N7).
    if (String(confidence).toLowerCase() === 'certeza' && score != null && score >= 100) {
      needsConfirmation = false;
    }
    var confLabel = { certeza: 'Certeza', alta: 'Confiança alta', 'média': 'Provavelmente',
      media: 'Provavelmente', 'provável': 'Provavelmente', baixa: 'Não tenho certeza' }[String(confidence).toLowerCase()] || confidence;
    var html = '<p><b>' + esc(name) + (version ? ' ' + esc(version) : '') +
      (!version && versionProbable ? ' (versão provável: ' + esc(versionProbable) +
        (versionProbableSource ? ' — ' + esc(versionProbableSource) : '') +
        '; não lida diretamente)' : '') +
      (backend ? ' — ' + esc(backend) : '') + '</b>' +
      (confLabel ? ' · <span class="confidence">' + esc(confLabel) + '</span>' : '') + '</p>';
    if (Array.isArray(evidence) && evidence.length) {
      html += '<p class="muted">Evidências:</p><ul class="detection-evidence">' +
        evidence.slice(0, 5).map(function (e) { return '<li>' + esc(typeof e === 'string' ? e : (e.detail || e.label || e.text || '')) + '</li>'; }).join('') + '</ul>';
    }
    if (Array.isArray(candidates) && candidates.length > 1) {
      html += '<p class="muted">Outros candidatos:</p><ul class="detection-evidence">' +
        candidates.slice(0, 5).map(function (c) {
          var cn = c.name || c.engine || c.id || '?';
          var cc = c.confidence != null ? c.confidence : (c.score != null ? c.score : '');
          return '<li><b>' + esc(cn) + '</b>' + (cc !== '' ? ' — ' + esc(String(cc)) : '') + '</li>';
        }).join('') + '</ul>';
    }
    if (wrapper) html += '<div class="risk"><b>Empacotador/wrapper:</b> ' + esc(typeof wrapper === 'string' ? wrapper : (wrapper.kind || wrapper.name || 'detectado')) + '</div>';
    // N7: cartão de proteção só quando há proteção — level
    // 'aberto'/ausente não avisa, e nunca JSON cru na tela.
    var protectionText = '';
    if (typeof protection === 'string') {
      if (!/^(aberto|sem prote|nenhuma)/i.test(protection)) protectionText = protection;
    } else if (protection) {
      var pLevel = String(protection.level || '').toLowerCase();
      if (pLevel && pLevel !== 'aberto' && pLevel !== 'sem-protecao' &&
          pLevel !== 'sem proteção' && pLevel !== 'nenhuma') {
        var pLabels = { criptografado: 'criptografado', parcial: 'proteção parcial',
          desconhecido: 'proteção desconhecida' };
        var pNotes = Array.isArray(protection.notes) ? protection.notes.filter(Boolean) : [];
        protectionText = (pLabels[pLevel] || protection.detail || protection.name || pLevel) +
          (pNotes.length ? ' — ' + pNotes.join('; ') : '');
      }
    }
    if (protectionText) html += '<div class="risk"><b>⚠ Proteção:</b> ' + esc(protectionText) + ' — o app diz o que sabe e não promete quebrar proteção.</div>';
    if (inventoryNote) html += '<p class="muted">Inventário: ' + esc(inventoryNote) + '</p>';
    if (needsConfirmation) html += '<div class="risk"><b>Confira:</b> detectei ' + esc(name) + ' — está certo? Se não, use "Não é isso" e escolha o motor manualmente; a sua escolha manda.</div>';
    if (/desconhecid/i.test(name)) html += '<p>Motor não reconhecido não é beco sem saída: os textos soltos aparecem em <b>Texto genérico</b>, e o Relatório diz o que guardar para quem for traduzir.</p>';
    html += '<p class="muted">Próximo passo: extrair os textos em Textos.</p>';
    body.innerHTML = html;
    card.hidden = false;
  }
  $('detection-wrong-btn').addEventListener('click', function () {
    var det = $('other-engines');
    det.open = true;
    var first = det.querySelector('.rail-item');
    if (first) first.focus();
  });
  $('detection-next-btn').addEventListener('click', function () { goTextos(false); });
  /* Motivo visível ao lado de botão desabilitado (some quando libera). */
  function syncDisabledReasons() {
    document.querySelectorAll('.btn-reason[data-for]').forEach(function (span) {
      var btn = $(span.getAttribute('data-for'));
      span.hidden = !btn || !btn.disabled;
    });
  }
  if (window.MutationObserver) {
    new MutationObserver(syncDisabledReasons).observe(document.body,
      { attributes: true, attributeFilter: ['disabled'], subtree: true });
  }
  syncDisabledReasons();
  activatePanel('scan', false); // estado inicial: item ativo + stepper dourados
  /* Arrastar-e-soltar a pasta do jogo [ideia livre §9.1].
     TODO(coordenadora): no Electron atual File.path não existe mais;
     expor webUtils.getPathForFile no preload como
     electronAPI.pathForFile(file) e este handler passa a funcionar
     sem mudança aqui. Sem caminho exposto, a rejeição é explicada. */
  ['dragenter', 'dragover'].forEach(function (evName) {
    window.addEventListener(evName, function (ev) {
      ev.preventDefault(); document.body.classList.add('dragging');
    });
  });
  ['dragleave', 'drop'].forEach(function (evName) {
    window.addEventListener(evName, function (ev) {
      ev.preventDefault();
      if (evName === 'dragleave' && ev.relatedTarget) return;
      document.body.classList.remove('dragging');
    });
  });
  window.addEventListener('drop', function (ev) {
    var files = ev.dataTransfer && ev.dataTransfer.files;
    if (!files || !files.length) return;
    var f = files[0];
    var p = (api.pathForFile ? api.pathForFile(f) : null) || f.path || null;
    if (p) { activatePanel('scan', false); setFolder(p); }
    else {
      activatePanel('scan', false);
      $('folder-status').textContent = '⚠ Recebi o arrasto, mas esta versão não expôs o caminho da pasta — use o botão "Escolher pasta do jogo…" (o arrastar-e-soltar fica pronto assim que o caminho for exposto).';
    }
  });
  /* Continuar de onde parou + recentes [ideia livre §9.2]: dado real —
     settings.gameFolder (já existia) + settings.recentFolders (novo). */
  function renderRecents() {
    var recents = (state.settings.recentFolders || []).filter(function (f) { return f !== state.folder; });
    $('recent-wrap').hidden = !recents.length;
    $('recent-list').innerHTML = recents.map(function (f) {
      return '<button type="button" class="btn ghost" data-recent="' + esc(f) + '">🎮 ' + esc(f.split(/[\\/]/).pop()) + '</button>';
    }).join('');
    $('recent-list').querySelectorAll('[data-recent]').forEach(function (b) {
      b.addEventListener('click', function () { $('resume-card').hidden = true; setFolder(b.getAttribute('data-recent')); });
    });
  }
  $('resume-scan-btn').addEventListener('click', function () { $('scan-btn').click(); });
  $('resume-change-btn').addEventListener('click', function () { $('pick-btn').click(); });

  /* Progresso honesto: percentual só com contagem real (done/total);
     sem contagem, barra indeterminada + texto da fase. */
  function setProgress(wrapId, barId, pct) {
    var wrap = $(wrapId), bar = $(barId);
    if (!wrap || !bar) return;
    wrap.hidden = false;
    wrap.setAttribute('role', 'progressbar');
    if (pct == null) {
      wrap.classList.add('indeterminate');
      wrap.removeAttribute('aria-valuenow');
      bar.style.width = '';
    } else {
      wrap.classList.remove('indeterminate');
      var clamped = Math.max(0, Math.min(100, Math.round(pct)));
      bar.style.width = clamped + '%';
      wrap.setAttribute('aria-valuemin', '0');
      wrap.setAttribute('aria-valuemax', '100');
      wrap.setAttribute('aria-valuenow', String(clamped));
    }
  }
  function warningHtml(res) {
    return (res && res.warning)
      ? '<div class="risk"><b>⚠ Atenção:</b> ' + esc(res.warning) + '</div>' : '';
  }
  function nextStepHtml(res, fallback) {
    var txt = (res && res.nextStep) || fallback;
    return txt ? '<p><b>Próximo passo:</b> ' + esc(String(txt).replace(/^Próximo passo:\s*/, '')) + '</p>' : '';
  }

  /* ---------- Papel de parede ---------- */
  var PANEL = $('panel-wrap');
  function applyWallpaper(wp) {
    PANEL.classList.remove('wp-violeta', 'wp-papel', 'wp-imagem');
    PANEL.style.backgroundImage = '';
    var mode = (wp && wp.mode) || 'padrao';
    if (mode === 'violeta') PANEL.classList.add('wp-violeta');
    else if (mode === 'papel') PANEL.classList.add('wp-papel');
    else if (mode === 'imagem' && wp.dataUrl) {
      PANEL.classList.add('wp-imagem');
      PANEL.style.backgroundImage = 'url(' + wp.dataUrl + ')';
    }
    document.querySelectorAll('.wp-btn[data-wp]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-wp') === mode));
    });
    $('wp-custom').setAttribute('aria-pressed', String(mode === 'imagem'));
    $('wp-status').textContent = mode === 'imagem' ? 'Imagem personalizada aplicada.' : '';
  }
  document.querySelectorAll('.wp-btn[data-wp]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var wp = { mode: btn.getAttribute('data-wp') };
      state.settings.wallpaper = wp;
      applyWallpaper(wp);
      api.saveSettings({ wallpaper: wp });
    });
  });
  $('wp-custom').addEventListener('click', function () { $('wp-input').click(); });
  $('wp-input').addEventListener('change', function () {
    var f = $('wp-input').files && $('wp-input').files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var wp = { mode: 'imagem', dataUrl: reader.result };
      state.settings.wallpaper = wp;
      applyWallpaper(wp);
      api.saveSettings({ wallpaper: wp });
    };
    reader.readAsDataURL(f);
  });

  /* ---------- Pasta do jogo ---------- */
  function setFolder(folder) {
    var changed = state.folder && state.folder !== folder;
    state.folder = folder;
    if (changed) {
      // Trocar de jogo invalida relatório e "última extração" exibida
      // (P0): nada do jogo anterior pode aparecer como se fosse deste.
      state.report = null;
      $('scan-summary').innerHTML = '';
      $('report-empty').hidden = false;
      $('report-body').hidden = true;
      ['extract-result', 'dialogues-result', 'deepscan-result', 'translate-result',
       'format-result'].forEach(function (id) {
        var el = $(id);
        if (el) { el.innerHTML = ''; delete el.dataset.errorCard; }
      });
      ENGINE_TABS.forEach(function (t) {
        var r = $(t.prefix + '-result');
        if (r) { r.innerHTML = ''; delete r.dataset.errorCard; }
        var l = $(t.prefix + '-locations');
        if (l) l.innerHTML = '';
      });
      if ($('format-folder')) $('format-folder').value = '';
      if ($('patch-game')) $('patch-game').value = '';
      placeEngineItems(null); renderDetection(null);
      setBadge('badge-scan', ''); setBadge('badge-report', ''); setBadge('badge-textos', '');
      flow = { extracted: false, checked: false, installer: false };
    }
    $('folder-status').textContent = '✓ Pasta escolhida: ' + folder;
    $('scan-btn').disabled = false;
    $('rescan-btn').hidden = true;
    $('scan-status').textContent = 'Pronta para escanear. O scan só lê os arquivos; etapas que escrevem avisam antes e fazem backup.';
    // Grava a escolha (inclusive vinda da lista da Steam) para os
    // status das outras abas falarem do mesmo jogo.
    var recents = [folder].concat((state.settings.recentFolders || []).filter(function (f) { return f !== folder; })).slice(0, 5);
    state.settings.recentFolders = recents;
    api.saveSettings({ gameFolder: folder, recentFolders: recents });
    updateContext(); renderRecents();
    refreshTextfilesStatus();
    refreshExtractStatus();
    refreshDialoguesStatus();
    refreshDeepScanStatus();
    refreshTranslateStatus();
  }
  $('pick-btn').addEventListener('click', async function () {
    var res = await api.pickGameFolder();
    if (res && !res.canceled && res.path) setFolder(res.path);
  });
  $('steam-btn').addEventListener('click', async function () {
    $('folder-status').textContent = 'Procurando jogos instalados na Steam…';
    var res = await api.detectSteam();
    if (!res.ok) { $('folder-status').textContent = 'Não consegui detectar a Steam: ' + (res.error || 'erro'); return; }
    if (!res.games.length) { $('folder-status').textContent = 'Nenhum jogo encontrado nas bibliotecas da Steam.'; return; }
    var sel = $('steam-select');
    sel.innerHTML = '<option value="">— escolha um jogo instalado —</option>' +
      res.games.map(function (g) { return '<option value="' + esc(g.fullPath) + '">' + esc(g.name) + ' — ' + esc(g.engine || 'Desconhecida') + '</option>'; }).join('');
    sel.hidden = false;
    $('folder-status').textContent = '✓ ' + res.games.length + ' jogo(s) encontrado(s) na Steam' + (res.steamPath ? ' (' + esc(res.steamPath) + ')' : '') + '. Escolha um na lista — 1 clique seleciona.';
  });
  $('steam-select').addEventListener('change', function () {
    if ($('steam-select').value) setFolder($('steam-select').value);
  });

  /* ---------- Scan ---------- */
  function renderSummary(rep) {
    var langs = rep.languages.length
      ? rep.languages.map(function (l) {
          return esc(l.name) + (l.status === 'morta' ? ' (morta)' : '') +
            (l.empty ? ' (slot vazio)' : '');
        }).join(', ')
      : 'nenhuma língua encontrada nas evidências lidas';
    var risks = rep.risks.length
      ? '<ul>' + rep.risks.map(function (r) { return '<li><b>' + esc(r.type) + ':</b> ' + esc(r.detail) + '</li>'; }).join('') + '</ul>'
      : '<p class="ok">✓ Nenhum bloqueio detectado.</p>';
    var diff = rep.manifestDiff
      ? '<p><b>🔄 Mudanças desde o último scan:</b> ' + esc(rep.manifestDiff.summary) + '</p>'
      : '<p class="muted">Primeiro scan desta pasta — o manifesto foi guardado para comparar no próximo.</p>';
    $('scan-summary').innerHTML =
      '<div class="stat-grid">' +
      '<div class="stat"><b>' + esc(rep.engine.name) + '</b><span>engine' + (rep.engine.backend ? ' · ' + esc(rep.engine.backend) : '') + '</span></div>' +
      '<div class="stat"><b>' + rep.stats.totalFiles + '</b><span>arquivos · ' + esc(rep.stats.totalHuman) + '</span></div>' +
      '<div class="stat"><b>' + esc(effortStringsText(rep)) + '</b><span>' +
      (rep.effort.totalStrings != null ? 'textos estimados · ' : '') +
      'esforço ' + esc(rep.effort.level) + '</span></div>' +
      '<div class="stat"><b>' + rep.stats.alta + '</b><span>prioridade ALTA</span></div>' +
      '<div class="stat"><b>' + rep.stats.media + '</b><span>prioridade MÉDIA</span></div>' +
      '<div class="stat"><b>' + rep.stats.baixa + '</b><span>prioridade BAIXA</span></div>' +
      '</div>' +
      '<p><b>Idiomas:</b> ' + langs + '</p>' +
      (rep.manifestExcluded && rep.manifestExcluded.count
        ? '<p class="muted">Manifesto: ' + rep.manifestExcluded.count + ' arquivo(s) fora do jogo (Engine/resíduo/ferramenta) excluído(s) do hash e da contagem.</p>' : '') +
      diff + risks +
      '<p class="muted">Próximo passo: extraia os textos em Textos, ou veja a tabela completa no Relatório.</p>';
  }

  function renderReport(rep) {
    $('report-empty').hidden = true;
    $('report-body').hidden = false;
    $('report-summary').innerHTML =
      '<p><b>' + esc(rep.gameName) + '</b> · engine <b>' + esc(rep.engine.name) + '</b>' +
      (rep.engine.version ? ' (' + esc(rep.engine.version) + ')' : '') +
      ' · escaneado em ' + new Date(rep.scannedAt).toLocaleString('pt-BR') + '</p>' +
      '<p>Arquivos: ' + rep.stats.totalFiles + ' (' + esc(rep.stats.totalHuman) + ') · ALTA ' + rep.stats.alta +
      ' · MÉDIA ' + rep.stats.media + ' · BAIXA ' + rep.stats.baixa +
      ' · esforço: <b>' + esc(rep.effort.level) + '</b> (' + esc(effortStringsText(rep)) +
      (rep.effort.totalStrings != null ? ' textos estimados' : '') + ')</p>' +
      (rep.manifestExcluded && rep.manifestExcluded.count
        ? '<p class="muted">Manifesto: ' + rep.manifestExcluded.count + ' arquivo(s) fora do jogo excluído(s) do hash.</p>' : '');
    var rows = rep.candidates.filter(function (c) { return c.category !== 'BAIXA'; }).map(function (c) {
      return '<tr><td class="' + c.category.toLowerCase() + '">' + c.category + '</td>' +
        '<td><code>' + esc(c.rel) + '</code></td><td>' + esc(c.sizeHuman) + '</td>' +
        '<td>' + esc(c.format || '—') + (c.encrypted ? ' <span class="warn">⚠ possível AES</span>' : '') + '</td>' +
        '<td>' + (c.estStrings || '—') + '</td>' +
        '<td class="sample">' + ((c.samples || []).filter(readableSample).slice(0, 3).map(esc).join('<br>') || esc(c.samplesNote || '')) + '</td></tr>';
    }).join('');
    $('candidates-body').innerHTML = rows || '<tr><td colspan="6">Nenhum candidato ALTA/MÉDIA encontrado.</td></tr>';
    $('risks-body').innerHTML = rep.risks.length
      ? rep.risks.map(function (r) { return '<div class="risk"><b>' + esc(r.type) + ':</b> ' + esc(r.detail) + '</div>'; }).join('')
      : '<p class="ok">✓ Nenhum bloqueio detectado.</p>';
    $('tools-body').innerHTML = '<ul>' + rep.tools.map(function (t) {
      return '<li><b>' + esc(t.name) + '</b>' + (t.url ? ' — ' + esc(t.url) : '') + '<br><span class="muted">' + esc(t.why) + '</span></li>';
    }).join('') + '</ul>';
    $('tosend-body').innerHTML = '<ul>' + rep.toSend.map(function (t) {
      return '<li><code>' + esc(t.rel) + '</code> (' + esc(t.sizeHuman) + ') — ' + esc(t.why) + '</li>';
    }).join('') + '</ul>';
  }

  async function runScan() {
    if (!state.folder) return;
    $('scan-btn').disabled = true;
    $('scan-status').textContent = 'Escaneando… lendo os arquivos para inventariar e calcular os hashes.';
    setProgress('progress-wrap', 'progress-bar', null);
    var res = await api.scanGame(state.folder);
    setProgress('progress-wrap', 'progress-bar', res.ok ? 100 : null);
    $('scan-btn').disabled = false;
    if (!res.ok) {
      $('scan-status').textContent = 'Erro no scan: ' + (res.error || 'desconhecido');
      return;
    }
    state.report = res.report;
    $('scan-status').textContent = '✓ Scan concluído: ' + res.report.stats.totalFiles + ' arquivos, engine ' + res.report.engine.name + '. Próximo passo: extraia os textos em Textos (' + res.report.engine.name + ') ou veja o relatório completo no Relatório.';
    $('rescan-btn').hidden = false;
    renderSummary(res.report);
    renderReport(res.report);
    placeEngineItems(res.report.engine && res.report.engine.name);
    renderDetection(res.report);
    updateContext();
    setBadge('badge-scan', '✓');
    setBadge('badge-report', res.report.risks && res.report.risks.length ? '⚠ ' + res.report.risks.length : '', !!(res.report.risks && res.report.risks.length));
    refreshExtractStatus();
    refreshDialoguesStatus();
    refreshDeepScanStatus();
    refreshTranslateStatus();
    refreshTextfilesStatus();
  }
  $('scan-btn').addEventListener('click', runScan);
  $('rescan-btn').addEventListener('click', runScan);

  /* ---------- Extração de textos (v1.2, UEExtractor embutido) ---------- */
  var lastCsvDir = null;
  var extractState = { status: null };

  function renderErrorCard(el, res, logLabel) {
    // O cartão de erro é persistente: refresh de status nunca o apaga
    // (dataset.errorCard) — classe do bug v1.3.1.
    el.dataset.errorCard = '1';
    var html = '<div class="risk"><b>❌ Não consegui terminar esta etapa.</b><br>' + esc(res.message || res.error || 'Falha sem mensagem.') + '</div>';
    if (res.warning && res.warning !== res.message) html += warningHtml(res);
    if (res.log || res.step || res.kind) {
      html += '<p><button class="btn" id="' + logLabel + '-copy">📋 Copiar detalhes (para guardar ou compartilhar)</button></p>';
    }
    el.innerHTML = html;
    var copyBtn = document.getElementById(logLabel + '-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async function () {
        // Passo/tipo/log são detalhe técnico: só no texto copiável.
        var txt = (res.message || res.error || '') +
          (res.step ? '\nPasso que falhou: ' + res.step : '') +
          (res.kind ? '\nTipo: ' + res.kind : '') +
          '\n\n' + (res.log || '');
        var r = await api.copyText(txt);
        copyBtn.textContent = (r && r.ok) ? '✓ Copiado!' : 'Não consegui copiar — selecione o texto acima.';
      });
    }
  }

  function refreshExtractStatus(preserveStatus) {
    api.extractStatus().then(function (st) {
      if (!st || !st.ok) {
        if (!preserveStatus) $('extractor-status').textContent = 'Não consegui verificar o extrator: ' + ((st && st.error) || 'erro');
        return;
      }
      extractState.status = st;
      if (!preserveStatus) {
        $('extractor-status').innerHTML = st.found
          ? '✓ Extrator pronto: <b>UEExtractor v' + esc(st.version) + '</b>' + (st.bundled ? ' (já vem dentro do aplicativo)' : ' (na pasta do aplicativo)') + ' · precisa do .NET 10 no Windows.'
          : '⚠ <b>UEExtractor não encontrado.</b> Baixe-o na página oficial (botão abaixo) e coloque o UEExtractor.exe na pasta do aplicativo.';
      }
      $('extract-help').hidden = st.found;
      if (!st.scanned) {
        $('extract-btn').disabled = true;
        if (!preserveStatus) $('extract-status').textContent = 'Escaneie um jogo em Jogo e scan para liberar a extração.';
      } else if (!st.supported) {
        $('extract-btn').disabled = true;
        if (!preserveStatus) $('extract-status').textContent = 'Este jogo é ' + st.engine + ' — a extração com o UEExtractor só funciona para jogos Unreal Engine. Veja as ferramentas recomendadas no Relatório.';
      } else {
        $('extract-btn').disabled = !st.found;
        if (!preserveStatus) {
          $('extract-status').textContent = 'Pronto para extrair os textos de ' + st.gameName + '.' +
            (st.aesRisk ? ' ⚠ Atenção: o scan achou indício de .pak criptografado (AES) — a extração pode pedir a chave AES.' : '') +
            ' A extração pode levar alguns minutos num jogo grande.';
        }
      }
      // O botão de abrir a pasta funciona sempre (v1.3.1): com CSV ele
      // revela o arquivo, sem CSV ele abre a pasta extracoes.
      $('extract-open-folder').hidden = false;
      if (st.lastExtraction && !$('extract-result').dataset.errorCard) {
        lastCsvDir = st.lastExtraction.csvPath.replace(/[^\\/]+$/, '');
        $('extract-result').innerHTML = '<div class="stat"><b>' + st.lastExtraction.total + '</b><span>textos extraídos na última vez</span></div>' +
          '<p class="muted">Última extração: ' + esc(st.lastExtraction.gameName) + ' · ' + new Date(st.lastExtraction.extractedAt).toLocaleString('pt-BR') +
          '<br>CSV: <code>' + esc(st.lastExtraction.csvPath) + '</code></p>';
      }
    });
  }

  api.onExtractProgress(function (p) {
    if (p.phase === 'running' || p.phase === 'starting') setProgress('extract-progress-wrap', 'extract-progress-bar', null);
    if (p.message) $('extract-status').textContent = p.message;
  });

  $('extract-btn').addEventListener('click', async function () {
    if (!state.folder) return;
    $('extract-btn').disabled = true;
    setProgress('extract-progress-wrap', 'extract-progress-bar', null);
    $('extract-result').innerHTML = ''; delete $('extract-result').dataset.errorCard;
    $('extract-open-folder').hidden = true;
    $('extract-status').textContent = 'Iniciando a extração…';
    var res = await api.extractTexts(state.folder);
    setProgress('extract-progress-wrap', 'extract-progress-bar', res.ok ? 100 : null);
    $('extract-btn').disabled = false;
    if (!res.ok) {
      $('extract-status').textContent = '❌ ' + (res.message || 'A extração falhou.');
      if (res.kind === 'missing-exe') $('extract-help').hidden = false;
      if (res.kind === 'dotnet-missing') $('extract-help').hidden = false;
      // v1.3.1: o erro fica registrado no cartão de resultado (com o log
      // e o botão de copiar) e o refresh NÃO apaga a mensagem de erro.
      renderErrorCard($('extract-result'), res, 'extract');
      refreshExtractStatus(true);
      return;
    }
    lastCsvDir = res.csvPath.replace(/[^\\/]+$/, '');
    flow.extracted = true; setBadge('badge-textos', 'CSV ✓'); updateStepper();
    $('extract-status').textContent = '✓ Extração concluída: ' + res.total + ' texto(s) extraídos. Próximo passo: preencha a coluna Translation do CSV e confira no Projeto, cartão 2.';
    $('extract-result').innerHTML = '<div class="stat-grid">' +
      '<div class="stat"><b>' + res.total + '</b><span>textos extraídos</span></div>' +
      '<div class="stat"><b>CSV</b><span>' + esc(res.csvPath.split(/[\\/]/).pop()) + '</span></div>' +
      '</div>' +
      '<p>Arquivo: <code>' + esc(res.csvPath) + '</code></p>' +
      warningHtml(res) + nextStepHtml(res) +
      (res.samples && res.samples.length
        ? '<p class="muted">Amostras: ' + res.samples.slice(0, 3).map(function (s) { return '“' + esc(String(s).slice(0, 80)) + '”'; }).join(' · ') + '</p>'
        : '');
    $('extract-open-folder').hidden = false;
  });
  $('extract-open-folder').addEventListener('click', async function () {
    // v1.3.1: sempre abre a pasta extracoes; se o CSV existir, revela o arquivo.
    var r = await api.openExtractFolder();
    if (r && !r.ok) $('extract-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || 'erro');
  });
  $('extract-open-releases').addEventListener('click', function () {
    if (extractState.status) api.openLink(extractState.status.releasesUrl);
  });
  $('extract-open-dotnet').addEventListener('click', function () {
    if (extractState.status) api.openLink(extractState.status.dotnetUrl);
  });

  /* ---------- Extração de diálogos (v1.3, retoc + repak + UE4TextExtractor) ---------- */
  var lastDialoguesCsvDir = null;
  var dialoguesState = { status: null };

  function fmtGB(bytes) {
    if (bytes == null) return '?';
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  }

  function refreshDialoguesStatus(preserveStatus) {
    api.dialogueStatus().then(function (st) {
      if (!st || !st.ok) {
        if (!preserveStatus) $('dialogues-tools-status').textContent = 'Não consegui verificar as ferramentas de diálogo: ' + ((st && st.error) || 'erro');
        return;
      }
      dialoguesState.status = st;
      var t = st.tools || {};
      var names = { retoc: 'retoc', repak: 'repak', textextractor: 'UE4TextExtractor' };
      var parts = Object.keys(names).map(function (id) {
        var tool = t[id] || {};
        return esc(names[id]) + ' v' + esc(tool.version || '?') + (tool.found ? ' ✓' : ' ✗');
      });
      if (!preserveStatus) {
        $('dialogues-tools-status').innerHTML = 'Ferramentas de diálogo: <b>' + parts.join(' · ') + '</b>' +
          (st.allFound ? ' (já vêm dentro do aplicativo)' : ' — falta uma ou mais, veja os botões de download abaixo.');
      }
      $('dialogues-help').hidden = st.allFound;
      if (st.gameSize) {
        $('dialogues-disk-warning').hidden = false;
        $('dialogues-disk-warning').textContent = '⚠ Atenção ao espaço em disco: esta extração cria intermediários grandes (o .pak legado + a pasta desempacotada, juntos ~' + fmtGB(st.gameSize * 2) + ' para este jogo de ' + fmtGB(st.gameSize) + '). Depois de extrair, apague-os com o botão "Limpar arquivos intermediários" — o CSV final fica guardado.';
      }
      if (!st.scanned) {
        $('dialogues-btn').disabled = true;
        if (!preserveStatus) $('dialogues-status').textContent = 'Escaneie um jogo em Jogo e scan para liberar a extração de diálogos.';
      } else if (!st.supported) {
        $('dialogues-btn').disabled = true;
        if (!preserveStatus) $('dialogues-status').textContent = 'Este jogo é ' + st.engine + ' — a extração de diálogos só funciona para jogos Unreal Engine. Veja as ferramentas recomendadas no Relatório.';
      } else {
        $('dialogues-btn').disabled = !st.allFound;
        if (!preserveStatus) {
          $('dialogues-status').textContent = 'Pronto para extrair os diálogos de ' + st.gameName + '.' +
            (st.ioStore ? ' O jogo usa IoStore (.utoc/.ucas): o primeiro passo converte os contêineres para .pak legado.' : ' O jogo usa .pak clássico: o desempacotamento vai direto.') +
            (st.aesRisk ? ' ⚠ Atenção: o scan achou indício de .pak criptografado (AES) — cole a chave no campo acima se tiver uma.' : '') +
            ' A extração pode levar vários minutos num jogo grande.';
        }
      }
      // O botão de abrir a pasta funciona sempre (v1.3.1): com CSV ele
      // revela o arquivo, sem CSV ele abre a pasta extracoes.
      $('dialogues-open-folder').hidden = false;
      $('dialogues-cleanup').hidden = false;
      if (st.lastDialogues && !$('dialogues-result').dataset.errorCard) {
        lastDialoguesCsvDir = st.lastDialogues.csvPath.replace(/[^\\/]+$/, '');
        $('dialogues-result').innerHTML = '<div class="stat"><b>' + st.lastDialogues.total + '</b><span>textos de diálogo extraídos na última vez (' + st.lastDialogues.files + ' arquivo(s))</span></div>' +
          '<p class="muted">Última extração: ' + esc(st.lastDialogues.gameName) + ' · ' + new Date(st.lastDialogues.extractedAt).toLocaleString('pt-BR') +
          '<br>CSV: <code>' + esc(st.lastDialogues.csvPath) + '</code></p>';
      }
    });
  }

  api.onDialogueProgress(function (p) {
    // Sem contagem real por fase: indeterminado + texto da fase.
    setProgress('dialogues-progress-wrap', 'dialogues-progress-bar', p.phase === 'done' ? 100 : null);
    if (p.message) $('dialogues-status').textContent = p.message;
  });

  $('dialogues-btn').addEventListener('click', async function () {
    if (!state.folder) return;
    $('dialogues-btn').disabled = true;
    setProgress('dialogues-progress-wrap', 'dialogues-progress-bar', null);
    $('dialogues-result').innerHTML = ''; delete $('dialogues-result').dataset.errorCard;
    $('dialogues-open-folder').hidden = true;
    $('dialogues-cleanup').hidden = true;
    $('dialogues-status').textContent = 'Iniciando a extração de diálogos…';
    var aesKey = ($('dialogues-aes-key').value || '').trim();
    var res = await api.extractDialogues(state.folder, aesKey);
    setProgress('dialogues-progress-wrap', 'dialogues-progress-bar', res.ok ? 100 : null);
    $('dialogues-btn').disabled = false;
    if (!res.ok) {
      $('dialogues-status').textContent = '❌ ' + (res.message || 'A extração de diálogos falhou.');
      if (res.kind === 'missing-tool') $('dialogues-help').hidden = false;
      // v1.3.1: o erro fica registrado no cartão de resultado (com o log
      // e o botão de copiar) e o refresh NÃO apaga a mensagem de erro.
      // A pasta de trabalho é mantida após a falha, para diagnóstico.
      renderErrorCard($('dialogues-result'), res, 'dialogues');
      refreshDialoguesStatus(true);
      return;
    }
    lastDialoguesCsvDir = res.csvPath.replace(/[^\\/]+$/, '');
    $('dialogues-status').textContent = '✓ Extração de diálogos concluída: ' + res.total + ' texto(s) em ' + res.files + ' arquivo(s). Próximo passo: preencha a coluna Translation do CSV (ou guarde para quem for traduzir) e confira no Projeto, cartão 2.' +
      ((res.failedFolders && res.failedFolders.length) ? ' (' + res.failedFolders.length + ' pasta(s) pulada(s) — ver abaixo.)' : '');
    var audioSkipped = (res.skippedFolders || []).filter(function (f) { return f.reason === 'audio'; });
    $('dialogues-result').innerHTML = '<div class="stat-grid">' +
      '<div class="stat"><b>' + res.total + '</b><span>textos de diálogo</span></div>' +
      '<div class="stat"><b>' + res.files + '</b><span>arquivos .uasset</span></div>' +
      '<div class="stat"><b>CSV</b><span>' + esc(res.csvPath.split(/[\\/]/).pop()) + '</span></div>' +
      '</div>' +
      '<p>Arquivo: <code>' + esc(res.csvPath) + '</code></p>' +
      (res.samples && res.samples.length
        ? '<p class="muted">Amostras: ' + res.samples.slice(0, 3).map(function (s) { return '“' + esc(String(s).slice(0, 80)) + '”'; }).join(' · ') + '</p>'
        : '') +
      // v1.3.2: pastas de áudio são puladas de propósito (não têm texto)
      // e pastas que quebraram na leitura são listadas — os textos
      // delas não entraram no CSV, mas os das outras pastas sim.
      (audioSkipped.length
        ? '<p class="muted">🎵 Pastas de áudio puladas (não têm texto para traduzir): ' + audioSkipped.map(function (f) { return esc(f.rel); }).join(', ') + '.</p>'
        : '') +
      ((res.failedFolders && res.failedFolders.length)
        ? '<div class="risk"><b>⚠ ' + res.failedFolders.length + ' pasta(s) falharam e foram puladas — os textos delas não entraram no CSV:</b><br>' +
          res.failedFolders.map(function (f) { return esc(f.folder) + (f.code != null ? ' (código ' + esc(String(f.code)) + ')' : ''); }).join('<br>') +
          '<br>Os textos das outras pastas foram extraídos normalmente. Se quiser, guarde os detalhes com o botão abaixo.</div>' +
          (res.log ? '<p><button class="btn" id="dialogues-copy-partial">📋 Copiar detalhes</button></p>' : '')
        : '') +
      '<p class="muted">Os arquivos intermediários (o .pak legado e a pasta desempacotada) continuam no disco — apague-os com o botão de limpeza quando não precisar mais deles.</p>';
    var copyPartial = document.getElementById('dialogues-copy-partial');
    if (copyPartial) {
      copyPartial.addEventListener('click', async function () {
        var txt = 'Extração de diálogos concluída com pastas puladas.\nPastas que falharam:\n' +
          (res.failedFolders || []).map(function (f) { return '- ' + f.folder + (f.code != null ? ' (código ' + f.code + ')' : ''); }).join('\n') +
          '\n\n' + (res.log || '');
        var r = await api.copyText(txt);
        copyPartial.textContent = (r && r.ok) ? '✓ Copiado!' : 'Não consegui copiar — selecione o texto acima.';
      });
    }
    $('dialogues-open-folder').hidden = false;
    $('dialogues-cleanup').hidden = false;
  });
  $('dialogues-open-folder').addEventListener('click', async function () {
    // v1.3.1: sempre abre a pasta extracoes; se o CSV existir, revela o arquivo.
    var r = await api.openDialoguesFolder();
    if (r && !r.ok) $('dialogues-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || 'erro');
  });
  $('dialogues-cleanup').addEventListener('click', async function () {
    if (!state.folder) return;
    $('dialogues-status').textContent = 'Apagando os arquivos intermediários…';
    var res = await api.cleanupDialogues(state.folder);
    if (!res.ok) { $('dialogues-status').textContent = 'Não consegui apagar os intermediários: ' + (res.error || 'erro'); return; }
    $('dialogues-status').textContent = '✓ Intermediários apagados (' + fmtGB(res.freed) + ' liberados).' +
      ((res.kept && res.kept.length) ? ' ' + res.kept.length + ' arquivo(s) .csv mantido(s) — a limpeza nunca apaga CSV.' : ' O CSV de diálogos continua guardado.');
    $('dialogues-cleanup').hidden = true;
  });
  $('dialogues-open-retoc').addEventListener('click', function () {
    if (dialoguesState.status) api.openLink(dialoguesState.status.releases.retoc);
  });
  $('dialogues-open-repak').addEventListener('click', function () {
    if (dialoguesState.status) api.openLink(dialoguesState.status.releases.repak);
  });
  $('dialogues-open-textextractor').addEventListener('click', function () {
    if (dialoguesState.status) api.openLink(dialoguesState.status.releases.textextractor);
  });

  /* ---------- Varredura profunda (v1.4, módulo deepscan.js) ---------- */
  var lastDeepScanCsvDir = null;
  var deepScanState = { status: null };

  function refreshDeepScanStatus(preserveStatus) {
    api.deepScanStatus().then(function (st) {
      if (!st || !st.ok) {
        if (!preserveStatus) $('deepscan-tools-status').textContent = 'Não consegui verificar a varredura profunda: ' + ((st && st.error) || 'erro');
        return;
      }
      deepScanState.status = st;
      if (!preserveStatus) {
        $('deepscan-tools-status').innerHTML = st.unpackedExists
          ? '✓ Pasta desempacotada já existe (' + st.unpackedAssetCount + ' arquivo(s) .uasset/.uexp/.umap) — a varredura vai reutilizar os arquivos, sem desempacotar de novo.'
          : 'A pasta desempacotada ainda não existe — a varredura vai desempacotar o jogo primeiro (mesmos passos da extração de diálogos).';
      }
      if (!st.scanned) {
        $('deepscan-btn').disabled = true;
        if (!preserveStatus) $('deepscan-status').textContent = 'Escaneie um jogo em Jogo e scan para liberar a varredura profunda.';
      } else if (!st.supported) {
        $('deepscan-btn').disabled = true;
        if (!preserveStatus) $('deepscan-status').textContent = 'Este jogo é ' + st.engine + ' — a varredura profunda só funciona para jogos Unreal Engine. Veja as ferramentas recomendadas no Relatório.';
      } else {
        $('deepscan-btn').disabled = false;
        if (!preserveStatus) {
          $('deepscan-status').textContent = 'Pronto para varrer os arquivos de ' + st.gameName + '.' +
            (st.unpackedExists ? ' A pasta desempacotada já existe — a varredura começa direto.' : ' O jogo será desempacotado primeiro (isso pode levar vários minutos num jogo grande).') +
            ' A varredura pode levar vários minutos num jogo grande.';
        }
      }
      // O botão de abrir a pasta funciona sempre (v1.3.1): com CSV ele
      // revela o arquivo, sem CSV ele abre a pasta extracoes.
      $('deepscan-open-folder').hidden = false;
      if (st.lastDeepScan && !$('deepscan-result').dataset.errorCard) {
        lastDeepScanCsvDir = st.lastDeepScan.csvPath.replace(/[^\\/]+$/, '');
        $('deepscan-result').innerHTML = '<div class="stat"><b>' + st.lastDeepScan.totalDialogue + '</b><span>fala(s) provável(is) na última varredura (' + st.lastDeepScan.totalFiles + ' arquivo(s) lido(s))</span></div>' +
          '<p class="muted">Última varredura: ' + esc(st.lastDeepScan.gameName) + ' · ' + new Date(st.lastDeepScan.extractedAt).toLocaleString('pt-BR') +
          '<br>CSV: <code>' + esc(st.lastDeepScan.csvPath) + '</code></p>';
      }
    });
  }

  api.onDeepScanProgress(function (p) {
    var pct = null;
    if (p.phase === 'scanning' && p.total) pct = (p.done / p.total) * 100;
    else if (p.phase === 'done') pct = 100;
    setProgress('deepscan-progress-wrap', 'deepscan-progress-bar', pct);
    if (p.message) $('deepscan-status').textContent = p.message;
  });

  $('deepscan-btn').addEventListener('click', async function () {
    if (!state.folder) return;
    $('deepscan-btn').disabled = true;
    setProgress('deepscan-progress-wrap', 'deepscan-progress-bar', null);
    $('deepscan-result').innerHTML = ''; delete $('deepscan-result').dataset.errorCard;
    $('deepscan-open-folder').hidden = true;
    $('deepscan-status').textContent = 'Iniciando a varredura profunda…';
    var res = await api.runDeepScan(state.folder);
    setProgress('deepscan-progress-wrap', 'deepscan-progress-bar', res.ok ? 100 : null);
    $('deepscan-btn').disabled = false;
    if (!res.ok) {
      $('deepscan-status').textContent = '❌ ' + (res.message || 'A varredura profunda falhou.');
      // v1.3.1: o erro fica registrado no cartão de resultado (com o log
      // e o botão de copiar) e o refresh NÃO apaga a mensagem de erro.
      renderErrorCard($('deepscan-result'), res, 'deepscan');
      refreshDeepScanStatus(true);
      return;
    }
    lastDeepScanCsvDir = res.csvPath.replace(/[^\\/]+$/, '');
    $('deepscan-status').textContent = '✓ Varredura profunda concluída: ' + res.totalFiles + ' arquivo(s) lido(s), ' + res.totalStrings + ' strings, ' + res.totalDialogue + ' fala(s) provável(is).' +
      (res.reused ? ' (pasta desempacotada reutilizada.)' : '');
    var topRows = (res.topFiles || []).map(function (f) {
      return '<tr><td><code>' + esc(f.arquivo) + '</code></td><td>' + f.dialogue + '</td><td>' + f.total + '</td>' +
        '<td class="sample">' + (f.samples || []).slice(0, 2).map(function (s) { return '“' + esc(String(s).slice(0, 80)) + '”'; }).join('<br>') + '</td></tr>';
    }).join('');
    $('deepscan-result').innerHTML = '<div class="stat-grid">' +
      '<div class="stat"><b>' + res.totalFiles + '</b><span>arquivos lidos</span></div>' +
      '<div class="stat"><b>' + res.totalStrings + '</b><span>strings legíveis</span></div>' +
      '<div class="stat"><b>' + res.totalDialogue + '</b><span>falas prováveis</span></div>' +
      '</div>' +
      '<p>Arquivo: <code>' + esc(res.csvPath) + '</code></p>' +
      (res.skippedAudioFiles
        ? '<p class="muted">🎵 ' + res.skippedAudioFiles + ' arquivo(s) de áudio pulado(s) (WwiseAudio — áudio não tem texto para traduzir).</p>'
        : '') +
      ((res.topFiles && res.topFiles.length)
        ? '<h3>📁 Arquivos com mais falas prováveis</h3>' +
          '<div style="overflow:auto;max-height:300px"><table><thead><tr><th>Arquivo</th><th>Falas</th><th>Strings</th><th>Amostras</th></tr></thead><tbody>' +
          topRows + '</tbody></table></div>'
        : '<p class="muted">Nenhum arquivo tinha texto legível.</p>') +
      ((res.looseFiles && res.looseFiles.length)
        ? '<h3>📄 Arquivos de dados soltos na pasta desempacotada</h3><ul>' +
          res.looseFiles.slice(0, 10).map(function (f) { return '<li><code>' + esc(f.arquivo) + '</code> (' + esc(f.sizeHuman) + ')</li>'; }).join('') +
          (res.looseFiles.length > 10 ? '<li class="muted">…e mais ' + (res.looseFiles.length - 10) + ' arquivo(s) — veja o CSV.</li>' : '') + '</ul>'
        : '') +
      ((res.unreadable && res.unreadable.length)
        ? '<p class="muted">⚠ ' + res.unreadable.length + ' arquivo(s) não puderam ser lidos e ficaram de fora da contagem.</p>'
        : '') +
      '<div class="risk"><b>Conclusão:</b> ' + esc(res.conclusion || '') + '</div>' +
      '<p class="muted">Próximo passo: guarde o CSV de strings — os arquivos do topo indicam onde o diálogo mora de fato — ou rode o cartão 💬 aqui na tela do Unreal para extrair as falas completas.</p>';
    $('deepscan-open-folder').hidden = false;
  });
  $('deepscan-open-folder').addEventListener('click', async function () {
    // v1.3.1: sempre abre a pasta extracoes; se o CSV existir, revela o arquivo.
    var r = await api.openDeepScanFolder();
    if (r && !r.ok) $('deepscan-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || 'erro');
  });

  /* ---------- Extrair diálogos para traduzir (v1.5, módulo translate.js) ---------- */
  var lastTranslationCsvDir = null;
  var translateState = { status: null };

  function refreshTranslateStatus(preserveStatus) {
    api.translateStatus().then(function (st) {
      if (!st || !st.ok) {
        if (!preserveStatus) $('translate-tools-status').textContent = 'Não consegui verificar a extração para tradução: ' + ((st && st.error) || 'erro');
        return;
      }
      translateState.status = st;
      if (!preserveStatus) {
        $('translate-tools-status').innerHTML = st.unpackedExists
          ? '✓ Pasta desempacotada já existe (' + st.unpackedAssetCount + ' arquivo(s) .uasset/.uexp/.umap) — a extração vai reutilizar os arquivos, sem desempacotar de novo.'
          : 'A pasta desempacotada ainda não existe — a extração vai desempacotar o jogo primeiro (mesmos passos da extração de diálogos).';
      }
      if (!st.scanned) {
        $('translate-btn').disabled = true;
        if (!preserveStatus) $('translate-status').textContent = 'Escaneie um jogo em Jogo e scan para liberar a extração para tradução.';
      } else if (!st.supported) {
        $('translate-btn').disabled = true;
        if (!preserveStatus) $('translate-status').textContent = 'Este jogo é ' + st.engine + ' — a extração para tradução só funciona para jogos Unreal Engine. Veja as ferramentas recomendadas no Relatório.';
      } else {
        $('translate-btn').disabled = false;
        if (!preserveStatus) {
          $('translate-status').textContent = 'Pronto para extrair os diálogos de ' + st.gameName + ' para traduzir.' +
            (st.unpackedExists ? ' A pasta desempacotada já existe — a extração começa direto.' : ' O jogo será desempacotado primeiro (isso pode levar vários minutos num jogo grande).') +
            ' A extração pode levar vários minutos num jogo grande.';
        }
      }
      // O botão de abrir a pasta funciona sempre (v1.3.1): com CSV ele
      // revela o arquivo, sem CSV ele abre a pasta extracoes.
      $('translate-open-folder').hidden = false;
      if (st.lastTranslation && !$('translate-result').dataset.errorCard) {
        lastTranslationCsvDir = st.lastTranslation.csvPath.replace(/[^\\/]+$/, '');
        $('translate-result').innerHTML = '<div class="stat"><b>' + st.lastTranslation.total + '</b><span>fala(s) na última extração para tradução (' + st.lastTranslation.totalEn + ' em inglês, ' + st.lastTranslation.totalFr + ' em francês)</span></div>' +
          '<p class="muted">Última extração: ' + esc(st.lastTranslation.gameName) + ' · ' + new Date(st.lastTranslation.extractedAt).toLocaleString('pt-BR') +
          '<br>CSV: <code>' + esc(st.lastTranslation.csvPath) + '</code></p>';
      }
    });
  }

  api.onTranslationProgress(function (p) {
    var pct = null;
    if (p.phase === 'extracting' && p.total) pct = (p.done / p.total) * 100;
    else if (p.phase === 'done') pct = 100;
    setProgress('translate-progress-wrap', 'translate-progress-bar', pct);
    if (p.message) $('translate-status').textContent = p.message;
  });

  $('translate-btn').addEventListener('click', async function () {
    if (!state.folder) return;
    $('translate-btn').disabled = true;
    setProgress('translate-progress-wrap', 'translate-progress-bar', null);
    $('translate-result').innerHTML = ''; delete $('translate-result').dataset.errorCard;
    $('translate-open-folder').hidden = true;
    $('translate-status').textContent = 'Iniciando a extração dos diálogos para traduzir…';
    var res = await api.runTranslation(state.folder);
    setProgress('translate-progress-wrap', 'translate-progress-bar', res.ok ? 100 : null);
    $('translate-btn').disabled = false;
    if (!res.ok) {
      $('translate-status').textContent = '❌ ' + (res.message || 'A extração para tradução falhou.');
      // v1.3.1: o erro fica registrado no cartão de resultado (com o log
      // e o botão de copiar) e o refresh NÃO apaga a mensagem de erro.
      renderErrorCard($('translate-result'), res, 'translate');
      refreshTranslateStatus(true);
      return;
    }
    lastTranslationCsvDir = res.csvPath.replace(/[^\\/]+$/, '');
    flow.extracted = true; setBadge('badge-textos', 'CSV ✓'); updateStepper();
    $('translate-status').textContent = '✓ Extração para tradução concluída: ' + res.total + ' fala(s) (' + res.totalEn + ' em inglês, ' + res.totalFr + ' em francês).' +
      (res.reusedUnpacked ? ' (pasta desempacotada reutilizada.)' : '');
    var sampleRows = (res.samples || []).map(function (s) {
      return '<tr><td><code>' + esc(s.key) + '</code></td><td class="sample">“' + esc(String(s.source).slice(0, 80)) + '”</td><td>' + esc(s.falante || '—') + '</td><td>' + esc(s.cena || '—') + '</td><td>' + esc(s.idioma) + '</td></tr>';
    }).join('');
    $('translate-result').innerHTML = '<div class="stat-grid">' +
      '<div class="stat"><b>' + res.total + '</b><span>falas para traduzir</span></div>' +
      '<div class="stat"><b>' + res.totalEn + '</b><span>em inglês</span></div>' +
      '<div class="stat"><b>' + res.totalFr + '</b><span>em francês</span></div>' +
      '<div class="stat"><b>' + res.deduplicated + '</b><span>repetidas juntadas</span></div>' +
      '</div>' +
      '<p>Arquivo: <code>' + esc(res.csvPath) + '</code></p>' +
      '<p class="muted">Por fonte — CUE_DLG_: ' + res.bySource.cue + ' · grafos GR_/LT_: ' + res.bySource.graph +
      ' · tabelas STB_: ' + res.bySource.stringtable + ' · DataAssets: ' + res.bySource.dataasset +
      ' · arquivos lidos: ' + res.files + '.' +
      (res.uncertainLanguage ? ' ' + res.uncertainLanguage + ' fala(s) com idioma incerto (marcadas en — confira antes de traduzir).' : '') + '</p>' +
      (res.skippedAudioFiles
        ? '<p class="muted">🎵 ' + res.skippedAudioFiles + ' arquivo(s) de áudio pulado(s) (WwiseAudio — áudio não tem texto para traduzir).</p>'
        : '') +
      ((res.samples && res.samples.length)
        ? '<h3>💬 Amostras</h3>' +
          '<div style="overflow:auto;max-height:300px"><table><thead><tr><th>Chave</th><th>Fala (original)</th><th>Falante</th><th>Cena</th><th>Idioma</th></tr></thead><tbody>' +
          sampleRows + '</tbody></table></div>'
        : '') +
      ((res.unreadable && res.unreadable.length)
        ? '<p class="muted">⚠ ' + res.unreadable.length + ' arquivo(s) não puderam ser lidos e ficaram de fora da contagem.</p>'
        : '') +
      '<div class="risk"><b>Conclusão:</b> ' + esc(res.conclusion || '') + '</div>' +
      warningHtml(res) + nextStepHtml(res, 'Preencha a coluna Translation do CSV (ou guarde o CSV para quem for traduzir) e confira no Projeto, cartão 2.');
    $('translate-open-folder').hidden = false;
  });
  $('translate-open-folder').addEventListener('click', async function () {
    // v1.3.1: sempre abre a pasta extracoes; se o CSV existir, revela o arquivo.
    var r = await api.openTranslationFolder();
    if (r && !r.ok) $('translate-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || 'erro');
  });

  /* ---------- Telas por motor (módulo textfiles.js) ----------
     UM padrão genérico para as 5 abas (Unity, Godot, Ren'Py, RPG Maker,
     Texto): a mesma função renderiza qualquer uma, só muda o prefixo
     dos ids. Cada aba tem: linha de status (engine detectada no scan
     vs engine da aba), "Detectar arquivos de texto" (locais prováveis
     + arquivos de texto aberto), "Extrair textos para CSV", "Devolver
     tradução ao jogo" (com backup .bak antes) e "Abrir pasta do CSV"
     (sempre visível, padrão v1.3.1). */
  function skippedHtml(skipped, limits) {
    if (!skipped || !skipped.length) return '';
    var items = skipped.slice(0, 10).map(function (sk) {
      return '<li><code>' + esc(sk.file || sk.key || '') + '</code> — ' + esc(sk.reason || '') + '</li>';
    }).join('');
    return '<div class="risk"><b>⚠ ' + skipped.length + ' arquivo(s)/linha(s) pulado(s)</b>' +
      (limits ? ' (tetos da extração: ' + limits.maxFiles + ' arquivos, ' +
        Math.round(limits.maxBytesPerFile / (1024 * 1024)) + ' MB por arquivo)' : '') +
      ':<ul>' + items + '</ul>' +
      (skipped.length > 10 ? '<p class="muted">…e mais ' + (skipped.length - 10) + ' — lista completa no resumo JSON ao lado do CSV.</p>' : '') +
      '</div>';
  }

  var ENGINE_TABS = [
    { prefix: 'unity', engine: 'Unity' },
    { prefix: 'godot', engine: 'Godot' },
    { prefix: 'renpy', engine: "Ren'Py" },
    { prefix: 'rpgmaker', engine: 'RPG Maker' },
    { prefix: 'texto', engine: null }
  ];
  var textfilesState = { status: null, locations: null };

  function engineTabLabel(prefix) {
    var t = ENGINE_TABS.filter(function (x) { return x.prefix === prefix; })[0];
    return t ? (t.engine || 'Texto genérico') : prefix;
  }

  function renderEngineTab(prefix) {
    var st = textfilesState.status;
    var statusEl = $(prefix + '-status');
    if (!statusEl) return;
    if (!state.folder) {
      statusEl.textContent = 'Escolha a pasta do jogo em Jogo e scan primeiro.';
      $(prefix + '-extract-btn').disabled = true;
      $(prefix + '-apply-btn').disabled = true;
      return;
    }
    var detected = st ? st.engine : null;
    var tabEngine = engineTabLabel(prefix);
    var match = !tabEngine || tabEngine === 'Texto genérico' ||
      (detected && detected.toLowerCase().indexOf(tabEngine.toLowerCase()) >= 0);
    var files = (st && st.files) || [];
    statusEl.innerHTML = 'Engine detectada: <b>' + esc(detected || 'ainda não detectada') + '</b> · esta aba é para <b>' + esc(tabEngine) + '</b>' +
      (detected ? (match ? ' — ✓ combina com o jogo.' : ' — ⚠ o jogo não parece ser ' + esc(tabEngine) + ', mas os arquivos de texto soltos dele aparecem aqui do mesmo jeito.') : '') +
      (files.length ? '<br>' + files.length + ' arquivo(s) de texto aberto encontrado(s).' : '<br>Nenhum arquivo de texto aberto encontrado nesta pasta.') +
      ((st && st.skipped && st.skipped.length)
        ? '<br><span class="warn">⚠ ' + st.skipped.length + ' arquivo(s) ficaram de fora pelos tetos (' +
          (st.limits ? st.limits.maxFiles + ' arquivos, ' + Math.round(st.limits.maxBytesPerFile / (1024 * 1024)) + ' MB por arquivo' : 'limites da extração') +
          ') — a lista aparece ao detectar/extrair.</span>' : '');
    $(prefix + '-extract-btn').disabled = !files.length;
    $(prefix + '-apply-btn').disabled = !(st && st.lastTextExtraction && st.lastTextExtraction.gameFolder === state.folder);
    if (st && st.lastTextExtraction && st.lastTextExtraction.gameFolder === state.folder &&
        !$(prefix + '-result').dataset.errorCard &&
        !$(prefix + '-result').dataset.keepResult) {
      $(prefix + '-result').innerHTML = '<div class="stat"><b>' + st.lastTextExtraction.total + '</b><span>textos extraídos na última vez</span></div>' +
        '<p class="muted">Última extração: ' + esc(st.lastTextExtraction.gameName) + ' · ' + new Date(st.lastTextExtraction.extractedAt).toLocaleString('pt-BR') +
        '<br>CSV: <code>' + esc(st.lastTextExtraction.csvPath) + '</code></p>';
    }
  }

  function refreshTextfilesStatus() {
    api.textfilesStatus().then(function (st) {
      if (!st || !st.ok) return;
      textfilesState.status = st;
      ENGINE_TABS.forEach(function (t) { renderEngineTab(t.prefix); });
    });
  }

  function detectEngineTab(prefix) {
    if (!state.folder) return;
    $(prefix + '-status').textContent = 'Detectando a engine e os arquivos de texto…';
    $(prefix + '-locations').innerHTML = '';
    api.detectGame(state.folder).then(function (det) {
      if (!det || !det.ok) {
        $(prefix + '-status').textContent = 'Não consegui detectar a engine: ' + ((det && det.error) || 'erro');
        return;
      }
      textfilesState.locations = det.locations || [];
      var locs = textfilesState.locations;
      $(prefix + '-locations').innerHTML = locs.length
        ? '<h3>📍 Onde o texto provavelmente mora</h3><ul>' +
          locs.map(function (l) { return '<li><b>' + esc(l.kind) + ':</b> <code>' + esc(l.path) + '</code><br><span class="muted">' + esc(l.detail || '') + '</span></li>'; }).join('') +
          '</ul>'
        : '<p class="muted">Nenhum local de texto conhecido encontrado nesta pasta.</p>';
      return api.textfilesStatus();
    }).then(function (st) {
      if (!st || !st.ok) return;
      textfilesState.status = st;
      var files = st.files || [];
      $(prefix + '-result').innerHTML = files.length
        ? '<h3>📄 Arquivos de texto aberto (' + files.length + ')</h3>' +
          '<div style="overflow:auto;max-height:300px"><table><thead><tr><th>Arquivo</th><th>Formato</th><th>Tamanho</th></tr></thead><tbody>' +
          files.map(function (f) { return '<tr><td><code>' + esc(f.file) + '</code></td><td>' + esc(f.format) + '</td><td>' + esc(String(f.size)) + ' B</td></tr>'; }).join('') +
          '</tbody></table></div>'
        : '<p class="muted">Nenhum arquivo de texto aberto (JSON, CSV, XML, PO, Ren\'Py, Godot, TXT ou INI) nesta pasta.</p>';
      $(prefix + '-result').innerHTML += skippedHtml(st.skipped, st.limits);
      renderEngineTab(prefix);
    });
  }

  function refreshEngineTab(prefix) {
    if (!textfilesState.status) { refreshTextfilesStatus(); return; }
    renderEngineTab(prefix);
  }

  api.onTextfilesProgress(function (p) {
    ENGINE_TABS.forEach(function (t) {
      var wrap = $(t.prefix + '-progress-wrap');
      var bar = $(t.prefix + '-progress-bar');
      if (!wrap || !bar) return;
      setProgress(t.prefix + '-progress-wrap', t.prefix + '-progress-bar', p.phase === 'done' ? 100 : null);
      if (p.message) $(t.prefix + '-status').textContent = p.message;
    });
  });

  ENGINE_TABS.forEach(function (t) {
    $(t.prefix + '-detect-btn').addEventListener('click', function () { detectEngineTab(t.prefix); });
    $(t.prefix + '-extract-btn').addEventListener('click', async function () {
      if (!state.folder) return;
      $(t.prefix + '-extract-btn').disabled = true;
      setProgress(t.prefix + '-progress-wrap', t.prefix + '-progress-bar', null);
      $(t.prefix + '-result').innerHTML = ''; delete $(t.prefix + '-result').dataset.errorCard;
      $(t.prefix + '-status').textContent = 'Extraindo os textos para CSV…';
      var res = await api.runTextfiles(state.folder);
      setProgress(t.prefix + '-progress-wrap', t.prefix + '-progress-bar', res.ok ? 100 : null);
      $(t.prefix + '-extract-btn').disabled = false;
      if (!res.ok) {
        $(t.prefix + '-status').textContent = '❌ ' + (res.message || 'A extração falhou.');
        renderErrorCard($(t.prefix + '-result'), res, 'textfiles-' + t.prefix);
        refreshTextfilesStatus();
        return;
      }
      flow.extracted = true; setBadge('badge-textos', 'CSV ✓'); updateStepper();
      $(t.prefix + '-status').textContent = '✓ Extração concluída: ' + res.total + ' texto(s) em ' + res.files.length + ' arquivo(s). Próximo passo: preencha a coluna Translation do CSV e use "Devolver tradução ao jogo" nesta aba.';
      $(t.prefix + '-result').innerHTML = '<div class="stat-grid">' +
        '<div class="stat"><b>' + res.total + '</b><span>textos extraídos</span></div>' +
        '<div class="stat"><b>CSV</b><span>' + esc(res.csvPath.split(/[\\/]/).pop()) + '</span></div>' +
        '</div><p>Arquivo: <code>' + esc(res.csvPath) + '</code></p>' +
        warningHtml(res) + nextStepHtml(res) +
        skippedHtml(res.skipped, res.limits);
      refreshTextfilesStatus();
    });
    $(t.prefix + '-apply-btn').addEventListener('click', async function () {
      if (!state.folder) return;
      $(t.prefix + '-apply-btn').disabled = true;
      $(t.prefix + '-status').textContent = 'Devolvendo a tradução ao jogo (com backup .bak antes)…';
      var res = await api.applyTextfiles(state.folder);
      $(t.prefix + '-apply-btn').disabled = false;
      if (!res.ok) {
        if (res.warning || res.kind === 'nothing-applied') {
          // 0 aplicadas: aviso claro, nunca ✓.
          $(t.prefix + '-status').textContent = '⚠ ' + (res.message || 'Nenhuma tradução foi devolvida (0 linhas aplicadas).');
          $(t.prefix + '-result').dataset.errorCard = '1';
          $(t.prefix + '-result').innerHTML =
            '<div class="risk"><b>⚠ Nada foi devolvido ao jogo (0 linhas aplicadas).</b><br>' +
            esc(res.message || '') + '</div>' + skippedHtml(res.skipped, null);
          return;
        }
        $(t.prefix + '-status').textContent = '❌ ' + (res.message || 'A devolução falhou.');
        renderErrorCard($(t.prefix + '-result'), res, 'textfiles-' + t.prefix);
        return;
      }
      delete $(t.prefix + '-result').dataset.errorCard;
      $(t.prefix + '-status').textContent = '✓ Tradução devolvida: ' + res.applied + ' texto(s) em ' + res.filesChanged.length + ' arquivo(s). Os originais foram copiados para backup .bak antes. Próximo passo: abra o jogo e confira os textos.';
      $(t.prefix + '-result').innerHTML = '<div class="stat-grid">' +
        '<div class="stat"><b>' + res.applied + '</b><span>textos devolvidos</span></div>' +
        '<div class="stat"><b>' + res.filesChanged.length + '</b><span>arquivos alterados</span></div>' +
        '</div>' +
        (res.backups && res.backups.length ? '<p class="muted">Backups .bak em: <code>' + esc(res.backups[0].replace(/[^\\/]+$/, '')) + '</code></p>' : '') +
        nextStepHtml(res) + skippedHtml(res.skipped, null);
    });
    $(t.prefix + '-open-folder').addEventListener('click', async function () {
      var r = await api.openTextfilesFolder();
      if (r && !r.ok) $(t.prefix + '-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || 'erro');
    });
  });

  /* ---------- Configuração (módulo toolmanager.js) ---------- */
  var toolsState = { status: null };

  function familyLabel(f) {
    return { unreal: 'Unreal', unity: 'Unity', godot: 'Godot', renpy: "Ren'Py", rpgmaker: 'RPG Maker', generic: 'Outras' }[f] || f || '—';
  }

  function refreshToolsStatus() {
    api.toolsStatus().then(function (st) {
      if (!st || !st.ok) {
        $('tools-status').textContent = 'Não consegui listar as ferramentas: ' + ((st && st.error) || 'erro');
        return;
      }
      toolsState.status = st;
      var installed = st.tools.filter(function (t) { return t.installed; }).length;
      $('tools-status').textContent = installed + ' de ' + st.tools.length + ' ferramentas instaladas · pasta: ' + st.toolsDir;
      $('tools-body').innerHTML = '<div style="overflow:auto;max-height:420px"><table><thead><tr><th>Ferramenta</th><th>Para que serve</th><th>Família</th><th>Licença</th><th>Versão instalada</th><th>Caminho</th><th>Ações</th></tr></thead><tbody>' +
        st.tools.map(function (t) {
          var actions = '';
          if (t.autoDownload) actions += '<button class="btn" data-tools-download="' + esc(t.id) + '">⬇ Baixar da release oficial</button>';
          else actions += '<button class="btn" data-tools-link="' + esc(t.id) + '">🌐 Página oficial (download manual)</button>';
          actions += '<button class="btn" data-tools-install="' + esc(t.id) + '">📂 Instalar de um ZIP local</button>';
          if (t.installed) actions += '<button class="btn" data-tools-remove="' + esc(t.id) + '">🗑 Remover</button>';
          return '<tr><td><b>' + esc(t.name) + '</b>' + (t.notes ? '<br><span class="muted">' + esc(t.notes) + '</span>' : '') +
            ((t.prerequisites || []).map(function (p) {
              return '<br><span class="muted">Pré-requisito: ' + esc(p.name) + ' — ' + esc(p.note || 'só se pedir ao abrir') + '</span> ' +
                '<button class="btn" data-tools-prereq="' + esc(p.url) + '">🌐 Página oficial Microsoft</button>';
            }).join('')) + '</td>' +
            '<td>' + esc(t.purpose || '—') + '</td>' +
            '<td>' + esc(familyLabel(t.family)) + '</td>' +
            '<td>' + esc(t.license || '—') + '</td>' +
            '<td>' + (t.installed ? esc(t.version || 'não verificada') : '<span class="warn">faltando</span>') + '</td>' +
            '<td><code>' + esc(t.exePath || '—') + '</code></td>' +
            '<td>' + actions + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      // Liga os botões da tabela (a tabela é recriada a cada refresh).
      document.querySelectorAll('[data-tools-download]').forEach(function (b) {
        b.addEventListener('click', async function () {
          var id = b.getAttribute('data-tools-download');
          b.disabled = true;
          setProgress('tools-progress-wrap', 'tools-progress-bar', null);
          $('tools-status').textContent = 'Baixando da release oficial… (pode demorar um pouco)';
          var res = await api.downloadTool(id);
          setProgress('tools-progress-wrap', 'tools-progress-bar', res.ok ? 100 : null);
          b.disabled = false;
          if (!res.ok) $('tools-status').textContent = '❌ ' + (res.message || 'O download falhou.');
          else $('tools-status').textContent = '✓ ' + id + ' instalado' + (res.version ? ' (versão ' + res.version + ')' : ' (versão não verificada)') + '. Próximo passo: volte à tela do motor e rode a extração.';
          refreshToolsStatus();
        });
      });
      document.querySelectorAll('[data-tools-link]').forEach(function (b) {
        b.addEventListener('click', function () {
          var t = (toolsState.status.tools || []).filter(function (x) { return x.id === b.getAttribute('data-tools-link'); })[0];
          if (t) api.openLink(t.releasesUrl || t.homepage);
        });
      });
      document.querySelectorAll('[data-tools-prereq]').forEach(function (b) {
        b.addEventListener('click', function () { api.openLink(b.getAttribute('data-tools-prereq')); });
      });
      document.querySelectorAll('[data-tools-install]').forEach(function (b) {
        b.addEventListener('click', async function () {
          var res = await api.installToolLocal(b.getAttribute('data-tools-install'));
          if (res && res.canceled) return;
          if (res && !res.ok) $('tools-status').textContent = '❌ ' + (res.message || 'A instalação falhou.');
          else $('tools-status').textContent = '✓ Ferramenta instalada de um ZIP local. Próximo passo: confira na lista se ela aparece como instalada e volte à tela do motor.';
          refreshToolsStatus();
        });
      });
      document.querySelectorAll('[data-tools-remove]').forEach(function (b) {
        b.addEventListener('click', async function () {
          var id = b.getAttribute('data-tools-remove');
          if (!window.confirm('Remover a ferramenta ' + id + '? A pasta tools dela será apagada.')) return;
          var res = await api.removeTool(id);
          if (res && !res.ok) $('tools-status').textContent = '❌ ' + (res.message || 'Não consegui remover.');
          else $('tools-status').textContent = '✓ Ferramenta removida.';
          refreshToolsStatus();
        });
      });
    });
  }

  api.onToolsProgress(function (p) {
    setProgress('tools-progress-wrap', 'tools-progress-bar', p.phase === 'done' ? 100 : null);
    if (p.message) $('tools-status').textContent = p.message;
  });

  $('tools-refresh').addEventListener('click', refreshToolsStatus);
  $('tools-open-folder').addEventListener('click', async function () {
    var r = await api.openToolsFolder();
    if (r && !r.ok) $('tools-status').textContent = 'Não consegui abrir a pasta tools: ' + (r.error || 'erro');
  });
  $('steam-path-pick').addEventListener('click', async function () {
    var res = await api.pickFile({ title: 'Escolha a pasta da Steam', directory: true,
      defaultPath: ($('steam-path').value || '').trim() || undefined });
    if (!res || res.canceled || !res.path) return;
    $('steam-path').value = res.path;
    await api.saveSettings({ steamPath: res.path });
    $('tools-status').textContent = '✓ Pasta da Steam salva: ' + res.path + '. Próximo passo: use "Detectar jogos da Steam" em Jogo e scan.';
  });
  $('steam-path-save').addEventListener('click', async function () {
    var v = ($('steam-path').value || '').trim();
    await api.saveSettings({ steamPath: v || null });
    $('tools-status').textContent = v ? '✓ Pasta da Steam salva: ' + v : '✓ Pasta da Steam apagada — o app volta a procurar nos lugares padrão.';
  });

  api.onScanProgress(function (p) {
    if (!p.total) return;
    setProgress('progress-wrap', 'progress-bar', (p.done / p.total) * 100);
    if (p.phase === 'inventario') $('scan-status').textContent = 'Inventário pronto: ' + p.total + ' arquivos. Calculando hashes…';
    else if (p.phase === 'manifesto') $('scan-status').textContent = 'Manifesto SHA-256: ' + p.done + ' de ' + p.total + ' arquivos…';
  });

  /* ---------- Salvar relatórios ---------- */
  async function save(kind, label) {
    $('save-status').textContent = 'Salvando ' + label + '…';
    var res = await api.saveReport(kind);
    if (res.canceled) { $('save-status').textContent = 'Salvamento cancelado.'; return; }
    if (!res.ok) { $('save-status').textContent = 'Erro: ' + (res.error || 'desconhecido'); return; }
    $('save-status').textContent = '✓ ' + label + ' salvo em: ' + res.path;
  }
  $('save-html').addEventListener('click', function () { save('html', 'HTML'); });
  $('save-json').addEventListener('click', function () { save('json', 'JSON'); });
  $('save-md').addEventListener('click', function () { save('md', 'Markdown'); });
  $('save-all').addEventListener('click', async function () {
    $('save-status').textContent = 'Salvando todos os relatórios…';
    var res = await api.saveAllReports();
    if (res.canceled) { $('save-status').textContent = 'Salvamento cancelado.'; return; }
    if (!res.ok) { $('save-status').textContent = 'Erro: ' + (res.error || 'desconhecido'); return; }
    $('save-status').textContent = '✓ Relatórios salvos em: ' + res.dir;
  });

  /* ---------- Manifestos ---------- */
  async function loadManifests() {
    var res = await api.listManifests();
    if (!res.ok) { $('manifest-body').innerHTML = '<p class="status">Erro: ' + esc(res.error || 'desconhecido') + '</p>'; return; }
    if (!res.manifests.length) { $('manifest-body').innerHTML = '<p class="status">Nenhum manifesto ainda — escaneie um jogo primeiro.</p>'; return; }
    $('manifest-body').innerHTML = '<table><thead><tr><th>Jogo</th><th>Último scan</th><th>Arquivos</th></tr></thead><tbody>' +
      res.manifests.map(function (m) {
        return '<tr><td><code>' + esc(m.gameFolder) + '</code></td><td>' + (m.scannedAt ? new Date(m.scannedAt).toLocaleString('pt-BR') : '—') + '</td><td>' + m.files + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  $('manifest-refresh').addEventListener('click', loadManifests);

  /* ---------- Projeto (v3.0.0, mantido na v4.0.0): comparar → checar → gerar instalador ---------- */
  var CSV_FILTERS = [
    { name: 'Arquivos CSV', extensions: ['csv'] },
    { name: 'Todos os arquivos', extensions: ['*'] }
  ];
  function fieldValue(id) { return ($(id).value || '').trim(); }
  function wirePicker(btnId, inputId, opts) {
    $(btnId).addEventListener('click', async function () {
      var res = await api.pickFile(Object.assign({}, opts, {
        defaultPath: fieldValue(inputId) || undefined
      }));
      if (res && !res.canceled && res.path) $(inputId).value = res.path;
    });
  }
  function projectError(statusId, resultId, res, fallback) {
    $(statusId).textContent = '❌ ' + ((res && (res.message || res.error)) || fallback);
    renderErrorCard($(resultId), res || { message: fallback }, resultId.replace('-result', ''));
  }
  function statGrid(items) {
    return '<div class="stat-grid">' + items.map(function (it) {
      return '<div class="stat"><b>' + esc(String(it[0])) + '</b><span>' + esc(it[1]) + '</span></div>';
    }).join('') + '</div>';
  }

  /* 1 · Comparar versões */
  wirePicker('compare-pick-old', 'compare-old', { title: 'Escolha o CSV antigo (já traduzido)', filters: CSV_FILTERS });
  wirePicker('compare-pick-new', 'compare-new', { title: 'Escolha o CSV novo (recém-extraído)', filters: CSV_FILTERS });
  wirePicker('compare-pick-out', 'compare-out', { title: 'Escolha onde salvar o CSV de trabalho', save: true, filters: CSV_FILTERS });
  var lastCompareOut = null;
  $('compare-run').addEventListener('click', async function () {
    var oldCsvPath = fieldValue('compare-old');
    var newCsvPath = fieldValue('compare-new');
    if (!oldCsvPath || !newCsvPath) {
      $('compare-status').textContent = '⚠ Escolha os dois CSVs primeiro: o antigo já traduzido e o novo recém-extraído (botões "Procurar CSV…").';
      return;
    }
    $('compare-run').disabled = true;
    $('compare-status').textContent = 'Comparando os dois CSVs por chave…';
    $('compare-result').innerHTML = '';
    delete $('compare-result').dataset.errorCard;
    var res = await api.compareCsv({
      oldCsvPath: oldCsvPath, newCsvPath: newCsvPath,
      outCsvPath: fieldValue('compare-out') || undefined
    });
    $('compare-run').disabled = false;
    if (!res || !res.ok) { projectError('compare-status', 'compare-result', res, 'A comparação falhou.'); return; }
    var c = res.counts || {};
    lastCompareOut = res.outPath || null;
    if (lastCompareOut) $('compare-out').value = lastCompareOut;
    $('compare-open-out').hidden = !lastCompareOut;
    $('compare-status').textContent = '✓ Comparação concluída: ' + (c.novo || 0) + ' nova(s), ' +
      (c.mudado || 0) + ' mudada(s), ' + (c.igual || 0) + ' igual(is) com a tradução preservada e ' +
      (c.removido || 0) + ' removida(s). Próximo passo: traduza as linhas novas e mudadas do CSV de trabalho e confira no cartão 2.';
    $('compare-result').innerHTML = statGrid([
      [c.novo || 0, 'linhas novas (traduzir)'],
      [c.mudado || 0, 'linhas mudadas (retraduzir)'],
      [c.igual || 0, 'iguais (tradução preservada)'],
      [c.removido || 0, 'removidas do jogo'],
      [c.totalAntigo || 0, 'linhas no CSV antigo'],
      [c.totalNovo || 0, 'linhas no CSV novo']
    ]) +
    '<p>CSV de trabalho: <code>' + esc(res.outPath || '') + '</code></p>' +
    (res.backupPath
      ? '<div class="risk"><b>⚠ Atenção:</b> o CSV de trabalho anterior já tinha tradução preenchida — guardei uma cópia de segurança em <code>' + esc(res.backupPath) + '</code> antes de gerar o novo.</div>'
      : '') +
    warningHtml(res) + nextStepHtml(res) +
    ((res.duplicateKeys && res.duplicateKeys.length)
      ? '<div class="risk"><b>⚠ Chaves duplicadas</b> (a primeira ocorrência foi usada): ' +
        res.duplicateKeys.slice(0, 10).map(function (k) { return '<code>' + esc(k) + '</code>'; }).join(', ') +
        (res.duplicateKeys.length > 10 ? ' …e mais ' + (res.duplicateKeys.length - 10) : '') + '.</div>'
      : '') +
    ((res.removedSamples && res.removedSamples.length)
      ? '<h3>Linhas removidas (amostras — ficaram fora do CSV de trabalho)</h3><ul>' +
        res.removedSamples.slice(0, 10).map(function (r) {
          var label = typeof r === 'string' ? r : ((r.key || '') + (r.source ? ' — “' + String(r.source).slice(0, 80) + '”' : ''));
          return '<li><code>' + esc(label) + '</code></li>';
        }).join('') + '</ul>'
      : '');
    // Encadeia o fluxo: o CSV de trabalho já entra no cartão 2.
    if (lastCompareOut && !fieldValue('glossary-csv')) $('glossary-csv').value = lastCompareOut;
  });
  $('compare-open-out').addEventListener('click', async function () {
    if (!lastCompareOut) return;
    var r = await api.openPath(lastCompareOut.replace(/[^\\/]+$/, ''));
    if (r && !r.ok) $('compare-status').textContent = 'Não consegui abrir a pasta: ' + (r.error || r.message || 'erro');
  });

  /* 2 · Checar tradução */
  wirePicker('glossary-pick-csv', 'glossary-csv', { title: 'Escolha o CSV de tradução para checar', filters: CSV_FILTERS });
  wirePicker('glossary-pick-file', 'glossary-file', {
    title: 'Escolha o glossário (markdown ou CSV)',
    filters: [{ name: 'Glossário', extensions: ['md', 'csv', 'txt'] }, { name: 'Todos os arquivos', extensions: ['*'] }]
  });
  $('glossary-run').addEventListener('click', async function () {
    var csvPath = fieldValue('glossary-csv');
    if (!csvPath) {
      $('glossary-status').textContent = '⚠ Escolha o CSV traduzido primeiro (botão "Procurar CSV…"). O glossário é opcional.';
      return;
    }
    $('glossary-run').disabled = true;
    $('glossary-status').textContent = 'Checando a tradução linha a linha…';
    $('glossary-result').innerHTML = '';
    delete $('glossary-result').dataset.errorCard;
    var res = await api.checkGlossary({
      csvPath: csvPath, glossaryPath: fieldValue('glossary-file') || undefined
    });
    $('glossary-run').disabled = false;
    if (!res || !res.ok) { projectError('glossary-status', 'glossary-result', res, 'A checagem falhou.'); return; }
    var totals = res.totals || {};
    var issues = (res.issues || []).filter(function (i) { return i.count > 0; });
    var issueTotal = issues.reduce(function (acc, i) { return acc + i.count; }, 0);
    $('glossary-status').textContent = issueTotal
      ? '⚠ Checagem concluída: ' + issueTotal + ' problema(s) em ' + issues.length + ' tipo(s). Próximo passo: corrija no CSV e rode a checagem de novo.'
      : '✓ Checagem limpa: nenhum problema encontrado. Próximo passo: siga para o cartão 3 (Gerar instalador).';
    if (!issueTotal) { flow.checked = true; updateStepper(); }
    $('glossary-result').innerHTML = statGrid([
      [totals.linhas || 0, 'linhas no CSV'],
      [totals.traduzidas || 0, 'linhas traduzidas'],
      [totals.vazias || 0, 'linhas vazias']
    ]) + nextStepHtml(res) +
    (issues.length
      ? issues.map(function (issue) {
          var samples = (issue.samples || []).slice(0, 5).map(function (sm) {
            return '<li><code>' + esc(sm.key || '') + '</code>' +
              (sm.source ? ' — original: “' + esc(String(sm.source).slice(0, 80)) + '”' : '') +
              (sm.translation ? ' · tradução: “' + esc(String(sm.translation).slice(0, 80)) + '”' : '') +
              (sm.detail ? '<br><span class="muted">' + esc(sm.detail) + '</span>' : '') + '</li>';
          }).join('');
          return '<div class="risk"><b>' + esc(issue.label || issue.type) + ': ' + issue.count + '</b>' +
            (samples ? '<ul>' + samples + '</ul>' : '') +
            ((issue.samples && issue.samples.length > 5)
              ? '<p class="muted">…e mais ' + (issue.count - 5 > 0 ? (issue.count - 5) : (issue.samples.length - 5)) + ' ocorrência(s) deste tipo.</p>' : '') +
            '</div>';
        }).join('')
      : '<div class="ok-card"><b>✓ Nenhum problema encontrado</b> — placeholders, linhas vazias, duplicadas, restos e glossário conferidos.</div>');
    if (!fieldValue('patch-csv')) $('patch-csv').value = csvPath;
  });

  /* 3 · Gerar instalador */
  wirePicker('patch-pick-folder', 'patch-folder', { title: 'Escolha a pasta do patch', directory: true });
  wirePicker('patch-pick-csv', 'patch-csv', { title: 'Escolha o CSV de tradução (opcional)', filters: CSV_FILTERS });
  wirePicker('patch-pick-game', 'patch-game', { title: 'Escolha a pasta do jogo', directory: true });
  wirePicker('patch-pick-out', 'patch-out', { title: 'Escolha a pasta de saída do instalador', directory: true });
  var lastPatchOut = null;
  function patchArgs() {
    return {
      patchFolder: fieldValue('patch-folder'),
      csvPath: fieldValue('patch-csv') || undefined,
      gameFolder: fieldValue('patch-game') || state.folder || undefined,
      outFolder: fieldValue('patch-out'),
      gameName: fieldValue('patch-game-name') ||
        (state.report ? state.report.gameName : (state.folder ? state.folder.split(/[\\/]/).pop() : '')),
      translator: fieldValue('patch-translator'),
      reviewer: fieldValue('patch-reviewer')
    };
  }
  function patchReportHtml(res) {
    var html = '';
    if (res.fileCount != null || res.totalBytes != null) {
      html += statGrid([
        [res.fileCount || 0, 'arquivos no pacote'],
        [fmtGB(res.totalBytes || 0), 'tamanho total do pacote']
      ]);
    }
    if (res.problems && res.problems.length) {
      html += '<div class="risk"><b>❌ Problemas que impedem o pacote:</b><ul>' +
        res.problems.map(function (pr) { return '<li>' + esc(typeof pr === 'string' ? pr : (pr.message || JSON.stringify(pr))) + '</li>'; }).join('') +
        '</ul></div>';
    }
    if (res.warnings && res.warnings.length) {
      html += '<div class="risk"><b>⚠ Avisos:</b><ul>' +
        res.warnings.map(function (w) { return '<li>' + esc(typeof w === 'string' ? w : (w.message || JSON.stringify(w))) + '</li>'; }).join('') +
        '</ul></div>';
    }
    return html;
  }
  $('patch-validate').addEventListener('click', async function () {
    if (!fieldValue('patch-folder')) {
      $('patch-status').textContent = '⚠ Escolha a pasta do patch primeiro (botão "Procurar pasta…").';
      return;
    }
    $('patch-validate').disabled = true;
    $('patch-status').textContent = 'Validando a pasta do patch (todos os arquivos)…';
    $('patch-result').innerHTML = '';
    delete $('patch-result').dataset.errorCard;
    var res = await api.validatePatch(patchArgs());
    $('patch-validate').disabled = false;
    if (!res) { projectError('patch-status', 'patch-result', res, 'A validação falhou.'); return; }
    var problems = (res.problems || []).length;
    if (!res.ok || problems) {
      $('patch-status').textContent = '⚠ Validação concluída com ' + problems + ' problema(s). Próximo passo: corrija os problemas abaixo e valide de novo antes de gerar o instalador.';
      $('patch-result').innerHTML = patchReportHtml(res) +
        (!problems && res.message ? '<div class="risk">' + esc(res.message) + '</div>' : '');
      return;
    }
    $('patch-status').textContent = '✓ Pacote válido: nenhum problema encontrado. Próximo passo: gere o instalador neste mesmo cartão.';
    $('patch-result').innerHTML = patchReportHtml(res) +
      '<div class="ok-card"><b>✓ Pacote válido.</b> Próximo passo: clique em "Gerar instalador".</div>' +
      nextStepHtml(res);
  });
  $('patch-generate').addEventListener('click', async function () {
    var args = patchArgs();
    if (!args.patchFolder || !args.gameFolder || !args.outFolder) {
      $('patch-status').textContent = '⚠ Para gerar, escolha a pasta do patch, a pasta do jogo e a pasta de saída (botões "Procurar pasta…").';
      return;
    }
    $('patch-generate').disabled = true;
    $('patch-status').textContent = 'Gerando a pasta pronta com INSTALAR/DESINSTALAR/LEIA-ME…';
    $('patch-result').innerHTML = '';
    delete $('patch-result').dataset.errorCard;
    var res = await api.generateInstaller(args);
    $('patch-generate').disabled = false;
    if (!res || !res.ok) {
      $('patch-result').innerHTML = res ? patchReportHtml(res) : '';
      projectError('patch-status', 'patch-result', res, 'Não consegui gerar o instalador.');
      if (res && (res.problems || res.warnings)) {
        $('patch-result').innerHTML += patchReportHtml(res);
      }
      return;
    }
    flow.installer = true; setBadge('badge-projeto', '✓'); updateStepper();
    lastPatchOut = res.outFolder || args.outFolder;
    $('patch-open-out').hidden = !lastPatchOut;
    $('patch-status').textContent = '✓ Instalador gerado em: ' + lastPatchOut +
      '. Próximo passo: abra a pasta, confira o LEIA-ME e teste o INSTALAR.bat numa cópia do jogo antes de enviar para alguém.';
    var files = res.files || [];
    $('patch-result').innerHTML =
      '<div class="ok-card"><b>✓ Pasta pronta gerada:</b> <code>' + esc(lastPatchOut) + '</code></div>' +
      patchReportHtml(res) + nextStepHtml(res) +
      (files.length
        ? '<h3>Arquivos gerados</h3><ul>' + files.slice(0, 30).map(function (f) {
            return '<li><code>' + esc(typeof f === 'string' ? f : (f.path || f.name || JSON.stringify(f))) + '</code></li>';
          }).join('') + (files.length > 30 ? '<li class="muted">…e mais ' + (files.length - 30) + ' arquivo(s).</li>' : '') + '</ul>'
        : '') +
      (res.log ? '<p><button class="btn" id="patch-copy-log">📋 Copiar log da geração</button></p>' : '');
    var copyLog = document.getElementById('patch-copy-log');
    if (copyLog) {
      copyLog.addEventListener('click', async function () {
        var r = await api.copyText(String(res.log || ''));
        copyLog.textContent = (r && r.ok) ? '✓ Copiado!' : 'Não consegui copiar o log.';
      });
    }
  });
  $('patch-open-out').addEventListener('click', async function () {
    if (!lastPatchOut) return;
    var r = await api.openPath(lastPatchOut);
    if (r && !r.ok) $('patch-status').textContent = 'Não consegui abrir a pasta gerada: ' + (r.error || r.message || 'erro');
  });

  /* ---------- Formato legado × Zen (tela do Unreal) ---------- */
  wirePicker('format-pick-folder', 'format-folder', { title: 'Escolha a pasta para detectar o formato', directory: true });
  $('format-detect-btn').addEventListener('click', async function () {
    var folder = fieldValue('format-folder') || state.folder;
    if (!folder) {
      $('format-status').textContent = '⚠ Escolha a pasta do jogo em Jogo e scan (ou procure uma pasta aqui) e clique em "Detectar formato".';
      return;
    }
    $('format-detect-btn').disabled = true;
    $('format-status').textContent = 'Lendo os primeiros bytes dos arquivos .uasset de ' + folder + '…';
    $('format-result').innerHTML = '';
    delete $('format-result').dataset.errorCard;
    var res = await api.detectFormat(folder);
    $('format-detect-btn').disabled = false;
    if (!res || !res.ok) { projectError('format-status', 'format-result', res, 'Não consegui detectar o formato.'); return; }
    var route = res.route || {};
    $('format-status').textContent = '✓ Detecção concluída: ' + (res.total || 0) + ' arquivo(s) .uasset examinado(s) — ' +
      (res.legacy || 0) + ' legado(s), ' + (res.zen || 0) + ' Zen, ' + (res.unknown || 0) + ' não reconhecido(s).' +
      ((res.containers && res.containers.total)
        ? ' Contêineres na pasta: ' + res.containers.utoc + ' .utoc, ' + res.containers.ucas + ' .ucas, ' + res.containers.pak + ' .pak' +
          (res.iostore ? ' — IoStore (Zen) confirmado, rota FModel → UnrealReZen.' : '.')
        : '') +
      (res.truncated ? ' A pasta é grande e a leitura parou no teto — o resultado é uma amostra.' : '') +
      ' Próximo passo: siga a rota recomendada abaixo (com patch de controle antes de confiar no pacote).';
    $('format-result').innerHTML = statGrid([
      [res.legacy || 0, 'arquivos legados'],
      [res.zen || 0, 'arquivos Zen (IoStore)'],
      [res.unknown || 0, 'não reconhecidos'],
      [res.total || 0, 'total examinado']
    ]) +
    (res.truncated ? '<div class="risk"><b>⚠ Leitura truncada no teto de arquivos:</b> o resultado acima é uma amostra da pasta, não a pasta inteira.</div>' : '') +
    (route.title ? '<h3>🧭 Rota recomendada: ' + esc(route.title) + '</h3>' : '') +
    ((route.steps && route.steps.length)
      ? '<ol>' + route.steps.map(function (st) { return '<li>' + esc(st) + '</li>'; }).join('') + '</ol>' : '') +
    ((route.warnings && route.warnings.length)
      ? '<div class="risk"><b>⚠ Avisos:</b><ul>' + route.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>' : '') +
    ((res.samples && res.samples.length)
      ? '<p class="muted">Amostras: ' + res.samples.slice(0, 5).map(function (sm) {
          return '<code>' + esc(typeof sm === 'string' ? sm : (sm.file || sm.path || JSON.stringify(sm))) + '</code>' +
            (sm && sm.kind ? ' (' + esc(sm.kind) + ')' : '');
        }).join(' · ') + '</p>' : '') +
    '<p class="muted">Este cartão só detecta e recomenda: o empacotamento é feito com as ferramentas externas da rota (FModel + UnrealReZen), nunca automaticamente por aqui.</p>';
  });


  /* ---------- Início ---------- */
  api.getSettings().then(function (s) {
    state.settings = s || {};
    if (state.settings.wallpaper) applyWallpaper(state.settings.wallpaper);
    if (state.settings.gameFolder) {
      setFolder(state.settings.gameFolder);
      $('resume-status').textContent = 'Da última vez você estava em: ' + state.settings.gameFolder + ' — escaneie para retomar o fluxo, ou escolha outro jogo.';
      $('resume-card').hidden = false;
      renderRecents();
    }
    updateContext();
    if (state.settings.steamPath) $('steam-path').value = state.settings.steamPath;
  });
})();
