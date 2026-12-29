/* ============================================================================
   TOEFL 學科單字儀表板 PWA
   Style C (Anki High-Efficiency Dashboard) + Modes 3, 4A/4B, 5
   ============================================================================ */

(() => {
  'use strict';

  const APP_VERSION = 'v7';
  const STORAGE_KEY = 'toefl_kmf_pwa_state_v1';
  const DAY_MS = 86400000;
  const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  // ---------- Global State ----------
  let DATA = null; // { categories, words, totalWords, ... }
  let WORDS_BY_ID = new Map();
  let CATS_BY_ID = new Map();

  let state = loadState();

  let currentTab = 'dashboard';
  let practiceConfig = {
    mode: 'quiz',       // 'quiz' | 'listen' | 'playlist' | 'cloze'
    quizDir: 'en2zh',   // 'en2zh' | 'zh2en'
    scope: 'smart',     // 'smart' | 'due' | 'wrong' | 'starred' | 'all' | 'cat:<id>'
    count: 20
  };

  let vocabFilter = 'all';
  let vocabQuery = '';
  let vocabPageLimit = 60;
  let subjectFilterQuery = '';
  let subjectSortBy = 'num';

  // Active Study Session
  let session = null;

  // Audio Engine State
  const audioEl = new Audio();
  audioEl.preload = 'auto';
  let audioRunId = 0;
  let lastMp3Time = 0;
  let speakingExampleKey = null;
  let ttsCooldownTimer = null;
  let playlistTimer = null;
  let wakeLock = null;

  // ---------- Helpers ----------
  function defaultState() {
    return {
      progress: {},   // wordId -> { reps, interval, ease, due, right, wrong, mastered, starred, inWrong, lastSeen }
      daily: {},      // 'YYYY-MM-DD' -> { total, right }
      settings: {
        accent: 'US',         // 'US' | 'UK'
        theme: 'light',       // 'light' | 'dark'
        autoPlayAudio: true,
        exampleRate: 1.0,     // 1.0 (標準，避免 iOS WebKit 非 1.0 破音) | 0.85 (慢速)
        enVoiceURI: 'auto',   // 'auto' | 'system' | specific SpeechSynthesisVoice.voiceURI
        playlistRate: 1.0,
        playlistPauseSec: 2.2,
        playlistSpeakZh: true,
        playlistRepeatEn: 2,
        playlistShowExample: true,
        playlistBlurMeaning: true
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const def = defaultState();
      return {
        progress: parsed.progress || {},
        daily: parsed.daily || {},
        settings: { ...def.settings, ...(parsed.settings || {}) }
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Save failed:', e);
    }
  }

  function todayKey(offsetDays = 0) {
    const d = new Date(Date.now() + offsetDays * DAY_MS);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getProg(id) {
    return state.progress[id] || null;
  }

  function ensureProg(id) {
    if (!state.progress[id]) {
      state.progress[id] = {
        reps: 0,
        interval: 0,
        ease: 2.5,
        due: 0,
        right: 0,
        wrong: 0,
        mastered: false,
        starred: false,
        inWrong: false,
        lastSeen: 0
      };
    }
    return state.progress[id];
  }

  function isDue(p, now = Date.now()) {
    return Boolean(p && p.reps > 0 && p.due > 0 && p.due <= now);
  }

  function isNew(p) {
    return !p || (p.reps === 0 && p.right === 0 && p.wrong === 0);
  }

  function isLearning(p) {
    return Boolean(p && !isNew(p) && !p.mastered);
  }

  // Record answer result into SM-2 SRS + Daily Stats + Wrong Book
  function recordAnswer(wordId, isCorrect, usedHint = false) {
    const now = Date.now();
    const p = ensureProg(wordId);
    p.lastSeen = now;

    if (isCorrect) {
      p.right += 1;
      if (usedHint) {
        // Hard / aided pass: gentle progression
        p.reps = Math.max(1, p.reps);
        p.interval = p.interval < 1 ? 0.5 : Math.max(1, Math.round(p.interval * 1.2));
        p.ease = Math.max(1.3, p.ease - 0.1);
      } else {
        p.reps += 1;
        if (p.reps === 1) p.interval = 1;
        else if (p.reps === 2) p.interval = 3;
        else p.interval = Math.round(p.interval * p.ease);
        p.ease = Math.min(2.8, p.ease + 0.05);
        if (p.inWrong && p.reps >= 2) p.inWrong = false;
      }
      p.due = now + p.interval * DAY_MS;
      if (p.interval >= 3 || p.reps >= 2) {
        p.mastered = true;
      }
    } else {
      p.wrong += 1;
      p.reps = 1;
      p.interval = 0;
      p.ease = Math.max(1.3, p.ease - 0.2);
      p.due = now + 10 * 60 * 1000; // due in 10 minutes
      p.mastered = false;
      p.inWrong = true;
    }

    const key = todayKey();
    if (!state.daily[key]) state.daily[key] = { total: 0, right: 0 };
    state.daily[key].total += 1;
    if (isCorrect) state.daily[key].right += 1;

    saveState();
  }

  // Record a word completed in Mode 4B auto-play listening
  function recordPlaylistHeard(wordId) {
    const now = Date.now();
    const p = ensureProg(wordId);
    p.lastSeen = now;
    if (isNew(p)) {
      p.reps = 1;
      p.interval = 1;
      p.due = now + DAY_MS;
    }
    const key = todayKey();
    if (!state.daily[key]) state.daily[key] = { total: 0, right: 0 };
    state.daily[key].total += 1;
    state.daily[key].right += 1;
    saveState();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMdBold(str) {
    return escapeHtml(str).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }

  function stripMdBold(str) {
    return String(str).replace(/\*\*(.+?)\*\*/g, '$1');
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2000);
  }

  // ---------- Audio Engine (KMF MP3 + iOS SpeechSynthesis Fallback) ----------
  function clearSpeakingButtons() {
    speakingExampleKey = null;
    document.querySelectorAll('.is-speaking').forEach((btn) => {
      btn.classList.remove('is-speaking');
      if (btn.dataset.idleLabel) btn.textContent = btn.dataset.idleLabel;
    });
  }

  function stopAllAudio() {
    audioRunId += 1;
    clearSpeakingButtons();
    clearTimeout(playlistTimer);
    playlistTimer = null;
    clearTimeout(ttsCooldownTimer);
    ttsCooldownTimer = null;
    try {
      if (!audioEl.paused) lastMp3Time = Date.now();
      audioEl.pause();
      audioEl.currentTime = 0;
    } catch {}
    if ('speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {}
    }
  }

  function cleanExampleForSpeech(str) {
    return stripMdBold(str)
      .replace(/\s*\(=[^)]*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toggleExampleSpeech(rawEn, key, btnEl) {
    if (speakingExampleKey === key) {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    const myRun = ++audioRunId;
    speakingExampleKey = key;
    if (btnEl) {
      if (!btnEl.dataset.idleLabel) btnEl.dataset.idleLabel = btnEl.textContent;
      btnEl.classList.add('is-speaking');
      btnEl.textContent = '⏹ 停止';
    }
    const lang = state.settings.accent === 'UK' ? 'en-GB' : 'en-US';
    const rawRate = state.settings.exampleRate || 1.0;
    const rate = rawRate === 0.95 ? 1.0 : rawRate;
    speakTTS(cleanExampleForSpeech(rawEn), lang, rate).then(() => {
      if (myRun === audioRunId && speakingExampleKey === key) {
        clearSpeakingButtons();
      }
    });
  }

  // Block iOS novelty/robot/effect voices (Zarvox, Bahh, Trinoids, Eloquence, etc.)
  const BAD_VOICE_RE = /\b(zarvox|bahh|bells|boing|bubbles|cellos|bad news|good news|jester|organ|superstar|trinoids|whisper|wobble|albert|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|kathy|ralph|fred|junior)\b|eloquence|speech\.synthesis\.voice\.(zarvox|bahh|bells|boing|bubbles|cellos|trinoids|whisper|hysterical|deranged)/i;

  function isBadVoice(v) {
    return BAD_VOICE_RE.test(`${v.name || ''} ${v.voiceURI || ''}`);
  }

  function isPremiumVoice(v) {
    return /premium/i.test(`${v.name || ''} ${v.voiceURI || ''}`);
  }

  function isEnhancedVoice(v) {
    return /enhanced/i.test(`${v.name || ''} ${v.voiceURI || ''}`);
  }

  let cachedVoices = [];
  function loadVoices() {
    if (!('speechSynthesis' in window)) return [];
    const list = window.speechSynthesis.getVoices() || [];
    if (list.length) cachedVoices = list;
    return cachedVoices;
  }
  if ('speechSynthesis' in window) {
    loadVoices();
    try {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    } catch {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  function scoreVoice(v, targetLang) {
    if (isBadVoice(v)) return -999;
    const name = (v.name || '').toLowerCase();
    const uri = (v.voiceURI || '').toLowerCase();
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const tgt = targetLang.toLowerCase().replace('_', '-');
    let score = 0;

    if (lang === tgt) score += 40;
    else if (lang.startsWith(tgt.split('-')[0])) score += 10;
    else return -999;

    // On iOS Safari/WebKit, Apple's "Premium" neural voices have a known WebKit
    // audio-buffer tearing/screeching bug; prefer stable "Enhanced" voices first!
    if (IS_IOS) {
      if (isEnhancedVoice(v)) score += 120;
      else if (isPremiumVoice(v)) score -= 80; // Avoid auto-picking glitchy Premium on iOS
      if (name.includes('siri') || uri.includes('siri')) score -= 30;
    } else {
      if (isPremiumVoice(v)) score += 120;
      if (isEnhancedVoice(v)) score += 85;
      if (name.includes('siri') || uri.includes('siri')) score += 75;
    }

    if (/\b(zoe|ava|evan|allison|stephanie|jamie|serena|daniel|nicky|aaron|samantha|meijia)\b/.test(name)) score += 50;
    if (name.includes('natural') || name.includes('neural') || name.includes('google')) score += 40;
    if (uri.includes('compact') || name.includes('compact')) score -= 10;
    if (v.localService) score += 5;
    return score;
  }

  function pickBestVoice(lang) {
    const voices = loadVoices();
    if (!voices.length) return null;

    if (lang.toLowerCase().startsWith('en')) {
      if (state.settings.enVoiceURI === 'system') return null;
      if (state.settings.enVoiceURI && state.settings.enVoiceURI !== 'auto') {
        const exact = voices.find((v) => v.voiceURI === state.settings.enVoiceURI || v.name === state.settings.enVoiceURI);
        if (exact) return exact;
      }
    }

    let best = null;
    let bestScore = -999;
    for (const v of voices) {
      const sc = scoreVoice(v, lang);
      if (sc > bestScore) {
        bestScore = sc;
        best = v;
      }
    }
    // On iOS, if only a penalized Premium voice exists, fall back to safe system default (null)
    if (IS_IOS && best && isPremiumVoice(best)) return null;
    return bestScore > -999 ? best : null;
  }

  function getEnglishVoices() {
    const voices = loadVoices();
    return voices
      .filter((v) => (v.lang || '').toLowerCase().startsWith('en') && !isBadVoice(v))
      .sort((a, b) => scoreVoice(b, state.settings.accent === 'UK' ? 'en-GB' : 'en-US') - scoreVoice(a, state.settings.accent === 'UK' ? 'en-GB' : 'en-US'));
  }

  function speakTTS(text, lang = 'en-US', rate = 1.0) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window) || !text) {
        resolve();
        return;
      }
      const myRun = audioRunId;
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      // Give iOS WebKit AudioSession clean breathing room after MP3 playback or cancel()
      const sinceMp3 = Date.now() - lastMp3Time;
      const needCancel = window.speechSynthesis.speaking || window.speechSynthesis.pending;
      if (needCancel) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      const delayMs = IS_IOS
        ? (sinceMp3 < 600 ? 320 : (needCancel ? 120 : 40))
        : (needCancel ? 40 : 0);

      ttsCooldownTimer = setTimeout(() => {
        if (myRun !== audioRunId) { done(); return; }
        try {
          const u = new SpeechSynthesisUtterance(text);
          const voice = pickBestVoice(lang);
          if (voice) {
            u.voice = voice;
            u.lang = voice.lang || lang;
          } else {
            u.lang = lang;
          }
          // On iOS neural/enhanced/premium voices, non-1.0 rates can trigger buffer distortion;
          // force clean 1.0 pitch & volume, and clamp Premium voices strictly to rate = 1.0
          u.pitch = 1.0;
          u.volume = 1.0;
          if (IS_IOS && voice && isPremiumVoice(voice)) {
            u.rate = 1.0;
          } else {
            u.rate = Math.max(0.75, Math.min(1.25, rate || 1.0));
          }
          u.onend = done;
          u.onerror = done;
          window.speechSynthesis.speak(u);
          setTimeout(done, Math.max(3000, Math.min(14000, text.length * 170)));
        } catch {
          done();
        }
      }, delayMs);
    });
  }

  function playWordAudio(wordObj, accentOverride = null, rate = 1.0) {
    const myRun = ++audioRunId;
    const pref = accentOverride || state.settings.accent || 'US';
    const primaryUrl = pref === 'UK' ? (wordObj.uk || wordObj.us) : (wordObj.us || wordObj.uk);
    const fallbackLang = pref === 'UK' ? 'en-GB' : 'en-US';

    return new Promise((resolve) => {
      if (!primaryUrl) {
        speakTTS(wordObj.word, fallbackLang, rate).then(resolve);
        return;
      }

      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const fallbackToTTS = () => {
        if (myRun !== audioRunId) { finish(); return; }
        speakTTS(wordObj.word, fallbackLang, rate).then(finish);
      };

      const cleanup = () => {
        audioEl.onended = null;
        audioEl.onerror = null;
      };

      audioEl.pause();
      audioEl.src = primaryUrl;
      audioEl.playbackRate = rate;
      lastMp3Time = Date.now();
      audioEl.onended = () => { lastMp3Time = Date.now(); cleanup(); finish(); };
      audioEl.onerror = () => { cleanup(); fallbackToTTS(); };

      const playPromise = audioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          cleanup();
          fallbackToTTS();
        });
      }
    });
  }

  // ---------- Cloze Matching Engine (Mode 5) ----------
  function buildClozeItem(wordObj) {
    const base = wordObj.word.trim();
    const baseLower = base.toLowerCase();

    // Generate candidate regex patterns for exact + inflected forms
    const patterns = [];
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // Exact word/phrase
    patterns.push(new RegExp(`\\b(${esc(base)})\\b`, 'i'));

    // Single-word inflection variants
    if (!base.includes(' ') && base.length >= 3) {
      const variants = [
        base + 's', base + 'es', base + 'ed', base + 'd', base + 'ing',
        base + 'er', base + 'est', base + 'ly'
      ];
      if (baseLower.endsWith('y')) {
        const stem = base.slice(0, -1);
        variants.push(stem + 'ies', stem + 'ied', stem + 'ier', stem + 'iest');
      }
      if (baseLower.endsWith('e')) {
        const stem = base.slice(0, -1);
        variants.push(stem + 'ing', stem + 'ed', stem + 'er', stem + 'est');
      }
      if (/[bcdfghjklmnpqrstvwxz]$/.test(baseLower)) {
        const last = base.slice(-1);
        variants.push(base + last + 'ed', base + last + 'ing', base + last + 'er');
      }
      patterns.push(new RegExp(`\\b(${variants.map(esc).join('|')})\\b`, 'i'));
      // Prefix stem fallback (at least 5 chars)
      if (base.length >= 5) {
        patterns.push(new RegExp(`\\b(${esc(base.slice(0, -1))}[a-z]{1,4})\\b`, 'i'));
      }
    }

    // Try each example to find best sentence with a match
    for (const ex of wordObj.examples) {
      const cleanEn = stripMdBold(ex.en);
      for (const rx of patterns) {
        const m = cleanEn.match(rx);
        if (m) {
          const matched = m[1];
          const idx = m.index;
          return {
            hasSentenceBlank: true,
            before: cleanEn.slice(0, idx),
            target: matched,
            after: cleanEn.slice(idx + matched.length),
            zh: ex.zh,
            cleanEn
          };
        }
      }
    }

    // Fallback: direct spelling from definition + example shown cleanly
    const ex0 = wordObj.examples[0];
    return {
      hasSentenceBlank: false,
      before: '',
      target: base,
      after: '',
      zh: ex0 ? ex0.zh : '',
      cleanEn: ex0 ? stripMdBold(ex0.en) : ''
    };
  }

  // ---------- Stats & Scope Selection ----------
  function computeOverviewStats() {
    const now = Date.now();
    let newCount = 0;
    let learningCount = 0;
    let dueCount = 0;
    let masteredCount = 0;
    let wrongCount = 0;
    let starredCount = 0;

    for (const w of DATA.words) {
      const p = getProg(w.id);
      if (isNew(p)) newCount++;
      else if (!p.mastered) learningCount++;
      if (isDue(p, now)) dueCount++;
      if (p && p.mastered) masteredCount++;
      if (p && p.inWrong) wrongCount++;
      if (p && p.starred) starredCount++;
    }
    const studiedCount = DATA.totalWords - newCount;

    // Compute streak
    let streak = 0;
    for (let offset = 0; offset >= -365; offset--) {
      const d = state.daily[todayKey(offset)];
      if (d && d.total > 0) {
        streak++;
      } else if (offset === 0) {
        // Today hasn't started yet; check yesterday
        continue;
      } else {
        break;
      }
    }

    // Overall accuracy
    let totalAns = 0;
    let totalRight = 0;
    for (const k of Object.keys(state.daily)) {
      totalAns += state.daily[k].total || 0;
      totalRight += state.daily[k].right || 0;
    }

    return {
      newCount,
      learningCount,
      studiedCount,
      dueCount,
      masteredCount,
      wrongCount,
      starredCount,
      streak,
      accuracy: totalAns > 0 ? Math.round((totalRight / totalAns) * 100) : null,
      todayTotal: (state.daily[todayKey()] || {}).total || 0
    };
  }

  function computeCatStats(cat) {
    const now = Date.now();
    let newC = 0, learnC = 0, dueC = 0, mastC = 0, lastSeen = 0;
    for (const id of cat.wordIds) {
      const p = getProg(id);
      if (isNew(p)) newC++;
      else if (!p.mastered) learnC++;
      if (isDue(p, now)) dueC++;
      if (p && p.mastered) mastC++;
      if (p && p.lastSeen > lastSeen) lastSeen = p.lastSeen;
    }
    const studiedC = cat.count - newC;
    const pct = Math.round((studiedC / cat.count) * 100);
    const mastPct = Math.round((mastC / cat.count) * 100);
    return { newC, learnC, dueC, mastC, studiedC, pct, mastPct, lastSeen };
  }

  function getWordsForScope(scope, mode = 'quiz') {
    const now = Date.now();
    if (scope.startsWith('cat:')) {
      const catId = Number(scope.slice(4));
      const cat = CATS_BY_ID.get(catId);
      if (!cat) return [];
      const allInCat = cat.wordIds.map((id) => WORDS_BY_ID.get(id)).filter(Boolean);
      if (mode === 'playlist') return allInCat;
      // Prioritize: due -> wrong -> unlearned new -> learning -> mastered
      const due = allInCat.filter((w) => isDue(getProg(w.id), now));
      const wrong = allInCat.filter((w) => {
        const p = getProg(w.id);
        return p && p.inWrong && !isDue(p, now);
      });
      const fresh = allInCat.filter((w) => isNew(getProg(w.id)));
      const learning = allInCat.filter((w) => {
        const p = getProg(w.id);
        return isLearning(p) && !isDue(p, now) && !p.inWrong;
      });
      const mastered = allInCat.filter((w) => {
        const p = getProg(w.id);
        return p && p.mastered && !isDue(p, now) && !p.inWrong;
      });
      return [...shuffle(due), ...shuffle(wrong), ...shuffle(fresh), ...shuffle(learning), ...shuffle(mastered)];
    }
    if (scope === 'learning') {
      return DATA.words.filter((w) => isLearning(getProg(w.id)));
    }
    if (scope === 'due') {
      return DATA.words.filter((w) => isDue(getProg(w.id), now));
    }
    if (scope === 'wrong') {
      return DATA.words.filter((w) => {
        const p = getProg(w.id);
        return p && p.inWrong;
      });
    }
    if (scope === 'starred') {
      return DATA.words.filter((w) => {
        const p = getProg(w.id);
        return p && p.starred;
      });
    }
    if (scope === 'smart') {
      const due = DATA.words.filter((w) => isDue(getProg(w.id), now));
      const wrong = DATA.words.filter((w) => {
        const p = getProg(w.id);
        return p && p.inWrong && !isDue(p, now);
      });
      const fresh = DATA.words.filter((w) => isNew(getProg(w.id)));
      const rest = DATA.words.filter((w) => {
        const p = getProg(w.id);
        return p && !isNew(p) && !isDue(p, now) && !p.inWrong;
      });
      return [...shuffle(due), ...shuffle(wrong), ...fresh, ...shuffle(rest)];
    }
    return shuffle(DATA.words);
  }

  const ZH_STOP = new Set([
    '的','地','得','了','和','與','或','之','於','被','使','將','把','有','無','不','非',
    '為','在','對','某','人','事','物','者','性','化','等','指','尤','常','可','能','以',
    '一','個','種','類','狀','面','部','上','下','中','內','外','用','作','成','出','入'
  ]);

  function extractZhBigrams(defStr) {
    const cleaned = String(defStr || '')
      .replace(/（[^）]*）|\([^)]*\)/g, ' ')
      .replace(/[a-zA-Z0-9./]+/g, ' ');
    const runs = cleaned.match(/[\u4e00-\u9fff]+/g) || [];
    const set = new Set();
    for (const r of runs) {
      if (r.length === 1 && !ZH_STOP.has(r)) {
        set.add(r);
      }
      for (let i = 0; i < r.length - 1; i++) {
        const bg = r.slice(i, i + 2);
        if (!ZH_STOP.has(bg[0]) || !ZH_STOP.has(bg[1])) {
          set.add(bg);
        }
      }
    }
    return set;
  }

  function hasMeaningCollision(wA, wB) {
    if (wA.word.toLowerCase() === wB.word.toLowerCase()) return true;
    if (wA.def === wB.def) return true;
    if (wA.synGroup && wB.synGroup && wA.synGroup === wB.synGroup) return true;
    const bgA = wA._zhBigrams || (wA._zhBigrams = extractZhBigrams(wA.def));
    const bgB = wB._zhBigrams || (wB._zhBigrams = extractZhBigrams(wB.def));
    for (const bg of bgA) {
      if (bg.length >= 2 && bgB.has(bg)) return true;
    }
    return false;
  }

  function pickDistractors(targetWord, count = 3) {
    const selected = [targetWord];
    const chosen = [];

    const canAdd = (cand, strict = true) => {
      for (const existing of selected) {
        if (strict) {
          if (hasMeaningCollision(existing, cand)) return false;
        } else {
          if (existing.word.toLowerCase() === cand.word.toLowerCase()) return false;
          if (existing.def === cand.def) return false;
          if (existing.synGroup && cand.synGroup && existing.synGroup === cand.synGroup) return false;
        }
      }
      return true;
    };

    const sameCat = DATA.words.filter((w) => w.catId === targetWord.catId);
    for (const cand of shuffle(sameCat)) {
      if (chosen.length >= count) break;
      if (canAdd(cand, true)) { selected.push(cand); chosen.push(cand); }
    }
    if (chosen.length < count) {
      for (const cand of shuffle(DATA.words)) {
        if (chosen.length >= count) break;
        if (canAdd(cand, true)) { selected.push(cand); chosen.push(cand); }
      }
    }
    if (chosen.length < count) {
      for (const cand of shuffle(DATA.words)) {
        if (chosen.length >= count) break;
        if (canAdd(cand, false)) { selected.push(cand); chosen.push(cand); }
      }
    }
    return chosen;
  }

  function renderEtymologyHtml(w) {
    const parts = [];
    if (w.etymology) {
      parts.push(`
        <div class="etymology-box">
          <div class="etymology-title">🧩 字根字源記憶</div>
          <div class="etymology-text">${escapeHtml(w.etymology)}</div>
        </div>`);
    }
    if (w.fixNote && (w.fixType === 'word_typo' || w.fixType === 'category_mismatch')) {
      parts.push(`<div class="fix-note-pill">📝 勘誤註記：${escapeHtml(w.fixNote)}</div>`);
    }
    return parts.join('');
  }

  // ---------- Render: Dashboard (Style C) ----------
  function renderDashboard() {
    const s = computeOverviewStats();
    document.getElementById('kpi-new').textContent = s.newCount;
    document.getElementById('kpi-learning').textContent = s.learningCount;
    document.getElementById('kpi-due').textContent = s.dueCount;
    document.getElementById('kpi-mastered').textContent = s.masteredCount;

    const studiedPct = Math.round((s.studiedCount / DATA.totalWords) * 100);
    const mastPct = Math.round((s.masteredCount / DATA.totalWords) * 100);
    document.getElementById('dash-streak-text').textContent = `🔥 連續學習 ${s.streak} 天`;
    document.getElementById('dash-progress-pct').textContent = `已學 ${s.studiedCount} / ${DATA.totalWords}（${studiedPct}%）`;
    document.getElementById('dash-studied-fill').style.width = `${studiedPct}%`;
    document.getElementById('dash-progress-fill').style.width = `${mastPct}%`;

    // Primary CTA
    const ctaTitle = document.getElementById('btn-quick-review-title');
    const ctaSub = document.getElementById('btn-quick-review-sub');
    if (s.dueCount > 0) {
      ctaTitle.textContent = `開始今日 ${s.dueCount} 詞到期複習`;
      ctaSub.textContent = `SM-2 記憶曲線優先排程 · 閱讀四選一`;
    } else if (s.wrongCount > 0) {
      ctaTitle.textContent = `消滅錯題本（${s.wrongCount} 詞）`;
      ctaSub.textContent = `針對不熟單字集中加強`;
    } else {
      ctaTitle.textContent = `開始今日 20 詞新詞挑戰`;
      ctaSub.textContent = `涵蓋 35 個托福學科 · 自動追蹤記憶曲線`;
    }

    // 7-Day Bar Chart
    document.getElementById('chart-today-badge').textContent = `今日 +${s.todayTotal} 題`;
    document.getElementById('chart-accuracy').textContent =
      s.accuracy === null ? '累積正確率 —' : `累積正確率 ${s.accuracy}%`;
    document.getElementById('chart-wrong-count').textContent = `錯題本 ${s.wrongCount} 詞`;

    const chartEl = document.getElementById('seven-day-chart');
    const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
    const days = [];
    let maxVal = 10;
    for (let i = -6; i <= 0; i++) {
      const key = todayKey(i);
      const val = (state.daily[key] || {}).total || 0;
      if (val > maxVal) maxVal = val;
      const d = new Date(Date.now() + i * DAY_MS);
      days.push({ label: dayNames[d.getDay()], val, isToday: i === 0 });
    }
    chartEl.innerHTML = days.map((d) => {
      const h = Math.max(6, Math.round((d.val / maxVal) * 48));
      return `
        <div class="bar-col">
          <span class="bar-val">${d.val > 0 ? d.val : ''}</span>
          <div class="bar-fill ${d.isToday ? 'today' : ''}" style="height:${h}px"></div>
          <span class="bar-lbl ${d.isToday ? 'today' : ''}">${d.isToday ? '今' : d.label}</span>
        </div>`;
    }).join('');

    // Top 6 priority decks (due first, then recently studied / in-progress, then first subjects)
    const rankedCats = DATA.categories
      .map((cat) => ({ cat, stats: computeCatStats(cat) }))
      .sort((a, b) => {
        if (b.stats.dueC !== a.stats.dueC) return b.stats.dueC - a.stats.dueC;
        const aInProg = a.stats.studiedC > 0 && a.stats.mastC < a.cat.count ? 1 : 0;
        const bInProg = b.stats.studiedC > 0 && b.stats.mastC < b.cat.count ? 1 : 0;
        if (bInProg !== aInProg) return bInProg - aInProg;
        if (b.stats.lastSeen !== a.stats.lastSeen) return b.stats.lastSeen - a.stats.lastSeen;
        return a.cat.num - b.cat.num;
      })
      .slice(0, 6);

    document.getElementById('dash-deck-list').innerHTML = rankedCats.map(renderDeckRowHtml).join('');
  }

  function renderDeckRowHtml({ cat, stats }) {
    const numStr = String(cat.num).padStart(2, '0');
    return `
      <button class="deck-row" data-cat-id="${cat.id}">
        <div class="deck-left">
          <div class="deck-name-row">
            <span class="deck-num">${numStr}</span>
            <span class="deck-name">${escapeHtml(cat.name)}</span>
          </div>
          <div class="deck-meta">
            <div class="deck-mini-bar">
              <div class="deck-mini-studied" style="width:${stats.pct}%"></div>
              <div class="deck-mini-fill" style="width:${stats.mastPct}%"></div>
            </div>
            <span class="deck-pct">已學 ${stats.studiedC}/${cat.count} (${stats.pct}%)</span>
          </div>
        </div>
        <div class="deck-counts">
          <span class="c-blue">${stats.newC}</span>
          <span class="c-amber">${stats.learnC}</span>
          <span class="c-red">${stats.dueC}</span>
          <span class="c-green">${stats.mastC}</span>
        </div>
      </button>`;
  }

  // ---------- Render: All 35 Subjects ----------
  function renderSubjects() {
    const q = subjectFilterQuery.trim().toLowerCase();
    let list = DATA.categories
      .map((cat) => ({ cat, stats: computeCatStats(cat) }))
      .filter(({ cat }) => !q || cat.name.toLowerCase().includes(q) || String(cat.num).includes(q));

    if (subjectSortBy === 'due') {
      list.sort((a, b) => b.stats.dueC - a.stats.dueC || a.cat.num - b.cat.num);
    } else if (subjectSortBy === 'low') {
      list.sort((a, b) => a.stats.pct - b.stats.pct || a.cat.num - b.cat.num);
    } else if (subjectSortBy === 'high') {
      list.sort((a, b) => b.stats.pct - a.stats.pct || a.cat.num - b.cat.num);
    } else {
      list.sort((a, b) => a.cat.num - b.cat.num);
    }

    document.getElementById('all-subjects-list').innerHTML = list.length
      ? list.map(renderDeckRowHtml).join('')
      : `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">找不到符合的學科</div>`;
  }

  // ---------- Render: Practice Config ----------
  function populatePracticeScopeOptions() {
    const sel = document.getElementById('practice-scope');
    // Remove previously appended optgroup if any
    const oldGroup = sel.querySelector('optgroup');
    if (oldGroup) oldGroup.remove();

    const grp = document.createElement('optgroup');
    grp.label = '指定單一學科（35 科）';
    for (const cat of DATA.categories) {
      const opt = document.createElement('option');
      opt.value = `cat:${cat.id}`;
      opt.textContent = `${String(cat.num).padStart(2, '0')} ${cat.name}（${cat.count} 詞）`;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  function renderPracticeConfig() {
    document.querySelectorAll('#practice-mode-picker .mode-pick-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === practiceConfig.mode);
    });
    document.getElementById('quiz-direction-group').classList.toggle('hidden', practiceConfig.mode !== 'quiz');
    document.querySelectorAll('#quiz-direction-seg .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dir === practiceConfig.quizDir);
    });
    document.getElementById('practice-scope').value = practiceConfig.scope;
    document.querySelectorAll('#practice-count-pills .pill-choice').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.count) === practiceConfig.count);
    });

    const pool = getWordsForScope(practiceConfig.scope);
    const actualCount = Math.min(pool.length, practiceConfig.count);
    const infoEl = document.getElementById('practice-scope-info');
    if (pool.length === 0) {
      infoEl.textContent = '目前這個範圍還沒有符合條件的單字，請切換其他範圍';
    } else if (practiceConfig.mode === 'playlist') {
      infoEl.textContent = `連播清單將載入 ${actualCount} 個單字（此範圍共 ${pool.length} 詞）`;
    } else {
      infoEl.textContent = `本次將出題 ${actualCount} 題（此範圍共 ${pool.length} 詞）`;
    }
  }

  // ---------- Render: Vocabulary List ----------
  function renderVocabTab() {
    const now = Date.now();
    const s = computeOverviewStats();
    document.getElementById('chip-learn-n').textContent = s.learningCount;
    document.getElementById('chip-wrong-n').textContent = s.wrongCount;
    document.getElementById('chip-star-n').textContent = s.starredCount;

    const q = vocabQuery.trim().toLowerCase();
    const filtered = DATA.words.filter((w) => {
      const p = getProg(w.id);
      if (vocabFilter === 'learning' && !isLearning(p)) return false;
      if (vocabFilter === 'wrong' && !(p && p.inWrong)) return false;
      if (vocabFilter === 'starred' && !(p && p.starred)) return false;
      if (vocabFilter === 'due' && !isDue(p, now)) return false;
      if (vocabFilter === 'mastered' && !(p && p.mastered)) return false;
      if (q) {
        return (
          w.word.toLowerCase().includes(q) ||
          w.def.toLowerCase().includes(q) ||
          w.catName.toLowerCase().includes(q)
        );
      }
      return true;
    });

    document.getElementById('vocab-count-subtitle').textContent = `顯示 ${filtered.length} / ${DATA.totalWords} 筆單字`;

    // Show quick action bar for Wrong Book, Learning, Starred, or Due
    const qbar = document.getElementById('vocab-quick-action-bar');
    if ((vocabFilter === 'learning' || vocabFilter === 'wrong' || vocabFilter === 'starred' || vocabFilter === 'due') && filtered.length > 0) {
      qbar.classList.remove('hidden');
      const scopeName = vocabFilter;
      qbar.innerHTML = `
        <button data-launch-mode="quiz" data-launch-scope="${scopeName}">閱讀四選一 (${filtered.length})</button>
        <button data-launch-mode="listen" data-launch-scope="${scopeName}">聽力測驗</button>
        <button data-launch-mode="cloze" data-launch-scope="${scopeName}">例句拼字</button>
      `;
    } else {
      qbar.classList.add('hidden');
    }

    const slice = filtered.slice(0, vocabPageLimit);
    const listEl = document.getElementById('vocab-list');
    if (slice.length === 0) {
      listEl.innerHTML = `<div class="panel-card" style="text-align:center;color:var(--text-muted);padding:28px 16px;">沒有符合條件的單字</div>`;
    } else {
      listEl.innerHTML = slice.map((w) => {
        const p = getProg(w.id);
        const tags = [`<span class="mini-tag">${escapeHtml(w.catName)}</span>`];
        if (p && p.inWrong) tags.push(`<span class="mini-tag wrong">錯題 ×${p.wrong}</span>`);
        else if (isLearning(p)) tags.push(`<span class="mini-tag learning">學習中</span>`);
        if (p && p.mastered) tags.push(`<span class="mini-tag mastered">已熟記</span>`);
        if (p && p.starred) tags.push(`<span class="mini-tag star">★ 收藏</span>`);
        return `
          <div class="vocab-item" data-word-id="${w.id}">
            <button class="vocab-item-main" data-open-word="${w.id}">
              <div class="vocab-item-top">
                <span class="vocab-word">${escapeHtml(w.word)}</span>
                <span class="vocab-ipa">${escapeHtml(w.phonetic)}</span>
              </div>
              <div class="vocab-def">${escapeHtml(w.def)}</div>
              <div class="vocab-tags">${tags.join('')}</div>
            </button>
            <button class="vocab-audio-btn" data-speak-word="${w.id}" aria-label="播放發音">🔊</button>
          </div>`;
      }).join('');
    }

    const moreBtn = document.getElementById('btn-load-more-vocab');
    if (filtered.length > vocabPageLimit) {
      moreBtn.classList.remove('hidden');
      moreBtn.textContent = `載入更多（還有 ${filtered.length - vocabPageLimit} 筆）`;
    } else {
      moreBtn.classList.add('hidden');
    }
  }

  // ---------- Bottom Sheets (Subject Actions / Word Detail / Settings) ----------
  function openSheet(html) {
    document.getElementById('sheet-content').innerHTML = html;
    document.getElementById('sheet-backdrop').classList.remove('hidden');
  }

  function closeSheet() {
    document.getElementById('sheet-backdrop').classList.add('hidden');
  }

  function openSubjectSheet(catId) {
    const cat = CATS_BY_ID.get(catId);
    if (!cat) return;
    const stats = computeCatStats(cat);
    openSheet(`
      <div class="sheet-title">${String(cat.num).padStart(2, '0')} ${escapeHtml(cat.name)}</div>
      <div class="sheet-sub">共 ${cat.count} 詞 · 新詞 ${stats.newC} · 學習中 ${stats.learnC} · 到期 ${stats.dueC} · 熟記 ${stats.mastC}（已學 ${stats.pct}%）</div>
      <div class="sheet-actions">
        <button class="sheet-action-btn" data-sheet-start="quiz" data-cat-id="${cat.id}">
          <span>📘 模式 3：閱讀四選一測驗</span><span class="c-blue">開始 →</span>
        </button>
        <button class="sheet-action-btn" data-sheet-start="listen" data-cat-id="${cat.id}">
          <span>🎧 模式 4A：聽力辨字測驗</span><span class="c-blue">開始 →</span>
        </button>
        <button class="sheet-action-btn" data-sheet-start="playlist" data-cat-id="${cat.id}">
          <span>📻 模式 4B：磨耳朵自動連播</span><span class="c-blue">播放 →</span>
        </button>
        <button class="sheet-action-btn" data-sheet-start="cloze" data-cat-id="${cat.id}">
          <span>✍️ 模式 5：例句挖空拼字</span><span class="c-blue">開始 →</span>
        </button>
        <button class="sheet-action-btn" data-sheet-browse-cat="${cat.id}">
          <span>🔍 在詞庫瀏覽本科全部單字</span><span>→</span>
        </button>
      </div>
    `);
  }

  function openWordDetailSheet(wordId) {
    const w = WORDS_BY_ID.get(wordId);
    if (!w) return;
    const p = getProg(w.id);
    const starred = Boolean(p && p.starred);
    const inWrong = Boolean(p && p.inWrong);
    const mastered = Boolean(p && p.mastered);

    const exHtml = w.examples.map((ex, i) => `
      <div class="example-block">
        <div class="example-block-top">
          <span class="example-index">例句 ${i + 1}</span>
          <button class="ex-read-btn" data-detail-ex-audio="${w.id}" data-ex-idx="${i}" data-idle-label="🔊 朗誦">🔊 朗誦</button>
        </div>
        <div class="example-en">${renderMdBold(ex.en)}</div>
        <div class="ex-zh">${escapeHtml(ex.zh)}</div>
      </div>`).join('');

    openSheet(`
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
        <div>
          <div class="sheet-title">${escapeHtml(w.word)}</div>
          <div class="sheet-sub">${escapeHtml(w.phonetic)} · ${escapeHtml(w.catName)}</div>
        </div>
        <button class="star-btn ${starred ? 'starred' : ''}" data-detail-star="${w.id}" style="font-size:24px;">${starred ? '★' : '☆'}</button>
      </div>
      <div class="audio-pill-row" style="justify-content:flex-start;margin:0 0 12px;">
        <button class="audio-pill" data-detail-audio="${w.id}" data-acc="US">🔊 US 美音</button>
        <button class="audio-pill" data-detail-audio="${w.id}" data-acc="UK">🔊 UK 英音</button>
        <button class="audio-pill" data-detail-ex-audio="${w.id}">🔈 朗讀例句</button>
      </div>
      <div style="font-size:15.5px;font-weight:800;line-height:1.5;margin-bottom:12px;">${escapeHtml(w.def)}</div>
      <div style="display:flex;flex-direction:column;gap:10px;">
        ${renderEtymologyHtml(w)}
        ${exHtml}
      </div>
      <div class="sheet-actions">
        <button class="sheet-action-btn" data-detail-toggle-wrong="${w.id}">
          <span>${inWrong ? '✓ 已在錯題本（點此移出）' : '＋ 加入錯題本'}</span>
        </button>
        <button class="sheet-action-btn" data-detail-toggle-master="${w.id}">
          <span>${mastered ? '★ 已標記熟記（點此取消）' : '✓ 標記為已熟記'}</span>
        </button>
        ${w.url ? `<a class="sheet-action-btn" href="${escapeHtml(w.url)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;"><span>🌐 開啟考滿分詳細釋義</span><span>↗</span></a>` : ''}
      </div>
    `);
  }

  function openSettingsSheet() {
    const st = state.settings;
    const enVoices = getEnglishVoices();
    const activeAuto = pickBestVoice(st.accent === 'UK' ? 'en-GB' : 'en-US');
    const autoLabel = activeAuto ? `自動安全最佳（目前：${activeAuto.name}）` : '自動安全最佳（iOS 系統穩定人聲）';
    const voiceOptions = [
      `<option value="auto" ${(!st.enVoiceURI || st.enVoiceURI === 'auto') ? 'selected' : ''}>${escapeHtml(autoLabel)}</option>`,
      `<option value="system" ${st.enVoiceURI === 'system' ? 'selected' : ''}>iOS 系統安全預設（不指定人聲，絕不破音）</option>`,
      ...enVoices.slice(0, 40).map((v) => {
        const selected = st.enVoiceURI === v.voiceURI ? 'selected' : '';
        const warn = (IS_IOS && isPremiumVoice(v)) ? ' ⚠️iOS網頁可能破音' : '';
        return `<option value="${escapeHtml(v.voiceURI)}" ${selected}>${escapeHtml(v.name)} (${escapeHtml(v.lang)})${warn}</option>`;
      })
    ].join('');

    openSheet(`
      <div class="sheet-title">設定與資料備份（${APP_VERSION}）</div>
      <div class="sheet-sub">學習進度儲存在手機本地，支援離線使用</div>
      <div class="sheet-actions">
        <button class="sheet-action-btn" id="set-accent-btn">
          <span>預設發音口音</span>
          <strong class="c-blue">${st.accent === 'UK' ? 'UK 英音' : 'US 美音'}</strong>
        </button>
        <div class="sheet-action-btn" style="flex-direction:column;align-items:stretch;gap:8px;cursor:default;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🗣 例句朗誦人聲（推薦 Enhanced）</span>
            <button id="set-preview-voice-btn" class="audio-pill" style="padding:4px 10px;">🔊 試聽</button>
          </div>
          <select id="set-voice-select" class="full-select" style="padding:9px 10px;font-size:13px;">
            ${voiceOptions}
          </select>
        </div>
        <button class="sheet-action-btn" id="set-theme-btn">
          <span>介面外觀</span>
          <strong class="c-blue">${st.theme === 'dark' ? '深色模式' : '淺色儀表板'}</strong>
        </button>
        <button class="sheet-action-btn" id="set-autoplay-btn">
          <span>題目出現時自動播發音</span>
          <strong class="c-blue">${st.autoPlayAudio ? '開啟' : '關閉'}</strong>
        </button>
        <button class="sheet-action-btn" id="set-force-update-btn">
          <span>🔄 檢查並強制更新版本（保留學習紀錄）</span>
          <strong class="c-blue">更新</strong>
        </button>
        <button class="sheet-action-btn" id="set-export-btn">
          <span>📤 匯出學習進度（JSON 備份）</span>
          <span>下載</span>
        </button>
        <button class="sheet-action-btn" id="set-import-btn">
          <span>📥 匯入學習進度（還原備份）</span>
          <span>選擇檔案</span>
        </button>
        <input id="import-file-input" type="file" accept="application/json" class="hidden" />
        <button class="sheet-action-btn danger" id="set-reset-btn">
          <span>🗑 重置全部學習紀錄</span>
          <span>謹慎操作</span>
        </button>
      </div>
    `);
  }

  // ---------- Study Session Launcher ----------
  function startStudySession({ mode, scope, count = 20, quizDir = 'en2zh', customWords = null }) {
    stopAllAudio();
    let pool = customWords ? customWords.slice() : getWordsForScope(scope, mode);
    if (!pool.length) {
      showToast('目前範圍沒有符合條件的單字');
      return;
    }

    // Preserve priority order for smart, category, and playlist scopes
    if (mode !== 'playlist' && scope !== 'smart' && !scope.startsWith('cat:')) {
      pool = shuffle(pool);
    }
    const items = pool.slice(0, Math.min(pool.length, count));

    session = {
      mode,        // 'quiz' | 'listen' | 'playlist' | 'cloze'
      scope,
      quizDir,
      items,
      index: 0,
      right: 0,
      wrong: 0,
      streak: 0,
      bestStreak: 0,
      wrongItems: [],
      answered: false,
      selectedOptIdx: -1,
      currentOptions: [],
      quizShowContext: false,
      // Listen quiz state
      listenRevealWord: false,
      listenRate: 1.0,
      // Playlist state
      playlistPlaying: false,
      playlistPhase: '準備播放',
      playlistMeaningVisible: !state.settings.playlistBlurMeaning,
      // Cloze state
      clozeData: null,
      clozeInput: '',
      clozeHintCount: 0,
      clozeChecked: false,
      clozeCorrect: false
    };

    document.getElementById('study-overlay').classList.remove('hidden');
    renderStudyFrame();
  }

  function exitStudySession() {
    stopAllAudio();
    releaseWakeLock();
    session = null;
    document.getElementById('study-overlay').classList.add('hidden');
    refreshAllTabs();
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {}
  }

  function releaseWakeLock() {
    try {
      if (wakeLock) { wakeLock.release(); wakeLock = null; }
    } catch {}
  }

  // ---------- Render Active Study Frame ----------
  function renderStudyFrame() {
    if (!session) return;
    const isListenGroup = session.mode === 'listen' || session.mode === 'playlist';
    document.getElementById('listen-mode-switch').classList.toggle('hidden', !isListenGroup);
    if (isListenGroup) {
      document.getElementById('btn-switch-listen-quiz').classList.toggle('active', session.mode === 'listen');
      document.getElementById('btn-switch-listen-play').classList.toggle('active', session.mode === 'playlist');
    }

    const titles = {
      quiz: session.quizDir === 'zh2en' ? '閱讀四選一（中選英）' : '閱讀四選一（英選中）',
      listen: '聽力辨字測驗',
      playlist: '磨耳朵自動連播',
      cloze: '例句挖空拼字'
    };
    document.getElementById('study-mode-title').textContent = titles[session.mode] || '練習中';
    document.getElementById('btn-study-accent').textContent = state.settings.accent;

    // Session Complete?
    if (session.mode !== 'playlist' && session.index >= session.items.length) {
      document.getElementById('study-counter').textContent = '已完成';
      document.getElementById('study-progress-fill').style.width = '100%';
      document.getElementById('btn-study-star').classList.add('hidden');
      renderSummaryView();
      return;
    }

    const w = session.items[session.index];
    const p = getProg(w.id);
    const starBtn = document.getElementById('btn-study-star');
    starBtn.classList.remove('hidden');
    const isStarred = Boolean(p && p.starred);
    starBtn.textContent = isStarred ? '★' : '☆';
    starBtn.classList.toggle('starred', isStarred);

    document.getElementById('study-counter').textContent = `${session.index + 1} / ${session.items.length}`;
    const pct = Math.round(((session.index + (session.answered || session.clozeChecked ? 1 : 0)) / session.items.length) * 100);
    document.getElementById('study-progress-fill').style.width = `${pct}%`;

    if (session.mode === 'quiz') renderQuizQuestion(w);
    else if (session.mode === 'listen') renderListenQuizQuestion(w);
    else if (session.mode === 'playlist') renderPlaylistView(w);
    else if (session.mode === 'cloze') renderClozeQuestion(w);
  }

  // ---------- MODE 3: TOEFL Reading 4-Choice Quiz ----------
  function prepareOptions(w) {
    if (!session.currentOptions || session.currentOptions._forIdx !== session.index) {
      const distractors = pickDistractors(w, 3);
      const opts = shuffle([w, ...distractors]);
      opts._forIdx = session.index;
      session.currentOptions = opts;
    }
    return session.currentOptions;
  }

  function renderQuizQuestion(w) {
    const opts = prepareOptions(w);
    const letters = ['A', 'B', 'C', 'D'];
    const isZh2En = session.quizDir === 'zh2en';

    const ex0 = w.examples[0];
    const promptBody = isZh2En
      ? `<div style="font-size:12px;color:var(--text-muted);font-weight:700;margin-bottom:6px;">請選出對應的英文單字</div>
         <div class="quiz-def-prompt">${escapeHtml(w.def)}</div>`
      : `<div style="font-size:12px;color:var(--text-muted);font-weight:700;margin-bottom:6px;">請選出最正確的中文釋義</div>
         <div class="quiz-word">${escapeHtml(w.word)}</div>
         <div class="quiz-ipa">${escapeHtml(w.phonetic)}</div>
         <div class="audio-pill-row">
           <button class="audio-pill" id="btn-q-audio-us">🔊 US 美音</button>
           <button class="audio-pill" id="btn-q-audio-uk">🔊 UK 英音</button>
           ${ex0 && !session.answered ? `<button class="audio-pill" id="btn-q-context-ex" data-idle-label="🔈 例句朗誦">🔈 例句朗誦</button>` : ''}
         </div>
         ${ex0 && !session.answered && session.quizShowContext ? `
           <div class="quiz-context-box">
             <div class="quiz-context-label">
               <span>英文語境例句（作答後顯示中文翻譯）</span>
               <button class="ex-read-btn" data-read-ex-idx="0" data-idle-label="🔊 朗誦">🔊 朗誦</button>
             </div>
             <div class="quiz-context-en">${renderMdBold(ex0.en)}</div>
           </div>` : ''}`;

    const optsHtml = opts.map((opt, idx) => {
      let cls = 'option-btn';
      let badge = letters[idx];
      if (session.answered) {
        if (opt.id === w.id) { cls += ' correct'; badge = '✓'; }
        else if (idx === session.selectedOptIdx) { cls += ' wrong'; badge = '✕'; }
        else cls += ' dimmed';
      }
      const label = isZh2En
        ? `<span><strong>${escapeHtml(opt.word)}</strong> <span style="font-size:12px;opacity:0.75;font-family:ui-monospace,Menlo,monospace;">${escapeHtml(opt.phonetic)}</span></span>`
        : `<span>${escapeHtml(opt.def)}</span>`;
      return `
        <button class="${cls}" data-opt-idx="${idx}" ${session.answered ? 'disabled' : ''}>
          <span class="opt-letter">${badge}</span>
          ${label}
        </button>`;
    }).join('');

    const feedbackHtml = session.answered ? renderPostAnswerFeedback(w) : '';

    const stage = document.getElementById('study-stage');
    stage.innerHTML = `
      <div class="quiz-prompt-card">
        <div class="quiz-meta-row">
          <span>${escapeHtml(w.catName)}</span>
          ${session.streak >= 2 ? `<span class="streak-pill">🔥 連對 ${session.streak}</span>` : `<span>答對 ${session.right} · 錯 ${session.wrong}</span>`}
        </div>
        ${promptBody}
      </div>
      <div class="options-list">${optsHtml}</div>
      ${feedbackHtml}
    `;

    if (session.answered) {
      const fb = stage.querySelector('.feedback-card');
      if (fb) fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (!isZh2En && state.settings.autoPlayAudio && !session.quizShowContext) {
      playWordAudio(w);
    }
  }

  function renderPostAnswerFeedback(w) {
    const rate = (state.settings.exampleRate === 0.95 ? 1.0 : state.settings.exampleRate) || 1.0;
    const rateLabel = rate <= 0.88 ? '語速：慢 0.85x' : '語速：標準 1.0x';
    const exCards = w.examples.map((ex, i) => `
      <div class="example-block">
        <div class="example-block-top">
          <span class="example-index">${w.examples.length > 1 ? `例句 ${i + 1}` : '語境例句'}</span>
          <button class="ex-read-btn" data-read-ex-idx="${i}" data-idle-label="🔊 朗誦">🔊 朗誦</button>
        </div>
        <div class="example-en">${renderMdBold(ex.en)}</div>
        <div class="ex-zh">${escapeHtml(ex.zh)}</div>
      </div>`).join('');

    return `
      <div class="feedback-card">
        <div class="feedback-head">
          <div class="feedback-word-group">
            <div class="feedback-word-line">
              <span class="feedback-word">${escapeHtml(w.word)}</span>
              <span class="feedback-ipa">${escapeHtml(w.phonetic)}</span>
            </div>
          </div>
          <button class="audio-pill" id="btn-fb-audio" style="padding:5px 11px;">🔊 單字</button>
        </div>
        <div class="feedback-def">${escapeHtml(w.def)}</div>
        ${renderEtymologyHtml(w)}
        ${w.examples.length ? `
          <div class="feedback-ex-header">
            <span class="feedback-ex-title">例句朗誦（${w.examples.length} 句）</span>
            <button id="btn-ex-rate" class="rate-chip">${rateLabel}</button>
          </div>
          <div class="examples-stack">${exCards}</div>` : ''}
        <button id="btn-study-next" class="primary-cta" style="padding:13px;">
          ${session.index + 1 >= session.items.length ? '查看本次結算 →' : '下一題 →'}
        </button>
      </div>`;
  }

  function handleOptionSelect(idx) {
    if (!session || session.answered) return;
    const w = session.items[session.index];
    const picked = session.currentOptions[idx];
    const isCorrect = picked.id === w.id;

    session.answered = true;
    session.selectedOptIdx = idx;
    if (isCorrect) {
      session.right += 1;
      session.streak += 1;
      session.bestStreak = Math.max(session.bestStreak, session.streak);
    } else {
      session.wrong += 1;
      session.streak = 0;
      session.wrongItems.push(w);
    }

    const usedHint = session.mode === 'listen' && session.listenRevealWord;
    recordAnswer(w.id, isCorrect, usedHint);
    if (session.mode === 'quiz' && session.quizDir === 'zh2en') {
      playWordAudio(w);
    }
    renderStudyFrame();
  }

  // ---------- MODE 4A: Listening Recognition Quiz ----------
  function renderListenQuizQuestion(w) {
    const opts = prepareOptions(w);
    const letters = ['A', 'B', 'C', 'D'];

    const optsHtml = opts.map((opt, idx) => {
      let cls = 'option-btn';
      let badge = letters[idx];
      if (session.answered) {
        if (opt.id === w.id) { cls += ' correct'; badge = '✓'; }
        else if (idx === session.selectedOptIdx) { cls += ' wrong'; badge = '✕'; }
        else cls += ' dimmed';
      }
      return `
        <button class="${cls}" data-opt-idx="${idx}" ${session.answered ? 'disabled' : ''}>
          <span class="opt-letter">${badge}</span>
          <span>${escapeHtml(opt.def)}</span>
        </button>`;
    }).join('');

    const showWordText = session.answered || session.listenRevealWord;
    const stage = document.getElementById('study-stage');
    stage.innerHTML = `
      <div class="listen-hero">
        <div class="listen-sub">${escapeHtml(w.catName)} · 仔細聽發音並選出對應中文釋義</div>
        <button id="btn-listen-orb" class="wave-play-btn" aria-label="播放發音">🔊</button>
        <div style="margin-bottom:10px;min-height:26px;">
          ${showWordText
            ? `<strong style="font-size:22px;">${escapeHtml(w.word)}</strong> <span style="font-size:12.5px;color:#C7D2FE;font-family:ui-monospace,Menlo,monospace;">${escapeHtml(w.phonetic)}</span>`
            : `<button id="btn-listen-reveal" class="listen-pill">👀 單字已隱藏 · 點此提示拼法</button>`}
        </div>
        <div class="listen-controls-row">
          <button id="btn-listen-rate" class="listen-pill">語速 ${session.listenRate}x</button>
          <button id="btn-listen-uk" class="listen-pill">改聽 ${state.settings.accent === 'US' ? 'UK 英音' : 'US 美音'}</button>
        </div>
      </div>
      <div class="options-list">${optsHtml}</div>
      ${session.answered ? renderPostAnswerFeedback(w) : ''}
    `;

    if (!session.answered) {
      triggerListenOrbPlay(w);
    }
  }

  function triggerListenOrbPlay(w, accOverride = null) {
    const orb = document.getElementById('btn-listen-orb');
    if (orb) orb.classList.add('playing');
    playWordAudio(w, accOverride, session ? session.listenRate : 1.0).then(() => {
      const o2 = document.getElementById('btn-listen-orb');
      if (o2) o2.classList.remove('playing');
    });
  }

  // ---------- MODE 4B: Auto-Play Podcast Playlist ----------
  function renderPlaylistView(w) {
    const st = state.settings;
    const ex0 = w.examples[0];
    const stage = document.getElementById('study-stage');

    // Upcoming queue slice (current + next 6)
    const startIdx = Math.max(0, session.index - 1);
    const endIdx = Math.min(session.items.length, startIdx + 8);
    const queueHtml = session.items.slice(startIdx, endIdx).map((item, offset) => {
      const realIdx = startIdx + offset;
      const isCur = realIdx === session.index;
      return `
        <button class="queue-row ${isCur ? 'current' : ''}" data-queue-idx="${realIdx}">
          <span>${isCur ? '▶ ' : `${realIdx + 1}. `}${escapeHtml(item.word)}</span>
          <span style="font-size:11.5px;color:var(--text-muted);max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.def)}</span>
        </button>`;
    }).join('');

    stage.innerHTML = `
      <div class="playlist-card">
        <div class="playlist-phase">${escapeHtml(session.playlistPhase)}</div>
        <div class="playlist-word">${escapeHtml(w.word)}</div>
        <div class="playlist-ipa">${escapeHtml(w.phonetic)} · ${escapeHtml(w.catName)}</div>
        <div id="btn-pl-reveal" class="playlist-meaning ${session.playlistMeaningVisible ? '' : 'blurred'}">
          ${session.playlistMeaningVisible ? escapeHtml(w.def) : '思考中…（點此立即顯示中文釋義）'}
        </div>
        ${st.playlistShowExample && ex0 ? `
          <div class="playlist-ex">
            <div>${renderMdBold(ex0.en)}</div>
            ${session.playlistMeaningVisible ? `<div class="zh">${escapeHtml(ex0.zh)}</div>` : ''}
          </div>` : ''}
      </div>

      <div class="player-controls">
        <div class="transport-row">
          <button id="btn-pl-prev" class="transport-btn" aria-label="上一個">⏮</button>
          <button id="btn-pl-toggle" class="transport-play" aria-label="播放或暫停">${session.playlistPlaying ? '⏸' : '▶'}</button>
          <button id="btn-pl-next" class="transport-btn" aria-label="下一個">⏭</button>
        </div>

        <div class="player-settings-grid">
          <button id="btn-pl-rate" class="player-toggle">
            <span>語速</span><strong>${st.playlistRate}x</strong>
          </button>
          <button id="btn-pl-repeat" class="player-toggle">
            <span>英文朗讀</span><strong>${st.playlistRepeatEn} 次</strong>
          </button>
          <button id="btn-pl-pause" class="player-toggle">
            <span>思考停頓</span><strong>${st.playlistPauseSec} 秒</strong>
          </button>
          <button id="btn-pl-zh" class="player-toggle ${st.playlistSpeakZh ? 'on' : ''}">
            <span>朗讀中文</span><strong>${st.playlistSpeakZh ? '開' : '關'}</strong>
          </button>
        </div>
      </div>

      <div class="queue-preview">
        <div class="queue-title">播放佇列（點擊任一單字立即跳播）</div>
        ${queueHtml}
      </div>
    `;
  }

  function waitMs(ms, runToken) {
    return new Promise((resolve) => {
      playlistTimer = setTimeout(() => resolve(runToken === audioRunId), ms);
    });
  }

  async function runPlaylistLoop() {
    if (!session || session.mode !== 'playlist' || !session.playlistPlaying) return;
    requestWakeLock();
    const myLoopId = ++audioRunId;

    while (session && session.mode === 'playlist' && session.playlistPlaying && myLoopId === audioRunId) {
      const w = session.items[session.index];
      const st = state.settings;

      // Step 1: Play English 1 or 2 times
      session.playlistMeaningVisible = !st.playlistBlurMeaning;
      for (let r = 1; r <= st.playlistRepeatEn; r++) {
        if (!session || !session.playlistPlaying || myLoopId !== audioRunId) return;
        session.playlistPhase = `🔊 播放英文 (${r}/${st.playlistRepeatEn})`;
        renderStudyFrame();
        await playWordAudioNoCancel(w, st.playlistRate, myLoopId);
        if (r < st.playlistRepeatEn) {
          const ok = await waitMs(650, myLoopId);
          if (!ok) return;
        }
      }

      // Step 2: Thinking pause
      if (!session || !session.playlistPlaying || myLoopId !== audioRunId) return;
      session.playlistPhase = `⏳ 思考釋義（${st.playlistPauseSec} 秒）`;
      renderStudyFrame();
      const okPause = await waitMs(st.playlistPauseSec * 1000, myLoopId);
      if (!okPause || !session || !session.playlistPlaying) return;

      // Step 3: Reveal & optionally speak Traditional Chinese definition
      session.playlistMeaningVisible = true;
      session.playlistPhase = st.playlistSpeakZh ? '🗣 朗讀中文釋義' : '💡 顯示中文釋義';
      renderStudyFrame();

      if (st.playlistSpeakZh) {
        const zhSpoken = w.def.replace(/\b[a-z]+\./gi, '').trim();
        await speakTTS(zhSpoken, 'zh-TW', Math.min(1.25, st.playlistRate * 1.05));
      } else {
        await waitMs(1500, myLoopId);
      }
      if (!session || !session.playlistPlaying || myLoopId !== audioRunId) return;

      // Mark as heard in progress & daily activity
      recordPlaylistHeard(w.id);
      const okNext = await waitMs(900, myLoopId);
      if (!okNext || !session || !session.playlistPlaying) return;

      // Advance (loop back to 0 when finished)
      session.index = (session.index + 1) % session.items.length;
    }
  }

  function playWordAudioNoCancel(wordObj, rate, expectedRunId) {
    const pref = state.settings.accent || 'US';
    const primaryUrl = pref === 'UK' ? (wordObj.uk || wordObj.us) : (wordObj.us || wordObj.uk);
    const fallbackLang = pref === 'UK' ? 'en-GB' : 'en-US';

    return new Promise((resolve) => {
      if (expectedRunId !== audioRunId) { resolve(); return; }
      if (!primaryUrl) {
        speakTTS(wordObj.word, fallbackLang, rate).then(resolve);
        return;
      }
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      audioEl.pause();
      audioEl.src = primaryUrl;
      audioEl.playbackRate = rate;
      audioEl.onended = done;
      audioEl.onerror = () => speakTTS(wordObj.word, fallbackLang, rate).then(done);
      const p = audioEl.play();
      if (p && p.catch) p.catch(() => speakTTS(wordObj.word, fallbackLang, rate).then(done));
    });
  }

  // ---------- MODE 5: Sentence Cloze & Spelling ----------
  function renderClozeQuestion(w) {
    if (!session.clozeData || session.clozeData._forIdx !== session.index) {
      session.clozeData = buildClozeItem(w);
      session.clozeData._forIdx = session.index;
      session.clozeInput = '';
      session.clozeHintCount = 0;
      session.clozeChecked = false;
      session.clozeCorrect = false;
    }
    const cd = session.clozeData;
    const target = cd.target;

    // Build blank display inside sentence
    let blankDisplay = '';
    if (session.clozeChecked) {
      blankDisplay = escapeHtml(target);
    } else {
      const typed = session.clozeInput;
      const chars = [];
      for (let i = 0; i < target.length; i++) {
        if (target[i] === ' ' || target[i] === '-') {
          chars.push(target[i]);
        } else if (i < typed.length) {
          chars.push(escapeHtml(typed[i]));
        } else if (i < session.clozeHintCount) {
          chars.push(escapeHtml(target[i]));
        } else {
          chars.push('_');
        }
      }
      blankDisplay = chars.join(' ');
    }

    const blankCls = session.clozeChecked
      ? (session.clozeCorrect ? 'cloze-blank ok' : 'cloze-blank bad')
      : 'cloze-blank';

    const sentenceHtml = cd.hasSentenceBlank
      ? `${escapeHtml(cd.before)}<span class="${blankCls}">${blankDisplay}</span>${escapeHtml(cd.after)}`
      : `請依釋義拼出英文單字（共 ${target.length} 字母）：<br/><span class="${blankCls}" style="margin-top:8px;">${blankDisplay}</span>`;

    // Visual letter slots (only if <= 18 chars so it fits cleanly on iPhone)
    let slotsHtml = '';
    if (target.length <= 18 && !session.clozeChecked) {
      const typed = session.clozeInput;
      slotsHtml = `<div class="spell-slots">` + target.split('').map((ch, i) => {
        if (ch === ' ' || ch === '-') return `<div class="spell-slot space">${ch}</div>`;
        const val = i < typed.length ? typed[i] : (i < session.clozeHintCount ? ch : '');
        return `<div class="spell-slot ${val ? 'filled' : ''}">${escapeHtml(val)}</div>`;
      }).join('') + `</div>`;
    }

    const stage = document.getElementById('study-stage');
    stage.innerHTML = `
      <div class="cloze-card">
        <div class="cloze-eyebrow">
          <span>✍️ ${escapeHtml(w.catName)} · 語境挖空拼字</span>
          <button id="btn-cloze-audio" class="audio-pill" style="padding:4px 10px;">🔊 聽發音</button>
        </div>
        <div class="cloze-sentence">${sentenceHtml}</div>
        <div class="cloze-clue">
          <div class="clue-def">釋義：${escapeHtml(w.def)}</div>
          ${cd.zh ? `<div>${escapeHtml(cd.zh)}</div>` : ''}
        </div>
      </div>

      ${slotsHtml}

      ${!session.clozeChecked ? `
        <form id="cloze-form" class="spell-input-wrap" autocomplete="off">
          <input
            id="cloze-input"
            class="spell-input"
            type="text"
            inputmode="text"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            placeholder="輸入拼字（共 ${target.length} 字元）"
            value="${escapeHtml(session.clozeInput)}"
          />
          <div class="cloze-actions">
            <button type="button" id="btn-cloze-hint" class="cloze-btn-sub">💡 提示一字</button>
            <button type="button" id="btn-cloze-giveup" class="cloze-btn-sub">👀 看答案</button>
            <button type="submit" class="cloze-btn-go">送出檢查</button>
          </div>
        </form>
      ` : `
        <div class="feedback-card">
          <div class="feedback-head">
            <span style="color:${session.clozeCorrect ? 'var(--green)' : 'var(--red)'};">
              ${session.clozeCorrect ? '✓ 拼寫正確！' : `✕ 正確拼法：${escapeHtml(target)}`}
            </span>
            <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(w.phonetic)}</span>
          </div>
          ${target.toLowerCase() !== w.word.toLowerCase()
            ? `<div style="font-size:12.5px;color:var(--text-muted);">原形單字：<strong>${escapeHtml(w.word)}</strong>（例句詞形：<strong>${escapeHtml(target)}</strong>）</div>`
            : ''}
          ${renderEtymologyHtml(w)}
          ${!cd.hasSentenceBlank && cd.cleanEn
            ? `<div class="example-block"><div>${escapeHtml(cd.cleanEn)}</div><div class="ex-zh">${escapeHtml(cd.zh)}</div></div>`
            : ''}
          <button id="btn-study-next" class="primary-cta" style="padding:12px;">
            ${session.index + 1 >= session.items.length ? '查看本次結算 →' : '下一題 →'}
          </button>
        </div>
      `}
    `;

    if (!session.clozeChecked) {
      const inp = document.getElementById('cloze-input');
      if (inp) {
        inp.addEventListener('input', (e) => {
          session.clozeInput = e.target.value;
          updateClozeLiveVisuals(w);
        });
      }
      document.getElementById('cloze-form').addEventListener('submit', (e) => {
        e.preventDefault();
        checkClozeAnswer(false);
      });
    }
  }

  function updateClozeLiveVisuals(w) {
    const cd = session.clozeData;
    const target = cd.target;
    const typed = session.clozeInput;
    const blankEl = document.querySelector('.cloze-blank');
    if (blankEl) {
      const chars = [];
      for (let i = 0; i < target.length; i++) {
        if (target[i] === ' ' || target[i] === '-') chars.push(target[i]);
        else if (i < typed.length) chars.push(typed[i]);
        else if (i < session.clozeHintCount) chars.push(target[i]);
        else chars.push('_');
      }
      blankEl.textContent = chars.join(' ');
    }
    const slots = document.querySelectorAll('.spell-slot');
    if (slots.length === target.length) {
      target.split('').forEach((ch, i) => {
        if (ch === ' ' || ch === '-') return;
        const val = i < typed.length ? typed[i] : (i < session.clozeHintCount ? ch : '');
        slots[i].textContent = val;
        slots[i].classList.toggle('filled', Boolean(val));
      });
    }
  }

  function checkClozeAnswer(gaveUp = false) {
    if (!session || session.clozeChecked) return;
    const w = session.items[session.index];
    const target = session.clozeData.target;
    const userAns = session.clozeInput.trim().toLowerCase();
    const isCorrect = !gaveUp && (
      userAns === target.toLowerCase() || userAns === w.word.trim().toLowerCase()
    );

    session.clozeChecked = true;
    session.clozeCorrect = isCorrect;
    if (isCorrect) {
      session.right += 1;
      session.streak += 1;
      session.bestStreak = Math.max(session.bestStreak, session.streak);
    } else {
      session.wrong += 1;
      session.streak = 0;
      session.wrongItems.push(w);
    }

    recordAnswer(w.id, isCorrect, session.clozeHintCount > 0);
    playWordAudio(w);
    renderStudyFrame();
  }

  function advanceStudyItem() {
    if (!session) return;
    stopAllAudio();
    session.index += 1;
    session.answered = false;
    session.selectedOptIdx = -1;
    session.currentOptions = [];
    session.quizShowContext = false;
    session.listenRevealWord = false;
    session.clozeData = null;
    session.clozeInput = '';
    session.clozeHintCount = 0;
    session.clozeChecked = false;
    renderStudyFrame();
  }

  // ---------- Session Summary ----------
  function renderSummaryView() {
    const total = session.right + session.wrong;
    const acc = total > 0 ? Math.round((session.right / total) * 100) : 0;
    const stage = document.getElementById('study-stage');

    const wrongHtml = session.wrongItems.length
      ? `<div class="summary-wrong-list">
           <div style="font-size:12.5px;font-weight:800;color:var(--red);margin-bottom:4px;">本次答錯單字（已自動加入錯題本）</div>
           ${session.wrongItems.map((w) => `
             <div class="summary-wrong-row">
               <strong>${escapeHtml(w.word)}</strong>
               <span style="color:var(--text-secondary);text-align:right;">${escapeHtml(w.def)}</span>
             </div>`).join('')}
         </div>`
      : `<div style="background:var(--green-soft);color:var(--green);padding:12px;border-radius:14px;font-weight:800;font-size:14px;">🎉 全數答對！太強了！</div>`;

    stage.innerHTML = `
      <div class="summary-card">
        <div style="font-size:13px;font-weight:800;color:var(--text-muted);">本次練習完成</div>
        <div class="summary-score">${acc}%</div>
        <div class="summary-grid">
          <div class="summary-stat"><strong class="c-green">${session.right}</strong><span>答對</span></div>
          <div class="summary-stat"><strong class="c-red">${session.wrong}</strong><span>答錯</span></div>
          <div class="summary-stat"><strong class="c-blue">${session.bestStreak}</strong><span>最高連對</span></div>
        </div>
        ${wrongHtml}
        ${session.wrongItems.length > 0 ? `
          <button id="btn-retry-wrong" class="primary-cta">立即重練這 ${session.wrongItems.length} 個錯題</button>
          <button id="btn-cloze-wrong" class="secondary-btn">改用「模式 5 例句拼字」強化錯題</button>
        ` : ''}
        <button id="btn-summary-done" class="${session.wrongItems.length ? 'secondary-btn' : 'primary-cta'}">回到儀表板</button>
      </div>
    `;
  }

  // ---------- Tab Navigation & Theme ----------
  function switchTab(tab) {
    currentTab = tab;
    document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
    document.getElementById(`view-${tab}`).classList.add('active');
    document.querySelectorAll('.tab-item').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    if (tab === 'dashboard') renderDashboard();
    else if (tab === 'subjects') renderSubjects();
    else if (tab === 'practice') renderPracticeConfig();
    else if (tab === 'vocab') renderVocabTab();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.settings.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = state.settings.theme === 'dark' ? '#0B1120' : '#0F172A';
  }

  function refreshAllTabs() {
    renderDashboard();
    if (currentTab === 'subjects') renderSubjects();
    if (currentTab === 'practice') renderPracticeConfig();
    if (currentTab === 'vocab') renderVocabTab();
  }

  // ---------- Event Bindings ----------
  function bindEvents() {
    // Bottom tab bar
    document.querySelectorAll('.tab-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Header actions
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyTheme();
      showToast(state.settings.theme === 'dark' ? '已切換深色模式' : '已切換淺色模式');
    });
    document.getElementById('btn-open-settings').addEventListener('click', openSettingsSheet);
    document.getElementById('btn-vocab-settings').addEventListener('click', openSettingsSheet);

    // Dashboard primary CTA
    document.getElementById('btn-quick-review').addEventListener('click', () => {
      const s = computeOverviewStats();
      if (s.dueCount > 0) {
        startStudySession({ mode: 'quiz', scope: 'due', count: Math.min(30, s.dueCount) });
      } else if (s.wrongCount > 0) {
        startStudySession({ mode: 'quiz', scope: 'wrong', count: Math.min(20, s.wrongCount) });
      } else {
        startStudySession({ mode: 'quiz', scope: 'smart', count: 20 });
      }
    });

    // Dashboard mode shortcuts
    document.querySelectorAll('[data-quick-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.quickMode;
        startStudySession({ mode, scope: 'smart', count: 20 });
      });
    });

    document.getElementById('btn-see-all-subjects').addEventListener('click', () => switchTab('subjects'));

    // Deck row click (delegated for Dashboard & Subjects)
    document.addEventListener('click', (e) => {
      const deckBtn = e.target.closest('.deck-row');
      if (deckBtn) {
        openSubjectSheet(Number(deckBtn.dataset.catId));
        return;
      }

      // Vocab list open word or audio
      const openWordBtn = e.target.closest('[data-open-word]');
      if (openWordBtn) {
        openWordDetailSheet(openWordBtn.dataset.openWord);
        return;
      }
      const speakWordBtn = e.target.closest('[data-speak-word]');
      if (speakWordBtn) {
        const w = WORDS_BY_ID.get(speakWordBtn.dataset.speakWord);
        if (w) playWordAudio(w);
        return;
      }

      // Vocab quick launch bar
      const launchBtn = e.target.closest('[data-launch-mode]');
      if (launchBtn) {
        startStudySession({
          mode: launchBtn.dataset.launchMode,
          scope: launchBtn.dataset.launchScope,
          count: 30
        });
        return;
      }
    });

    // Subjects search & sort
    document.getElementById('subject-search').addEventListener('input', (e) => {
      subjectFilterQuery = e.target.value;
      renderSubjects();
    });
    document.getElementById('subject-sort').addEventListener('change', (e) => {
      subjectSortBy = e.target.value;
      renderSubjects();
    });

    // Practice config events
    document.getElementById('practice-mode-picker').addEventListener('click', (e) => {
      const btn = e.target.closest('.mode-pick-btn');
      if (!btn) return;
      practiceConfig.mode = btn.dataset.mode;
      renderPracticeConfig();
    });
    document.getElementById('quiz-direction-seg').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      practiceConfig.quizDir = btn.dataset.dir;
      renderPracticeConfig();
    });
    document.getElementById('practice-scope').addEventListener('change', (e) => {
      practiceConfig.scope = e.target.value;
      renderPracticeConfig();
    });
    document.getElementById('practice-count-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('.pill-choice');
      if (!btn) return;
      practiceConfig.count = Number(btn.dataset.count);
      renderPracticeConfig();
    });
    document.getElementById('btn-start-practice').addEventListener('click', () => {
      startStudySession(practiceConfig);
    });

    // Vocab search & filter
    document.getElementById('vocab-search').addEventListener('input', (e) => {
      vocabQuery = e.target.value;
      vocabPageLimit = 60;
      renderVocabTab();
    });
    document.getElementById('vocab-filter-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('.filter-chip');
      if (!chip) return;
      vocabFilter = chip.dataset.filter;
      vocabPageLimit = 60;
      document.querySelectorAll('#vocab-filter-chips .filter-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      renderVocabTab();
    });
    document.getElementById('btn-load-more-vocab').addEventListener('click', () => {
      vocabPageLimit += 80;
      renderVocabTab();
    });

    // Study overlay top bar
    document.getElementById('btn-exit-study').addEventListener('click', exitStudySession);
    document.getElementById('btn-study-accent').addEventListener('click', () => {
      state.settings.accent = state.settings.accent === 'US' ? 'UK' : 'US';
      saveState();
      document.getElementById('btn-study-accent').textContent = state.settings.accent;
      showToast(`已切換為 ${state.settings.accent === 'US' ? '美式發音' : '英式發音'}`);
      if (session && session.items[session.index]) {
        playWordAudio(session.items[session.index]);
      }
    });
    document.getElementById('btn-study-star').addEventListener('click', () => {
      if (!session || session.index >= session.items.length) return;
      const w = session.items[session.index];
      const p = ensureProg(w.id);
      p.starred = !p.starred;
      saveState();
      renderStudyFrame();
      showToast(p.starred ? '已加入收藏 ★' : '已取消收藏');
    });

    // Mode 4 sub-mode switcher
    document.getElementById('btn-switch-listen-quiz').addEventListener('click', () => {
      if (!session || session.mode === 'listen') return;
      stopAllAudio();
      releaseWakeLock();
      session.mode = 'listen';
      session.playlistPlaying = false;
      session.answered = false;
      session.currentOptions = [];
      session.listenRevealWord = false;
      renderStudyFrame();
    });
    document.getElementById('btn-switch-listen-play').addEventListener('click', () => {
      if (!session || session.mode === 'playlist') return;
      stopAllAudio();
      session.mode = 'playlist';
      session.playlistPlaying = false;
      session.playlistPhase = '點擊 ▶ 開始自動連播';
      session.playlistMeaningVisible = !state.settings.playlistBlurMeaning;
      renderStudyFrame();
    });

    // Delegated clicks inside Study Stage
    document.getElementById('study-stage').addEventListener('click', (e) => {
      if (!session) return;
      const w = session.items[session.index];

      const optBtn = e.target.closest('[data-opt-idx]');
      if (optBtn) {
        handleOptionSelect(Number(optBtn.dataset.optIdx));
        return;
      }
      if (e.target.closest('#btn-q-audio-us')) { playWordAudio(w, 'US'); return; }
      if (e.target.closest('#btn-q-audio-uk')) { playWordAudio(w, 'UK'); return; }
      const ctxExBtn = e.target.closest('#btn-q-context-ex');
      if (ctxExBtn && w.examples[0]) {
        if (!session.quizShowContext) {
          session.quizShowContext = true;
          renderStudyFrame();
          const readBtn = document.querySelector('.quiz-context-box [data-read-ex-idx="0"]');
          toggleExampleSpeech(w.examples[0].en, `ctx_${w.id}_0`, readBtn);
        } else {
          const readBtn = document.querySelector('.quiz-context-box [data-read-ex-idx="0"]');
          toggleExampleSpeech(w.examples[0].en, `ctx_${w.id}_0`, readBtn);
        }
        return;
      }
      const readExBtn = e.target.closest('[data-read-ex-idx]');
      if (readExBtn) {
        const idx = Number(readExBtn.dataset.readExIdx);
        const ex = w.examples[idx];
        if (ex) {
          const key = `${session.answered ? 'fb' : 'ctx'}_${w.id}_${idx}`;
          toggleExampleSpeech(ex.en, key, readExBtn);
        }
        return;
      }
      if (e.target.closest('#btn-ex-rate')) {
        const cur = (state.settings.exampleRate === 0.95 ? 1.0 : state.settings.exampleRate) || 1.0;
        state.settings.exampleRate = cur <= 0.88 ? 1.0 : 0.85;
        saveState();
        const rateBtn = document.getElementById('btn-ex-rate');
        if (rateBtn) rateBtn.textContent = state.settings.exampleRate <= 0.88 ? '語速：慢 0.85x' : '語速：標準 1.0x';
        showToast(state.settings.exampleRate <= 0.88 ? '例句朗誦：慢速 0.85x' : '例句朗誦：標準 1.0x');
        return;
      }
      if (e.target.closest('#btn-fb-audio')) { playWordAudio(w); return; }
      if (e.target.closest('#btn-study-next')) { advanceStudyItem(); return; }

      // Listen Quiz controls
      if (e.target.closest('#btn-listen-orb')) { triggerListenOrbPlay(w); return; }
      if (e.target.closest('#btn-listen-reveal')) {
        session.listenRevealWord = true;
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-listen-rate')) {
        session.listenRate = session.listenRate === 1.0 ? 0.8 : 1.0;
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-listen-uk')) {
        const other = state.settings.accent === 'US' ? 'UK' : 'US';
        triggerListenOrbPlay(w, other);
        return;
      }

      // Playlist controls
      if (e.target.closest('#btn-pl-toggle')) {
        session.playlistPlaying = !session.playlistPlaying;
        if (session.playlistPlaying) {
          runPlaylistLoop();
        } else {
          stopAllAudio();
          releaseWakeLock();
          session.playlistPhase = '已暫停';
          renderStudyFrame();
        }
        return;
      }
      if (e.target.closest('#btn-pl-prev')) {
        const wasPlaying = session.playlistPlaying;
        stopAllAudio();
        session.index = (session.index - 1 + session.items.length) % session.items.length;
        session.playlistMeaningVisible = !state.settings.playlistBlurMeaning;
        session.playlistPhase = wasPlaying ? '切換上一詞...' : '已暫停';
        renderStudyFrame();
        if (wasPlaying) runPlaylistLoop();
        else playWordAudio(session.items[session.index]);
        return;
      }
      if (e.target.closest('#btn-pl-next')) {
        const wasPlaying = session.playlistPlaying;
        stopAllAudio();
        session.index = (session.index + 1) % session.items.length;
        session.playlistMeaningVisible = !state.settings.playlistBlurMeaning;
        session.playlistPhase = wasPlaying ? '切換下一詞...' : '已暫停';
        renderStudyFrame();
        if (wasPlaying) runPlaylistLoop();
        else playWordAudio(session.items[session.index]);
        return;
      }
      if (e.target.closest('#btn-pl-reveal')) {
        session.playlistMeaningVisible = !session.playlistMeaningVisible;
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-pl-rate')) {
        const rates = [0.8, 1.0, 1.2];
        const i = rates.indexOf(state.settings.playlistRate);
        state.settings.playlistRate = rates[(i + 1) % rates.length];
        saveState();
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-pl-repeat')) {
        state.settings.playlistRepeatEn = state.settings.playlistRepeatEn === 2 ? 1 : 2;
        saveState();
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-pl-pause')) {
        const pauses = [1.5, 2.2, 3.5];
        const i = pauses.indexOf(state.settings.playlistPauseSec);
        state.settings.playlistPauseSec = pauses[(i + 1) % pauses.length];
        saveState();
        renderStudyFrame();
        return;
      }
      if (e.target.closest('#btn-pl-zh')) {
        state.settings.playlistSpeakZh = !state.settings.playlistSpeakZh;
        saveState();
        renderStudyFrame();
        return;
      }
      const qRow = e.target.closest('[data-queue-idx]');
      if (qRow) {
        const wasPlaying = session.playlistPlaying;
        stopAllAudio();
        session.index = Number(qRow.dataset.queueIdx);
        session.playlistMeaningVisible = !state.settings.playlistBlurMeaning;
        renderStudyFrame();
        if (wasPlaying) runPlaylistLoop();
        else playWordAudio(session.items[session.index]);
        return;
      }

      // Cloze controls
      if (e.target.closest('#btn-cloze-audio')) { playWordAudio(w); return; }
      if (e.target.closest('#btn-cloze-hint')) {
        const target = session.clozeData.target;
        session.clozeHintCount = Math.min(target.length, Math.max(session.clozeHintCount + 1, session.clozeInput.length + 1));
        session.clozeInput = target.slice(0, session.clozeHintCount);
        renderStudyFrame();
        const inp = document.getElementById('cloze-input');
        if (inp) inp.focus();
        return;
      }
      if (e.target.closest('#btn-cloze-giveup')) {
        checkClozeAnswer(true);
        return;
      }

      // Summary buttons
      if (e.target.closest('#btn-retry-wrong')) {
        startStudySession({ mode: session.mode, scope: 'wrong', customWords: session.wrongItems, quizDir: session.quizDir });
        return;
      }
      if (e.target.closest('#btn-cloze-wrong')) {
        startStudySession({ mode: 'cloze', scope: 'wrong', customWords: session.wrongItems });
        return;
      }
      if (e.target.closest('#btn-summary-done')) {
        exitStudySession();
        return;
      }
    });

    // Bottom sheet backdrop & delegated actions
    document.getElementById('sheet-backdrop').addEventListener('change', (e) => {
      if (e.target && e.target.id === 'set-voice-select') {
        state.settings.enVoiceURI = e.target.value;
        saveState();
        const chosen = pickBestVoice(state.settings.accent === 'UK' ? 'en-GB' : 'en-US');
        showToast(chosen ? `已切換語音：${chosen.name}` : '已切換例句語音');
      }
    });
    document.getElementById('sheet-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'sheet-backdrop') { closeSheet(); return; }

      const startBtn = e.target.closest('[data-sheet-start]');
      if (startBtn) {
        const mode = startBtn.dataset.sheetStart;
        const catId = Number(startBtn.dataset.catId);
        const cat = CATS_BY_ID.get(catId);
        closeSheet();
        startStudySession({
          mode,
          scope: `cat:${catId}`,
          count: mode === 'playlist' ? cat.count : Math.min(20, cat.count)
        });
        return;
      }

      const browseBtn = e.target.closest('[data-sheet-browse-cat]');
      if (browseBtn) {
        const cat = CATS_BY_ID.get(Number(browseBtn.dataset.sheetBrowseCat));
        closeSheet();
        if (cat) {
          vocabFilter = 'all';
          vocabQuery = cat.name;
          document.getElementById('vocab-search').value = cat.name;
          document.querySelectorAll('#vocab-filter-chips .filter-chip').forEach((c) => {
            c.classList.toggle('active', c.dataset.filter === 'all');
          });
          switchTab('vocab');
        }
        return;
      }

      // Word detail sheet actions
      const starBtn = e.target.closest('[data-detail-star]');
      if (starBtn) {
        const wid = starBtn.dataset.detailStar;
        const p = ensureProg(wid);
        p.starred = !p.starred;
        saveState();
        openWordDetailSheet(wid);
        refreshAllTabs();
        return;
      }
      const dAudio = e.target.closest('[data-detail-audio]');
      if (dAudio) {
        const w = WORDS_BY_ID.get(dAudio.dataset.detailAudio);
        if (w) playWordAudio(w, dAudio.dataset.acc);
        return;
      }
      const dExAudio = e.target.closest('[data-detail-ex-audio]');
      if (dExAudio) {
        const w = WORDS_BY_ID.get(dExAudio.dataset.detailExAudio);
        const idx = Number(dExAudio.dataset.exIdx || 0);
        if (w && w.examples[idx]) {
          toggleExampleSpeech(w.examples[idx].en, `detail_${w.id}_${idx}`, dExAudio);
        }
        return;
      }
      const toggleWrong = e.target.closest('[data-detail-toggle-wrong]');
      if (toggleWrong) {
        const wid = toggleWrong.dataset.detailToggleWrong;
        const p = ensureProg(wid);
        p.inWrong = !p.inWrong;
        if (p.inWrong && p.wrong === 0) p.wrong = 1;
        saveState();
        openWordDetailSheet(wid);
        refreshAllTabs();
        return;
      }
      const toggleMaster = e.target.closest('[data-detail-toggle-master]');
      if (toggleMaster) {
        const wid = toggleMaster.dataset.detailToggleMaster;
        const p = ensureProg(wid);
        p.mastered = !p.mastered;
        if (p.mastered) {
          p.reps = Math.max(3, p.reps);
          p.interval = Math.max(7, p.interval);
          p.due = Date.now() + p.interval * DAY_MS;
          p.inWrong = false;
        }
        saveState();
        openWordDetailSheet(wid);
        refreshAllTabs();
        return;
      }

      // Settings sheet actions
      if (e.target.closest('#set-accent-btn')) {
        state.settings.accent = state.settings.accent === 'US' ? 'UK' : 'US';
        saveState();
        openSettingsSheet();
        return;
      }
      if (e.target.closest('#set-preview-voice-btn')) {
        const lang = state.settings.accent === 'UK' ? 'en-GB' : 'en-US';
        const r = (state.settings.exampleRate === 0.95 ? 1.0 : state.settings.exampleRate) || 1.0;
        speakTTS('Migratory seabirds often nest on remote rocky islets to avoid land predators.', lang, r);
        return;
      }
      if (e.target.closest('#set-theme-btn')) {
        state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
        saveState();
        applyTheme();
        openSettingsSheet();
        return;
      }
      if (e.target.closest('#set-autoplay-btn')) {
        state.settings.autoPlayAudio = !state.settings.autoPlayAudio;
        saveState();
        openSettingsSheet();
        return;
      }
      if (e.target.closest('#set-force-update-btn')) {
        showToast('正在清除舊快取並重新載入最新版...');
        Promise.resolve()
          .then(() => ('caches' in window ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))) : null))
          .then(() => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))) : null))
          .finally(() => {
            location.replace(`./index.html?reload=${Date.now()}`);
          });
        return;
      }
      if (e.target.closest('#set-export-btn')) {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `toefl-vocab-backup-${todayKey()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('已匯出 JSON 備份檔');
        return;
      }
      if (e.target.closest('#set-import-btn')) {
        const inp = document.getElementById('import-file-input');
        inp.onchange = (ev) => {
          const file = ev.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            try {
              const imported = JSON.parse(reader.result);
              if (imported && imported.progress) {
                state = {
                  ...defaultState(),
                  ...imported,
                  settings: { ...defaultState().settings, ...(imported.settings || {}) }
                };
                saveState();
                applyTheme();
                closeSheet();
                refreshAllTabs();
                showToast('備份還原成功！');
              } else {
                showToast('備份格式不正確');
              }
            } catch {
              showToast('檔案解析失敗');
            }
          };
          reader.readAsText(file);
        };
        inp.click();
        return;
      }
      if (e.target.closest('#set-reset-btn')) {
        if (confirm('確定要清除全部學習進度與錯題本嗎？建議先匯出 JSON 備份。')) {
          state = defaultState();
          saveState();
          applyTheme();
          closeSheet();
          refreshAllTabs();
          showToast('已重置學習進度');
        }
        return;
      }
    });
  }

  // ---------- Bootstrap ----------
  async function init() {
    applyTheme();
    try {
      const resp = await fetch(`./data/vocab.json?v=${APP_VERSION}`, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      DATA = await resp.json();
      for (const w of DATA.words) WORDS_BY_ID.set(w.id, w);
      for (const c of DATA.categories) CATS_BY_ID.set(c.id, c);

      populatePracticeScopeOptions();
      bindEvents();
      renderDashboard();

      document.getElementById('loading-screen').classList.add('hidden');
      document.getElementById('main-views').classList.remove('hidden');
      document.getElementById('tab-bar').classList.remove('hidden');

      // Register Service Worker for offline PWA + auto-reload on new version
      if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!reloaded) {
            reloaded = true;
            location.reload();
          }
        });
        navigator.serviceWorker.register(`./sw.js?v=${APP_VERSION}`).then((reg) => {
          reg.update().catch(() => {});
        }).catch(() => {});
      }
    } catch (err) {
      document.querySelector('.loading-sub').textContent = `載入失敗：${err.message}`;
    }
  }

  init();
})();
