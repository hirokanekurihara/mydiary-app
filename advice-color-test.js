'use strict';

/*
 * テスト版専用：先生からの助言の文字色
 *
 * ・本番サイトでは動作しません。
 * ・助言本文は通常の文字列として保持します。
 * ・色情報は contentColors に別途保存します。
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

  if (!ALLOWED_LOCATIONS.some((allowed) =>
    location.hostname === allowed.host &&
    location.pathname.startsWith(allowed.path)
  )) {

    console.error('助言の文字色：テスト用URLではないため停止しました');
    return;
  }

  if (
    typeof addAdviceItemEditor !== 'function' ||
    typeof getAdviceItemsFromForm !== 'function' ||
    typeof getAdviceItems !== 'function' ||
    typeof renderAdviceItemsHtml !== 'function' ||
    typeof adviceFormSnapshot !== 'function'
  ) {
    console.error('助言の文字色：既存の関数が見つかりません');
    return;
  }

  const originalAddEditor = addAdviceItemEditor;
  const originalGetItemsFromForm = getAdviceItemsFromForm;
  const originalFormSnapshot = adviceFormSnapshot;

  const style = document.createElement('style');

  style.textContent = `
    .advice-color-editor {
      box-sizing: border-box;
      min-height: 150px;
      margin-top: 8px;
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

    .advice-color-editor:focus {
      outline: 2px solid var(--color-primary, #4a7c6f);
      outline-offset: 1px;
    }

    .advice-color-buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 10px 0 16px;
    }

    .advice-color-buttons button {
      min-height: 44px;
      padding: 8px 12px;
      border: 1px solid var(--color-border, #aaa);
      border-radius: 8px;
      background: var(--color-surface-alt, #eee);
      color: var(--color-text, #222);
      font-size: 14px;
    }

    .advice-color-editor [data-color-kind="red"],
    .advice-color-view [data-color-kind="red"] {
      color: #b42318;
    }

    .advice-color-editor [data-color-kind="blue"],
    .advice-color-view [data-color-kind="blue"] {
      color: #175cd3;
    }

    .advice-color-editor [data-color-kind="normal"],
    .advice-color-view [data-color-kind="normal"] {
      color: var(--color-text, #222);
    }

    @media (prefers-color-scheme: dark) {
      .advice-color-editor [data-color-kind="red"],
      .advice-color-view [data-color-kind="red"] {
        color: #ff9b94;
      }

      .advice-color-editor [data-color-kind="blue"],
      .advice-color-view [data-color-kind="blue"] {
        color: #8ab8ff;
      }
    }
  `;

  document.head.appendChild(style);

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

    return ['red', 'blue', 'normal'].includes(saved)
      ? saved
      : '';
  }

  /*
   * 入力欄を、文字・改行・色の情報に変換します。
   * HTMLをそのまま保存しません。
   */
  function encodeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return {
        type: 'text',
        value: node.data
      };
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

  /*
   * 文字と許可した色だけを使って、画面部品を作り直します。
   */
  function decodeNode(data, state, depth) {
    state.count++;

    if (state.count > 20000 || depth > 100) {
      throw new Error('色情報の構造が大きすぎます');
    }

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

    if (
      !['block', 'inline'].includes(data.type) ||
      !Array.isArray(data.children)
    ) {
      throw new Error('色情報の要素が不正です');
    }

    const element = document.createElement(
      data.type === 'block' ? 'div' : 'span'
    );

    if (['red', 'blue', 'normal'].includes(data.color)) {
      element.dataset.colorKind = data.color;
    }

    data.children.forEach((child) => {
      element.appendChild(decodeNode(child, state, depth + 1));
    });

    return element;
  }

  function decodeNodes(nodes) {
    if (!Array.isArray(nodes)) {
      throw new Error('色情報が配列ではありません');
    }

    const state = { count: 0 };

    return nodes.map((node) => decodeNode(node, state, 0));
  }

  /*
   * 画面の外で文章を作り直し、改行を含めて本文を確認します。
   */
  function textFromNodes(nodes, width) {
    const mirror = document.createElement('div');

    mirror.className = 'advice-color-editor';
    mirror.style.position = 'fixed';
    mirror.style.left = '-10000px';
    mirror.style.top = '0';
    mirror.style.opacity = '0';
    mirror.style.pointerEvents = 'none';
    mirror.style.width = `${width || 320}px`;

    mirror.append(...decodeNodes(nodes));
    document.body.appendChild(mirror);

    try {
      return mirror.innerText;
    } finally {
      mirror.remove();
    }
  }

  function makeSnapshot(editor) {
    const text = editor.innerText;
    const nodes = Array.from(editor.childNodes).map(encodeNode);
    const restoredText = textFromNodes(
      nodes,
      editor.getBoundingClientRect().width
    );

    if (restoredText !== text) {
      throw new Error('文章または改行を同じ形で読み戻せません');
    }

    return { text, nodes };
  }

  /*
   * 保存済みの色データを確認します。
   *
   * none: 色なしの旧データ
   * valid: 今回扱える色データ
   * invalid: 不明な形式、または本文との不一致
   */
   /*
   * 保存時の文章の改行を保ったまま、
   * 色データを文字の順番に合わせて並べ直します。
   *
   * 改行以外の文字が1つでも違う場合はエラーにします。
   */
  function buildFlatAdviceNodes(text, nodes) {
    const characters = [];
    let nodeCount = 0;

    function walk(data, inheritedColor, depth) {
      nodeCount++;

      if (nodeCount > 20000 || depth > 100) {
        throw new Error('色情報の構造が大きすぎます');
      }

      if (!data || typeof data !== 'object') {
        throw new Error('色情報の形式が不正です');
      }

      if (data.type === 'text') {
        if (typeof data.value !== 'string') {
          throw new Error('文章データの形式が不正です');
        }

        for (const character of data.value) {
          if (character !== '\n' && character !== '\r') {
            characters.push({
              character,
              color: inheritedColor
            });
          }
        }

        return;
      }

      if (data.type === 'break') {
        return;
      }

      if (
        !['block', 'inline'].includes(data.type) ||
        !Array.isArray(data.children)
      ) {
        throw new Error('未対応の色情報があります');
      }

      if (
        data.color != null &&
        !['', 'red', 'blue', 'normal'].includes(data.color)
      ) {
        throw new Error('未対応の色が含まれています');
      }

      const color = ['red', 'blue', 'normal'].includes(data.color)
        ? data.color
        : inheritedColor;

      data.children.forEach((child) => {
        walk(child, color, depth + 1);
      });
    }

    nodes.forEach((node) => {
      walk(node, 'normal', 0);
    });

    const runs = [];
    let position = 0;

    for (const character of text) {
      let color = 'normal';

      // 改行は、保存時の文章からそのまま復元する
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

    return runs.map((run) => {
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
  }

  /*
   * 保存済みの助言の色情報を確認します。
   * 読み取り時に表示用データを作るだけで、
   * 保存済みデータはここでは書き換えません。
   */
  function inspectStoredColors(item) {
    const content = String((item && item.content) || '');
    const colors = item && item.contentColors;

    // 色のない従来の助言
    if (
      colors == null ||
      (Array.isArray(colors) && colors.length === 0)
    ) {
      return { state: 'none', content };
    }

    if (!Array.isArray(colors) || colors.length !== 1) {
      return { state: 'invalid', content };
    }

    const saved = colors[0];

    if (
      !saved ||
      saved.format !== 'safe-tree-v1' ||
      typeof saved.text !== 'string' ||
      !Array.isArray(saved.nodes) ||
      saved.text.trim() !== content
    ) {
      return { state: 'invalid', content };
    }

    try {
      const flatNodes = buildFlatAdviceNodes(
        saved.text,
        saved.nodes
      );

      return {
        state: 'valid',
        content,
        saved: {
          ...saved,
          nodes: flatNodes
        }
      };
    } catch (err) {
      console.warn('助言の色情報を確認できませんでした', err);
      return { state: 'invalid', content };
    }
  }


  /*
   * 色付き本文を表示用HTMLにします。
   * 確認できない場合は、本文を標準色で表示します。
   */
  function coloredAdviceHtml(item) {
    const inspected = inspectStoredColors(item);

    if (inspected.state !== 'valid') {
      return escapeHtml(inspected.content);
    }

    const holder = document.createElement('div');
    holder.append(...decodeNodes(inspected.saved.nodes));

    return holder.innerHTML;
  }

  // 助言の入力欄ごとに選択範囲を覚えます
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();

    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);

    if (range.collapsed) return;

    document
      .querySelectorAll('#advice-items .advice-color-editor')
      .forEach((editor) => {
        if (
          editor.contains(range.startContainer) &&
          editor.contains(range.endContainer)
        ) {
          editor._savedColorRange = range.cloneRange();
        }
      });
  });

  /*
   * 既存の助言入力欄を作った後、色付き編集欄を追加します。
   * 助言は画面を開くたびに動的に作られるため、
   * 欄を作る関数に接続します。
   */
  addAdviceItemEditor = function (item = {}, open = true) {
    const box = originalAddEditor(item, open);
    const textarea = box.querySelector('[data-field="content"]');

    if (!textarea) {
      throw new Error('先生の助言の本文欄が見つかりません');
    }

    const panel = document.createElement('div');

    panel.innerHTML = `
      <p class="settings-info">🧪 助言の文字色テスト</p>

      <div
        class="advice-color-editor"
        contenteditable="true"
        role="textbox"
        aria-label="先生からの助言"
        aria-multiline="true"
      ></div>

      <div class="advice-color-buttons">
        <button type="button" data-advice-color="red">🔴 赤</button>
        <button type="button" data-advice-color="blue">🔵 青</button>
        <button type="button" data-advice-color="normal">標準色</button>
      </div>

      <p class="settings-info advice-color-status" aria-live="polite"></p>
    `;

    const editor = panel.querySelector('.advice-color-editor');
    const status = panel.querySelector('.advice-color-status');
    const inspected = inspectStoredColors(item);

    if (inspected.state === 'valid') {
      editor.append(...decodeNodes(inspected.saved.nodes));
    } else {
      editor.textContent = inspected.content;
    }

    if (inspected.state === 'invalid') {
      box.dataset.colorUnsupported = '1';
      status.textContent =
        '色情報を確認できないため、この面談の保存を中止します。';
    }

    // 元のtextareaは既存処理との連携に残します
    textarea.required = false;
    textarea.hidden = true;

    const label = textarea.closest('label');

    if (!label) {
      throw new Error('先生の助言のラベルが見つかりません');
    }

    label.insertAdjacentElement('afterend', panel);

    editor.addEventListener('input', () => {
      editor._savedColorRange = null;
      textarea.value = editor.innerText;
    });

    editor.addEventListener('compositionstart', () => {
      editor.dataset.composing = '1';
    });

    editor.addEventListener('compositionend', () => {
      delete editor.dataset.composing;
      textarea.value = editor.innerText;
    });

    // テストでは、貼り付け元の書式を持ち込まず文字だけを入れます
    editor.addEventListener('paste', (event) => {
      event.preventDefault();

      const text = event.clipboardData
        ? event.clipboardData.getData('text/plain')
        : '';

      if (!text) {
        status.textContent = '貼り付ける文章を取得できませんでした。';
        return;
      }

      const inserted = document.execCommand('insertText', false, text);

      if (!inserted) {
        status.textContent = '貼り付けできませんでした。';
      }
    });

    editor.addEventListener('drop', (event) => {
      event.preventDefault();
      status.textContent =
        'このテストではドラッグ＆ドロップを使えません。';
    });

    panel.querySelectorAll('[data-advice-color]').forEach((button) => {
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
      });

      button.addEventListener('click', () => {
        const range = editor._savedColorRange;

        if (editor.dataset.composing) {
          status.textContent =
            '日本語変換を確定してから色を選んでください。';
          return;
        }

        if (
          !range ||
          range.collapsed ||
          !editor.contains(range.startContainer) ||
          !editor.contains(range.endContainer)
        ) {
          status.textContent =
            'この欄の文字を長押しして選択してください。';
          return;
        }

        const dark = window.matchMedia(
          '(prefers-color-scheme: dark)'
        ).matches;

        const colors = {
          red: dark ? '#ff9b94' : '#b42318',
          blue: dark ? '#8ab8ff' : '#175cd3',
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
          colors[button.dataset.adviceColor]
        );

        editor._savedColorRange = null;
        textarea.value = editor.innerText;

        status.textContent = changed
          ? '色を変更しました。まだ保存されていません。'
          : '色を変更できませんでした。';
      });
    });

    return box;
  };

  /*
   * 保存時、各助言の文章と色情報を一緒に読み取ります。
   * 不明な色情報や改行の不一致があれば、保存を止めます。
   */
  getAdviceItemsFromForm = function () {
    const boxes = Array.from(
      document.querySelectorAll('#advice-items .meeting-item-editor')
    );

    const snapshots = boxes.map((box, index) => {
      const editor = box.querySelector('.advice-color-editor');
      const textarea = box.querySelector('[data-field="content"]');

      if (!editor || !textarea) {
        showToast(`助言${index + 1}の入力欄を確認できません`, 5000);
        throw new Error('助言の入力欄が見つかりません');
      }

      if (editor.dataset.composing || box.dataset.colorUnsupported) {
        showToast(
          `助言${index + 1}は変換中か、色情報を確認できません`,
          5000
        );

        throw new Error('助言の保存を中止しました');
      }

      /*
       * 閉じた助言欄では innerText が期待どおりにならない場合があるため、
       * 読み取る間だけ開き、必ず元の状態に戻します。
       */
      const wasOpen = box.open;
      box.open = true;

      try {
        return makeSnapshot(editor);
      } catch (err) {
        showToast(
          `助言${index + 1}の文章・改行を確認できないため保存を中止しました`,
          5000
        );

        throw err;
      } finally {
        box.open = wasOpen;
      }
    });

    snapshots.forEach((snapshot, index) => {
      const textarea = boxes[index].querySelector(
        '[data-field="content"]'
      );

      textarea.value = snapshot.text;
    });

    const items = originalGetItemsFromForm();

    if (items.length !== snapshots.length) {
      showToast('助言の件数を確認できないため保存を中止しました', 5000);
      throw new Error('助言の件数が一致しません');
    }

    snapshots.forEach((snapshot, index) => {
      items[index].contentColors = [{
        format: 'safe-tree-v1',
        text: snapshot.text,
        nodes: snapshot.nodes
      }];
    });

    return items;
  };

  /*
   * 文字色だけを変更した場合も、
   * 未保存の変更として判定できるようにします。
   */
  adviceFormSnapshot = function () {
    const editors = Array.from(
      document.querySelectorAll('#advice-items .advice-color-editor')
    );

    return originalFormSnapshot() + JSON.stringify(
      editors.map((editor) => editor.innerHTML)
    );
  };

  /*
   * 助言一覧と、期間分析の参照欄で色付き本文を表示します。
   */
  renderAdviceItemsHtml = function (record) {
    return getAdviceItems(record)
      .filter(hasAdviceItemContent)
      .map((item, index) => {
        const contentHtml = item.content
          ? `
            <div class="advice-text-section">
              <strong>先生からの助言</strong>
              <div class="advice-full-text advice-color-view">${
                coloredAdviceHtml(item)
              }</div>
            </div>`
          : '';

        return `
          <details class="meeting-read-item">
            <summary>
              助言${index + 1}：${
                escapeHtml(adviceItemHeading(item) || '見出しなし')
              }
            </summary>

            <div class="meeting-read-body">
              ${contentHtml}
              ${adviceTextHtml('自分が試すこと', item.practice)}
            </div>
          </details>`;
      })
      .join('');
  };
     window.kokoroAdviceColorReady = true;
})();
