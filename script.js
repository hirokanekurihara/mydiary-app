'use strict';

/* =========================================================
 * 日記アプリ script.js
 * ========================================================= */

/** 画面に表示するバージョン。読み込まれた script.js の ?v= の値を自動で読む */
const APP_VERSION = (() => {
  try {
    const src = document.currentScript && document.currentScript.src;
    return (src && new URL(src).searchParams.get('v')) || '?';
  } catch (e) {
    return '?';
  }
})();


/* ---------------------------------------------------------
 * 0. 共通ユーティリティ
 * --------------------------------------------------------- */
const TAGS_ALL = ['仕事', 'プライベート', '健康', 'アイデア', 'その他'];
const MOOD_EMOJI = { 1: '😢', 2: '😟', 3: '😐', 4: '🙂', 5: '😊' };

function pad2(n) { return String(n).padStart(2, '0'); }

function formatDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function formatTime(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function todayStr() { return formatDate(new Date()); }

function showToast(msg, duration = 2600) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, duration);
}

function showError(userMsg, err) {
  if (err) console.error(userMsg, err);
  showToast('⚠️ ' + userMsg);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/* ---------------------------------------------------------
 * 1. IndexedDB ラッパー
 * --------------------------------------------------------- */
const DB_NAME = 'DiaryDB';
const DB_VERSION = 5;                       // ★ 3 → 4
const STORE_NAME = 'entries';
const THOUGHT_STORE = 'thoughts';           // 1日1件（日付が主キー）。出来事は episodes 配列で持つ
const VOICE_STORE = 'voices';
const PERIOD_STORE = 'period_analyses';     // ★ 期間分析の保管庫
const ADVICE_STORE = 'teacher_advices';     // ★ 先生の助言


let dbInstance = null;

function openDB() {
  return new Promise((resolve, reject) => {
    if (dbInstance) { resolve(dbInstance); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('by_date', 'date', { unique: false });
        store.createIndex('by_date_seq', ['date', 'seq'], { unique: true });
      }
      if (!db.objectStoreNames.contains(THOUGHT_STORE)) {
        db.createObjectStore(THOUGHT_STORE, { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains(VOICE_STORE)) {
        db.createObjectStore(VOICE_STORE, { keyPath: 'id', autoIncrement: true });
      }
      // ★期間分析ストア
      if (!db.objectStoreNames.contains(PERIOD_STORE)) {
        db.createObjectStore(PERIOD_STORE, { keyPath: 'id', autoIncrement: true });
      }
            // ★先生の助言ストア
      if (!db.objectStoreNames.contains(ADVICE_STORE)) {
        db.createObjectStore(ADVICE_STORE, { keyPath: 'id', autoIncrement: true });
      }

    };

    req.onsuccess = (event) => {
      dbInstance = event.target.result;
      dbInstance.onversionchange = () => { dbInstance.close(); dbInstance = null; };
      resolve(dbInstance);
    };

    req.onblocked = () => {
      console.error('DBの更新が、開いている別のタブにブロックされています');
    };

    req.onerror = (event) => {
      reject(event.target.error);
    };
  });
}



async function dbGetAllEntries() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function dbGetEntriesByDate(dateStr) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const idx = store.index('by_date');
    const range = IDBKeyRange.only(dateStr);
    const req = idx.getAll(range);
    req.onsuccess = () => {
      // ★修正：seq(保存順)ではなく、time(時刻)の古い順に並び替える
      //   同時刻の記録が複数ある場合のみseqで安定ソートする
      const rows = (req.result || []).sort((a, b) => {
        if (a.time !== b.time) return a.time < b.time ? -1 : 1;
        return (a.seq || 0) - (b.seq || 0);
      });
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}


async function dbGetMaxSeqForDate(dateStr) {
  const rows = await dbGetEntriesByDate(dateStr);
  if (rows.length === 0) return 0;
  return Math.max(...rows.map((r) => r.seq || 0));
}

async function dbAddEntry(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.add(entry);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbDeleteEntry(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function dbClearAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
/** 指定した保存場所のデータをすべて消す */
async function dbClearStore(storeName) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');

    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(
      tx.error || new Error('データの消去に失敗しました')
    );
    tx.onerror = () => reject(
      tx.error || new Error('データの消去に失敗しました')
    );

    tx.objectStore(storeName).clear();
  });
}


async function dbBulkAdd(entries) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    entries.forEach((e) => {
      // idはautoIncrementの新規採番に任せる（重複キー衝突回避のため元idは保持しない）
      const clone = Object.assign({}, e);
      delete clone.id;
      store.add(clone);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------------------------------------------------------
 * 2. PINロック機能
 * --------------------------------------------------------- */
const PIN_KEY = 'diary_pin';
const PIN_FAIL_COUNT_KEY = 'diary_pin_fail_count';
const PIN_LOCK_UNTIL_KEY = 'diary_pin_lock_until';
const MAX_FAIL = 3;
const LOCK_DURATION_MS = 30 * 1000;

const pinState = {
  mode: null,       // 'setup1' | 'setup2' | 'verify'
  firstPin: null,
  current: '',
  lockTimerId: null
};

function getSavedPin() { return localStorage.getItem(PIN_KEY); }
function getFailCount() { return parseInt(localStorage.getItem(PIN_FAIL_COUNT_KEY) || '0', 10); }
function setFailCount(n) { localStorage.setItem(PIN_FAIL_COUNT_KEY, String(n)); }
function getLockUntil() {
  const v = localStorage.getItem(PIN_LOCK_UNTIL_KEY);
  return v ? parseInt(v, 10) : 0;
}
function setLockUntil(ts) {
  if (ts) localStorage.setItem(PIN_LOCK_UNTIL_KEY, String(ts));
  else localStorage.removeItem(PIN_LOCK_UNTIL_KEY);
}

function initPinScreen() {
  const savedPin = getSavedPin();
  pinState.current = '';
  pinState.firstPin = null;
  bioFailCount = 0; // アプリを開くたびにリセット

  const lockUntil = getLockUntil();
  if (lockUntil && lockUntil > Date.now()) {
    startLockCountdown(lockUntil);
  } else {
    setLockUntil(0);
  }

  if (savedPin) {
    pinState.mode = 'verify';
    const bioCredId = localStorage.getItem(BIO_CRED_ID_KEY);
    const bioAvailable = !!(bioCredId && window.PublicKeyCredential && window.isSecureContext);

   if (bioAvailable && !isPinLocked()) {
  setPinScreenUI('bio');
  document.getElementById('pin-message').textContent = 'Face ID / Touch ID で認証しています…';
  setTimeout(() => { triggerBiometricAuth(); }, 400);
} else {
  setPinScreenUI('pin');
  document.getElementById('pin-title').textContent = 'PINコードを入力';
  document.getElementById('pin-message').textContent = '4桁のPINを入力してください';
}


  } else {
    pinState.mode = 'setup1';
    setPinScreenUI('pin');
    document.getElementById('pin-title').textContent = 'PINコードを設定';
    document.getElementById('pin-message').textContent = '新しく使う4桁のPINを入力してください';
  }

  renderPinDots();
  bindPinKeypad();
  bindBiometricButton();
}



function bindPinKeypad() {
  const keypad = document.getElementById('pin-keypad');
  if (keypad.dataset.bound) return;
  keypad.dataset.bound = '1';
  keypad.addEventListener('click', (e) => {
    const btn = e.target.closest('.pin-key');
    if (!btn || btn.disabled) return;
    const key = btn.dataset.key;
    if (isPinLocked()) return;
    if (key === 'del') {
      pinState.current = pinState.current.slice(0, -1);
      renderPinDots();
      return;
    }
    if (pinState.current.length >= 4) return;
    pinState.current += key;
    renderPinDots();
    if (pinState.current.length === 4) {
      setTimeout(() => handlePinComplete(), 150);
    }
  });
}

function renderPinDots(errorMode = false) {
  const dots = document.querySelectorAll('#pin-dots .pin-dot');
  dots.forEach((dot, i) => {
    dot.classList.toggle('filled', i < pinState.current.length && !errorMode);
    dot.classList.toggle('error', errorMode);
  });
}

function isPinLocked() {
  const lockUntil = getLockUntil();
  return lockUntil && lockUntil > Date.now();
}

function startLockCountdown(lockUntil) {
  const keypad = document.getElementById('pin-keypad');
  const msgEl = document.getElementById('pin-lock-msg');
  keypad.querySelectorAll('.pin-key').forEach((b) => { b.disabled = true; });
  msgEl.hidden = false;

  clearInterval(pinState.lockTimerId);
  const tick = () => {
    const remain = Math.ceil((lockUntil - Date.now()) / 1000);
    if (remain <= 0) {
      clearInterval(pinState.lockTimerId);
      setLockUntil(0);
      setFailCount(0);
      msgEl.hidden = true;
      keypad.querySelectorAll('.pin-key').forEach((b) => {
        if (!b.classList.contains('pin-key-empty')) b.disabled = false;
      });
      pinState.current = '';
      renderPinDots();
    } else {
      msgEl.textContent = `あと${remain}秒で再試行可能です`;
    }
  };
  tick();
  pinState.lockTimerId = setInterval(tick, 500);
}

function handlePinComplete() {
  const entered = pinState.current;

  if (pinState.mode === 'setup1') {
    pinState.firstPin = entered;
    pinState.mode = 'setup2';
    pinState.current = '';
    document.getElementById('pin-message').textContent = 'もう一度同じPINを入力してください';
    renderPinDots();
    return;
  }

  if (pinState.mode === 'setup2') {
    if (entered === pinState.firstPin) {
      localStorage.setItem(PIN_KEY, entered);
      showToast('PINを設定しました');
      unlockApp();
    } else {
      document.getElementById('pin-message').textContent = '一致しませんでした。最初から入力してください';
      pinState.mode = 'setup1';
      pinState.firstPin = null;
      pinState.current = '';
      renderPinDots(true);
      setTimeout(() => renderPinDots(), 400);
    }
    return;
  }

  if (pinState.mode === 'verify') {
    const savedPin = getSavedPin();
    if (entered === savedPin) {
      setFailCount(0);
      setLockUntil(0);
      unlockApp();
    } else {
      const fails = getFailCount() + 1;
      setFailCount(fails);
      renderPinDots(true);
      pinState.current = '';
      if (fails >= MAX_FAIL) {
        const lockUntil = Date.now() + LOCK_DURATION_MS;
        setLockUntil(lockUntil);
        document.getElementById('pin-message').textContent = '入力を3回間違えました';
        startLockCountdown(lockUntil);
      } else {
        document.getElementById('pin-message').textContent = `PINが違います（あと${MAX_FAIL - fails}回）`;
      }
      setTimeout(() => renderPinDots(), 400);
    }
    return;
  }
}

function unlockApp() {
  // 色編集機能が準備できない場合は、
  // 色付き記録を古い入力欄で上書きしないよう起動を止める。
  if (
    window.kokoroEpisodeColorReady !== true ||
    window.kokoroAdviceColorReady !== true
  ) {
    // Face ID画面の途中でも、PIN画面に戻してメッセージを表示する。
    setPinScreenUI('pin');

    document.getElementById('pin-title').textContent =
      'アプリを開けません';

    document.getElementById('pin-message').textContent =
      '文字色機能を読み込めませんでした。通信を確認し、ページを再読み込みしてください。';

    pinState.current = '';
    pinState.firstPin = null;
    pinState.mode = 'verify';
    renderPinDots();

    console.error(
      '文字色機能の準備を確認できないため、アプリの起動を停止しました'
    );
    return;
  }

  document.getElementById('pin-screen').hidden = true;
  document.getElementById('app').hidden = false;
  initAppOnce();
  switchView('view-write');
}



function resetPin() {
  if (!confirm('PINをリセットします。次回起動時に新しいPINを設定してください。よろしいですか？')) return;
  localStorage.removeItem(PIN_KEY);
  localStorage.removeItem(PIN_FAIL_COUNT_KEY);
  localStorage.removeItem(PIN_LOCK_UNTIL_KEY);
  showToast('PINをリセットしました。再読み込みします');
  setTimeout(() => location.reload(), 1000);
}

/* ---------------------------------------------------------
 * 3. アプリ状態
 * --------------------------------------------------------- */
const appState = {
  selectedMood: null,
  selectedTagsInput: new Set(),
  selectedTagsSearch: new Set(),
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(), // 0-indexed
  calSelectedDate: todayStr(),
  currentDetailEntry: null,
  appInitialized: false,
  lastSearchTarget: 'diary',    // ★追加：直近の検索対象（PDF出力に使う）
  lastSearchResults: []         // ★追加：直近の検索結果（PDF出力に使う）
};


/* ---------------------------------------------------------
 * 4. タブ切替
 * --------------------------------------------------------- */
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const viewId = btn.dataset.view;
      switchView(viewId);
    });
  });
}

function switchView(viewId) {
  if (!confirmAdviceLeave()) return;

  // 対象の画面セクションとタブボタンを、事前に両方取得して存在確認する
  const targetView = document.getElementById(viewId);
  const targetTab  = document.querySelector(`.tab-btn[data-view="${viewId}"]`);

  // どちらか一方でも見つからなければ、ここで処理を止めて他のタブへの影響を防ぐ
  if (!targetView || !targetTab) {
    console.error('画面またはタブボタンが見つかりません:', viewId, { targetView, targetTab });
    showToast('この画面を表示できませんでした');
    return;
  }

  // 全タブ・全ビューの表示状態をいったんリセット
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active-view'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));

  // 対象だけをアクティブにする
  targetView.classList.add('active-view');
  targetTab.classList.add('active');

  // ★追加：タブ切替時に、ウィンドウ・メインコンテンツ領域の両方を最上部へリセットする
  //   （どちらが実際のスクロール領域かに関わらず両方リセットすることで確実に効かせる）
  window.scrollTo({ top: 0, behavior: 'instant' });
  const mainEl = document.querySelector('.app-main');
  if (mainEl) mainEl.scrollTop = 0;

  // 以降は既存の処理をそのまま残す
  if (viewId === 'view-write') {
    const titleEmpty = document.getElementById('entry-title').value.trim() === '';
    const bodyEmpty  = document.getElementById('entry-body').value.trim() === '';
    if (titleEmpty && bodyEmpty) setEntryFormDateTime();
  }
  if (viewId === 'view-list') refreshListView();
  if (viewId === 'view-calendar') refreshCalendarView();
  if (viewId === 'view-racket') {
    document.getElementById('racket-form-view').hidden = true;
    document.getElementById('racket-list-view').hidden = false;
    refreshRacketList();
  }
    if (viewId === 'view-thought') {
    setThoughtMode('daily');
  }


  if (viewId === 'view-voice') {
    showVoiceListView();
    refreshVoiceList();
  }
}




/* ---------------------------------------------------------
 * 5. 「書く」フォーム
 * --------------------------------------------------------- */
/** 「書く」フォームの日時欄に現在の日時をセットする */
function setEntryFormDateTime() {
  const now = new Date();
  document.getElementById('entry-date').value = formatDate(now);
  document.getElementById('entry-time').value = formatTime(now);
  // ★entry-date-displayは削除済みのため、ここでは何もしない
}

function initWriteForm() {
  // フォーム初期化時に現在の日時をデフォルトでセットする
  setEntryFormDateTime();

  // ★entry-date-displayは削除済みのため、日付変更時のリスナーも不要

  document.getElementById('mood-picker').addEventListener('click', (e) => {
    const btn = e.target.closest('.mood-btn');
    if (!btn) return;
    const mood = parseInt(btn.dataset.mood, 10);
    appState.selectedMood = (appState.selectedMood === mood) ? null : mood;
    renderMoodPicker();
  });

  document.getElementById('tag-chips-input').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (appState.selectedTagsInput.has(tag)) appState.selectedTagsInput.delete(tag);
    else appState.selectedTagsInput.add(tag);
    renderTagChips('tag-chips-input', appState.selectedTagsInput);
  });

  document.getElementById('entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await handleSaveEntry();
  });
}

function renderMoodPicker() {
  document.querySelectorAll('#mood-picker .mood-btn').forEach((btn) => {
    const mood = parseInt(btn.dataset.mood, 10);
    btn.classList.toggle('selected', mood === appState.selectedMood);
  });
}

function renderTagChips(containerId, selectedSet) {
  document.querySelectorAll(`#${containerId} .tag-chip`).forEach((btn) => {
    btn.classList.toggle('selected', selectedSet.has(btn.dataset.tag));
  });
}

async function handleSaveEntry() {
  const dateEl  = document.getElementById('entry-date');
  const timeEl  = document.getElementById('entry-time');
  const titleEl = document.getElementById('entry-title');
  const bodyEl  = document.getElementById('entry-body');

  const date  = dateEl.value;
  const time  = timeEl.value;
  const title = titleEl.value.trim();
  const body  = bodyEl.value.trim();

  if (!date || !time) { showToast('日付と時刻を入力してください'); return; }
  if (!title || !body) { showToast('タイトルと本文を入力してください'); return; }

  try {
    const maxSeq = await dbGetMaxSeqForDate(date);
    const seq = maxSeq + 1;

    const entry = {
      date, time, seq, title, body,
      mood: appState.selectedMood,
      tags: Array.from(appState.selectedTagsInput),
      createdAt: new Date().toISOString()
    };

    await dbAddEntry(entry);

    titleEl.value = '';
    bodyEl.value = '';
    appState.selectedMood = null;
    appState.selectedTagsInput.clear();
    renderMoodPicker();
    renderTagChips('tag-chips-input', appState.selectedTagsInput);

    setEntryFormDateTime();

    showToast('保存しました ✅');

    document.getElementById('list-date-picker').value = date;
    appState.calSelectedDate = date;
  } catch (err) {
    showError('保存に失敗しました', err);
  }
}



/* ---------------------------------------------------------
 * 6. 一覧表示
 * --------------------------------------------------------- */
function initListView() {
  const picker = document.getElementById('list-date-picker');
  picker.value = todayStr();
  picker.addEventListener('change', () => {
    appState.calSelectedDate = picker.value;
    refreshListView();
  });

  document.getElementById('btn-pdf-day').addEventListener('click', () => {
    const date = document.getElementById('list-date-picker').value;
    if (!date) { showToast('日付を選択してください'); return; }
    exportDayToPdf(date);
  });
}

async function refreshListView() {
  const date = document.getElementById('list-date-picker').value || todayStr();
  const listEl = document.getElementById('entry-list');
  const emptyEl = document.getElementById('entry-list-empty');
  try {
    const rows = await dbGetEntriesByDate(date);
    renderEntryList(listEl, rows, false);
    markMigratedThoughtButtons(listEl);

    emptyEl.hidden = rows.length > 0;
  } catch (err) {
    showError('一覧の取得に失敗しました', err);
  }
}

/** 一覧のボタンを、移行済みの日記だけ「✅ 移行済み」の表示にする */
async function markMigratedThoughtButtons(listEl) {
  if (!listEl) return;
  try {
    const keys = await getMigratedSourceKeys();
    listEl.querySelectorAll('.btn-thought-migrate').forEach((btn) => {
      const done = !!btn.dataset.key && keys.has(btn.dataset.key);
      btn.classList.toggle('migrated', done);
      btn.textContent = done ? '✅ 移行済み' : '🧠 思考記録へ';
    });
  } catch (err) {
    console.error('移行済み表示の更新に失敗しました', err);
  }
}


function renderEntryList(listEl, rows, showDate) {
  listEl.innerHTML = '';
  rows.forEach((row) => {
    const li = document.createElement('li');
    li.className = 'entry-item';
    const moodEmoji = row.mood ? MOOD_EMOJI[row.mood] : '';
    const tagsHtml = (row.tags || []).map((t) => `<span class="tag-badge">${escapeHtml(t)}</span>`).join('');
    li.innerHTML = `
      <div class="entry-item-head">
        <span class="entry-seq">#${pad2(row.seq)}</span>
        ${showDate ? `<span class="entry-date-label">${escapeHtml(row.date)}</span>` : ''}
        <span class="entry-time">${escapeHtml(row.time)}</span>
        ${moodEmoji ? `<span class="entry-mood">${moodEmoji}</span>` : ''}
        <span class="entry-title-text">${escapeHtml(row.title)}</span>
      </div>
      ${tagsHtml ? `<div class="tag-badges">${tagsHtml}</div>` : ''}
      <div class="entry-item-actions">
        <button type="button" class="btn-thought-migrate" data-id="${row.id}" data-key="${escapeHtml(row.createdAt || '')}">🧠 思考記録へ</button>
        <button type="button" class="btn-racket-migrate" data-id="${row.id}">🎭 ラケット感情へ</button>
      </div>
    `;
    li.addEventListener('click', (e) => {
      // どちらかのボタン押下時は詳細モーダルを開かない
      if (e.target.closest('.btn-racket-migrate') || e.target.closest('.btn-thought-migrate')) return;
      openDetailModal(row);
    });
    listEl.appendChild(li);
  });
}



/* ---------------------------------------------------------
 * 7. 詳細モーダル
 * --------------------------------------------------------- */
function initDetailModal() {
  document.getElementById('detail-close').addEventListener('click', closeDetailModal);
  document.getElementById('detail-modal').addEventListener('click', (e) => {
    if (e.target.id === 'detail-modal') closeDetailModal();
  });
  document.getElementById('detail-delete').addEventListener('click', async () => {
    if (!appState.currentDetailEntry) return;
    if (!confirm('この記録を削除します。よろしいですか？')) return;
    try {
      await dbDeleteEntry(appState.currentDetailEntry.id);
      showToast('削除しました');
      closeDetailModal();
      refreshListView();
      refreshCalendarView();
    } catch (err) {
      showError('削除に失敗しました', err);
    }
  });
}

function openDetailModal(row) {
  appState.currentDetailEntry = row;
  const moodEmoji = row.mood ? MOOD_EMOJI[row.mood] : '未選択';
  document.getElementById('detail-meta').textContent =
    `${row.date} #${pad2(row.seq)}｜${row.time}｜気分：${moodEmoji}`;
  document.getElementById('detail-title').textContent = row.title;
  document.getElementById('detail-body').textContent = row.body;
  const tagsHtml = (row.tags || []).map((t) => `<span class="tag-badge">${escapeHtml(t)}</span>`).join('');
  document.getElementById('detail-tags').innerHTML = tagsHtml;
  document.getElementById('detail-modal').hidden = false;
}

function closeDetailModal() {
  document.getElementById('detail-modal').hidden = true;
  appState.currentDetailEntry = null;
}

/* ---------------------------------------------------------
 * 8. カレンダービュー
 * --------------------------------------------------------- */
function initCalendarView() {
  document.getElementById('cal-prev').addEventListener('click', () => {
    appState.calMonth -= 1;
    if (appState.calMonth < 0) { appState.calMonth = 11; appState.calYear -= 1; }
    refreshCalendarView();
  });
  document.getElementById('cal-next').addEventListener('click', () => {
    appState.calMonth += 1;
    if (appState.calMonth > 11) { appState.calMonth = 0; appState.calYear += 1; }
    refreshCalendarView();
  });
}

async function refreshCalendarView() {
  const { calYear, calMonth } = appState;
  document.getElementById('cal-month-label').textContent = `${calYear}年${calMonth + 1}月`;

  let allRows = [];
  try {
    allRows = await dbGetAllEntries();
  } catch (err) {
    showError('カレンダーデータの取得に失敗しました', err);
  }
  const datesWithEntry = new Set(allRows.map((r) => r.date));

  const grid = document.getElementById('calendar-grid');
  grid.innerHTML = '';

  const firstDay = new Date(calYear, calMonth, 1);
  const startWeekday = firstDay.getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const todayS = todayStr();

  for (let i = 0; i < startWeekday; i++) {
    const cell = document.createElement('div');
    cell.className = 'cal-day empty';
    grid.appendChild(cell);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${calYear}-${pad2(calMonth + 1)}-${pad2(d)}`;
    const cell = document.createElement('div');
    cell.className = 'cal-day';
    if (dateStr === todayS) cell.classList.add('today');
    if (dateStr === appState.calSelectedDate) cell.classList.add('selected');
    const hasEntry = datesWithEntry.has(dateStr);
    cell.innerHTML = `<span>${d}</span>${hasEntry ? '<span class="cal-dot"></span>' : ''}`;
    cell.addEventListener('click', () => {
      appState.calSelectedDate = dateStr;
      document.getElementById('list-date-picker').value = dateStr;
      switchView('view-list');
    });
    grid.appendChild(cell);
  }
}

/* ---------------------------------------------------------
 * 9. 検索（日記／思考記録／ラケット感情の統合）
 * --------------------------------------------------------- */
function initSearchView() {
  document.getElementById('tag-chips-search').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (appState.selectedTagsSearch.has(tag)) appState.selectedTagsSearch.delete(tag);
    else appState.selectedTagsSearch.add(tag);
    renderTagChips('tag-chips-search', appState.selectedTagsSearch);
  });

  document.getElementById('btn-search').addEventListener('click', runSearch);

  // ★イベント委譲方式：親要素に1つだけリスナーを付けることで、より確実に動作させる
  const targetContainer = document.querySelector('.search-target-selector');
  targetContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.target-btn');
    if (!btn) return; // ボタン以外がクリックされた場合は何もしない

    document.querySelectorAll('.target-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.target;
    appState.lastSearchTarget = target;

    document.getElementById('search-tags-row').hidden = (target !== 'diary');

    const kw = document.getElementById('search-keyword');
    if (target === 'diary')   kw.placeholder = 'タイトル・本文から検索';
    if (target === 'thought') kw.placeholder = '出来事から検索';
    if (target === 'racket')  kw.placeholder = '出来事・考え・感情から検索';
    if (target === 'voice')   kw.placeholder = '心のメモの内容から検索'; // ★追加


    document.getElementById('search-result-list').innerHTML = '';
    document.getElementById('search-result-empty').hidden = true;
    document.getElementById('search-thought-averages').hidden = true;
    document.getElementById('btn-search-pdf').hidden = true;
  });

  document.getElementById('btn-search-pdf').addEventListener('click', () => {
    exportSearchResultsToPdf(
      appState.lastSearchTarget,
      appState.lastSearchResults,
      document.getElementById('search-date-from').value,
      document.getElementById('search-date-to').value
    );
  });
}



/** 平均スコアの対象項目（検索・期間分析・PDFで共用） */
const THOUGHT_AVG_FIELDS = [
  { key: 'pac',            label: '② PAC（自他肯定の構え）' },
  { key: 'parallelFamily', label: '③ 平行交流：家族（配偶者）' },
  { key: 'parallelOther',  label: '③ 平行交流：他者' },
  { key: 'objectivity',    label: '④ 客観性（A）' },
  { key: 'selfAffirm',     label: '⑤ 自己肯定' },
  { key: 'otherAffirm',    label: '⑥ 他者肯定' },
  { key: 'emotion',        label: '⑦ 感情表現（FC）' },
  { key: 'mood',           label: '⑧ 気分点数（ー100〜＋100）' }
];

/** 四捨五入（0.5は絶対値が大きい側へ。-12.5 → -13、-0 は 0 にする） */
function roundHalfAway(n) {
  return (Math.sign(n) * Math.round(Math.abs(n))) || 0;
}

/**
 * 指定項目の平均を計算する（rows は「1日1件」の配列なので、日単位の平均になる）。
 * 未記入の日は除外。値が1つも無ければ null
 */
function calcThoughtAverage(rows, key) {
  const vals = rows
    .map((r) => r[key])
    .filter((v) => v != null && String(v).trim() !== '')
    .map(Number)
    .filter(Number.isFinite);

  if (vals.length === 0) return null;

  const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;

  // ⑧気分は「平均から直接」10点刻みに丸める（先に整数へ丸めると二重丸めになる）
  // それ以外は、これまでどおり整数に四捨五入
  const value = key === 'mood'
    ? Math.max(-100, Math.min(100, roundHalfAway(avg / 10) * 10))
    : roundHalfAway(avg);

  return { value, count: vals.length };
}


function formatThoughtAverage(key, value) {
  if (key === 'mood') return value > 0 ? `+${value}` : String(value);
  return `${value} / 10`;
}

/** 平均スコアのカード群を、指定の入れ物に描画する */
function renderAverageItems(gridEl, rows) {
  gridEl.innerHTML = '';
  THOUGHT_AVG_FIELDS.forEach(({ key, label }) => {
    const avg = calcThoughtAverage(rows, key);
    let displayVal = '−';
    let moodClass = '';
    if (avg) {
      displayVal = formatThoughtAverage(key, avg.value);
      if (key === 'mood') {
        moodClass = avg.value > 0 ? 'mood-positive' : avg.value < 0 ? 'mood-negative' : 'mood-neutral';
      }
    }
    const item = document.createElement('div');
    item.className = 'avg-item';
    item.innerHTML = `<span class="avg-item-label">${escapeHtml(label)}</span><span class="avg-item-value ${moodClass}">${escapeHtml(displayVal)}</span>`;
    gridEl.appendChild(item);
  });
}

/** 思考記録の平均スコアを、検索画面のパネルに描画する */
function renderThoughtAverages(rows) {
  renderAverageItems(document.getElementById('averages-grid'), rows);
  document.getElementById('avg-count').textContent = String(rows.length);
}



/** 思考記録の検索結果を一覧カードとして描画する */
function renderSearchThoughtCards(listEl, rows) {
  listEl.innerHTML = '';
  rows.forEach((row) => {
    const summary = buildThoughtEpisodeSummary(row);

    const li = document.createElement('li');
    li.className = 'thought-entry-item';
    li.innerHTML = `
      <div class="thought-entry-head">
        <span class="thought-badge">🧠 思考記録</span>
        <span class="entry-date-label">${escapeHtml(formatDateJp(row.date))}</span>
        ${summary.badgesHtml}
      </div>
      <div class="thought-entry-scores">${escapeHtml(buildThoughtScoreText(row))}</div>
      <div class="thought-episode-list">${summary.listHtml}</div>`;
    li.addEventListener('click', () => {
      switchView('view-thought');   // 先に思考記録タブへ移動する
      openThoughtForm(row);
    });
    listEl.appendChild(li);
  });
}



/** ラケット感情の検索結果を一覧カードとして描画する（①②③の内容を表示） */
function renderSearchRacketCards(listEl, rows) {
  const preview = (text, len = 24) => {
    if (!text) return '（未記入）';
    return text.length > len ? text.slice(0, len) + '…' : text;
  };
  listEl.innerHTML = '';
  rows.forEach((row) => {
    const li = document.createElement('li');
    li.className = 'racket-entry-item';
    li.innerHTML = `
      <div class="racket-entry-head">
        <span class="racket-badge">🎭 ラケット感情</span>
        <span class="entry-date-label">${escapeHtml(row.date)}</span>
        <span class="entry-seq">#${pad2(row.seq)}</span>
      </div>
      <div class="racket-entry-title">${escapeHtml(row.title)}</div>
      <div class="racket-preview">
        <div><strong>①出来事：</strong>${escapeHtml(preview(row.racket.event))}</div>
        <div><strong>②考え：</strong>${escapeHtml(preview(row.racket.thought))}</div>
        <div><strong>③感情：</strong>${escapeHtml(preview(row.racket.feeling))}</div>
      </div>
    `;
    li.addEventListener('click', () => openRacketTab(row));
    listEl.appendChild(li);
  });
}

/** 心のメモの検索結果を一覧カードとして描画する */
function renderSearchVoiceCards(listEl, rows) {
  listEl.innerHTML = '';
  rows.forEach((row) => {
    const fallback = row.createdAt ? new Date(row.createdAt) : null;
    const dateLabel = (row.date && row.time)
      ? `${formatDateJp(row.date)} ${row.time}`
      : (fallback ? `${formatDateJp(formatDate(fallback))} ${formatTime(fallback)}` : '（日時不明）');

    const lines = (row.content || '').split('\n').map((l) => l.trim()).filter((l) => l !== '');
    const previewLines = lines.slice(0, 3);
    const remaining = lines.length - previewLines.length;

    const li = document.createElement('li');
    li.className = 'voice-entry-item';
    li.innerHTML = `
      <div class="voice-entry-head">
        <span class="voice-badge">💭 心のメモ</span>
        <span class="voice-entry-date">${escapeHtml(dateLabel)}</span>
      </div>
      <ul class="voice-entry-preview">
        ${previewLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
      </ul>
      ${remaining > 0 ? `<p class="voice-entry-more">…他${remaining}行</p>` : ''}
    `;
    li.addEventListener('click', () => {
      switchView('view-voice');
      openVoiceForm(row);
    });
    listEl.appendChild(li);
  });
}


async function runSearch() {
  const target   = document.querySelector('.target-btn.active').dataset.target;
  const keyword  = document.getElementById('search-keyword').value.trim().toLowerCase();
  const dateFrom = document.getElementById('search-date-from').value;
  const dateTo   = document.getElementById('search-date-to').value;
  const tags     = appState.selectedTagsSearch;

  const listEl  = document.getElementById('search-result-list');
  const emptyEl = document.getElementById('search-result-empty');
  const avgEl   = document.getElementById('search-thought-averages');
  const pdfBtn  = document.getElementById('btn-search-pdf');

  appState.lastSearchTarget = target;
  appState.lastSearchResults = [];

  try {
    if (target === 'diary') {
      avgEl.hidden = true;
      const all = await dbGetAllEntries();
      let filtered = all.filter((row) => {
        if (keyword) {
          const inTitle = (row.title || '').toLowerCase().includes(keyword);
          const inBody = (row.body || '').toLowerCase().includes(keyword);
          if (!inTitle && !inBody) return false;
        }
        if (dateFrom && row.date < dateFrom) return false;
        if (dateTo && row.date > dateTo) return false;
        if (tags.size > 0) {
          if (!(row.tags || []).some((t) => tags.has(t))) return false;
        }
        return true;
      });
            // ★修正：日付順 → 同日内は時刻の古い順 に統一
      filtered.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        if (a.time !== b.time) return a.time < b.time ? -1 : 1;
        return (a.seq || 0) - (b.seq || 0);
      });
      renderEntryList(listEl, filtered, true);
      markMigratedThoughtButtons(listEl);

      emptyEl.hidden = filtered.length > 0;
      appState.lastSearchResults = filtered;
      pdfBtn.hidden = filtered.length === 0;

    } else if (target === 'thought') {
      const all = await dbGetAllThoughts();
      let filtered = all.filter((row) => {
        if (keyword && !(row.event || '').toLowerCase().includes(keyword)) return false;
        if (dateFrom && row.date < dateFrom) return false;
        if (dateTo && row.date > dateTo) return false;
        return true;
      });
      // ★日毎に並べる（古い日付→新しい日付）
            filtered.sort((a, b) => (a.date < b.date ? -1 : 1));

      renderSearchThoughtCards(listEl, filtered);
      emptyEl.hidden = filtered.length > 0;
      appState.lastSearchResults = filtered;
      pdfBtn.hidden = filtered.length === 0;

      if (filtered.length > 0) {
        renderThoughtAverages(filtered);
        avgEl.hidden = false;
      } else {
        avgEl.hidden = true;
      }

   } else if (target === 'racket') {
  avgEl.hidden = true;
  const all = await dbGetAllEntries();
  let filtered = all.filter((row) => {
    if (!row.racket || (!row.racket.event && !row.racket.thought && !row.racket.feeling)) return false;
    if (keyword) {
      const r = row.racket;
      if (![r.event, r.thought, r.feeling].some((t) => (t || '').toLowerCase().includes(keyword))) return false;
    }
    if (dateFrom && row.date < dateFrom) return false;
    if (dateTo && row.date > dateTo) return false;
    return true;
  });
  // ★復元：日付順 → 同日内は時刻の古い順（日記の検索結果と統一）
  filtered.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    return (a.seq || 0) - (b.seq || 0);
  });
  // ★復元：画面への描画と状態更新
  renderSearchRacketCards(listEl, filtered);
  emptyEl.hidden = filtered.length > 0;
  appState.lastSearchResults = filtered;
  pdfBtn.hidden = filtered.length === 0;

} else if (target === 'voice') {
      avgEl.hidden = true;
      const all = await dbGetAllVoices();
      let filtered = all.filter((row) => {
        if (keyword && !(row.content || '').toLowerCase().includes(keyword)) return false;
        // date未登録の旧データはcreatedAtから日付を補完してフィルタする
        const rowDate = row.date || (row.createdAt ? row.createdAt.slice(0, 10) : '');
        if (dateFrom && rowDate < dateFrom) return false;
        if (dateTo   && rowDate > dateTo)   return false;
        return true;
      });
      // 日付・時刻の古い順に並べる（他の検索結果・PDF出力と統一）
      filtered.sort((a, b) => {
        const aKey = (a.date && a.time) ? `${a.date} ${a.time}` : (a.createdAt || '');
        const bKey = (b.date && b.time) ? `${b.date} ${b.time}` : (b.createdAt || '');
        return aKey < bKey ? -1 : 1;
      });

      renderSearchVoiceCards(listEl, filtered);
      emptyEl.hidden = filtered.length > 0;
      appState.lastSearchResults = filtered;
      pdfBtn.hidden = filtered.length === 0;
    }
  } catch (err) {
    showError('検索に失敗しました', err);
     }
}



/* ---------------------------------------------------------
 * 10. PDF出力（日本語フォント：実行時フェッチ＋キャッシュ方式）
 * --------------------------------------------------------- */
const JP_FONT_CACHE_KEY = 'diary_jp_font_base64_v1';
// jsDelivr（CORS許可・GitHub上のgoogle/fontsリポジトリから日本語フォントを配信）
// ※ Noto Sans JPは可変フォント(Variable Font)のみの配信でjsPDFとの相性が悪いため、
//   固定ウェイトの日本語対応フォント「M PLUS 1p」を使用する
const JP_FONT_URL = 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/mplus1p/MPLUS1p-Regular.ttf';

function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

async function getJapaneseFontBase64() {
  const cached = localStorage.getItem(JP_FONT_CACHE_KEY);
  if (cached) return cached;

  const res = await fetch(JP_FONT_URL, { mode: 'cors' });
  if (!res.ok) throw new Error('フォント取得に失敗: HTTP ' + res.status);
  const buffer = await res.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  try {
    localStorage.setItem(JP_FONT_CACHE_KEY, base64);
  } catch (e) {
    // 容量オーバー等はキャッシュ失敗しても致命的ではないので握りつぶす
    console.error('フォントキャッシュ保存に失敗', e);
  }
  return base64;
}

async function exportDayToPdf(dateStr) {
  showToast('PDFを生成しています…');
  try {
    const rows = await dbGetEntriesByDate(dateStr);
    if (rows.length === 0) {
      showToast('この日の記録がありません');
      return;
    }

    let fontBase64;
    try {
      fontBase64 = await getJapaneseFontBase64();
    } catch (err) {
      console.error('日本語フォント取得エラー', err);
      showToast('⚠️ 日本語フォントの読み込みに失敗しました。ネット接続を確認して再度お試しください');
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });

    doc.addFileToVFS('NotoSansJP-Regular.ttf', fontBase64);
    doc.addFont('NotoSansJP-Regular.ttf', 'NotoSansJP', 'normal');
    doc.setFont('NotoSansJP');

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 40;
    const marginBottom = 50;
    let y = 60;

    // 対象日付を大きく表示
    doc.setFontSize(22);
    doc.text(dateStr, marginX, y);
    y += 34;
    doc.setDrawColor(200);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 26;

    function ensureSpace(neededHeight) {
      if (y + neededHeight > pageHeight - marginBottom) {
        doc.addPage();
        doc.setFont('NotoSansJP');
        y = 50;
      }
    }

    rows.forEach((row, idx) => {
      if (idx > 0) {
        ensureSpace(20);
        doc.setDrawColor(220);
        doc.line(marginX, y, pageWidth - marginX, y);
        y += 20;
      }

      const moodEmoji = row.mood ? (MOOD_EMOJI[row.mood] || '') : '';
      const heading = `#${pad2(row.seq)}｜${row.time}｜${moodEmoji}｜${row.title}`;
      ensureSpace(26);
      doc.setFontSize(14);
      const headingLines = doc.splitTextToSize(heading, pageWidth - marginX * 2);
      headingLines.forEach((line) => {
        ensureSpace(20);
        doc.text(line, marginX, y);
        y += 20;
      });

      if (row.tags && row.tags.length > 0) {
        ensureSpace(18);
        doc.setFontSize(10);
        doc.text('タグ: ' + row.tags.join('、'), marginX, y);
        y += 18;
      }

      doc.setFontSize(11);
      const bodyLines = doc.splitTextToSize(row.body || '', pageWidth - marginX * 2);
      bodyLines.forEach((line) => {
        ensureSpace(16);
        doc.text(line, marginX, y);
        y += 16;
      });

      y += 8;
    });

    doc.save(`diary_${dateStr}.pdf`);
    showToast('PDFを保存しました 📄');
  } catch (err) {
    showError('PDF出力に失敗しました', err);
  }
}

/* ---------------------------------------------------------
 * 11. バックアップ・インポート
 * --------------------------------------------------------- */
const LAST_BACKUP_KEY = 'lastBackupAt';

function initSettingsView() {
  document.getElementById('btn-backup').addEventListener('click', doBackup);
  document.getElementById('btn-import').addEventListener('click', () => {
    document.getElementById('import-file-input').click();
  });
  document.getElementById('import-file-input').addEventListener('change', handleImportFile);
  document.getElementById('btn-reset-pin').addEventListener('click', resetPin);
  refreshBackupInfo();
}

async function doBackup() {
  try {
    const entries = await dbGetAllEntries();
    const nowIso = new Date().toISOString();
    const thoughts = await dbGetAllThoughts();
    const voices = await dbGetAllVoices();
    const periodAnalyses = await dbGetAllPeriodAnalyses();   // ★追加
    const teacherAdvices = await dbGetAllAdvices();

    const payload = {
      version: 1,
      exportedAt: nowIso,
      entries,
      customTags,
      thoughts,
      voices,
      periodAnalyses,
      teacherAdvices
                                         // ★追加
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const fname = `diary_backup_${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}.json`;
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    localStorage.setItem(LAST_BACKUP_KEY, nowIso);
    refreshBackupInfo();
    showToast('バックアップを保存しました 📦');
  } catch (err) {
    showError('バックアップに失敗しました', err);
  }
}

/** 前回のバックアップ日時と、バックアップ推奨メッセージを表示する */
function refreshBackupInfo() {
  const infoEl = document.getElementById('last-backup-info');
  const warnEl = document.getElementById('backup-warning');
  if (!infoEl || !warnEl) return;
  const lastIso = localStorage.getItem(LAST_BACKUP_KEY);
  if (!lastIso) {
    infoEl.textContent = '前回バックアップ：まだありません';
    warnEl.hidden = false;
    return;
  }
  const d = new Date(lastIso);
  const label = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  infoEl.textContent = `前回バックアップ：${label}`;

  const diffDays = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24);
  warnEl.hidden = diffDays < 7;
}


async function handleImportFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const json = JSON.parse(text);

    if (typeof json !== 'object' || json === null || !Array.isArray(json.entries)) {
      throw new Error('不正なバックアップファイル形式です');
    }
    if (json.version !== 1) {
      console.error('未知のバックアップバージョン:', json.version);
    }

    if (!confirm(`${json.entries.length}件の記録を復元します。既存のデータはすべて削除されます。よろしいですか？`)) {
      return;
    }

    // ①日記データを入れ替え
    await dbClearAll();
    await dbBulkAdd(json.entries);

    // バックアップに含まれているストアだけ、復元前に全消去する
    if (Array.isArray(json.thoughts))       await dbClearStore(THOUGHT_STORE);
    if (Array.isArray(json.voices))         await dbClearStore(VOICE_STORE);
    if (Array.isArray(json.periodAnalyses)) await dbClearStore(PERIOD_STORE);
    if (Array.isArray(json.teacherAdvices)) await dbClearStore(ADVICE_STORE);


    // ②カスタムタグ
    if (Array.isArray(json.customTags)) {
      customTags = json.customTags;
      saveCustomTags();
      renderTagManageList();
      renderAllTagChipContainers();
    }

    // ③思考記録・心のメモ・期間分析
    if (Array.isArray(json.thoughts)) {
      await dbBulkAddThoughts(json.thoughts);   // seq が無い旧バックアップは #1 として復元
    }
    if (Array.isArray(json.voices)) {
      await dbBulkAddVoices(json.voices);
    }
    if (Array.isArray(json.periodAnalyses)) {
      await dbBulkAddPeriodAnalyses(json.periodAnalyses);
    }
    if (Array.isArray(json.teacherAdvices)) {
      await dbBulkAddAdvices(json.teacherAdvices);
    }


    showToast('復元が完了しました ✅');
    await refreshListView();
    await refreshCalendarView();
    document.getElementById('search-result-list').innerHTML = '';
    document.getElementById('search-result-empty').hidden = true;
  } catch (err) {
    showError('インポートに失敗しました。ファイル形式を確認してください', err);
  }
}



/* ---------------------------------------------------------
 * 12. 初期化
 * --------------------------------------------------------- */
function initAppOnce() {
  if (appState.appInitialized) return;
  appState.appInitialized = true;

  const versionEl = document.getElementById('app-version');
  if (versionEl) versionEl.textContent = `v${APP_VERSION}`;

  // ★1つの関数が失敗しても、後続の処理を止めないようにするヘルパー
  const safeInit = (name, fn) => {
    try { fn(); } catch (err) { console.error(`[初期化エラー：${name}]`, err); }
  };

  safeInit('loadCustomTags', loadCustomTags);
  safeInit('renderAllTagChipContainers', renderAllTagChipContainers);
  safeInit('initTagManagement', initTagManagement);
  safeInit('initTabOrderSettings', initTabOrderSettings);
  safeInit('initBiometricSettings', initBiometricSettings);

  safeInit('initTabs', initTabs);
  safeInit('initWriteForm', initWriteForm);
  safeInit('initPolishCopyButton', initPolishCopyButton);
  safeInit('initListView', initListView);
  safeInit('initDetailModal', initDetailModal);
  safeInit('initEditModal', initEditModal);
  safeInit('initEditPolishCopyButton', initEditPolishCopyButton);
  safeInit('initCalendarView', initCalendarView);
  safeInit('initSearchView', initSearchView);
  safeInit('initSettingsView', initSettingsView);
  safeInit('initRacketTab', initRacketTab);
  safeInit('initThoughtTab', initThoughtTab);
  safeInit('initPeriodEventCopyButton', () => initPeriodEventCopyButton());
  safeInit('initAdviceFeature', initAdviceFeature);
  safeInit('initVoiceTab', initVoiceTab);

    safeInit('bindRacketMigrateButtons(entry-list)', () =>
    bindRacketMigrateButtons(document.getElementById('entry-list')));
  safeInit('bindRacketMigrateButtons(search-result-list)', () =>
    bindRacketMigrateButtons(document.getElementById('search-result-list')));

  // ★追加：思考記録への移行ボタンも、一覧タブ・検索結果の両方にバインドする
  safeInit('bindThoughtMigrateButtons(entry-list)', () =>
    bindThoughtMigrateButtons(document.getElementById('entry-list')));
  safeInit('bindThoughtMigrateButtons(search-result-list)', () =>
    bindThoughtMigrateButtons(document.getElementById('search-result-list')));

  safeInit('refreshListView', refreshListView);
  safeInit('refreshCalendarView', refreshCalendarView);
}

document.addEventListener('DOMContentLoaded', () => {
  initPinScreen();
});

/* ---------------------------------------------------------
 * 13. 編集（修正）機能
 * --------------------------------------------------------- */

/** IDでエントリを1件取得する */
async function dbGetEntryById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/** エントリを上書き保存する（put = 同じidのレコードを更新） */
async function dbUpdateEntry(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(entry);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/* 編集モーダル専用の状態（既存のappStateとは分離して管理） */
const editState = {
  selectedMood: null,
  selectedTags: new Set()
};

function initEditModal() {
  // 気分ピッカー（編集用）
  document.getElementById('edit-mood-picker').addEventListener('click', (e) => {
    const btn = e.target.closest('.mood-btn');
    if (!btn) return;
    const mood = parseInt(btn.dataset.mood, 10);
    editState.selectedMood = (editState.selectedMood === mood) ? null : mood;
    renderEditMoodPicker();
  });

  // タグチップ（編集用）：既存のrenderTagChipsを再利用
  document.getElementById('edit-tag-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (editState.selectedTags.has(tag)) editState.selectedTags.delete(tag);
    else editState.selectedTags.add(tag);
    renderTagChips('edit-tag-chips', editState.selectedTags);
  });

  // 保存
  document.getElementById('edit-form').addEventListener('submit', handleEditSubmit);

  // 閉じる系
  document.getElementById('edit-close').addEventListener('click', closeEditModal);
  document.getElementById('edit-cancel').addEventListener('click', closeEditModal);
  document.getElementById('edit-modal').addEventListener('click', (e) => {
    if (e.target.id === 'edit-modal') closeEditModal();
  });

  // 詳細モーダルの「編集」ボタン
  // ※ 既存の initDetailModal() は変更せず、こちらで独立してイベントを設定する
  document.getElementById('detail-edit').addEventListener('click', () => {
    const entry = appState.currentDetailEntry;
    if (!entry) return;
    openEditModal(entry);
  });
}

function renderEditMoodPicker() {
  document.querySelectorAll('#edit-mood-picker .mood-btn').forEach((btn) => {
    const mood = parseInt(btn.dataset.mood, 10);
    btn.classList.toggle('selected', mood === editState.selectedMood);
  });
}

function openEditModal(entry) {
  // 詳細モーダルを閉じる（appState.currentDetailEntryはリセットせず、
  // entryをパラメータで直接受け取ることで安全に処理する）
  document.getElementById('detail-modal').hidden = true;

  document.getElementById('edit-id').value    = entry.id;
  document.getElementById('edit-date').value  = entry.date;
  document.getElementById('edit-time').value  = entry.time;
  document.getElementById('edit-title').value = entry.title;
  document.getElementById('edit-body').value  = entry.body;

  editState.selectedMood = entry.mood ?? null;
  renderEditMoodPicker();

  editState.selectedTags = new Set(Array.isArray(entry.tags) ? entry.tags : []);
  renderTagChips('edit-tag-chips', editState.selectedTags);

  document.getElementById('edit-modal').hidden = false;
}

function closeEditModal() {
  document.getElementById('edit-modal').hidden = true;
}

async function handleEditSubmit(e) {
  e.preventDefault();

  const id       = Number(document.getElementById('edit-id').value);
  const newDate  = document.getElementById('edit-date').value;
  const newTime  = document.getElementById('edit-time').value;
  const newTitle = document.getElementById('edit-title').value.trim();
  const newBody  = document.getElementById('edit-body').value.trim();

  if (!newDate || !newTime) { showToast('日付と時刻を入力してください'); return; }
  if (!newTitle) { showToast('タイトルを入力してください'); return; }
  if (!newBody)  { showToast('本文を入力してください'); return; }

  try {
    const original = await dbGetEntryById(id);
    if (!original) { showToast('記録が見つかりませんでした'); return; }

    // 日付を変更した場合のみ、移動先の日付の末尾に新しいseqを採番する
    let newSeq = original.seq;
    if (newDate !== original.date) {
      const maxSeq = await dbGetMaxSeqForDate(newDate);
      newSeq = maxSeq + 1;
    }

    const updated = {
      ...original, // id, createdAt はそのまま保持
      date: newDate,
      time: newTime,
      seq: newSeq,
      title: newTitle,
      body: newBody,
      mood: editState.selectedMood,
      tags: Array.from(editState.selectedTags),
      updatedAt: new Date().toISOString()
    };

    await dbUpdateEntry(updated);

    closeEditModal();
    showToast('記録を更新しました ✅');

    await refreshListView();
    await refreshCalendarView();

    // 検索タブを開いていた場合は、検索結果も更新する
    const searchView = document.getElementById('view-search');
    if (searchView && searchView.classList.contains('active-view')) {
      runSearch();
    }
  } catch (err) {
    showError('更新に失敗しました', err);
  }
}
/* ---------------------------------------------------------
 * 14. タグ管理（設定画面）
 * --------------------------------------------------------- */
const CUSTOM_TAGS_KEY = 'diary_custom_tags';
let customTags = [];

function loadCustomTags() {
  const saved = localStorage.getItem(CUSTOM_TAGS_KEY);
  if (saved) {
    try { customTags = JSON.parse(saved); } catch (e) { customTags = [...TAGS_ALL]; }
  } else {
    customTags = [...TAGS_ALL]; // 初回は今までの固定タグを初期値にする
    localStorage.setItem(CUSTOM_TAGS_KEY, JSON.stringify(customTags));
  }
}
function saveCustomTags() {
  localStorage.setItem(CUSTOM_TAGS_KEY, JSON.stringify(customTags));
}
function renderAllTagChipContainers() {
  ['tag-chips-input', 'edit-tag-chips', 'tag-chips-search'].forEach((id) => {
    const container = document.getElementById(id);
    if (!container) return;
    container.innerHTML = customTags
      .map((tag) => `<button type="button" class="tag-chip" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`)
      .join('');
  });
  renderTagChips('tag-chips-input', appState.selectedTagsInput);
  renderTagChips('tag-chips-search', appState.selectedTagsSearch);
  if (typeof editState !== 'undefined') renderTagChips('edit-tag-chips', editState.selectedTags);
}
function renderTagManageList() {
  const listEl = document.getElementById('settings-tag-list');
  listEl.innerHTML = '';
  customTags.forEach((tag) => {
    const item = document.createElement('div');
    item.className = 'tag-manage-item';
    item.innerHTML = `<span>${escapeHtml(tag)}</span><button type="button" data-tag="${escapeHtml(tag)}">×</button>`;
    listEl.appendChild(item);
  });
}
function initTagManagement() {
  renderTagManageList();

  document.getElementById('btn-add-tag').addEventListener('click', () => {
    const input = document.getElementById('new-tag-input');
    const newTag = input.value.trim();
    if (!newTag) { showToast('タグ名を入力してください'); return; }
    if (customTags.includes(newTag)) { showToast('そのタグは既に存在します'); return; }
    customTags.push(newTag);
    saveCustomTags();
    input.value = '';
    renderTagManageList();
    renderAllTagChipContainers();
    showToast('タグを追加しました ✅');
  });

  document.getElementById('settings-tag-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tag]');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (!confirm(`タグ「${tag}」を削除しますか？（既存の記録に付いているタグはそのまま残ります）`)) return;
    customTags = customTags.filter((t) => t !== tag);
    saveCustomTags();
    renderTagManageList();
    renderAllTagChipContainers();
    showToast('タグを削除しました');
  });
}

/* ---------------------------------------------------------
 * 15. ラケット感情タブ
 * --------------------------------------------------------- */
function openRacketTab(entry) {
  switchView('view-racket'); // ①まず一覧モードにリセット＆背景で一覧を更新

  // ②そのあとでフォーム表示に上書きする（この順序が逆だと正しく動作しません）
  document.getElementById('racket-list-view').hidden = true;
  document.getElementById('racket-form-view').hidden = false;

  document.getElementById('racket-target-id').value = entry.id;
  document.getElementById('racket-target-title').textContent = entry.title;
  document.getElementById('racket-target-date').textContent = `${entry.date} #${pad2(entry.seq)}`;

  if (entry.racket) {
    document.getElementById('racket-event').value   = entry.racket.event   || '';
    document.getElementById('racket-thought').value = entry.racket.thought || '';
    document.getElementById('racket-feeling').value = entry.racket.feeling || '';
  } else {
    document.getElementById('racket-event').value   = entry.body || '';
    document.getElementById('racket-thought').value = '';
    document.getElementById('racket-feeling').value = '';
  }
}


function initRacketTab() {
  document.getElementById('racket-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number(document.getElementById('racket-target-id').value);
    try {
      const entry = await dbGetEntryById(id);
      if (!entry) { showToast('対象の記録が見つかりません'); return; }
      entry.racket = {
        event:     document.getElementById('racket-event').value.trim(),
        thought:   document.getElementById('racket-thought').value.trim(),
        feeling:   document.getElementById('racket-feeling').value.trim(),
        updatedAt: new Date().toISOString()
      };
      await dbUpdateEntry(entry);
      showToast('ラケット感情分析を保存しました 🎭');

      document.getElementById('racket-form-view').hidden = true;
      document.getElementById('racket-list-view').hidden = false;
      refreshRacketList();
    } catch (err) {
      showError('保存に失敗しました', err);
    }
  });

  document.getElementById('racket-back-btn').addEventListener('click', () => {
    document.getElementById('racket-form-view').hidden = true;
    document.getElementById('racket-list-view').hidden = false;
    refreshRacketList();
  });

  // 「🗑 分析だけ削除」ボタン（一覧側、イベント委任で処理）
  document.getElementById('racket-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-racket-delete');
    if (!btn) return;
    e.stopPropagation();
    const id = Number(btn.dataset.id);
    if (!confirm('このラケット感情分析だけを削除します（日記本体は残ります）。よろしいですか？')) return;
    try {
      const entry = await dbGetEntryById(id);
      if (entry) {
        delete entry.racket;
        await dbUpdateEntry(entry);
      }
      showToast('ラケット感情分析を削除しました');
      refreshRacketList();
    } catch (err) {
      showError('削除に失敗しました', err);
    }
  });
}

async function refreshRacketList() {
  const listEl  = document.getElementById('racket-list');
  const emptyEl = document.getElementById('racket-list-empty');
  try {
    const all = await dbGetAllEntries();
    const racketEntries = all
      .filter((row) => row.racket && (row.racket.event || row.racket.thought || row.racket.feeling))
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1; // 新しい日付が先
        return b.seq - a.seq;
      });

    const preview = (text, len = 18) => {
      if (!text) return '（未記入）';
      return text.length > len ? text.slice(0, len) + '…' : text;
    };

    listEl.innerHTML = '';
    racketEntries.forEach((row) => {
      const li = document.createElement('li');
      li.className = 'racket-entry-item';
      li.innerHTML = `
        <div class="racket-entry-head">
          <span class="racket-badge">🎭 ラケット感情</span>
          <span class="entry-date-label">${escapeHtml(row.date)}</span>
          <span class="entry-seq">#${pad2(row.seq)}</span>
        </div>
        <div class="racket-entry-title">${escapeHtml(row.title)}</div>
        <div class="racket-preview">
          <div><strong>①出来事：</strong>${escapeHtml(preview(row.racket.event))}</div>
          <div><strong>②考え：</strong>${escapeHtml(preview(row.racket.thought))}</div>
          <div><strong>③感情：</strong>${escapeHtml(preview(row.racket.feeling))}</div>
        </div>
        <div class="racket-entry-actions">
          <button type="button" class="btn-racket-delete" data-id="${row.id}">🗑 分析だけ削除</button>
        </div>
      `;
      li.addEventListener('click', (e) => {
        if (e.target.closest('.btn-racket-delete')) return;
        openRacketTab(row);
      });
      listEl.appendChild(li);
    });

    emptyEl.hidden = racketEntries.length > 0;
  } catch (err) {
    showError('ラケット感情一覧の取得に失敗しました', err);
  }
}

function bindRacketMigrateButtons(listEl) {
  if (!listEl) return;
  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-racket-migrate');
    if (!btn) return;
    e.stopPropagation();
    const id = Number(btn.dataset.id);
    try {
      const entry = await dbGetEntryById(id);
      if (!entry) { showToast('記録が見つかりません'); return; }
      openRacketTab(entry);
    } catch (err) {
      showError('移行に失敗しました', err);
    }
  });
}


/* 一覧の「🧠 思考記録へ」ボタン：日記本文を「新しい出来事」としてその日の思考記録へ渡す
   ※同じ日記からの移行は1回だけ（保存された出来事に移行元の印が残っていれば止める） */
function bindThoughtMigrateButtons(listEl) {
  if (!listEl) return;
  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-thought-migrate');
    if (!btn) return;
    e.stopPropagation();
    const id = Number(btn.dataset.id);
    try {
      const entry = await dbGetEntryById(id);
      if (!entry) { showToast('記録が見つかりません'); return; }

      // ★すでに移行済みの日記なら、ここで止める
      const sourceKey = getEntrySourceKey(entry);
      if (sourceKey) {
        const migrated = await getMigratedSourceKeys();
        if (migrated.has(sourceKey)) {
          showToast('この日記はすでに思考記録へ移行済みです', 3600);
          return;
        }
      }

      const newEpisode = { event: entry.body || '', praise: '' };
      if (sourceKey) newEpisode.sourceKey = sourceKey;   // ★保存されたときに、この印が残る

      const existing = await dbGetThoughtByDate(entry.date);
      let targetRecord;

      if (existing) {
        // 中身のある出来事だけを残して数える
        const eps = getThoughtEpisodes(existing);
        if (eps.length >= MAX_EPISODES) {
          showToast(`${formatDateJp(entry.date)}の出来事はすでに${MAX_EPISODES}件あります。不要な出来事を整理してから追加してください`, 4200);
          return;
        }
        targetRecord = Object.assign({}, existing, { episodes: eps.concat([newEpisode]) });
      } else {
        targetRecord = { date: entry.date, episodes: [newEpisode] };
      }

      switchView('view-thought');
      await openThoughtForm(targetRecord);   // フォームを開くだけ。保存するまでDBは変わらない
    } catch (err) {
      showError('思考記録への移行に失敗しました', err);
    }
  });
}




/* ---------------------------------------------------------
 * 16. タブの並び替え
 * --------------------------------------------------------- */
const TAB_ORDER_KEY = 'diary_tab_order';

// 並び替え対象のタブ（設定タブは対象外）
const SORTABLE_TABS = [
  { id: 'view-write',    icon: '✏️', label: '書く' },
  { id: 'view-list',     icon: '📋', label: '一覧' },
  { id: 'view-calendar', icon: '📅', label: 'カレンダー' },
  { id: 'view-search',   icon: '🔍', label: '検索' },
  { id: 'view-racket',   icon: '🎭', label: 'ラケット' },
  { id: 'view-thought',  icon: '🧠', label: '思考記録' },
  { id: 'view-voice',    icon: '💭', label: '心のメモ' }
];



let currentTabOrder = [];

function loadTabOrder() {
  const saved = localStorage.getItem(TAB_ORDER_KEY);
  let order = SORTABLE_TABS.map((t) => t.id);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const valid = parsed.filter((id) => SORTABLE_TABS.some((t) => t.id === id));
      SORTABLE_TABS.forEach((t) => { if (!valid.includes(t.id)) valid.push(t.id); });
      order = valid;
    } catch (e) {
      console.error('タブ順序の読み込みに失敗', e);
    }
  }
  return order;
}

function saveTabOrder(order) {
  localStorage.setItem(TAB_ORDER_KEY, JSON.stringify(order));
}

function applyTabOrder(order) {
  const tabBar = document.querySelector('.tab-bar');
  order.forEach((id) => {
    const btn = tabBar.querySelector(`.tab-btn[data-view="${id}"]`);
    if (btn) tabBar.appendChild(btn); // 既存要素を移動するだけなので、クリックイベントは維持される
  });
  const settingsBtn = tabBar.querySelector('.tab-btn[data-view="view-settings"]');
  if (settingsBtn) tabBar.appendChild(settingsBtn); // 設定タブは常に最後に固定
}

function renderTabOrderList() {
  const listEl = document.getElementById('tab-order-list');
  listEl.innerHTML = '';
  currentTabOrder.forEach((id, index) => {
    const conf = SORTABLE_TABS.find((t) => t.id === id);
    if (!conf) return;
    const item = document.createElement('div');
    item.className = 'tab-order-item';
    item.innerHTML = `
      <span class="tab-order-name">${conf.icon} ${conf.label}</span>
      <div class="tab-order-actions">
        <button type="button" data-action="up"   data-index="${index}" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-action="down" data-index="${index}" ${index === currentTabOrder.length - 1 ? 'disabled' : ''}>↓</button>
      </div>
    `;
    listEl.appendChild(item);
  });

  listEl.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.index);
      const targetIdx = btn.dataset.action === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= currentTabOrder.length) return;
      [currentTabOrder[idx], currentTabOrder[targetIdx]] = [currentTabOrder[targetIdx], currentTabOrder[idx]];
      saveTabOrder(currentTabOrder);
      applyTabOrder(currentTabOrder);
      renderTabOrderList();
    });
  });
}

function initTabOrderSettings() {
  currentTabOrder = loadTabOrder();
  applyTabOrder(currentTabOrder);
  renderTabOrderList();
}

/* ---------------------------------------------------------
 * 17. 生体認証（Face ID / Touch ID）※WebAuthnを使用、サーバー不要
 * --------------------------------------------------------- */
const BIO_CRED_ID_KEY = 'diary_bio_cred_id';

let bioFailCount = 0;
const MAX_BIO_FAIL = 3;

/** 画面表示を「生体認証モード」「PINモード」に切り替える */
function setPinScreenUI(mode) {
  const pinDots = document.getElementById('pin-dots');
  const pinKeypad = document.getElementById('pin-keypad');
  const bioContainer = document.getElementById('biometric-container');

  if (mode === 'bio') {
    // 生体認証モード：PINキーパッドとボタンの両方を隠し、メッセージのみ表示する
    pinDots.style.display = 'none';
    pinKeypad.style.display = 'none';
    bioContainer.hidden = true; // ボタンは表示しない（自動実行のみで完結させる）
    document.getElementById('pin-title').textContent = 'ロック解除';
  } else {
    // PINモード：キーパッドを表示する
    pinDots.style.display = '';
    pinKeypad.style.display = '';
    bioContainer.hidden = true;
  }
}


/** 生体認証を3回失敗した際に、PIN入力モードへ切り替える */
function switchToPinAfterBioFail() {
  setPinScreenUI('pin');
  document.getElementById('pin-title').textContent = 'PINコードを入力';
  document.getElementById('pin-message').textContent = '生体認証に失敗しました。PINを入力してください';
  pinState.mode = 'verify';
  pinState.current = '';
  renderPinDots();
}

/** 生体認証を実行し、失敗回数を管理する */
async function triggerBiometricAuth() {
  try {
    await verifyBiometric();
    // 成功時はverifyBiometric()内でunlockApp()が呼ばれるため、ここには戻ってきません
  } catch (err) {
    console.error('生体認証エラー', err.name, err.message);
    bioFailCount++;
    // ★自動再試行は行わず、その場で静かにPIN入力へ切り替える
    //  （Face IDの失敗は環境的な要因が多く、その場で連続して呼び出しても
    //    同じ結果になりがちで、結果的にダイアログが連続表示され混乱を招くため）
    switchToPinAfterBioFail();
  }
}





// arrayBufferToBase64() は「10. PDF出力」のセクションで定義済みのものを再利用します

function base64ToArrayBuffer(base64) {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bindBiometricButton() {
  const btn = document.getElementById('btn-bio-auth');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  btn.addEventListener('click', () => { triggerBiometricAuth(); });
}


async function registerBiometric() {
  if (!window.PublicKeyCredential) {
    showToast('この端末・ブラウザは生体認証に対応していません');
    return;
  }
  if (!window.isSecureContext) {
    showToast('HTTPS接続でないため生体認証は使えません（GitHub Pagesで開いてください）');
    return;
  }
  try {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(userId);

    const credential = await navigator.credentials.create({
      publicKey: {
        challenge,
                rp: { name: 'こころラボ', id: window.location.hostname },
        user: { id: userId, name: 'diary-user', displayName: 'こころラボ利用者' },

        pubKeyCredParams: [
          { alg: -7,   type: 'public-key' }, // ES256
          { alg: -257, type: 'public-key' }  // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform', // Face ID / Touch IDなど端末内蔵の認証器を指定
          userVerification: 'required'
        },
        timeout: 60000,
        attestation: 'none'
      }
    });

    const credentialIdBase64 = arrayBufferToBase64(credential.rawId);
    localStorage.setItem(BIO_CRED_ID_KEY, credentialIdBase64);
    showToast('生体認証を登録しました ✅');
    updateBioSettingsUI();
  } catch (err) {
    console.error('生体認証登録エラー', err);
    showToast('登録がキャンセルされたか、失敗しました');
  }
}

async function verifyBiometric() {
  const credIdBase64 = localStorage.getItem(BIO_CRED_ID_KEY);
  if (!credIdBase64) return;

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{
        id: base64ToArrayBuffer(credIdBase64),
        type: 'public-key',
        transports: ['internal']
      }],
      userVerification: 'required',
      timeout: 60000
    }
  });

  if (assertion) {
    // 個人利用のローカル日記アプリのため、署名の暗号学的検証（本来サーバーで行う工程）は省略し、
    // 「ブラウザ側でFace ID/Touch ID認証に成功した」という事実のみでロックを解除する
    setFailCount(0);
    setLockUntil(0);
    unlockApp();
  }
}

function updateBioSettingsUI() {
  const credId = localStorage.getItem(BIO_CRED_ID_KEY);
  const btnReg = document.getElementById('btn-register-bio');
  const btnRem = document.getElementById('btn-remove-bio');
  const msgEl  = document.getElementById('bio-support-msg');
  if (!btnReg || !btnRem) return;

  if (!window.PublicKeyCredential) {
    btnReg.hidden = true;
    btnRem.hidden = true;
    if (msgEl) msgEl.hidden = false;
    return;
  }
  btnReg.hidden = !!credId;
  btnRem.hidden = !credId;
}

function initBiometricSettings() {
  updateBioSettingsUI();
  document.getElementById('btn-register-bio').addEventListener('click', registerBiometric);
  document.getElementById('btn-remove-bio').addEventListener('click', () => {
    if (!confirm('生体認証の登録を解除します。次回からPINコードでの解除に戻ります。よろしいですか？')) return;
    localStorage.removeItem(BIO_CRED_ID_KEY);
    showToast('生体認証の登録を解除しました');
    updateBioSettingsUI();
  });
}
/* ---------------------------------------------------------
 * 18. 思考記録タブ（1日1スコア＋出来事最大3件 ＆ 期間分析）
 * --------------------------------------------------------- */
const MAX_EPISODES = 3;

/* ===== DB：日々の思考記録（日付が主キー＝1日1件） ===== */
async function dbGetAllThoughts() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(THOUGHT_STORE, 'readonly').objectStore(THOUGHT_STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => (a.date < b.date ? 1 : -1)));
    req.onerror = () => reject(req.error);
  });
}
async function dbGetThoughtByDate(dateStr) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(THOUGHT_STORE, 'readonly').objectStore(THOUGHT_STORE).get(dateStr);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function dbSaveThought(thought) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(THOUGHT_STORE, 'readwrite').objectStore(THOUGHT_STORE).put(thought);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbDeleteThought(dateStr) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(THOUGHT_STORE, 'readwrite').objectStore(THOUGHT_STORE).delete(dateStr);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbBulkAddThoughts(thoughts) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(THOUGHT_STORE, 'readwrite');
    thoughts.forEach((t) => tx.objectStore(THOUGHT_STORE).put(t));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** 記録から出来事の配列を安全に取り出す（episodes が無い旧データは「出来事1」として扱う） */
function getThoughtEpisodes(record) {
  if (record && Array.isArray(record.episodes) && record.episodes.length > 0) {
    return record.episodes.slice(0, MAX_EPISODES).map((ep) => {
      const item = {
        event: (ep && ep.event) || '',
        praise: (ep && ep.praise) || ''
      };
      if (ep && ep.sourceKey) item.sourceKey = ep.sourceKey;   // ★移行元の印を引き継ぐ
            if (
        ep &&
        Object.prototype.hasOwnProperty.call(ep, 'eventColors')
      ) {
        item.eventColors = ep.eventColors;
      }
      Object.assign(item, getEpisodeAnalysis(ep));             // ★追加：分析3項目も引き継ぐ
      return item;

    });
  }
  return [{ event: (record && record.event) || '', praise: (record && record.praise) || '' }];
}

/** 日記1件を見分ける印。編集してもバックアップから復元しても変わない作成日時を使う */
function getEntrySourceKey(entry) {
  return entry && entry.createdAt ? String(entry.createdAt) : '';
}

/** すでに思考記録へ移行済みの日記の印を、すべて集める */
async function getMigratedSourceKeys() {
  const all = await dbGetAllThoughts();
  const keys = new Set();
  all.forEach((t) => {
    if (Array.isArray(t.episodes)) {
      t.episodes.forEach((ep) => { if (ep && ep.sourceKey) keys.add(ep.sourceKey); });
    }
  });
  return keys;
}


/* ===== DB：期間分析 ===== */
async function dbGetAllPeriodAnalyses() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(PERIOD_STORE, 'readonly').objectStore(PERIOD_STORE).getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => {
        const ka = `${a.dateFrom}|${a.dateTo}`;
        const kb = `${b.dateFrom}|${b.dateTo}`;
        return ka < kb ? 1 : ka > kb ? -1 : 0;   // 新しい期間が上
      });
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}
async function dbGetPeriodAnalysisById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(PERIOD_STORE, 'readonly').objectStore(PERIOD_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function dbSavePeriodAnalysis(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(PERIOD_STORE, 'readwrite').objectStore(PERIOD_STORE).put(record);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbDeletePeriodAnalysis(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(PERIOD_STORE, 'readwrite').objectStore(PERIOD_STORE).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbBulkAddPeriodAnalyses(records) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PERIOD_STORE, 'readwrite');
    const store = tx.objectStore(PERIOD_STORE);
    records.forEach((r) => {
      const clone = Object.assign({}, r);
      delete clone.id;   // idは自動採番に任せる
      store.add(clone);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ===== 画面の切り替え ===== */
function setThoughtModeSwitchVisible(visible) {
  const el = document.querySelector('.thought-mode-selector');
  if (el) el.hidden = !visible;   // 入力中に誤って切り替えて内容を失わないよう、フォーム表示中は隠す
}
function showThoughtListView() {
  document.getElementById('thought-list-view').hidden = false;
  document.getElementById('thought-form-view').hidden = true;
  setThoughtModeSwitchVisible(true);
}
function showThoughtFormView() {
  document.getElementById('thought-list-view').hidden = true;
  document.getElementById('thought-form-view').hidden = false;
  setThoughtModeSwitchVisible(false);
}
function showPeriodListView() {
  document.getElementById('period-list-view').hidden = false;
  document.getElementById('period-form-view').hidden = true;
  setThoughtModeSwitchVisible(true);
}
function showPeriodFormView() {
  document.getElementById('period-list-view').hidden = true;
  document.getElementById('period-form-view').hidden = false;
  setThoughtModeSwitchVisible(false);
}

/** 日々の記録／期間分析／先生の助言を切り替える */
function setThoughtMode(mode) {
  if (!confirmAdviceLeave()) return;

  const selected = ['daily', 'period', 'advice'].includes(mode) ? mode : 'daily';


  [
    ['btn-thought-mode-daily', 'daily'],
    ['btn-thought-mode-period', 'period'],
    ['btn-thought-mode-advice', 'advice']
  ].forEach(([id, value]) => {
    const btn = document.getElementById(id);
    if (btn) btn.classList.toggle('active', selected === value);
  });

  document.getElementById('thought-list-view').hidden = true;
  document.getElementById('thought-form-view').hidden = true;
  document.getElementById('thought-period-container').hidden = selected !== 'period';

  const adviceContainer = document.getElementById('thought-advice-container');
  if (adviceContainer) adviceContainer.hidden = selected !== 'advice';

  if (selected === 'daily') {
    showThoughtListView();
    refreshThoughtList();
  } else if (selected === 'period') {
    showPeriodListView();
    refreshPeriodAnalysisList();
  } else {
    showAdviceListView();
    refreshAdviceList();
  }
}


/* ===== 日々の思考記録：点数（1日1セット） ===== */
const THOUGHT_SCORE_FIELDS = ['pac', 'parallelFamily', 'parallelOther', 'objectivity', 'selfAffirm', 'otherAffirm', 'emotion'];
let thoughtScores = {};

function resetThoughtScores() {
  thoughtScores = {};
  THOUGHT_SCORE_FIELDS.forEach((f) => (thoughtScores[f] = null));
  document.querySelectorAll('.thought-score-selector').forEach((sel) => renderThoughtScore(sel));
  document.getElementById('thought-mood').value = 0;
  updateMoodDisplay(0);
}
function renderThoughtScore(selector) {
  const field = selector.dataset.field;
  const val = thoughtScores[field];
  const label = document.getElementById(`${field}-label`);
  if (label) label.textContent = val == null ? '未選択' : String(val);
  selector.querySelectorAll('button').forEach((b) => b.classList.toggle('selected', Number(b.dataset.val) === val));
}
function updateMoodDisplay(val) {
  const el = document.getElementById('thought-mood-value');
  el.textContent = val > 0 ? `+${val}` : String(val);
  el.classList.toggle('positive', val > 0);
  el.classList.toggle('negative', val < 0);
}
function formatDateJp(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${y}年${Number(m)}月${Number(d)}日`;
}
function updateThoughtDateDisplay() {
  const val = document.getElementById('thought-date').value;
  document.getElementById('thought-date-display').textContent = formatDateJp(val);
}
function initThoughtScoreSelectors() {
  document.querySelectorAll('.thought-score-selector').forEach((selector) => {
    const field = selector.dataset.field;
    selector.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.val);
        thoughtScores[field] = (thoughtScores[field] === val) ? null : val;
        renderThoughtScore(selector);
      });
    });
  });
  document.getElementById('thought-mood').addEventListener('input', (e) => updateMoodDisplay(Number(e.target.value)));
  document.getElementById('thought-date').addEventListener('change', updateThoughtDateDisplay);
}

/* ===== 出来事ごとの分析（共通点・気づき・反省・改善策） ===== */

/** 出来事から分析3項目を取り出す。旧データ（項目なし）は空欄として扱う */
function getEpisodeAnalysis(ep) {
  return {
    common:  String((ep && ep.common)  || ''),
    insight: String((ep && ep.insight) || ''),
    action:  String((ep && ep.action)  || '')
  };
}

/** 出来事に中身があるか（分析だけ書いた出来事も「中身あり」として扱う） */
function hasEpisodeContent(ep) {
  return !!(ep && (ep.event || ep.praise || ep.common || ep.insight || ep.action));
}

/** 出来事 number（1〜3）の分析入力数を数え、折りたたみ見出しのバッジに表示する */
function updateEpisodeAnalysisStatus(number) {
  const summary = document.querySelector(`#episode-analysis-${number} > summary`);
  if (!summary) return;

  // バッジが無ければ、最初の1回だけ作る
  let badge = summary.querySelector('.episode-analysis-status');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'episode-analysis-status';
    summary.appendChild(badge);
  }

  // 3項目のうち、空白以外の文字がある項目を数える
  const a = getEpisodeAnalysisFromForm(number);
  const count = [a.common, a.insight, a.action].filter((t) => t !== '').length;

  if (count === 0) {
    badge.dataset.status = 'empty';
    badge.textContent = '未分析 0/3';
  } else if (count === 3) {
    badge.dataset.status = 'complete';
    badge.textContent = '分析済み 3/3';
  } else {
    badge.dataset.status = 'partial';
    badge.textContent = `一部分析 ${count}/3`;
  }
}


/** 出来事1〜3の入力ボックスに、折りたたみ式の分析欄を差し込む */
function initEpisodeAnalysisFields() {
  const defs = [
    { key: 'common',  label: '共通点（状況と要素）',
      hint: '似た出来事との共通点、状況、相手、時間帯、きっかけなど' },
    { key: 'insight', label: '気づき（心理的側面）',
      hint: 'そのときの考え・感情・思い込み、PACやAの動きへの気づき' },
    { key: 'action',  label: '反省・改善策（具体的な改善と対策）',
      hint: '次に同じ場面が来たらどう動くか。「気をつける」で終わらせず行動の形で' }
  ];

  for (let i = 1; i <= MAX_EPISODES; i++) {
    const box = document.getElementById(`episode-box-${i}`);
    if (!box) {
      // 欄が差し込めなくても、思考記録タブ全体は止めない
      console.error(`出来事${i}の入力エリアが見つからないため、分析欄を追加できません`);
      continue;
    }
    if (document.getElementById(`episode-analysis-${i}`)) continue;   // 二重追加の防止

    const details = document.createElement('details');
    details.id = `episode-analysis-${i}`;
    details.className = 'thought-guide episode-analysis';
    details.innerHTML = `
      <summary>🔎 この出来事を分析する</summary>
      <div class="thought-guide-content">
        ${defs.map((d) => `
          <div class="form-row">
            <label for="episode-${d.key}-${i}">${d.label}</label>
            <textarea id="episode-${d.key}-${i}" class="episode-analysis-input" rows="3"
              placeholder="${d.hint}"></textarea>
          </div>`).join('')}
      </div>`;
        box.appendChild(details);

    // 入力するたびに、この出来事の分析入力数を更新する
    // （details の中の3つの入力欄からの入力を、まとめて拾う）
    details.addEventListener('input', () => {
      updateEpisodeAnalysisStatus(i);
    });

    // 欄を作った直後の表示（未分析 0/3）
    updateEpisodeAnalysisStatus(i);
  }
}

/** 分析3項目を、入力欄 number（1〜3）へ表示する。ep が無い枠は空にする */
function setEpisodeAnalysisToForm(number, ep) {
  const a = getEpisodeAnalysis(ep);
  ['common', 'insight', 'action'].forEach((key) => {
    const el = document.getElementById(`episode-${key}-${number}`);
    if (el) el.value = a[key];
  });
  const details = document.getElementById(`episode-analysis-${number}`);
  if (details) details.open = !!(a.common || a.insight || a.action);   // 記入済みなら開いておく

  updateEpisodeAnalysisStatus(number);   // ★追加：開いたとき・枠が詰まったときも表示を最新にする
}


/** 入力欄 number（1〜3）から分析3項目を読み取る */
function getEpisodeAnalysisFromForm(number) {
  const read = (key) => {
    const el = document.getElementById(`episode-${key}-${number}`);
    return el ? el.value.trim() : '';
  };
  return { common: read('common'), insight: read('insight'), action: read('action') };
}


/* ===== 日々の思考記録：出来事（最大3組）の入力欄 ===== */
function updateEpisodeAddButton() {
  const visible = 1 + [2, 3].filter((i) => !document.getElementById(`episode-box-${i}`).hidden).length;
  document.getElementById('btn-add-episode').hidden = visible >= MAX_EPISODES;
}

/** 出来事ごとの「移行元の日記の印」。入力欄1〜3に対応する（無い枠は null） */
let episodeSourceKeys = [null, null, null];

/** 出来事の配列を、入力欄へ反映する（足りない枠は隠す） */
function setEpisodesToForm(episodes) {
  const list = episodes.length > 0 ? episodes.slice(0, MAX_EPISODES) : [{ event: '', praise: '' }];
  episodeSourceKeys = [null, null, null];
  for (let i = 1; i <= MAX_EPISODES; i++) {
    const ep = list[i - 1];
    document.getElementById(`thought-event-${i}`).value = ep ? ep.event : '';
    document.getElementById(`thought-praise-${i}`).value = ep ? ep.praise : '';
    setEpisodeAnalysisToForm(i, ep);   // ★追加（ep が無い枠は空になる）
    episodeSourceKeys[i - 1] = (ep && ep.sourceKey) || null;
    if (i > 1) document.getElementById(`episode-box-${i}`).hidden = !ep;
  }
  updateEpisodeAddButton();
}

/** 表示中の入力欄から、出来事の配列を取り出す（印も一緒に持ち帰る） */
function getEpisodesFromForm() {
  const list = [];
  for (let i = 1; i <= MAX_EPISODES; i++) {
    if (i > 1 && document.getElementById(`episode-box-${i}`).hidden) continue;
    const item = {
      event: document.getElementById(`thought-event-${i}`).value.trim(),
      praise: document.getElementById(`thought-praise-${i}`).value.trim()
    };
    if (episodeSourceKeys[i - 1]) item.sourceKey = episodeSourceKeys[i - 1];
    Object.assign(item, getEpisodeAnalysisFromForm(i));   // ★追加：分析3項目も一緒に保存
    list.push(item);

  }
  return list;
}


/** 思考記録フォームを開く。record が null なら新規（今日の記録があれば編集モードで開く） */
async function openThoughtForm(record) {
  if (!record) {
    const existingToday = await dbGetThoughtByDate(todayStr());
    if (existingToday) {
      showToast('今日の記録が既にあります。編集モードで開きます');
      record = existingToday;
    }
  }

  resetThoughtScores();
  const date = record ? record.date : todayStr();

  document.getElementById('thought-edit-date').value = date;   // 元の日付を記憶
  document.getElementById('thought-date').value = date;
  updateThoughtDateDisplay();

  setEpisodesToForm(record ? getThoughtEpisodes(record) : [{ event: '', praise: '' }]);

  if (record) {
    THOUGHT_SCORE_FIELDS.forEach((f) => (thoughtScores[f] = record[f] ?? null));
    document.getElementById('thought-mood').value = record.mood ?? 0;
    updateMoodDisplay(record.mood ?? 0);
    document.querySelectorAll('.thought-score-selector').forEach((sel) => renderThoughtScore(sel));
  }
  showThoughtFormView();
}
/** 点数の1行表示（日々の一覧と検索結果で共用） */
function buildThoughtScoreText(row) {
  return [
    row.pac            != null ? `②PAC：${row.pac}` : '',
    row.parallelFamily != null ? `③平行交流(家族)：${row.parallelFamily}` : '',
    row.parallelOther  != null ? `③平行交流(他者)：${row.parallelOther}` : '',
    row.objectivity    != null ? `④客観性(A)：${row.objectivity}` : '',
    row.selfAffirm     != null ? `⑤自己肯定：${row.selfAffirm}` : '',
    row.otherAffirm    != null ? `⑥他者肯定：${row.otherAffirm}` : '',
    row.emotion        != null ? `⑦感情表現(FC)：${row.emotion}` : '',
    row.mood           != null ? `⑧気分点数：${row.mood > 0 ? '+' : ''}${row.mood}` : ''
  ].filter(Boolean).join('　');
}

/** 出来事1件の分析入力数（共通点・気づき・反省のうち、空白以外の文字がある数）を返す */
function countEpisodeAnalysis(ep) {
  const a = getEpisodeAnalysis(ep);
  return [a.common, a.insight, a.action].filter((t) => t.trim() !== '').length;
}

/**
 * 一覧カード用の表示部品を作る（日々の一覧と検索結果で共用）
 *  badgesHtml : カード上部の「出来事 N件」「分析完了 X/N件」
 *  listHtml   : 出来事ごとの本文プレビューと分析状況
 */
function buildThoughtEpisodeSummary(row) {
  const episodes = getThoughtEpisodes(row).filter(hasEpisodeContent);
  const total = episodes.length;
  const completed = episodes.filter((ep) => countEpisodeAnalysis(ep) === 3).length;

  const badgesHtml = `
    <span class="episode-count-badge">出来事 ${total}件</span>
    <span class="analysis-total-badge ${total > 0 && completed === total ? 'complete' : ''}">分析完了 ${completed}/${total}件</span>`;

  const listHtml = episodes.map((ep, i) => {
    const n = countEpisodeAnalysis(ep);
    const status = n === 0 ? 'empty' : n === 3 ? 'complete' : 'partial';
    const label = n === 0 ? '未分析 0/3' : n === 3 ? '分析済み 3/3' : `一部分析 ${n}/3`;
    const text = (ep.event || '').replace(/\s+/g, ' ').trim() || '（出来事の本文なし）';

    return `
      <div class="thought-episode-item">
        <p class="thought-episode-text"><strong>出来事${i + 1}</strong>${escapeHtml(text)}</p>
        <span class="thought-episode-status" data-status="${status}">${label}</span>
      </div>`;
  }).join('');

  return { badgesHtml, listHtml };
}

async function refreshThoughtList() {
  const listEl = document.getElementById('thought-list');
  const emptyEl = document.getElementById('thought-list-empty');
  try {
    const rows = await dbGetAllThoughts();
    listEl.innerHTML = '';
    rows.forEach((row) => {
      const summary = buildThoughtEpisodeSummary(row);

      const li = document.createElement('li');
      li.className = 'thought-entry-item';
      li.innerHTML = `
        <div class="thought-entry-head">
          <span class="thought-badge">🧠 思考記録</span>
          <span class="entry-date-label">${escapeHtml(formatDateJp(row.date))}</span>
          ${summary.badgesHtml}
        </div>
        <div class="thought-entry-scores">${escapeHtml(buildThoughtScoreText(row))}</div>
        <div class="thought-episode-list">${summary.listHtml}</div>
        <div class="thought-entry-actions">
          <button type="button" class="btn-thought-delete" data-date="${escapeHtml(row.date)}">🗑 削除</button>
        </div>`;
      li.addEventListener('click', (e) => {
        if (e.target.closest('.btn-thought-delete')) return;
        openThoughtForm(row);
      });
      listEl.appendChild(li);
    });
    emptyEl.hidden = rows.length > 0;
  } catch (err) {
    showError('思考記録一覧の取得に失敗しました', err);
  }
}


/* ===== 期間分析 ===== */
let periodRefToken = 0;   // 日付を素早く変えたとき、古い結果で上書きしないための札

async function openPeriodAnalysisForm(record) {
  const idEl = document.getElementById('period-edit-id');
  const fromEl = document.getElementById('period-date-from');
  const toEl = document.getElementById('period-date-to');

  if (record) {
    idEl.value = String(record.id);
    fromEl.value = record.dateFrom;
    toEl.value = record.dateTo;
    document.getElementById('period-common').value = record.common || '';
    document.getElementById('period-insight').value = record.insight || '';
    document.getElementById('period-action').value = record.action || '';
    document.getElementById('period-delete').hidden = false;
  } else {
    idEl.value = '';
    const now = new Date();
    const prev = new Date();
    prev.setDate(prev.getDate() - 29);          // 初期値：直近30日
    fromEl.value = formatDate(prev);
    toEl.value = formatDate(now);
    document.getElementById('period-common').value = '';
    document.getElementById('period-insight').value = '';
    document.getElementById('period-action').value = '';
    document.getElementById('period-delete').hidden = true;
  }

  document.querySelectorAll('.period-ref-accordion').forEach((d) => { d.open = false; });
  showPeriodFormView();
  await updatePeriodReferenceUI();
}

/** 指定期間の思考記録を取得する（日付の古い順。1日1件なので「日単位」の集合） */
async function getThoughtsInPeriod(dFrom, dTo) {
  const all = await dbGetAllThoughts();
  return all
    .filter((r) => r.date >= dFrom && r.date <= dTo)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

function buildColoredPeriodEventHtml(episode) {
  const text = String((episode && episode.event) || '');
  const colors = episode && episode.eventColors;

  // 色のない記録は、通常の文字として表示
  if (colors == null || (Array.isArray(colors) && colors.length === 0)) {
    return escapeHtml(text);
  }

  const saved = Array.isArray(colors) ? colors[0] : null;

  if (
    !Array.isArray(colors) ||
    colors.length !== 1 ||
    !saved ||
    saved.format !== 'safe-tree-v1' ||
    typeof saved.text !== 'string' ||
    !Array.isArray(saved.nodes) ||
    saved.text.trim() !== text
  ) {
    console.warn('期間分析：色情報を確認できないため標準色で表示します');
    return escapeHtml(text);
  }

  try {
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
          throw new Error('文字データの形式が不正です');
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

    saved.nodes.forEach((node) => walk(node, 'normal', 0));

    // 本文に保存されている前後の空白処理に合わせる範囲
    const start = saved.text.length - saved.text.trimStart().length;
    const end = saved.text.trimEnd().length;

    const runs = [];
    let position = 0;
    let offset = 0;

    for (const character of saved.text) {
      const characterStart = offset;
      offset += character.length;

      let color = 'normal';

      if (character !== '\n' && character !== '\r') {
        const found = characters[position];

        if (!found || found.character !== character) {
          throw new Error('文章と色情報の文字が一致しません');
        }

        color = found.color;
        position++;
      }

      // 保存された本文の前後で除かれた空白は表示しない
      if (characterStart < start || characterStart >= end) {
        continue;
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

    // 指定した色と文字だけで表示用の要素を作る
    const holder = document.createElement('div');

    runs.forEach((run) => {
      if (run.color === 'red' || run.color === 'blue') {
        const span = document.createElement('span');
        span.dataset.colorKind = run.color;
        span.textContent = run.text;
        holder.appendChild(span);
      } else {
        holder.appendChild(document.createTextNode(run.text));
      }
    });

    return holder.innerHTML;
  } catch (err) {
    console.warn(
      '期間分析：色付き表示を確認できないため標準色で表示します',
      err
    );
    return escapeHtml(text);
  }
}
/** 対象日数・出来事数・平均スコア・本文を、期間に合わせて更新する */
async function updatePeriodReferenceUI() {
  periodEventCopyCache = null; // 前の期間のコピー内容を消す
  updateAdvicePeriodReference();


  const token = ++periodRefToken;
  const dFrom = document.getElementById('period-date-from').value;
  const dTo = document.getElementById('period-date-to').value;
  const countEl = document.getElementById('period-record-count-msg');
  const gridEl = document.getElementById('period-averages-grid');
  const recsEl = document.getElementById('period-reference-records');

  if (!dFrom || !dTo || dFrom > dTo) {
    countEl.innerHTML = '対象：<strong>0日分</strong>（開始日が終了日より後になっていないか確認してください）';
    gridEl.innerHTML = '';
    recsEl.innerHTML = '';
    return;
  }

  try {
    const matched = await getThoughtsInPeriod(dFrom, dTo);
    if (token !== periodRefToken) return;

    // 読み込み中に期間が変わっていなければ、コピー用の文章を準備する
    if (
      document.getElementById('period-date-from').value !== dFrom ||
      document.getElementById('period-date-to').value !== dTo
    ) {
      return;
    }

    periodEventCopyCache = {
      from: dFrom,
      to: dTo,
      text: buildPeriodEventCopyText(matched)
    };


    const epCount = matched.reduce(
      (sum, r) => sum + getThoughtEpisodes(r).filter(hasEpisodeContent).length, 0);
    countEl.innerHTML = `対象：<strong>${matched.length}日分</strong>／出来事 <strong>${epCount}件</strong>`;
    renderAverageItems(gridEl, matched);   // 平均は日単位

    recsEl.innerHTML = '';
    if (matched.length === 0) {
      recsEl.innerHTML = '<p class="settings-info">この期間の思考記録はありません。</p>';
      return;
    }
    matched.forEach((r) => {
      const moodText = r.mood != null ? `${r.mood > 0 ? '+' : ''}${r.mood}` : '−';
      const episodes = getThoughtEpisodes(r).filter(hasEpisodeContent);
      const multi = episodes.length > 1;
        const epHtml = episodes.map((ep, i) => {
        const no = multi ? ' #' + (i + 1) : '';
        const row = (label, text, extraClass) => text
          ? `<p class="period-ref-card-body ${extraClass || ''}"><strong>${label}${no}：</strong>${escapeHtml(text)}</p>`
          : '';
        return `
        <div class="period-ref-ep-item">
          ${ep.event
            ? `<div class="period-ref-card-body period-colored-event"><strong>⑨ 出来事${no}：</strong>${buildColoredPeriodEventHtml(ep)}</div>`
            : ''}

          ${row('⑩ 自分を褒める', ep.praise)}
          ${row('共通点', ep.common, 'period-ref-analysis')}
          ${row('気づき', ep.insight, 'period-ref-analysis')}
          ${row('反省・改善策', ep.action, 'period-ref-analysis')}
        </div>`;
      }).join('');


      const card = document.createElement('div');
      card.className = 'period-ref-card';
      card.innerHTML = `
        <div class="period-ref-card-head">
          <strong>${escapeHtml(formatDateJp(r.date))}</strong>
          <span>気分：${escapeHtml(moodText)}</span>
        </div>
        ${epHtml}`;
      recsEl.appendChild(card);
    });
  } catch (err) {
    showError('期間内の記録の取得に失敗しました', err);
  }
}

async function refreshPeriodAnalysisList() {
  const listEl = document.getElementById('period-analysis-list');
  const emptyEl = document.getElementById('period-analysis-empty');
  try {
    const rows = await dbGetAllPeriodAnalyses();
    listEl.innerHTML = '';
    rows.forEach((row) => {
      const oneLine = (t) => escapeHtml((t || '（未記入）').replace(/\n/g, ' '));
      const li = document.createElement('li');
      li.className = 'period-entry-item';
      li.innerHTML = `
        <div class="period-entry-head">
          <span class="period-badge">📊 期間分析</span>
          <span class="entry-date-label">${escapeHtml(formatDateJp(row.dateFrom))} 〜 ${escapeHtml(formatDateJp(row.dateTo))}</span>
        </div>
        <div class="period-preview-item"><strong>①共通点：</strong>${oneLine(row.common)}</div>
        <div class="period-preview-item"><strong>②気づき：</strong>${oneLine(row.insight)}</div>
        <div class="period-preview-item"><strong>③反省・改善策：</strong>${oneLine(row.action)}</div>`;
      li.addEventListener('click', () => openPeriodAnalysisForm(row));
      listEl.appendChild(li);
    });
    emptyEl.hidden = rows.length > 0;
  } catch (err) {
    showError('期間分析一覧の取得に失敗しました', err);
  }
}

/* ===== 初期化 ===== */
function initThoughtTab() {
  initEpisodeAnalysisFields();      // ★追加：分析欄を準備する
  initThoughtScoreSelectors();


  // 日々の記録 ⇔ 期間分析
  document.getElementById('btn-thought-mode-daily').addEventListener('click', () => setThoughtMode('daily'));
  document.getElementById('btn-thought-mode-period').addEventListener('click', () => setThoughtMode('period'));

  // 出来事の追加・削除（削除すると、後ろの枠が前に詰まる）
  document.getElementById('btn-add-episode').addEventListener('click', () => {
    const eps = getEpisodesFromForm();
    if (eps.length >= MAX_EPISODES) return;
    eps.push({ event: '', praise: '' });
    setEpisodesToForm(eps);
  });
  document.querySelectorAll('.btn-remove-episode').forEach((btn) => {
    btn.addEventListener('click', () => {
      const n = Number(btn.dataset.target);
      const eps = getEpisodesFromForm();
      eps.splice(n - 1, 1);
      setEpisodesToForm(eps);
    });
  });

  // ---- 日々の記録 ----
  document.getElementById('btn-new-thought').addEventListener('click', () => openThoughtForm(null));
  document.getElementById('thought-back-btn').addEventListener('click', () => { showThoughtListView(); refreshThoughtList(); });
  document.getElementById('thought-cancel').addEventListener('click', () => { showThoughtListView(); refreshThoughtList(); });

  document.getElementById('thought-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-thought-delete');
    if (!btn) return;
    e.stopPropagation();
    if (!confirm('この思考記録を削除します（その日の出来事もすべて消えます）。よろしいですか？')) return;
    try {
      await dbDeleteThought(btn.dataset.date);
      showToast('削除しました');
      refreshThoughtList();
    } catch (err) { showError('削除に失敗しました', err); }
  });

  document.getElementById('thought-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newDate = document.getElementById('thought-date').value;
    const originalDate = document.getElementById('thought-edit-date').value;
    // 1組目は必須。2・3組目は中身がある場合だけ保存する
    const episodes = getEpisodesFromForm().filter((ep, i) => i === 0 || hasEpisodeContent(ep));

    if (!newDate) { showToast('日付を入力してください'); return; }
    if (!episodes[0].event) { showToast('⑨ 出来事（出来事1）を入力してください'); return; }

    try {
      const moved = !!originalDate && originalDate !== newDate;
      if (moved) {
        const conflict = await dbGetThoughtByDate(newDate);
        if (conflict && !confirm(`${formatDateJp(newDate)}の記録が既にあります。上書きしますか？`)) return;
      }

      const thought = {
        date: newDate,
        pac: thoughtScores.pac,
        parallelFamily: thoughtScores.parallelFamily,
        parallelOther: thoughtScores.parallelOther,
        objectivity: thoughtScores.objectivity,
        selfAffirm: thoughtScores.selfAffirm,
        otherAffirm: thoughtScores.otherAffirm,
        emotion: thoughtScores.emotion,
        mood: Number(document.getElementById('thought-mood').value),
        episodes: episodes,
        // 互換用：検索や古いバックアップとの読み合わせのため、結合した文字列も持たせる
        event: episodes.map((ep) => ep.event).filter(Boolean).join('\n\n---\n\n'),
        praise: episodes.map((ep) => ep.praise).filter(Boolean).join('\n\n'),
        updatedAt: new Date().toISOString()
      };

      await dbSaveThought(thought);                          // 先に保存して、
      if (moved) await dbDeleteThought(originalDate);        // 成功してから元の日付を消す

      showToast('思考記録を保存しました 🧠');
      showThoughtListView();
      refreshThoughtList();
    } catch (err) { showError('保存に失敗しました', err); }
  });

  // ---- 期間分析 ----
  document.getElementById('btn-new-period-analysis').addEventListener('click', () => openPeriodAnalysisForm(null));
  document.getElementById('period-back-btn').addEventListener('click', () => { showPeriodListView(); refreshPeriodAnalysisList(); });
  document.getElementById('period-cancel').addEventListener('click', () => { showPeriodListView(); refreshPeriodAnalysisList(); });
  document.getElementById('period-date-from').addEventListener('change', updatePeriodReferenceUI);
  document.getElementById('period-date-to').addEventListener('change', updatePeriodReferenceUI);

  document.getElementById('period-analysis-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const idVal = document.getElementById('period-edit-id').value;
    const dateFrom = document.getElementById('period-date-from').value;
    const dateTo = document.getElementById('period-date-to').value;
    const common = document.getElementById('period-common').value.trim();
    const insight = document.getElementById('period-insight').value.trim();
    const action = document.getElementById('period-action').value.trim();

    if (!dateFrom || !dateTo) { showToast('期間を指定してください'); return; }
    if (dateFrom > dateTo) { showToast('開始日は終了日より前の日付にしてください'); return; }
    if (!common && !insight && !action) { showToast('①②③のどれか1つは書いてください'); return; }

    try {
      // 同じ期間の分析は1件だけ
      const all = await dbGetAllPeriodAnalyses();
      const dup = all.find((r) => r.dateFrom === dateFrom && r.dateTo === dateTo && String(r.id) !== idVal);
      if (dup) {
        showToast('同じ期間の分析がすでにあります。一覧から開いて編集してください', 4200);
        return;
      }

      // 新規作成のときは、対象の記録が0日なら保存しない
      if (!idVal) {
        const targets = await getThoughtsInPeriod(dateFrom, dateTo);
        if (targets.length === 0) { showToast('この期間には思考記録がありません'); return; }
      }

      const nowIso = new Date().toISOString();
      const record = { dateFrom, dateTo, common, insight, action, updatedAt: nowIso };
      if (idVal) {
        const existing = await dbGetPeriodAnalysisById(Number(idVal));
        record.id = Number(idVal);
        record.createdAt = existing && existing.createdAt ? existing.createdAt : nowIso;
      } else {
        record.createdAt = nowIso;
      }

      await dbSavePeriodAnalysis(record);
      showToast('期間分析を保存しました 📊');
      showPeriodListView();
      refreshPeriodAnalysisList();
    } catch (err) { showError('保存に失敗しました', err); }
  });

  document.getElementById('period-delete').addEventListener('click', async () => {
    const idVal = document.getElementById('period-edit-id').value;
    if (!idVal) return;
    if (!confirm('この期間分析を削除します。よろしいですか？')) return;
    try {
      await dbDeletePeriodAnalysis(Number(idVal));
      showToast('削除しました');
      showPeriodListView();
      refreshPeriodAnalysisList();
    } catch (err) { showError('削除に失敗しました', err); }
  });
}

/* ---------------------------------------------------------
 * 19. 検索結果のPDF出力
 * --------------------------------------------------------- */
async function exportSearchResultsToPdf(target, rows, dateFrom, dateTo) {
  if (!rows || rows.length === 0) { showToast('出力する検索結果がありません'); return; }
  showToast('PDFを生成しています…');

  try {
    let fontBase64;
    try {
      fontBase64 = await getJapaneseFontBase64();
    } catch (err) {
      showToast('⚠️ 日本語フォントの読み込みに失敗しました。ネット接続を確認して再度お試しください');
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.addFileToVFS('NotoSansJP-Regular.ttf', fontBase64);
    doc.addFont('NotoSansJP-Regular.ttf', 'NotoSansJP', 'normal');
    doc.setFont('NotoSansJP');

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 40;
    const marginBottom = 50;
    let y = 60;

    function ensureSpace(h) {
      if (y + h > pageHeight - marginBottom) {
        doc.addPage();
        doc.setFont('NotoSansJP');
        y = 50;
      }
    }
    function drawLine(color = 220) {
      ensureSpace(16);
      doc.setDrawColor(color);
      doc.line(marginX, y, pageWidth - marginX, y);
      y += 16;
    }
    function writeText(text, size, indent = 0) {
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, pageWidth - marginX * 2 - indent);
      lines.forEach((line) => {
        ensureSpace(size * 1.5);
        doc.text(line, marginX + indent, y);
        y += size * 1.5;
      });
    }

        const targetLabel =
      target === 'diary'   ? '📔 日記' :
      target === 'thought' ? '🧠 思考記録' :
      target === 'racket'  ? '🎭 ラケット感情' :
      target === 'voice'   ? '💭 心のメモ' : '';
    const periodLabel = (dateFrom || dateTo) ? `${dateFrom || '〜'}　〜　${dateTo || '〜'}` : '全期間';

    doc.setFontSize(20);
    doc.text(targetLabel + ' 検索結果', marginX, y);
    y += 30;
    doc.setFontSize(12);
    doc.text(`期間：${periodLabel}　　件数：${rows.length}件`, marginX, y);
    y += 10;
    drawLine(180);

            // ===== 思考記録：表紙に期間平均スコアを掲載（日単位の平均） =====
    if (target === 'thought') {
      ensureSpace(20);
      doc.setFontSize(13);
      doc.text('■ 期間平均スコア（日ごとの点数の平均・小数点以下は四捨五入）', marginX, y);
      y += 20;
      THOUGHT_AVG_FIELDS.forEach(({ key, label }) => {
        const avg = calcThoughtAverage(rows, key);
        const valStr = avg
          ? `${formatThoughtAverage(key, avg.value)}（${avg.count}日分の平均）`
          : '−（未記入）';
        ensureSpace(16);
        doc.setFontSize(10);
        doc.text(`${label}：${valStr}`, marginX + 10, y);
        y += 16;
      });
      drawLine(200);
    }



    // ===== 本文：日付順に各レコードを出力 =====
    rows.forEach((row, idx) => {
      if (idx > 0) drawLine(220);

      if (target === 'diary') {
        const moodEmoji = row.mood ? (MOOD_EMOJI[row.mood] || '') : '';
        writeText(`#${pad2(row.seq)}　${row.date}　${row.time}　${moodEmoji}`, 13);
        if (row.tags && row.tags.length > 0) writeText('タグ：' + row.tags.join('、'), 9);
        writeText(row.title, 12);
        writeText(row.body || '', 10);

      } else if (target === 'thought') {
        writeText(formatDateJp(row.date), 13);

        const scores = [
          row.pac            != null ? `②PAC:${row.pac}` : '',
          row.parallelFamily != null ? `③平行(家族):${row.parallelFamily}` : '',
          row.parallelOther  != null ? `③平行(他者):${row.parallelOther}` : '',
          row.objectivity    != null ? `④客観性(A):${row.objectivity}` : '',
          row.selfAffirm     != null ? `⑤自己肯定:${row.selfAffirm}` : '',
          row.otherAffirm    != null ? `⑥他者肯定:${row.otherAffirm}` : '',
          row.emotion        != null ? `⑦感情(FC):${row.emotion}` : '',
          row.mood           != null ? `⑧気分:${row.mood > 0 ? '+' : ''}${row.mood}` : ''
        ].filter(Boolean).join('　');
        if (scores) writeText(scores, 9);
        const eps = getThoughtEpisodes(row).filter(hasEpisodeContent);
        eps.forEach((ep, i) => {
          const no = eps.length > 1 ? ` #${i + 1}` : '';
          writeText(`【⑨出来事${no}】`, 10);
          writeText(ep.event || '（未記入）', 10);
          writeText(`【⑩自分を褒める${no}】`, 10);
          writeText(ep.praise || '（未記入）', 10);
          // 分析は、書いてある項目だけ出力する（見出しは絵文字なし：PDF用フォントでの文字化け防止）
          if (ep.common)  { writeText(`【共通点${no}】`, 10);       writeText(ep.common, 10); }
          if (ep.insight) { writeText(`【気づき${no}】`, 10);       writeText(ep.insight, 10); }
          if (ep.action)  { writeText(`【反省・改善策${no}】`, 10); writeText(ep.action, 10); }
        });



      } else if (target === 'racket') {
        writeText(`${row.date}　#${pad2(row.seq)}　${row.title}`, 13);
        writeText('【①出来事】', 10);
        writeText(row.racket.event   || '（未記入）', 10);
        writeText('【②考え】', 10);
        writeText(row.racket.thought || '（未記入）', 10);
        writeText('【③感情】', 10);
        writeText(row.racket.feeling || '（未記入）', 10);
         } else if (target === 'voice') {
        const dateLabel = row.date
          ? `${formatDateJp(row.date)} ${row.time || ''}`.trim()
          : (row.createdAt ? `${formatDateJp(formatDate(new Date(row.createdAt)))} ${formatTime(new Date(row.createdAt))}` : '（日時不明）');
        writeText(dateLabel, 13);
        const bullets = (row.content || '').split('\n').map((l) => l.trim()).filter(Boolean);
        if (bullets.length === 0) {
          writeText('（内容なし）', 10);
        } else {
          bullets.forEach((line) => writeText('・' + line, 10, 10));
        }
      }
    });

    const fromSlug = dateFrom ? dateFrom.replace(/-/g, '') : 'all';
    const toSlug   = dateTo   ? dateTo.replace(/-/g, '')   : 'all';
    doc.save(`search_${target}_${fromSlug}-${toSlug}.pdf`);
    showToast('PDFを保存しました 📄');
  } catch (err) {
    showError('PDF出力に失敗しました', err);
  }
}
/* ---------------------------------------------------------
 * 21. 心のメモタブ
 * --------------------------------------------------------- */

async function dbGetAllVoices() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(VOICE_STORE, 'readonly').objectStore(VOICE_STORE).getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => {
        // date/timeがあればそれを、無ければ作成日時(createdAt)を比較キーにする
        const aKey = (a.date && a.time) ? `${a.date} ${a.time}` : (a.createdAt || '');
        const bKey = (b.date && b.time) ? `${b.date} ${b.time}` : (b.createdAt || '');
        if (aKey === bKey) return 0;
        return aKey < bKey ? 1 : -1; // 新しい日時が上に来るようにする
      });
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

async function dbGetVoiceById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(VOICE_STORE, 'readonly').objectStore(VOICE_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function dbSaveVoice(voice) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(VOICE_STORE, 'readwrite').objectStore(VOICE_STORE).put(voice);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbDeleteVoice(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(VOICE_STORE, 'readwrite').objectStore(VOICE_STORE).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
async function dbBulkAddVoices(voices) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VOICE_STORE, 'readwrite');
    const store = tx.objectStore(VOICE_STORE);
    voices.forEach((v) => {
      const clone = Object.assign({}, v);
      delete clone.id; // idは自動連番に任せる（重複キー衝突回避）
      store.add(clone);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
/** 心のメモの日時入力欄に、現在の日時をセットする */
function setVoiceFormDateTime() {
  const now = new Date();
  document.getElementById('voice-date').value = formatDate(now);
  document.getElementById('voice-time').value = formatTime(now);
  updateVoiceDateDisplay();
}

/** 日付欄の下に、日本語表記（例：2026年7月28日）を表示する */
function updateVoiceDateDisplay() {
  const val = document.getElementById('voice-date').value;
  document.getElementById('voice-date-display').textContent = formatDateJp(val);
}

function showVoiceListView() {
  document.getElementById('voice-list-view').hidden = false;
  document.getElementById('voice-form-view').hidden = true;
}
function showVoiceFormView() {
  document.getElementById('voice-list-view').hidden = true;
  document.getElementById('voice-form-view').hidden = false;
}

function openVoiceForm(record) {
  document.getElementById('voice-edit-id').value = record ? record.id : '';
  document.getElementById('voice-content').value = record ? record.content : '';

  if (record) {
    const fallback = record.createdAt ? new Date(record.createdAt) : new Date();
    document.getElementById('voice-date').value = record.date || formatDate(fallback);
    document.getElementById('voice-time').value = record.time || formatTime(fallback);
  } else {
    setVoiceFormDateTime();
    // ★returnを削除。setVoiceFormDateTime内でも日付表示は更新されるが、
    //   この後のupdateVoiceDateDisplay()が重複実行されても実害はない
  }
  updateVoiceDateDisplay();

  document.getElementById('voice-delete').hidden = !record;
  showVoiceFormView();  // ★常に実行されるようになった
}



async function refreshVoiceList() {
  const listEl = document.getElementById('voice-list');
  const emptyEl = document.getElementById('voice-list-empty');
  try {
    const rows = await dbGetAllVoices(); // すでに新しい日時順に並んだ状態で返ってくる
    listEl.innerHTML = '';
    rows.forEach((row) => {
      const fallback = row.createdAt ? new Date(row.createdAt) : null;
      const dateLabel = (row.date && row.time)
        ? `${formatDateJp(row.date)} ${row.time}`
        : (fallback ? `${formatDateJp(formatDate(fallback))} ${formatTime(fallback)}` : '（日時不明）');

      const lines = (row.content || '').split('\n').map((l) => l.trim()).filter((l) => l !== '');
      const previewLines = lines.slice(0, 3);
      const remaining = lines.length - previewLines.length;

      const li = document.createElement('li');
      li.className = 'voice-entry-item';
      li.innerHTML = `
        <div class="voice-entry-head">
          <span class="voice-badge">💭 心のメモ</span>
          <span class="voice-entry-date">${escapeHtml(dateLabel)}</span>
        </div>
        <ul class="voice-entry-preview">
          ${previewLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
        </ul>
        ${remaining > 0 ? `<p class="voice-entry-more">…他${remaining}行</p>` : ''}
      `;
      li.addEventListener('click', () => openVoiceForm(row));
      listEl.appendChild(li);
    });
    emptyEl.hidden = rows.length > 0;
  } catch (err) {
    showError('心のメモの一覧取得に失敗しました', err);
  }
}


function initVoiceTab() {
  document.getElementById('voice-date').addEventListener('change', updateVoiceDateDisplay);

  document.getElementById('btn-new-voice').addEventListener('click', () => openVoiceForm(null));

  document.getElementById('voice-back-btn').addEventListener('click', () => {
    showVoiceListView();
    refreshVoiceList();
  });
  document.getElementById('voice-cancel').addEventListener('click', () => {
    showVoiceListView();
    refreshVoiceList();
  });

  document.getElementById('voice-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const idVal   = document.getElementById('voice-edit-id').value;
    const date    = document.getElementById('voice-date').value;
    const time    = document.getElementById('voice-time').value;
    const content = document.getElementById('voice-content').value.trim();

    if (!date || !time) { showToast('日付と時刻を入力してください'); return; }
    if (!content)       { showToast('内容を入力してください'); return; }

    const now = new Date().toISOString();
    const record = { date, time, content, updatedAt: now };

    try {
      if (idVal) {
        const existing = await dbGetVoiceById(Number(idVal));
        record.id = Number(idVal);
        record.createdAt = existing ? existing.createdAt : now;
      } else {
        record.createdAt = now;
      }

      await dbSaveVoice(record);
      showToast('保存しました ✅');
      showVoiceListView();
      refreshVoiceList();
    } catch (err) {
      showError('保存に失敗しました', err);
    }
  });

  document.getElementById('voice-delete').addEventListener('click', async () => {
    const idVal = document.getElementById('voice-edit-id').value;
    if (!idVal) return;
    if (!confirm('この記録を削除します。よろしいですか？')) return;
    try {
      await dbDeleteVoice(Number(idVal));
      showToast('削除しました');
      showVoiceListView();
      refreshVoiceList();
    } catch (err) {
      showError('削除に失敗しました', err);
    }
  });
}
/* ---------------------------------------------------------
 * 22. 先生の助言（面談1件に複数の助言・固定上限なし）
 * --------------------------------------------------------- */

/* ===== 保存処理 ===== */

async function runAdviceStore(mode, operation) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ADVICE_STORE, mode);
    let result;

    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('先生の助言の処理が中断されました'));
    tx.onerror = () => reject(tx.error || new Error('先生の助言の処理に失敗しました'));

    try {
      const req = operation(tx.objectStore(ADVICE_STORE));
      if (req) req.onsuccess = () => { result = req.result; };
    } catch (err) {
      tx.abort();
      reject(err);
    }
  });
}

async function dbGetAllAdvices() {
  return (await runAdviceStore('readonly', (store) => store.getAll())) || [];
}
async function dbGetAdviceById(id) {
  return (await runAdviceStore('readonly', (store) => store.get(id))) || null;
}
async function dbSaveAdvice(record) {
  return runAdviceStore('readwrite', (store) => store.put(record));
}
async function dbDeleteAdvice(id) {
  return runAdviceStore('readwrite', (store) => store.delete(id));
}
async function dbBulkAddAdvices(records) {
  return runAdviceStore('readwrite', (store) => {
    records.forEach((record) => {
      const clone = { ...record };
      delete clone.id;   // idは自動採番に任せる（復元時の衝突回避）
      store.add(clone);
    });
  });
}

/* ===== 新旧データの読み取り ===== */

/** 旧形式の助言は「助言1件の面談」として読み込む。新形式は items 配列を読む */
function getAdviceItems(record) {
  if (!record) return [];

    if (Array.isArray(record.items)) {
    return record.items.map((item) => {
      const result = {
        title: String((item && item.title) || ''),
        content: String((item && item.content) || ''),
        practice: String((item && item.practice) || '')
      };

      if (
        item &&
        Object.prototype.hasOwnProperty.call(item, 'contentColors')
      ) {
        result.contentColors = item.contentColors;
      }

      return result;
    });
  }


  return [{
    title: String(record.title || ''),
    content: String(record.content || ''),
    practice: String(record.practice || '')
  }];
}

function hasAdviceItemContent(item) {
  return !!(item.title.trim() || item.content.trim() || item.practice.trim());
}

/** 見出しが空なら、本文の冒頭を見出しの代わりにする */
function adviceItemHeading(item) {
  const title = item.title.trim();
  if (title) return title;
  const body = item.content.replace(/\s+/g, ' ').trim();
  if (!body) return '';
  return body.length > 40 ? `${body.slice(0, 40)}…` : body;
}

function advicePeriodLabel(record) {
  return `${formatDateJp(record.dateFrom)} 〜 ${formatDateJp(record.dateTo)}`;
}

/** 日付範囲が少しでも重なるか（両端の日付も含む） */
function adviceOverlaps(record, from, to) {
  return record.dateFrom <= to && record.dateTo >= from;
}

function adviceTextHtml(label, text) {
  if (!text) return '';
  return `
    <div class="advice-text-section">
      <strong>${escapeHtml(label)}</strong>
      <p class="advice-full-text">${escapeHtml(text)}</p>
    </div>`;
}

/** ピン留め → 対象期間の終了日が新しい順 → 更新が新しい順 */
function sortAdvices(rows) {
  return rows.sort((a, b) => {
    const pinDiff = Number(!!b.pinned) - Number(!!a.pinned);
    if (pinDiff) return pinDiff;

    const dateDiff = String(b.dateTo || '').localeCompare(String(a.dateTo || ''));
    if (dateDiff) return dateDiff;

    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

/** 読み返し用：助言を1件ずつ折りたたんで表示する */
function renderAdviceItemsHtml(record) {
  return getAdviceItems(record)
    .filter(hasAdviceItemContent)
    .map((item, index) => `
      <details class="meeting-read-item">
        <summary>助言${index + 1}：${escapeHtml(adviceItemHeading(item) || '見出しなし')}</summary>
        <div class="meeting-read-body">
          ${adviceTextHtml('先生からの助言', item.content)}
          ${adviceTextHtml('自分が試すこと', item.practice)}
        </div>
      </details>`)
    .join('');
}

/* ===== 未保存の入力の確認 ===== */

let adviceFormBaseline = '';

function adviceFormSnapshot() {
  const form = document.getElementById('advice-form');
  if (!form) return '';

  return JSON.stringify(
    [...form.querySelectorAll('input, textarea')].map((el) => (
      el.type === 'checkbox' ? el.checked : el.value
    ))
  );
}

/** 助言の入力画面が開いていて、開いた時点から変更があるか */
function isAdviceFormDirty() {
  const container = document.getElementById('thought-advice-container');
  const formView = document.getElementById('advice-form-view');

  return !!(
    container && !container.hidden &&
    formView && !formView.hidden &&
    adviceFormSnapshot() !== adviceFormBaseline
  );
}

/** 画面を離れる前に確認する。承認したら基準を更新し、同じ移動で確認が重ならないようにする */
function confirmAdviceLeave() {
  if (!isAdviceFormDirty()) return true;

  if (!confirm('先生の助言に未保存の変更があります。保存せずに移動しますか？')) {
    return false;
  }

  adviceFormBaseline = adviceFormSnapshot();
  return true;
}

/* ===== 面談の一覧 ===== */

function showAdviceListView() {
  document.getElementById('advice-list-view').hidden = false;
  document.getElementById('advice-form-view').hidden = true;
  setThoughtModeSwitchVisible(true);
}

async function refreshAdviceList() {
  const listEl = document.getElementById('advice-list');
  const emptyEl = document.getElementById('advice-list-empty');
  if (!listEl || !emptyEl) return;

  try {
    const rows = sortAdvices(await dbGetAllAdvices());
    listEl.innerHTML = '';

    rows.forEach((row) => {
      const count = getAdviceItems(row).filter(hasAdviceItemContent).length;

      const li = document.createElement('li');
      li.className = 'advice-card' + (row.pinned ? ' is-pinned' : '');

      li.innerHTML = `
        <details class="advice-read">
          <summary>
            <span class="advice-card-label">🧑‍🏫 面談・助言 ${count}件</span>
            <span class="advice-card-title">${row.pinned ? '📌 ' : ''}${escapeHtml(row.title || '')}</span>
            <span class="advice-card-period">対象期間：${escapeHtml(advicePeriodLabel(row))}</span>
            ${row.receivedDate
              ? `<span class="advice-card-period">面談日：${escapeHtml(formatDateJp(row.receivedDate))}</span>`
              : ''}
          </summary>
          <div class="advice-card-body">
            ${renderAdviceItemsHtml(row)}
          </div>
        </details>
        <button type="button" class="btn btn-secondary advice-edit-btn">✏️ 面談の内容を編集</button>`;

      li.querySelector('.advice-edit-btn').addEventListener('click', () => openAdviceForm(row));
      listEl.appendChild(li);
    });

    emptyEl.hidden = rows.length > 0;
  } catch (err) {
    showError('先生の助言の取得に失敗しました', err);
  }
}

/* ===== 助言の入力欄（必要な分だけ追加） ===== */

function readAdviceItemEditor(box) {
  return {
    title: box.querySelector('[data-field="title"]').value.trim(),
    content: box.querySelector('[data-field="content"]').value.trim(),
    practice: box.querySelector('[data-field="practice"]').value.trim()
  };
}

function getAdviceItemsFromForm() {
  return [...document.querySelectorAll('#advice-items .meeting-item-editor')]
    .map(readAdviceItemEditor);
}

/** 助言の番号と見出しを、並び順から数え直す（削除しても番号がずれない） */
function updateAdviceItemHeadings() {
  const boxes = document.querySelectorAll('#advice-items .meeting-item-editor');

  boxes.forEach((box, index) => {
    const heading = adviceItemHeading(readAdviceItemEditor(box)) || '未記入';
    box.querySelector('.meeting-item-heading').textContent = `助言${index + 1}：${heading}`;
  });

  const countEl = document.getElementById('advice-item-count');
  if (countEl) countEl.textContent = `助言 ${boxes.length}枠`;
}

/** 助言の入力欄を1つ追加する。折りたたみ内の欄には required を付けない（無言で送信が止まるため） */
function addAdviceItemEditor(item = {}, open = true) {
  const box = document.createElement('details');
  box.className = 'meeting-item-editor';
  box.open = open;

  box.innerHTML = `
    <summary><span class="meeting-item-heading"></span></summary>
    <div class="meeting-item-fields">
      <div class="form-row">
        <label>
          見出し（任意）
          <input type="text" data-field="title" maxlength="100"
            placeholder="空欄なら本文の冒頭を見出しにします">
        </label>
      </div>

      <div class="form-row">
        <label>
          先生からの助言
          <textarea data-field="content" rows="6"
            placeholder="先生の言葉や教わったことを書きます"></textarea>
        </label>
      </div>

      <details class="meeting-practice">
        <summary>自分が試すこと（任意）</summary>
        <textarea data-field="practice" rows="4"
          aria-label="自分が試すこと"
          placeholder="次に同じ場面が来たとき、具体的にどう動くか"></textarea>
      </details>

      <button type="button" class="btn meeting-remove-item">この助言を削除</button>
    </div>`;

  ['title', 'content', 'practice'].forEach((key) => {
    box.querySelector(`[data-field="${key}"]`).value = String(item[key] || '');
  });

  box.querySelector('.meeting-practice').open = !!item.practice;
  box.addEventListener('input', updateAdviceItemHeadings);

  box.querySelector('.meeting-remove-item').addEventListener('click', () => {
    if (
      hasAdviceItemContent(readAdviceItemEditor(box)) &&
      !confirm('この助言と「自分が試すこと」を削除しますか？')
    ) return;

    box.remove();

    // 全部消えたら、空の枠を1つ残す
    if (!document.querySelector('#advice-items .meeting-item-editor')) {
      addAdviceItemEditor();
    }
    updateAdviceItemHeadings();
  });

  document.getElementById('advice-items').appendChild(box);
  updateAdviceItemHeadings();
  return box;
}

/** record が null なら新規。preset（{dateFrom, dateTo}）は期間分析から作るとき用 */
function openAdviceForm(record, preset) {
  const today = todayStr();
  const titleEl = document.getElementById('advice-title');

  document.getElementById('advice-edit-id').value = record ? record.id : '';
  document.getElementById('advice-date-from').value =
    record ? record.dateFrom : (preset && preset.dateFrom) || today;
  document.getElementById('advice-date-to').value =
    record ? record.dateTo : (preset && preset.dateTo) || today;
  document.getElementById('advice-received-date').value =
    record ? (record.receivedDate || '') : today;

  titleEl.value = record ? (record.title || '') : `${formatDateJp(today)}の面談`;
  titleEl.dataset.auto = record ? '0' : '1';   // 自動で入れた見出しは、面談日の変更に追従する

  document.getElementById('advice-pinned').checked = !!(record && record.pinned);
  document.getElementById('advice-delete').hidden = !record;

  document.getElementById('advice-items').innerHTML = '';
  const items = record ? getAdviceItems(record) : [];
  (items.length ? items : [{}]).forEach((item, index) => {
    addAdviceItemEditor(item, index === 0);   // 2件目以降は閉じて、画面を短く保つ
  });

  document.getElementById('advice-list-view').hidden = true;
  document.getElementById('advice-form-view').hidden = false;
  setThoughtModeSwitchVisible(false);

  adviceFormBaseline = adviceFormSnapshot();   // 開いた時点を「変更なし」の基準にする
}

/* ===== 期間分析から助言を参照 ===== */

let adviceReferenceToken = 0;   // 日付を素早く変えたとき、古い結果で上書きしないための札

async function updateAdvicePeriodReference() {
  const countEl = document.getElementById('period-advice-count');
  const listEl = document.getElementById('period-advice-list');
  const addBtn = document.getElementById('btn-period-add-advice');
  if (!countEl || !listEl || !addBtn) return;

  const token = ++adviceReferenceToken;
  const from = document.getElementById('period-date-from').value;
  const to = document.getElementById('period-date-to').value;

  listEl.innerHTML = '';
  addBtn.disabled = !from || !to || from > to;

  if (addBtn.disabled) {
    countEl.textContent = '期間未指定';
    return;
  }

  countEl.textContent = '確認中…';

  try {
    const all = await dbGetAllAdvices();
    if (token !== adviceReferenceToken) return;

    const rows = sortAdvices(all.filter((row) => adviceOverlaps(row, from, to)));
    const itemCount = rows.reduce(
      (sum, row) => sum + getAdviceItems(row).filter(hasAdviceItemContent).length, 0);

    countEl.textContent = `${rows.length}面談・助言${itemCount}件`;

    if (!rows.length) {
      listEl.innerHTML = '<p class="settings-info">この期間に重なる先生の助言はありません。</p>';
      return;
    }

    rows.forEach((row) => {
      const card = document.createElement('div');
      card.className = 'advice-reference-card';
      card.innerHTML = `
        <strong>${row.pinned ? '📌 ' : ''}${escapeHtml(row.title || '')}</strong>
        <p class="settings-info">対象期間：${escapeHtml(advicePeriodLabel(row))}</p>
        ${row.receivedDate
          ? `<p class="settings-info">面談日：${escapeHtml(formatDateJp(row.receivedDate))}</p>`
          : ''}
        ${renderAdviceItemsHtml(row)}`;
      listEl.appendChild(card);
    });
  } catch (err) {
    if (token !== adviceReferenceToken) return;
    countEl.textContent = '取得失敗';
    showError('期間内の先生の助言を取得できませんでした', err);
  }
}

/* ===== 初期化：画面部品を差し込み、操作を登録する ===== */

function initAdviceFeature() {
  if (document.getElementById('thought-advice-container')) return;   // 二重追加の防止

  const view = document.getElementById('view-thought');
  const selector = view && view.querySelector('.thought-mode-selector');
  const periodCommon = document.getElementById('period-common');

  if (!view || !selector || !periodCommon) {
    throw new Error('思考記録または期間分析の画面が見つかりません');
  }

  // 切り替えボタン
  const modeBtn = document.createElement('button');
  modeBtn.type = 'button';
  modeBtn.id = 'btn-thought-mode-advice';
  modeBtn.className = 'thought-mode-btn';
  modeBtn.textContent = '先生の助言';
  selector.appendChild(modeBtn);

  // 助言の画面（一覧＋面談フォーム）
  const container = document.createElement('div');
  container.id = 'thought-advice-container';
  container.hidden = true;
  container.innerHTML = `
    <div id="advice-list-view">
      <p class="settings-info">
        面談1回分をまとめて保存できます。助言は必要なだけ追加できます。
      </p>
      <button type="button" id="btn-new-advice"
        class="btn btn-primary btn-block">＋ 面談・助言を記録する</button>
      <ul id="advice-list" class="advice-list"></ul>
      <p id="advice-list-empty" class="empty-msg" hidden>
        まだ先生の助言は記録されていません。
      </p>
    </div>

    <div id="advice-form-view" hidden>
      <button type="button" id="advice-back"
        class="btn btn-secondary thought-back-btn">← 一覧へ戻る</button>

      <form id="advice-form" class="entry-form">
        <input type="hidden" id="advice-edit-id">

        <div class="form-row form-row-range">
          <div>
            <label for="advice-date-from">対象期間：開始日 <span class="required">必須</span></label>
            <input type="date" id="advice-date-from" class="date-input" required>
          </div>
          <div>
            <label for="advice-date-to">対象期間：終了日 <span class="required">必須</span></label>
            <input type="date" id="advice-date-to" class="date-input" required>
          </div>
        </div>

        <div class="form-row">
          <label for="advice-received-date">面談日・助言を受けた日（任意）</label>
          <input type="date" id="advice-received-date" class="date-input">
        </div>

        <div class="form-row">
          <label for="advice-title">面談の見出し</label>
          <input type="text" id="advice-title" maxlength="100"
            placeholder="空欄なら面談日から自動で付けます">
        </div>

        <label class="advice-pin-label">
          <input type="checkbox" id="advice-pinned">
          📌 この面談を一覧の上に固定する
        </label>

        <p id="advice-item-count" class="settings-info"></p>
        <div id="advice-items"></div>

        <button type="button" id="btn-add-advice-item"
          class="btn btn-secondary btn-block">＋ 助言を追加する</button>

        <div class="thought-form-actions">
          <button type="button" id="advice-cancel"
            class="btn btn-secondary btn-half">キャンセル</button>
          <button type="submit"
            class="btn btn-primary btn-half">💾 まとめて保存</button>
        </div>

        <button type="button" id="advice-delete"
          class="btn btn-danger btn-block btn-voice-delete" hidden>
          🗑 この面談を削除
        </button>
      </form>
    </div>`;
  view.appendChild(container);

  // 期間分析の「① 共通点」の直前に、助言の参照欄を差し込む
  const reference = document.createElement('details');
  reference.className = 'thought-guide period-ref-accordion';
  reference.id = 'period-advice-reference';
  reference.innerHTML = `
    <summary>
      🧑‍🏫 この期間の先生の助言
      <span id="period-advice-count" class="advice-count">0面談・助言0件</span>
    </summary>
    <div class="thought-guide-content">
      <p class="settings-info">
        対象期間が少しでも重なる面談を表示します。内容の編集は「先生の助言」から行えます。
      </p>
      <div id="period-advice-list"></div>
      <button type="button" id="btn-period-add-advice"
        class="btn btn-secondary btn-block">
        ＋ この期間の面談・助言を記録する
      </button>
    </div>`;
  periodCommon.closest('.form-row').before(reference);

  // ---- 操作の登録 ----
  modeBtn.addEventListener('click', () => setThoughtMode('advice'));
  document.getElementById('btn-new-advice').addEventListener('click', () => openAdviceForm(null));

  const returnToList = () => {
    showAdviceListView();
    refreshAdviceList();
  };
  const cancelForm = () => {
    if (confirmAdviceLeave()) returnToList();
  };
  document.getElementById('advice-back').addEventListener('click', cancelForm);
  document.getElementById('advice-cancel').addEventListener('click', cancelForm);

  // 見出し：手で書き換えたら自動追従をやめ、面談日を変えたら（自動のときだけ）追従する
  const titleEl = document.getElementById('advice-title');
  titleEl.addEventListener('input', () => { titleEl.dataset.auto = '0'; });
  document.getElementById('advice-received-date').addEventListener('change', (e) => {
    if (titleEl.dataset.auto === '1' && e.target.value) {
      titleEl.value = `${formatDateJp(e.target.value)}の面談`;
    }
  });

  // 助言の追加（上限なし。最後の枠が空のままなら増やさない）
  document.getElementById('btn-add-advice-item').addEventListener('click', () => {
    const boxes = [...document.querySelectorAll('#advice-items .meeting-item-editor')];
    const last = boxes[boxes.length - 1];

    if (last && !hasAdviceItemContent(readAdviceItemEditor(last))) {
      last.open = true;
      last.scrollIntoView({ behavior: 'smooth', block: 'center' });
      showToast('まず、いまの空欄に助言を記入してください');
      return;
    }

    const added = addAdviceItemEditor();
    added.scrollIntoView({ behavior: 'smooth', block: 'center' });
    added.querySelector('[data-field="content"]').focus({ preventScroll: true });
  });

  // 期間分析 → 面談の新規作成（期間を引き継ぐ）
  document.getElementById('btn-period-add-advice').addEventListener('click', () => {
    const dateFrom = document.getElementById('period-date-from').value;
    const dateTo = document.getElementById('period-date-to').value;

    if (!dateFrom || !dateTo || dateFrom > dateTo) {
      showToast('正しい対象期間を指定してください');
      return;
    }
    if (!confirm('面談・助言の入力へ移動します。期間分析の未保存の変更は保存されません。移動しますか？')) {
      return;
    }
    setThoughtMode('advice');
    openAdviceForm(null, { dateFrom, dateTo });
  });

  // 保存
  document.getElementById('advice-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const idText = document.getElementById('advice-edit-id').value;
    const dateFrom = document.getElementById('advice-date-from').value;
    const dateTo = document.getElementById('advice-date-to').value;
    const receivedDate = document.getElementById('advice-received-date').value;
    const title = document.getElementById('advice-title').value.trim() ||
      `${formatDateJp(receivedDate || dateTo)}の面談`;
    const pinned = document.getElementById('advice-pinned').checked;
    const allItems = getAdviceItemsFromForm();

    if (!dateFrom || !dateTo || dateFrom > dateTo) {
      showToast('対象期間を確認してください（開始日は終了日以前）');
      return;
    }

    // 見出しや「自分が試すこと」だけで本文が空の助言は、黙って捨てずに止める
    const invalidIndex = allItems.findIndex((item) => hasAdviceItemContent(item) && !item.content);
    if (invalidIndex >= 0) {
      const box = document.querySelectorAll('#advice-items .meeting-item-editor')[invalidIndex];
      box.open = true;
      box.querySelector('[data-field="content"]').focus();
      showToast(`助言${invalidIndex + 1}の本文を入力してください`);
      return;
    }

    // 完全に空の枠は、保存件数に数えない
    const items = allItems.filter(hasAdviceItemContent);
    if (!items.length) {
      showToast('先生からの助言を1件以上入力してください');
      return;
    }

    const saveBtn = e.currentTarget.querySelector('[type="submit"]');
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;   // 二重タップによる二重保存の防止

    try {
      const now = new Date().toISOString();
      const record = {
        dateFrom, dateTo, receivedDate, title, pinned, items,
        createdAt: now,
        updatedAt: now
      };

      if (idText) {
        const existing = await dbGetAdviceById(Number(idText));
        if (!existing) throw new Error('編集対象の面談が見つかりません');
        record.id = existing.id;
        record.createdAt = existing.createdAt || now;
      }

      await dbSaveAdvice(record);
      adviceFormBaseline = adviceFormSnapshot();   // 保存済み＝変更なし
      showToast(`面談・助言${items.length}件を保存しました 🧑‍🏫`);
      returnToList();
    } catch (err) {
      showError('面談・助言を保存できませんでした', err);
    } finally {
      saveBtn.disabled = false;
    }
  });

  // 削除
  document.getElementById('advice-delete').addEventListener('click', async () => {
    const idText = document.getElementById('advice-edit-id').value;
    if (!idText) return;
    if (!confirm('この面談と、中にあるすべての助言を削除します。よろしいですか？')) return;

    try {
      await dbDeleteAdvice(Number(idText));
      adviceFormBaseline = adviceFormSnapshot();
      showToast('面談と助言を削除しました');
      returnToList();
    } catch (err) {
      showError('面談を削除できませんでした', err);
    }
  });

  // ブラウザを閉じる・再読み込みするときの警告（iPhoneでは出ない場合がある）
  window.addEventListener('beforeunload', (e) => {
    if (!isAdviceFormDirty()) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

/* ---------------------------------------------------------
 * 整文用コピー：依頼文と日記本文をまとめてコピー
 * --------------------------------------------------------- */

/** AIに渡す整文用の文章を作る（本文は普通の区切り文字で挟む） */
function buildPolishPrompt(body) {
  return [
    '以下は音声入力した日記です。',
    '意味や気持ちは変えずに、誤変換と読みにくい部分だけ整えてください。',
    '事実・感情・人物関係を追加したり、推測したりしないでください。',
    '',
    '整えた文章だけを、コピー用のコードブロック1つに入れて返してください。',
    '前置き・解説・見出し・修正点の説明は、コードブロックの外にも中にも付けないでください。',
    '',
    '【本文ここから】',
    body,
    '【本文ここまで】'
  ].join('\n');
}

/** 文章をクリップボードにコピーする。通常の方法が使えなければ、予備の方法を試す */
async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (err) {
      console.warn('通常のコピーに失敗したため、予備の方法を試します', err);
    }
  }

  const temp = document.createElement('textarea');
  temp.value = text;
  temp.readOnly = true;
  temp.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;';

  const previousFocus = document.activeElement;
  document.body.appendChild(temp);

  try {
    temp.focus();
    temp.select();
    temp.setSelectionRange(0, temp.value.length);
    if (!document.execCommand('copy')) {
      throw new Error('予備のコピー処理にも失敗しました');
    }
  } finally {
    temp.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

/** 「書く」の本文欄の下に、［📋 整文用にコピー］ボタンを差し込む */
function initPolishCopyButton() {
  if (document.getElementById('btn-copy-for-polish')) return;   // 二重追加の防止

  const bodyEl = document.getElementById('entry-body');
  if (!bodyEl) {
    console.error('整文用コピー：本文の入力欄が見つかりません');
    return;
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'btn-copy-for-polish';
  button.className = 'btn btn-secondary btn-block';
  button.textContent = '📋 整文用にコピー';
  bodyEl.insertAdjacentElement('afterend', button);

  button.addEventListener('click', async () => {
    const body = bodyEl.value.trim();
    if (!body) {
      showToast('先に本文を入力してください');
      return;
    }

    button.disabled = true;   // 連打防止
    try {
      await copyTextToClipboard(buildPolishPrompt(body));
      showToast('依頼文と本文をコピーしました。Gensparkなどに貼り付けてください 📋', 4000);
    } catch (err) {
      showError('コピーできませんでした。本文を長押ししてコピーしてください', err);
    } finally {
      button.disabled = false;
    }
  });
}

/** 日記の編集画面の本文欄の下に、［📋 整文用にコピー］ボタンを追加する */
function initEditPolishCopyButton() {
  if (document.getElementById('btn-copy-for-polish-edit')) return;   // 二重追加の防止

  const bodyEl = document.getElementById('edit-body');
  if (!bodyEl) {
    console.error('編集用の整文コピー：本文欄が見つかりません');
    return;
  }

  const button = document.createElement('button');
  button.type = 'button';   // フォームの送信（保存）を起こさない
  button.id = 'btn-copy-for-polish-edit';
  button.className = 'btn btn-secondary btn-block';
  button.textContent = '📋 整文用にコピー';
  bodyEl.insertAdjacentElement('afterend', button);

  button.addEventListener('click', async () => {
    const body = bodyEl.value.trim();
    if (!body) {
      showToast('先に本文を入力してください');
      return;
    }

    button.disabled = true;   // 連打防止
    try {
      // 「書く」画面と同じ依頼文・コピー処理を使う
      await copyTextToClipboard(buildPolishPrompt(body));
      showToast('依頼文と本文をコピーしました。Gensparkなどに貼り付けてください 📋', 4000);
    } catch (err) {
      showError('コピーできませんでした。本文を長押ししてコピーしてください', err);
    } finally {
      button.disabled = false;
    }
  });
}
/* ---------------------------------------------------------
 * 期間分析：出来事だけをまとめてコピー
 * --------------------------------------------------------- */

/* 読み込み済みの期間と、コピー用の文章を一時的に保持する */
let periodEventCopyCache = null;

/** 日付と出来事本文だけを、コピー用の文章にまとめる */
function buildPeriodEventCopyText(rows) {
  return rows.map((row) => {
    const events = getThoughtEpisodes(row)
      .map((episode, index) => {
        const text = String(episode.event || '');

        // 本文が空白だけの場合はコピーしない
        if (!text.trim()) return '';

        return `【出来事${index + 1}】\n${text}`;
      })
      .filter(Boolean);

    if (events.length === 0) return '';

    return `${formatDateJp(row.date)}\n${events.join('\n\n')}`;
  })
    .filter(Boolean)
    .join('\n\n');
}

/** 「この期間の思考記録を読む」の中にコピーボタンを追加する */
function initPeriodEventCopyButton() {
  if (document.getElementById('btn-copy-period-events')) return;

  const recordsEl = document.getElementById('period-reference-records');
  const fromEl = document.getElementById('period-date-from');
  const toEl = document.getElementById('period-date-to');

  if (!recordsEl || !fromEl || !toEl) {
    console.error('出来事コピー：期間分析の入力欄または表示欄が見つかりません');
    return;
  }

  const button = document.createElement('button');
  button.type = 'button'; // 期間分析の保存は行わない
  button.id = 'btn-copy-period-events';
  button.className = 'btn btn-secondary btn-block';
  button.textContent = '📋 この期間の出来事をコピー';

  // 思考記録の表示欄より上に置く
  recordsEl.insertAdjacentElement('beforebegin', button);

  // 日付の入力中は、前の期間のコピー内容を使わない
  [fromEl, toEl].forEach((el) => {
    el.addEventListener('input', () => {
      periodEventCopyCache = null;
    });
  });

  button.addEventListener('click', async () => {
    const from = fromEl.value;
    const to = toEl.value;

    if (!from || !to || from > to) {
      showToast('正しい対象期間を指定してください');
      return;
    }

    // 期間の読み込みが終わるまでは、古い内容をコピーしない
    if (
      !periodEventCopyCache ||
      periodEventCopyCache.from !== from ||
      periodEventCopyCache.to !== to
    ) {
      showToast('記録を読み込み中か、取得できていません。期間を確認してください');
      return;
    }

    if (!periodEventCopyCache.text) {
      showToast('この期間にコピーできる出来事はありません');
      return;
    }

    try {
      // 既存の整文用コピーと同じ処理を使用する
      await copyTextToClipboard(periodEventCopyCache.text);
      showToast('この期間の出来事をコピーしました 📋');
    } catch (err) {
      showError('コピーできませんでした', err);
    }
  });
}
