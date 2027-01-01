'use strict';

/*
 * テスト版専用：出来事①〜③の文字色
 *
 * 本番サイトでは動作しません。
 * 本文は文字列として保存し、色情報を別に保存します。
 */
(() => {
    const ALLOWED_LOCATIONS = [
    {
      host: 'kokoro-test-hirokane.github.io',
      path: '/kokoro-color-test/'
    },
    {
      host: 'hirokanekurihara.github.io',
      path: '/mydiary-app/'
    }
  ];

  const INDEXES = [1, 2, 3];
    
  if (!ALLOWED_LOCATIONS.some((allowed) =>
    location.hostname === allowed.host &&
    location.pathname.startsWith(allowed.path)
  )) {

    console.error('文字色テスト：テスト用URLではないため停止しました');
    return;
  }

  if (
    typeof setEpisodesToForm !== 'function' ||
    typeof getEpisodesFromForm !== 'function'
  ) {
    console.error('文字色テスト：思考記録の関数が見つかりません');
    return;
  }

  const fields = {};
  const boxes = {};

  for (const i of INDEXES) {
    fields[i] = document.getElementById(`thought-event-${i}`);
    boxes[i] = document.getElementById(`episode-box-${i}`);

    if (!fields[i] || !boxes[i]) {
      console.error(`文字色テスト：出来事${i}の欄が見つかりません`);
      return;
    }
  }

  // 二重に読み込まれた場合は、編集欄を重ねて作らない
  if (document.getElementById('episode-color-editor-1')) return;

  const originalSetEpisodesToForm = setEpisodesToForm;
  const originalGetEpisodesFromForm = getEpisodesFromForm;

  const editors = {};
  const statuses = {};
  const unsupported = {};
  const selectedRanges = {};

  let composing = false;

  const style = document.createElement('style');

  style.textContent = `
    .episode-color-note,
    .episode-color-status {
      margin: 8px 0;
      font-size: 13px;
      color: var(--color-text-sub, #666);
    }

    .episode-color-editor {
      box-sizing: border-box;
      width: 100%;
      min-height: 150px;
      padding: 13px 14px;
      border: 1px solid var(--color-border, #aaa);
      border-radius: var(--radius-md, 10px);
      background: var(--color-surface, #fff);
      color: var(--color-text, #222);
      font-size: 16px;
      line-height: 1.6;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .episode-color-editor:focus {
      outline: 2px solid var(--color-primary, #4a7c6f);
      outline-offset: 1px;
    }

    .episode-color-buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 10px;
    }

    .episode-color-buttons button {
      min-height: 44px;
      padding: 8px 12px;
      border: 1px solid var(--color-border, #aaa);
      border-radius: 8px;
      background: var(--color-surface-alt, #eee);
      color: var(--color-text, #222);
      font-size: 14px;
    }

    .episode-color-editor [data-color-kind="red"] {
      color: #b42318;
    }

    .episode-color-editor [data-color-kind="blue"] {
      color: #175cd3;
    }

    .episode-color-editor [data-color-kind="normal"] {
      color: var(--color-text, #222);
    }

    @media (prefers-color-scheme: dark) {
      .episode-color-editor [data-color-kind="red"] {
        color: #ff9b94;
      }

      .episode-color-editor [data-color-kind="blue"] {
        color: #8ab8ff;
      }
    }
  `;

  document.head.appendChild(style);

  function say(i, message) {
    if (statuses[i]) statuses[i].textContent = message;
  }

  function fail(message, i = 1) {
    say(i, message);

    if (typeof showToast === 'function') {
      showToast(message, 5000);
    }

    throw new Error(message);
  }

  /** 赤・青・標準色だけを読み取る */
  function readColor(element) {
    const direct = (
      element.style.color ||
      element.getAttribute('color') ||
      ''
    ).replace(/\s/g, '').toLowerCase();

    if (direct && direct !== 'inherit') {
      if ([
        'red',
        '#b42318',
        '#ff9b94',
        'rgb(180,35,24)',
        'rgb(255,155,148)'
      ].includes(direct)) {
        return 'red';
      }

      if ([
        'blue',
        '#175cd3',
        '#8ab8ff',
        'rgb(23,92,211)',
        'rgb(138,184,255)'
      ].includes(direct)) {
        return 'blue';
      }

      return 'normal';
    }

    const saved = element.dataset.colorKind;

    return ['red', 'blue', 'normal'].includes(saved) ? saved : '';
  }

  /** HTMLをそのまま保存せず、文字・改行・色に変換する */
  function encodeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return { type: 'text', value: node.data };
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      throw new Error('未対応の入力形式があります');
    }

    if (node.tagName === 'BR') {
      return { type: 'break' };
    }

    const allowed = [
      'DIV', 'P', 'SPAN', 'FONT',
      'B', 'STRONG', 'I', 'EM', 'U'
    ];

    if (!allowed.includes(node.tagName)) {
      throw new Error(`未対応の要素です: ${node.tagName}`);
    }

    return {
      type: node.tagName === 'DIV' || node.tagName === 'P'
        ? 'block'
        : 'inline',
      color: readColor(node),
      children: Array.from(node.childNodes).map(encodeNode)
    };
  }

  /** 保存データから、文字と許可した色だけを作り直す */
  function decodeNode(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('色情報の形式が不正です');
    }

    if (data.type === 'text') {
      if (typeof data.value !== 'string') {
        throw new Error('文章データの形式が不正です');
      }

      return document.createTextNode(data.value);
    }

    if (data.type === 'break') {
      return document.createElement('br');
    }

    if (data.type !== 'block' && data.type !== 'inline') {
      throw new Error('色情報に未対応の要素があります');
    }

    if (!Array.isArray(data.children)) {
      throw new Error('色情報の子要素が不正です');
    }

    const element = document.createElement(
      data.type === 'block' ? 'div' : 'span'
    );

    if (['red', 'blue', 'normal'].includes(data.color)) {
      element.dataset.colorKind = data.color;
    }

    data.children.forEach((child) => {
      element.appendChild(decodeNode(child));
    });

    return element;
  }

  function decodeNodes(nodes) {
    if (!Array.isArray(nodes)) {
      throw new Error('色情報の形式が不正です');
    }

    return nodes.map(decodeNode);
  }

  /**
   * 保存前に、作り直した本文が元の本文と一致するか確認する。
   * 一致しない場合は保存を止める。
   */
  function buildSafeSnapshot(editor) {
    const originalText = editor.innerText;
    const nodes = Array.from(editor.childNodes).map(encodeNode);

    const mirror = document.createElement('div');
    mirror.className = 'episode-color-editor';

    mirror.style.position = 'fixed';
    mirror.style.left = '-10000px';
    mirror.style.top = '0';
    mirror.style.opacity = '0';
    mirror.style.pointerEvents = 'none';
    mirror.style.width = `${editor.getBoundingClientRect().width}px`;

    mirror.append(...decodeNodes(nodes));
    document.body.appendChild(mirror);

    let restoredText;

    try {
      restoredText = mirror.innerText;
    } finally {
      mirror.remove();
    }

    if (restoredText !== originalText) {
      throw new Error('改行または文章を同じ形で読み戻せません');
    }

    return { text: originalText, nodes };
  }

  function renderPlainText(i, text) {
    editors[i].replaceChildren(
      document.createTextNode(String(text || ''))
    );
  }
  /**
   * 保存された色情報から文章を作り直し、
   * 保存時と同じ文章・改行になるか確認する。
   *
   * 一致しない場合はエラーにし、上書き保存を止める。
   */
  function checkStoredEpisodeText(saved, editor) {
    let count = 0;

    function validateNode(node, depth) {
      count++;

      if (count > 20000 || depth > 100) {
        throw new Error('色情報の構造が大きすぎます');
      }

      if (!node || typeof node !== 'object') {
        throw new Error('色情報の形式が不正です');
      }

      if (node.type === 'text') {
        if (typeof node.value !== 'string') {
          throw new Error('文章データの形式が不正です');
        }
        return;
      }

      if (node.type === 'break') return;

      if (
        !['block', 'inline'].includes(node.type) ||
        !Array.isArray(node.children)
      ) {
        throw new Error('未対応の色情報があります');
      }

      if (
        node.color != null &&
        !['', 'red', 'blue', 'normal'].includes(node.color)
      ) {
        throw new Error('未対応の色があります');
      }

      node.children.forEach((child) => {
        validateNode(child, depth + 1);
      });
    }

    if (!Array.isArray(saved.nodes)) {
      throw new Error('色情報の形式が不正です');
    }

    saved.nodes.forEach((node) => {
      validateNode(node, 0);
    });

    const mirror = document.createElement('div');
    mirror.className = 'episode-color-editor';

    mirror.style.position = 'fixed';
    mirror.style.left = '-10000px';
    mirror.style.top = '0';
    mirror.style.opacity = '0';
    mirror.style.pointerEvents = 'none';
    mirror.style.width =
      `${editor.getBoundingClientRect().width || 320}px`;

    mirror.append(...decodeNodes(saved.nodes));
    document.body.appendChild(mirror);

    try {
      if (mirror.innerText !== saved.text) {
        throw new Error(
          '保存時と読み戻し時の文章または改行が一致しません'
        );
      }
    } finally {
      mirror.remove();
    }
  }
  /**
   * 保存時の文章と改行を使い、色を文字の順番に合わせて組み直す。
   * 改行以外の文字が一致しない場合は処理を止める。
   * 保存済みデータ自体は変更しない。
   */
  function flattenStoredEpisode(saved) {
    const characters = [];
    let nodeCount = 0;

    function walk(node, inheritedColor, depth) {
      nodeCount++;

      if (nodeCount > 20000 || depth > 100) {
        throw new Error('色情報の構造が大きすぎます');
      }

      if (!node || typeof node !== 'object') {
        throw new Error('色情報の形式が不正です');
      }

      if (node.type === 'text') {
        if (typeof node.value !== 'string') {
          throw new Error('文章データの形式が不正です');
        }

        for (const character of node.value) {
          if (character !== '\n' && character !== '\r') {
            characters.push({
              character,
              color: inheritedColor
            });
          }
        }

        return;
      }

      if (node.type === 'break') return;

      if (
        !['block', 'inline'].includes(node.type) ||
        !Array.isArray(node.children)
      ) {
        throw new Error('未対応の色情報があります');
      }

      if (
        node.color != null &&
        !['', 'red', 'blue', 'normal'].includes(node.color)
      ) {
        throw new Error('未対応の色があります');
      }

      const color = ['red', 'blue', 'normal'].includes(node.color)
        ? node.color
        : inheritedColor;

      node.children.forEach((child) => {
        walk(child, color, depth + 1);
      });
    }

    saved.nodes.forEach((node) => {
      walk(node, 'normal', 0);
    });

    const runs = [];
    let position = 0;

    for (const character of saved.text) {
      let color = 'normal';

      // 改行は、保存時の文章からそのまま使う
      if (character !== '\n' && character !== '\r') {
        const found = characters[position];

        if (!found || found.character !== character) {
          throw new Error('文章と色情報の文字が一致しません');
        }

        color = found.color;
        position++;
      }

      const last = runs[runs.length - 1];

      if (last && last.color === color) {
        last.text += character;
      } else {
        runs.push({ text: character, color });
      }
    }

    if (position !== characters.length) {
      throw new Error('色情報に余分な文字があります');
    }

    const nodes = runs.map((run) => {
      if (run.color === 'normal') {
        return {
          type: 'text',
          value: run.text
        };
      }

      return {
        type: 'inline',
        color: run.color,
        children: [{
          type: 'text',
          value: run.text
        }]
      };
    });

    return {
      ...saved,
      nodes
    };
  }
  
  /** 旧記録は標準色で開き、未対応の色情報は上書きを止める */
  function showEpisode(i, episode) {
    const text = String((episode && episode.event) || '');
    const stored = episode && episode.eventColors;

    unsupported[i] = false;
    selectedRanges[i] = null;
    say(i, '');

    if (stored == null || (Array.isArray(stored) && stored.length === 0)) {
      renderPlainText(i, text);
      return;
    }

    if (!Array.isArray(stored) || stored.length !== 1) {
      unsupported[i] = true;
      renderPlainText(i, text);
      say(i, '未対応の色情報があるため、この記録の保存を停止します。');
      return;
    }

    const saved = stored[0];

    if (
      !saved ||
      saved.format !== 'safe-tree-v1' ||
      typeof saved.text !== 'string' ||
      !Array.isArray(saved.nodes) ||
      saved.text.trim() !== text
    ) {
      unsupported[i] = true;
      renderPlainText(i, text);
      say(i, '未対応の色情報があるため、この記録の保存を停止します。');
      return;
    }

    try {      let displayData = saved;

      try {
        // まず、保存時の構造をそのまま読み戻せるか確認
        checkStoredEpisodeText(displayData, editors[i]);
      } catch (firstError) {
        // うまく再現できない場合、保存時の文章を基準に組み直す
        displayData = flattenStoredEpisode(saved);

        // 組み直した結果も、文章・改行が完全に一致するか確認
        checkStoredEpisodeText(displayData, editors[i]);
      }

      editors[i].replaceChildren(...decodeNodes(displayData.nodes));


    } catch (err) {
      unsupported[i] = true;
      renderPlainText(i, text);
      console.error('色情報を開けませんでした', err);
      say(i, '色情報を開けないため、この記録の保存を停止します。');
    }
  }

  function applyColor(i, kind) {
    const editor = editors[i];
    const range = selectedRanges[i];

    if (composing) {
      say(i, '日本語変換を確定してから色を選んでください。');
      return;
    }

    if (
      !range ||
      range.collapsed ||
      !editor.contains(range.startContainer) ||
      !editor.contains(range.endContainer)
    ) {
      say(i, 'この欄の文字を長押しして選択してください。');
      return;
    }

    const isDark = window.matchMedia(
      '(prefers-color-scheme: dark)'
    ).matches;

    const colors = {
      red: isDark ? '#ff9b94' : '#b42318',
      blue: isDark ? '#8ab8ff' : '#175cd3',
      normal: getComputedStyle(editor).color
    };

    editor.focus();

    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    document.execCommand('styleWithCSS', false, true);

    const changed = document.execCommand(
      'foreColor',
      false,
      colors[kind]
    );

    selectedRanges[i] = null;

    say(
      i,
      changed
        ? '色を変更しました。記録はまだ保存されていません。'
        : '色を変更できませんでした。'
    );
  }

  /** 出来事①〜③それぞれに編集欄を作る */
  INDEXES.forEach((i) => {
    const panel = document.createElement('div');

    panel.innerHTML = `
      <p class="episode-color-note">
        🧪 出来事${i}：文字色テスト（3欄対応版）
      </p>

      <div
        id="episode-color-editor-${i}"
        class="episode-color-editor"
        contenteditable="true"
        role="textbox"
        aria-label="出来事${i}"
        aria-multiline="true"
      ></div>

      <div class="episode-color-buttons">
        <button type="button" data-test-pick="red">🔴 赤</button>
        <button type="button" data-test-pick="blue">🔵 青</button>
        <button type="button" data-test-pick="normal">標準色</button>
      </div>

      <p class="episode-color-status" aria-live="polite"></p>
    `;

    fields[i].insertAdjacentElement('afterend', panel);

    // 元の欄は既存の処理との連携に使う
    fields[i].required = false;
    fields[i].hidden = true;

    const editor = panel.querySelector('.episode-color-editor');

    editors[i] = editor;
    statuses[i] = panel.querySelector('.episode-color-status');

    editor.addEventListener('input', () => {
      selectedRanges[i] = null;
    });

    editor.addEventListener('compositionstart', () => {
      composing = true;
    });

    editor.addEventListener('compositionend', () => {
      composing = false;
    });

    // テストでは貼り付け元の書式を持ち込まず、文字だけを入れる
    editor.addEventListener('paste', (event) => {
      event.preventDefault();

      const text = event.clipboardData
        ? event.clipboardData.getData('text/plain')
        : '';

      if (!text) {
        say(i, '貼り付ける文章を取得できませんでした。');
        return;
      }

      const inserted = document.execCommand('insertText', false, text);

      if (!inserted) {
        say(i, '貼り付けできませんでした。');
      }
    });

    editor.addEventListener('drop', (event) => {
      event.preventDefault();
      say(i, 'このテストではドラッグ＆ドロップを使えません。');
    });

    panel.querySelectorAll('[data-test-pick]').forEach((button) => {
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
      });

      button.addEventListener('click', () => {
        applyColor(i, button.dataset.testPick);
      });
    });
  });

  /** 選択範囲を、出来事ごとに記憶する */
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();

    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);

    if (range.collapsed) return;

    INDEXES.forEach((i) => {
      if (
        editors[i].contains(range.startContainer) &&
        editors[i].contains(range.endContainer)
      ) {
        selectedRanges[i] = range.cloneRange();
      }
    });
  });

  /** 記録を開くとき・出来事を追加削除したときの表示 */
  setEpisodesToForm = function (episodes) {
    const result = originalSetEpisodesToForm(episodes);

    const list = Array.isArray(episodes) && episodes.length > 0
      ? episodes
      : [{ event: '' }];

    INDEXES.forEach((i) => {
      showEpisode(i, list[i - 1]);
    });

    return result;
  };

  /** 保存・出来事の追加削除の前に、表示中の欄を読み取る */
  getEpisodesFromForm = function () {
    if (composing) {
      fail('日本語変換を確定してから保存・追加してください。');
    }

    const visible = INDEXES.filter((i) => i === 1 || !boxes[i].hidden);

    const snapshots = visible.map((i) => {
      if (unsupported[i]) {
        fail(
          `出来事${i}に未対応の色情報があるため、中止しました。`,
          i
        );
      }

      try {
        return buildSafeSnapshot(editors[i]);
      } catch (err) {
        console.error(`出来事${i}の確認に失敗`, err);

        return fail(
          `出来事${i}の文章または改行を確認できないため、中止しました。`,
          i
        );
      }
    });

    // 既存処理が読むtextareaにも本文を反映する
    visible.forEach((i, position) => {
      fields[i].value = snapshots[position].text;
    });

    // 分析3項目、移行済みの印などは、既存の処理から取得する
    const episodes = originalGetEpisodesFromForm();

    if (episodes.length !== visible.length) {
      fail('出来事の件数が一致しないため、中止しました。');
    }

    snapshots.forEach((snapshot, position) => {
      episodes[position].event = snapshot.text.trim();
      episodes[position].eventColors = [{
        format: 'safe-tree-v1',
        text: snapshot.text,
        nodes: snapshot.nodes
      }];
    });

        return episodes;
  };

  window.kokoroEpisodeColorReady = true;
})();

