'use strict';
/* NASM CPT Quiz - personal study tool, plain JavaScript, no dependencies.

   Part 1 is pure logic (data normalising, save shape, XP and levels,
   streaks, backup codes, terminology highlighting) so it can be tested
   in Node with stub data. Part 2 is the browser UI.

   The UI is fully data-driven from window.QUIZ_DATA in data.js:
     { version, chapters: [{id, number, title}],
       questions: [{id, chapter, set, q, choices, answer, why}],
       glossary: [{id, term, aliases, full, def, example}] }
   A question's set is "original" or "expanded-addition". The Original
   set a learner can pick holds only the original questions, and the
   Expanded set holds those plus every expanded addition. A question
   with no set field, or an unrecognised one, counts as original, so
   older data keeps working unchanged. Adding a chapter means appending
   to those arrays only. See ADDING-CHAPTERS.md. Nothing here hard-codes
   a chapter count or a question count, and saved progress is keyed by
   stable question IDs, so growing the data never wipes a save. */
(function (root) {

  var SAVE_KEY = 'nasm-quiz-save-v1';
  var BACKUP_MARKER = 'nasm-quiz-backup-v1';
  var XP_CORRECT = 10;
  var XP_WRONG = 2;
  var HISTORY_LIMIT = 60;

  /* ================= XP, streaks, levels =================
     Correct +10 XP, wrong +2 XP (showing up still counts). A correct
     answer also earns a streak bonus: +3 at a streak of 3 or more,
     +5 at 5 or more, +10 at 10 or more. */
  function streakBonus(streak) {
    if (streak >= 10) return 10;
    if (streak >= 5) return 5;
    if (streak >= 3) return 3;
    return 0;
  }

  /* Level curve: going from level n to n+1 takes 100 + (n-1)*50 lifetime
     XP, so 100, then 150, then 200, and so on. Lifetime XP never
     decreases, so a level is never lost. */
  function xpForNextLevel(level) { return 100 + (level - 1) * 50; }
  function levelInfo(lifetimeXP) {
    var xp = Math.max(0, Math.floor(Number(lifetimeXP)) || 0);
    var level = 1, floor = 0;
    while (xp >= floor + xpForNextLevel(level)) { floor += xpForNextLevel(level); level++; }
    var need = xpForNextLevel(level);
    return {
      level: level, intoLevel: xp - floor, needForNext: need,
      remaining: floor + need - xp, fraction: need ? (xp - floor) / need : 0
    };
  }

  /* ================= dates (always the device's local date) ================= */
  function localDateStr(d) {
    d = d || new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  function previousDateStr(dateStr) {
    var p = String(dateStr).split('-').map(Number);
    return localDateStr(new Date(p[0], p[1] - 1, p[2] - 1));
  }
  function updateDailyStreak(save, today) {
    today = today || localDateStr();
    if (save.lastPlayDate === today) return save;
    save.dailyStreak = save.lastPlayDate === previousDateStr(today) ? save.dailyStreak + 1 : 1;
    save.lastPlayDate = today;
    return save;
  }
  /* A daily streak only counts as alive if the last play was today or
     yesterday. This is display only; the stored value is left alone
     until the next answer settles it. */
  function effectiveDailyStreak(save, today) {
    today = today || localDateStr();
    return (save.lastPlayDate === today || save.lastPlayDate === previousDateStr(today))
      ? save.dailyStreak : 0;
  }

  /* ================= question sets =================
     Two sets a learner can pick between, stored in the save as
     questionSet:
       "original"  only questions tagged set "original"
       "expanded"  the original questions plus every question tagged
                   set "expanded-addition"
     The tag on a question and the picked set are different words on
     purpose: "expanded" is never a question tag, and
     "expanded-addition" is never a picked set. A question with no set
     field, or an unrecognised one, is treated as original, so data
     written before the sets existed plays exactly as it did. Counts
     are always worked out from the data in hand, never hard-coded, so
     a future chapter grows every label on its own. */
  function normalizeQuestionSet(value) {
    return value === 'expanded' ? 'expanded' : 'original';
  }
  function questionSetLabel(value) {
    return normalizeQuestionSet(value) === 'expanded' ? 'Expanded' : 'Original';
  }
  function questionSetTag(question) {
    return question && question.set === 'expanded-addition' ? 'expanded-addition' : 'original';
  }
  function questionsForSet(questions, setName) {
    var list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    if (normalizeQuestionSet(setName) === 'expanded') return list.slice();
    return list.filter(function (q) { return questionSetTag(q) === 'original'; });
  }
  /* Total and per-chapter counts for one picked set, from the data.
     Chapters are the listed ones, in data order. A question whose
     chapter is not listed still counts toward the total, the same way
     it still plays in All chapters and Quick 10. When chapters do not
     all hold the same number, the text gives the honest range instead
     of pretending they match. */
  function questionSetSummary(data, setName) {
    var set = normalizeQuestionSet(setName);
    var source = data && typeof data === 'object' ? data : {};
    var pool = questionsForSet(source.questions, set);
    var chapters = Array.isArray(source.chapters) ? source.chapters.filter(Boolean) : [];
    var chapterCounts = chapters.map(function (c) {
      return {
        id: String(c.id),
        count: pool.filter(function (q) { return String(q.chapter) === String(c.id); }).length
      };
    });
    var perChapterText = '';
    if (chapterCounts.length) {
      var counts = chapterCounts.map(function (c) { return c.count; });
      var low = Math.min.apply(null, counts), high = Math.max.apply(null, counts);
      perChapterText = (low === high ? String(low) : low + ' to ' + high) + ' per chapter';
    }
    return {
      set: set, label: questionSetLabel(set), total: pool.length,
      chapterCounts: chapterCounts, perChapterText: perChapterText,
      countsText: (perChapterText ? perChapterText + ', ' : '') + pool.length + ' total'
    };
  }
  /* Missed questions that exist in the data and belong to one picked
     set, in missed-list order. This only reads the save: missed IDs
     outside the picked set, and IDs the data does not contain at all,
     stay in the save untouched and come back when their set is picked
     or their question returns. */
  function missedQuestionsForSet(questions, missedIds, setName) {
    var byId = {};
    questionsForSet(questions, setName).forEach(function (q) { byId[q.id] = q; });
    return (Array.isArray(missedIds) ? missedIds : [])
      .map(function (id) { return byId[id]; }).filter(Boolean);
  }

  /* ================= save shape ================= */
  function defaultSave() {
    return {
      version: 1,
      lifetimeXP: 0,
      currentStreak: 0, bestStreak: 0,
      dailyStreak: 0, lastPlayDate: null,   // local YYYY-MM-DD
      totalAnswered: 0, totalCorrect: 0,
      questionSet: 'original',              // "original" or "expanded", the picked set
      missedIds: [],                        // question IDs, e.g. "ch1-q01"
      history: []                           // {date, mode, set, score, total, xp}, newest first
    };
  }

  function int(v, fallback) {
    var n = Math.floor(Number(v));
    return isFinite(n) && n >= 0 ? n : (fallback || 0);
  }

  /* Coerce anything (an old save, an imported backup, hand-edited JSON)
     into a valid save, defensively and forward-compatibly:
     - missing or damaged fields fall back to defaults;
     - missed question IDs are kept exactly as stored, even when the
       current data.js does not contain them (the UI simply ignores IDs
       it cannot find, so a save from a bigger data set still works, and
       a question that comes back is still on the missed list);
     - unknown top-level fields from a future version are carried
       through untouched instead of being thrown away;
     - a save or backup from before the question sets existed has no
       questionSet, so it lands on "original" with every number intact,
       and an unrecognised value does the same instead of failing;
     - nothing here looks at chapters at all, so adding chapters can
       never invalidate or wipe progress. */
  function sanitizeSave(raw) {
    var s = defaultSave();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
    s.version = int(raw.version) || 1;
    ['lifetimeXP', 'currentStreak', 'bestStreak', 'dailyStreak',
     'totalAnswered', 'totalCorrect'].forEach(function (k) { s[k] = int(raw[k]); });
    if (s.totalCorrect > s.totalAnswered) s.totalCorrect = s.totalAnswered;
    if (s.bestStreak < s.currentStreak) s.bestStreak = s.currentStreak;
    s.lastPlayDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.lastPlayDate || '') ? raw.lastPlayDate : null;
    if (!s.lastPlayDate) s.dailyStreak = 0;
    s.questionSet = normalizeQuestionSet(raw.questionSet);
    if (Array.isArray(raw.missedIds)) {
      var seen = {};
      s.missedIds = raw.missedIds.map(function (x) {
        return (typeof x === 'string' || typeof x === 'number') ? String(x) : '';
      }).filter(function (id) {
        if (!id || seen[id]) return false;
        seen[id] = true;
        return true;
      });
    }
    if (Array.isArray(raw.history)) {
      s.history = raw.history.filter(function (h) { return h && typeof h === 'object'; })
        .slice(0, HISTORY_LIMIT).map(function (h) {
          var row = {
            date: /^\d{4}-\d{2}-\d{2}$/.test(h.date || '') ? h.date : '',
            mode: String(h.mode || 'Quiz').slice(0, 80),
            score: int(h.score), total: int(h.total), xp: int(h.xp)
          };
          /* Runs finished before the sets existed have no set, and the
             history shows them without one instead of guessing. Only a
             real picked set is kept. */
          if (h.set === 'original' || h.set === 'expanded') row.set = h.set;
          return row;
        }).filter(function (h) { return h.total > 0; });
    }
    Object.keys(raw).forEach(function (k) {
      if (!(k in s) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype' &&
          typeof raw[k] !== 'function' && raw[k] !== undefined) {
        s[k] = raw[k];   // a field this version does not know yet: keep it
      }
    });
    return s;
  }

  function applyAnswer(save, correct, questionId, today) {
    updateDailyStreak(save, today);
    var bonus = 0, xp;
    if (correct) {
      save.currentStreak += 1;
      save.bestStreak = Math.max(save.bestStreak, save.currentStreak);
      bonus = streakBonus(save.currentStreak);
      xp = XP_CORRECT + bonus;
      save.totalCorrect += 1;
      save.missedIds = save.missedIds.filter(function (id) { return id !== questionId; });
    } else {
      save.currentStreak = 0;
      xp = XP_WRONG;
      if (questionId && save.missedIds.indexOf(questionId) < 0) save.missedIds.push(questionId);
    }
    save.totalAnswered += 1;
    save.lifetimeXP += xp;
    return { xp: xp, bonus: bonus, streak: save.currentStreak };
  }

  /* questionSet is optional and last, so older calls still work. A run
     only records a set when the caller names a real one. */
  function recordHistory(save, mode, score, total, xp, today, questionSet) {
    var row = {
      date: today || localDateStr(), mode: String(mode || 'Quiz'),
      score: int(score), total: int(total), xp: int(xp)
    };
    if (questionSet === 'original' || questionSet === 'expanded') row.set = questionSet;
    save.history.unshift(row);
    save.history = save.history.slice(0, HISTORY_LIMIT);
    return save;
  }

  /* ================= backup codes =================
     Base64 of UTF-8 JSON: { marker, save }. The marker stops a code from
     some other quiz (or random text) being imported by mistake. The
     whole save rides along, question set included, and both directions
     pass through sanitizeSave: a code written before the sets existed
     restores onto the Original set, and a damaged questionSet value
     falls back the same way instead of rejecting the code. */
  function encodeBackup(save) {
    var payload = { marker: BACKUP_MARKER, save: sanitizeSave(save) };
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    var bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin);
  }
  function decodeBackup(code) {
    if (typeof code !== 'string' || !code.trim()) throw new Error('Paste a backup code first.');
    var clean = code.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      throw new Error('That does not look like a backup code. Check for extra text around it.');
    }
    while (clean.length % 4) clean += '=';
    var bin;
    try { bin = atob(clean); }
    catch (e) { throw new Error('That backup code could not be read. Check you copied all of it.'); }
    var bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
    var raw;
    try { raw = JSON.parse(new TextDecoder().decode(bytes)); }
    catch (e) { throw new Error('That backup code is damaged. Check you copied all of it, with nothing cut off.'); }
    if (!raw || typeof raw !== 'object' || raw.marker !== BACKUP_MARKER ||
        !raw.save || typeof raw.save !== 'object' || Array.isArray(raw.save)) {
      throw new Error('That code is not a NASM CPT Quiz backup, so nothing was changed.');
    }
    return sanitizeSave(raw.save);
  }

  /* ================= data =================
     Normalise window.QUIZ_DATA without assuming it is perfect. Bad rows
     are dropped rather than crashing the page; duplicate IDs keep the
     first row, because saved progress points at IDs. A question whose
     chapter is not listed still appears in All chapters and Quick 10. */
  function normalizeData(raw) {
    var data = { version: 1, chapters: [], questions: [], glossary: [] };
    if (!raw || typeof raw !== 'object') return data;
    data.version = int(raw.version) || 1;

    var chapterIds = {};
    (Array.isArray(raw.chapters) ? raw.chapters : []).forEach(function (c, i) {
      if (!c || typeof c !== 'object' || !c.id) return;
      var id = String(c.id);
      if (chapterIds[id]) return;
      chapterIds[id] = true;
      data.chapters.push({
        id: id,
        number: isFinite(Number(c.number)) && Number(c.number) > 0 ? Math.floor(Number(c.number)) : null,
        title: String(c.title || id),
        order: i
      });
    });
    data.chapters.sort(function (a, b) {
      if (a.number != null && b.number != null && a.number !== b.number) return a.number - b.number;
      if (a.number != null && b.number == null) return -1;
      if (a.number == null && b.number != null) return 1;
      return a.order - b.order;
    });

    var questionIds = {};
    (Array.isArray(raw.questions) ? raw.questions : []).forEach(function (q) {
      if (!q || typeof q !== 'object' || !q.id || !q.q) return;
      var id = String(q.id);
      var choices = (Array.isArray(q.choices) ? q.choices : []).map(function (c) { return String(c); });
      var answer = Math.floor(Number(q.answer));
      if (questionIds[id] || choices.length < 2 || !(answer >= 0 && answer < choices.length)) return;
      questionIds[id] = true;
      data.questions.push({
        id: id, chapter: q.chapter == null ? '' : String(q.chapter),
        set: questionSetTag(q),   // missing or unrecognised means original
        q: String(q.q), choices: choices, answer: answer,
        why: String(q.why || '')
      });
    });

    var termIds = {};
    (Array.isArray(raw.glossary) ? raw.glossary : []).forEach(function (g) {
      if (!g || typeof g !== 'object' || !g.term) return;
      var id = String(g.id || g.term);
      if (termIds[id]) return;
      termIds[id] = true;
      data.glossary.push({
        id: id, term: String(g.term),
        aliases: (Array.isArray(g.aliases) ? g.aliases : []).map(String).filter(Boolean),
        full: String(g.full || ''), def: String(g.def || ''), example: String(g.example || '')
      });
    });
    return data;
  }

  /* "Chapters 1-3 included now", computed from whatever chapters the
     data actually has. Gaps are listed honestly instead of implied. */
  function chapterSummary(chapters) {
    var list = Array.isArray(chapters) ? chapters : [];
    var numbers = [];
    list.forEach(function (c) {
      if (c && c.number != null && numbers.indexOf(c.number) < 0) numbers.push(c.number);
    });
    numbers.sort(function (a, b) { return a - b; });
    if (!numbers.length) {
      return list.length === 1 ? '1 chapter included now'
        : list.length + ' chapters included now';
    }
    if (numbers.length === 1) return 'Chapter ' + numbers[0] + ' included now';
    var contiguous = numbers.every(function (n, i) { return i === 0 || n === numbers[i - 1] + 1; });
    if (contiguous) return 'Chapters ' + numbers[0] + '-' + numbers[numbers.length - 1] + ' included now';
    var parts = numbers.map(String);
    return 'Chapters ' + parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] + ' included now';
  }

  function chapterLabel(chapter) {
    if (!chapter) return 'Course';
    return chapter.number != null
      ? 'Chapter ' + chapter.number + ': ' + chapter.title
      : chapter.title;
  }

  /* ================= text and terminology ================= */
  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function termKey(text) { return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

  /* Lookup from every term and alias (lower-cased, spaces collapsed) to
     its glossary entry. On a collision the first entry wins, so data
     order decides and nothing is silently overwritten later. */
  function buildTermIndex(glossary) {
    var index = Object.create(null);
    (glossary || []).forEach(function (entry) {
      [entry.term].concat(entry.aliases || []).forEach(function (name) {
        var key = termKey(name);
        if (key && !index[key]) index[key] = entry;
      });
    });
    return index;
  }

  /* One regex for every term, longest first so a long phrase wins over a
     shorter term inside it. Boundaries are "not a letter, digit, or
     underscore" on both sides, checked with a captured prefix instead
     of lookbehind for older Safari. A single left-to-right pass means
     highlights can never nest or overlap. */
  function termMatcher(index) {
    var keys = Object.keys(index || {}).filter(Boolean)
      .sort(function (a, b) { return b.length - a.length; });
    if (!keys.length) return null;
    var pattern = keys.map(function (k) {
      return escapeRegExp(k).replace(/\s+/g, '\\s+');
    }).join('|');
    return new RegExp('(^|[^A-Za-z0-9_])(' + pattern + ')(?![A-Za-z0-9_])', 'gi');
  }

  /* Escape the text, then wrap known terms in real buttons. Matching runs
     on the plain text and every piece is escaped on the way out, so
     question text can never inject markup and terms containing & or
     parentheses still match. */
  function linkTerms(text, index, matcher) {
    var plain = String(text == null ? '' : text);
    var re = matcher === undefined ? termMatcher(index) : matcher;
    if (!re) return escapeHtml(plain);
    re.lastIndex = 0;
    var out = '', last = 0, m;
    while ((m = re.exec(plain)) !== null) {
      var prefix = m[1] || '', hit = m[2];
      var start = m.index + prefix.length;
      var key = termKey(hit);
      out += escapeHtml(plain.slice(last, start));
      if (index[key]) {
        out += '<button type="button" class="term" data-action="term" data-term="' +
          escapeHtml(key) + '" aria-label="What does ' + escapeHtml(index[key].term) +
          ' mean?">' + escapeHtml(hit) + '</button>';
      } else {
        out += escapeHtml(hit);
      }
      last = start + hit.length;
      re.lastIndex = last;   // the boundary character after a hit can start the next one
      if (!hit.length) re.lastIndex++;
    }
    return out + escapeHtml(plain.slice(last));
  }

  function shuffle(list, rng) {
    var a = list.slice(), r = rng || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  var NASMQuiz = {
    SAVE_KEY: SAVE_KEY, BACKUP_MARKER: BACKUP_MARKER,
    XP_CORRECT: XP_CORRECT, XP_WRONG: XP_WRONG,
    streakBonus: streakBonus, levelInfo: levelInfo, xpForNextLevel: xpForNextLevel,
    defaultSave: defaultSave, sanitizeSave: sanitizeSave,
    localDateStr: localDateStr, previousDateStr: previousDateStr,
    updateDailyStreak: updateDailyStreak, effectiveDailyStreak: effectiveDailyStreak,
    applyAnswer: applyAnswer, recordHistory: recordHistory,
    encodeBackup: encodeBackup, decodeBackup: decodeBackup,
    normalizeData: normalizeData, chapterSummary: chapterSummary, chapterLabel: chapterLabel,
    normalizeQuestionSet: normalizeQuestionSet, questionSetLabel: questionSetLabel,
    questionSetTag: questionSetTag, questionsForSet: questionsForSet,
    questionSetSummary: questionSetSummary, missedQuestionsForSet: missedQuestionsForSet,
    escapeHtml: escapeHtml, buildTermIndex: buildTermIndex,
    termMatcher: termMatcher, linkTerms: linkTerms, shuffle: shuffle
  };
  root.NASMQuiz = NASMQuiz;
  if (typeof module !== 'undefined' && module.exports) module.exports = NASMQuiz;
  if (typeof document === 'undefined') return;   // Node tests stop here

  /* ================= browser UI ================= */
  var DATA = normalizeData(root.QUIZ_DATA);
  var CHAPTERS = {};
  DATA.chapters.forEach(function (c) { CHAPTERS[c.id] = c; });
  var TERM_INDEX = buildTermIndex(DATA.glossary);
  var MATCHER = termMatcher(TERM_INDEX);

  var app = document.getElementById('app');
  var screen = 'home';
  var quiz = null;          // the run in progress
  var lastResult = null;    // the finished run shown on the results screen
  var confirmingReset = false;
  var profileMsg = null;
  var backupInValue = '';
  var termOpener = null;
  var toastTimer = null;

  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      return sanitizeSave(raw ? JSON.parse(raw) : null);
    } catch (e) { return defaultSave(); }
  }
  var save = loadSave();
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode */ }
  }
  function terms(text) { return linkTerms(text, TERM_INDEX, MATCHER); }
  function labelFor(question) {
    return CHAPTERS[question.chapter] ? chapterLabel(CHAPTERS[question.chapter])
      : (question.chapter || 'Course');
  }
  /* The pool every mode draws from: the picked set, or a named one for
     a run that must stay in the set it started in. */
  function poolFor(setName) {
    return questionsForSet(DATA.questions,
      setName == null ? save.questionSet : normalizeQuestionSet(setName));
  }
  /* Missed IDs that exist in the current data and belong to the picked
     set. Missed IDs from the other set, and unknown IDs, stay in the
     save and are simply not offered here. */
  function missedQuestions(setName) {
    return missedQuestionsForSet(DATA.questions, save.missedIds,
      setName == null ? save.questionSet : normalizeQuestionSet(setName));
  }
  /* Missed questions in the data that the picked set leaves out. That is
     only ever the expanded additions while Original is picked, because
     Expanded holds everything. The home screen names them so a smaller
     retry count never looks like lost progress. */
  function missedOutsideSet() {
    var inside = {};
    missedQuestions().forEach(function (q) { inside[q.id] = true; });
    return missedQuestions('expanded').filter(function (q) { return !inside[q.id]; });
  }
  function questionWord(n) { return n + (n === 1 ? ' question' : ' questions'); }
  function toast(text) {
    var el = document.getElementById('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }

  function renderHeader() {
    var li = levelInfo(save.lifetimeXP);
    document.getElementById('stats').innerHTML =
      '<span class="stat stat-level" title="Level ' + li.level + ', ' + li.remaining + ' XP to the next level">' +
        '<span class="stat-label">Level</span>' + li.level + '</span>' +
      '<span class="stat stat-xp" title="Lifetime XP">' + save.lifetimeXP + '<span class="stat-label">XP</span></span>' +
      '<span class="stat stat-streak" title="Correct answers in a row"><span class="stat-label">Streak</span>' +
        save.currentStreak + '</span>' +
      '<span class="stat stat-days" title="Days studied in a row"><span class="stat-label">Days</span>' +
        effectiveDailyStreak(save) + '</span>';
    document.getElementById('level-fill').style.width = Math.round(li.fraction * 100) + '%';
    ['home', 'profile'].forEach(function (s) {
      var tab = document.getElementById('tab-' + s);
      var current = s === 'profile' ? screen === 'profile' : screen !== 'profile';
      if (current) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    });
  }

  function levelBar() {
    var li = levelInfo(save.lifetimeXP);
    return '<div class="level-line"><strong>Level ' + li.level + '</strong>' +
      '<span class="muted">' + li.intoLevel + ' / ' + li.needForNext + ' XP &middot; ' +
      li.remaining + ' XP to level ' + (li.level + 1) + '</span></div>' +
      '<div class="progress" role="progressbar" aria-label="Progress to level ' + (li.level + 1) +
      '" aria-valuemin="0" aria-valuemax="' + li.needForNext + '" aria-valuenow="' + li.intoLevel +
      '"><div style="width:' + Math.round(li.fraction * 100) + '%"></div></div>' +
      '<p class="small muted" style="margin:8px 0 0">Correct answers earn 10 XP, wrong ones still earn 2, ' +
      'and streaks add a bonus. Lifetime XP (' + save.lifetimeXP + ' so far) never goes down.</p>';
  }

  /* ---------- question set selector ---------- */
  /* Real buttons with aria-pressed, a check mark, and the word Selected,
     so the picked set is never carried by colour alone. Every count is
     computed from the data, so a new chapter updates both cards. */
  function questionSetSelector() {
    var summaries = [questionSetSummary(DATA, 'original'), questionSetSummary(DATA, 'expanded')];
    var descriptions = {
      original: 'The original questions only. A shorter, focused run.',
      expanded: 'The original questions plus every expanded addition. More coverage per chapter.'
    };
    return '<section class="section"><h2 id="question-set-heading">Question set</h2>' +
      '<p class="muted">Pick a set before you start. Every mode below uses it, and your XP, ' +
      'level, streaks, history, and missed list stay exactly as they are whichever you pick.</p>' +
      '<div class="set-grid" role="group" aria-labelledby="question-set-heading">' +
      summaries.map(function (s) {
        var selected = save.questionSet === s.set;
        return '<button type="button" class="set-card' + (selected ? ' selected' : '') +
          '" data-action="question-set" data-question-set="' + s.set +
          '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="set-head"><span class="set-name">' + s.label + '</span>' +
          (selected ? '<span class="set-state">&#10003; Selected</span>' : '') + '</span>' +
          '<span class="set-counts">' + escapeHtml(s.countsText) + ' now</span>' +
          '<span class="set-desc">' + descriptions[s.set] + '</span></button>';
      }).join('') + '</div>' +
      (summaries[1].total === summaries[0].total
        ? '<p class="small muted set-note">No expanded additions are in the question data yet, ' +
          'so both sets hold the same questions for now.</p>'
        : '') +
      '</section>';
  }

  /* ---------- home ---------- */
  function renderHome() {
    if (!DATA.questions.length) {
      app.innerHTML = '<h1 tabindex="-1">NASM CPT Quiz</h1>' +
        '<section class="card section"><h2>No questions loaded yet</h2>' +
        '<p style="margin:0">The question data did not load, so there is nothing to quiz on right now. ' +
        'Your saved progress on this device is untouched. Check that data.js sits next to this page, then reload.</p></section>';
      return;
    }
    var pool = poolFor();
    var summary = questionSetSummary(DATA, save.questionSet);
    var missed = missedQuestions();
    var outside = missedOutsideSet();
    var quick = Math.min(10, pool.length);
    /* Named out loud so a smaller retry count in the Original set never
       looks like the expanded misses were deleted. They are not. */
    var outsideText = outside.length
      ? questionWord(outside.length) + ' you missed ' +
        (outside.length === 1 ? 'sits' : 'sit') +
        ' only in the Expanded set, kept on your missed list but not in this set.'
      : '';
    app.innerHTML =
      '<section class="hero"><p class="eyebrow">Train the brain</p>' +
      '<h1 tabindex="-1">NASM CPT Quiz</h1>' +
      '<p class="subtitle">' + escapeHtml(chapterSummary(DATA.chapters)) + '</p>' +
      '<p class="hero-copy">Practice questions written for this quiz, in two sets. You are using the ' +
      '<strong>' + summary.label + ' set</strong> right now: ' + escapeHtml(summary.countsText) + '. ' +
      'Tap any highlighted term for a plain English definition, earn XP, and keep the streak alive. ' +
      'New chapters get added here as you finish them, and your progress carries over.</p></section>' +

      '<div class="card level-card">' + levelBar() + '</div>' +

      questionSetSelector() +

      '<section class="section"><h2>Start a run</h2><div class="mode-grid">' +
        '<button type="button" class="mode-card" data-action="start" data-mode="all"' +
          (pool.length ? '' : ' disabled') + '>' +
          '<span class="mode-name">All chapters <span class="mode-count">' + questionWord(pool.length) + '</span></span>' +
          '<p>Every question in the ' + summary.label + ' set, shuffled. The full check.</p></button>' +
        '<button type="button" class="mode-card" data-action="start" data-mode="quick"' +
          (pool.length ? '' : ' disabled') + '>' +
          '<span class="mode-name">Quick 10 <span class="mode-count">' + questionWord(quick) + '</span></span>' +
          '<p>' + (quick === 10 ? 'Ten questions' : questionWord(quick)) +
          ' picked at random from the ' + summary.label + ' set. A good daily run.</p></button>' +
        (missed.length
          ? '<button type="button" class="mode-card retry" data-action="start" data-mode="retry">' +
            '<span class="mode-name">Retry missed <span class="mode-count">' +
            questionWord(missed.length) + ' in this set</span></span>' +
            '<p>Only the missed questions in the ' + summary.label +
            ' set. Get one right and it leaves the list.' +
            (outsideText ? ' ' + outsideText : '') + '</p></button>'
          : '') +
      '</div>' +
      (!missed.length && outsideText
        ? '<p class="small muted set-note">No missed questions in the ' + summary.label +
          ' set. ' + outsideText + ' Pick Expanded above to retry them.</p>'
        : '') +
      '</section>' +

      (DATA.chapters.length
        ? '<section class="section"><h2>By chapter</h2><div class="mode-grid chapter-grid">' +
          DATA.chapters.map(function (c) {
            var count = pool.filter(function (q) { return q.chapter === c.id; }).length;
            return '<button type="button" class="mode-card" data-action="start" data-mode="chapter" data-chapter="' +
              escapeHtml(c.id) + '"' + (count ? '' : ' disabled') + '>' +
              '<span class="mode-name"><span>' + (c.number != null
                ? '<span class="chapter-num">Chapter ' + c.number + '</span>' : escapeHtml(c.title)) +
              '</span><span class="mode-count">' + questionWord(count) + '</span></span>' +
              (c.number != null ? '<p>' + escapeHtml(c.title) + '</p>' : '') +
              (count ? '' : '<p>No questions in this set yet.</p>') + '</button>';
          }).join('') + '</div></section>'
        : '') +

      '<section class="section"><h2>Your numbers</h2>' + statsGrid() + '</section>';
  }

  function statsGrid() {
    var accuracy = save.totalAnswered ? Math.round(save.totalCorrect / save.totalAnswered * 100) + '%' : '-';
    var cells = [
      [save.lifetimeXP, 'Lifetime XP'],
      [save.currentStreak, 'Current streak'],
      [save.bestStreak, 'Best streak'],
      [effectiveDailyStreak(save), 'Day streak'],
      [save.totalAnswered, 'Answered'],
      [save.totalCorrect, 'Correct'],
      [accuracy, 'Accuracy'],
      [missedQuestions().length, 'Missed in the ' + questionSetLabel(save.questionSet) + ' set']
    ];
    return '<div class="kv-grid">' + cells.map(function (c) {
      return '<div class="kv"><div class="kv-num">' + c[0] + '</div><div class="kv-label">' + c[1] + '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- quiz ---------- */
  /* Every mode draws from one set: the picked set, unless a caller names
     the set a finished run started in, which is how Play again and the
     results retry stay in their own set. Even a retry list handed in by
     a caller is filtered back to that set, so no path can leak a
     question from the other one. */
  function startQuiz(mode, chapterId, retryQuestions, questionSet) {
    var set = questionSet == null ? save.questionSet : normalizeQuestionSet(questionSet);
    var pool = poolFor(set);
    var label, questions;
    if (mode === 'retry') {
      label = 'Retry missed';
      if (retryQuestions) {
        var inPool = {};
        pool.forEach(function (q) { inPool[q.id] = true; });
        questions = retryQuestions.filter(function (q) { return q && inPool[q.id]; });
      } else {
        questions = missedQuestions(set);
      }
    } else if (mode === 'quick') {
      label = 'Quick 10';
      questions = shuffle(pool).slice(0, 10);
    } else if (mode === 'chapter') {
      if (!CHAPTERS[chapterId]) return;
      label = chapterLabel(CHAPTERS[chapterId]);
      questions = pool.filter(function (q) { return q.chapter === chapterId; });
    } else {
      mode = 'all';
      label = 'All chapters';
      questions = pool;
    }
    if (!questions.length) { toast('No questions in that set yet.'); return; }
    /* Question order and choice order are shuffled per run. IDs never
       change, and each displayed choice remembers which original choice
       it is, so correctness and the missed list stay exact. */
    quiz = {
      mode: mode, chapterId: chapterId || null, label: label, questionSet: set,
      items: shuffle(questions).map(function (q) {
        return {
          question: q,
          choices: shuffle(q.choices.map(function (text, i) { return { text: text, original: i }; }))
        };
      }),
      index: 0, answers: [], chosen: null, xpEarned: 0, finished: false
    };
    screen = 'quiz';
    render();
    window.scrollTo(0, 0);
    var h = app.querySelector('h1'); if (h) h.focus();
  }

  function renderQuiz() {
    var item = quiz.items[quiz.index];
    var q = item.question;
    var answered = quiz.chosen !== null;
    var record = quiz.answers[quiz.index];
    var score = quiz.answers.filter(function (a) { return a && a.correct; }).length;
    var letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    app.innerHTML = '<div class="quiz-wrap">' +
      '<div class="quiz-top"><span class="quiz-count">' + (quiz.index + 1) + ' / ' + quiz.items.length + '</span>' +
      '<div class="progress" role="progressbar" aria-label="Quiz progress" aria-valuemin="0" aria-valuemax="' +
      quiz.items.length + '" aria-valuenow="' + quiz.answers.length + '"><div style="width:' +
      Math.round(quiz.answers.length / quiz.items.length * 100) + '%"></div></div>' +
      '<span class="quiz-count" title="Correct answers in a row">Streak ' + save.currentStreak + '</span></div>' +
      '<p class="quiz-score">Score so far: ' + score + ' correct of ' + quiz.answers.length +
      ' answered &middot; ' + escapeHtml(quiz.label) + ' &middot; ' +
      questionSetLabel(quiz.questionSet) + ' set</p>' +
      '<span class="chapter-tag">' + escapeHtml(labelFor(q)) + '</span>' +
      '<h1 class="question-text" tabindex="-1">' + terms(q.q) + '</h1>' +
      '<div class="choices">' + item.choices.map(function (choice, i) {
        var cls = 'choice', note = '', mark = letters[i] || String(i + 1);
        if (answered && choice.original === q.answer) {
          cls += ' correct locked'; mark = '&#10003;';
          note = '<span class="choice-note">&#10003; Correct answer</span>';
        } else if (answered && i === quiz.chosen) {
          cls += ' wrong locked'; mark = '&#10007;';
          note = '<span class="choice-note">&#10007; Your answer</span>';
        } else if (answered) cls += ' locked';
        /* The letter is the real button and the row around it is tappable,
           so a highlighted term inside the choice can be its own button
           instead of a button nested in a button. */
        return '<div class="' + cls + '" data-choice="' + i + '">' +
          '<button type="button" class="choice-letter" data-action="choice" data-index="' + i + '"' +
          (answered ? ' disabled' : '') + ' aria-label="Choose ' + (letters[i] || i + 1) + ': ' +
          escapeHtml(choice.text) + '">' + mark + '</button>' +
          '<div class="choice-body">' + terms(choice.text) + note + '</div></div>';
      }).join('') + '</div>' +
      (answered
        ? '<div class="feedback ' + (record.correct ? 'good' : 'bad') + '" role="status">' +
          '<div class="feedback-head">' +
          (record.correct ? '&#10003; Correct' : '&#10007; Not quite') +
          '<span class="xp-chip">+' + record.xp + ' XP' +
          (record.bonus ? ' (includes +' + record.bonus + ' streak bonus)' : '') + '</span></div>' +
          (q.why ? '<p style="margin:0">' + terms(q.why) + '</p>' : '') + '</div>' +
          '<div class="quiz-actions"><button type="button" class="quit-btn" data-action="nav" data-screen="home">Quit quiz</button>' +
          '<button type="button" class="btn" id="next-btn" data-action="next">' +
          (quiz.index + 1 >= quiz.items.length ? 'See results' : 'Next question') + '</button></div>'
        : '<div class="quiz-actions"><button type="button" class="quit-btn" data-action="nav" data-screen="home">Quit quiz</button>' +
          '<span class="small muted">Tap a highlighted term for its definition. It will not pick an answer.</span></div>') +
      '</div>';
  }

  function answerChoice(i) {
    if (!quiz || quiz.chosen !== null) return;
    var item = quiz.items[quiz.index];
    if (i < 0 || i >= item.choices.length) return;
    var q = item.question;
    var chosenOriginal = item.choices[i].original;
    var correct = chosenOriginal === q.answer;
    var before = levelInfo(save.lifetimeXP).level;
    var result = applyAnswer(save, correct, q.id);
    quiz.chosen = i;
    quiz.answers[quiz.index] = {
      id: q.id, chosen: chosenOriginal, correct: correct, xp: result.xp, bonus: result.bonus
    };
    quiz.xpEarned += result.xp;
    persist();
    render();
    var after = levelInfo(save.lifetimeXP).level;
    if (after > before) toast('Level ' + after + '. Nice work.');
    var next = document.getElementById('next-btn');
    if (next) next.focus();
  }

  function nextQuestion() {
    if (quiz.index + 1 < quiz.items.length) {
      quiz.index++; quiz.chosen = null;
      render();
      window.scrollTo(0, 0);
      var h = app.querySelector('h1'); if (h) h.focus();
      return;
    }
    if (!quiz.finished) {
      quiz.finished = true;
      var score = quiz.answers.filter(function (a) { return a && a.correct; }).length;
      recordHistory(save, quiz.label, score, quiz.items.length, quiz.xpEarned, null, quiz.questionSet);
      persist();
      lastResult = quiz;
    }
    screen = 'results';
    render();
    window.scrollTo(0, 0);
    var heading = app.querySelector('h1'); if (heading) heading.focus();
  }

  /* ---------- results ---------- */
  function renderResults() {
    var r = lastResult;
    if (!r) { screen = 'home'; renderHome(); return; }
    var score = r.answers.filter(function (a) { return a && a.correct; }).length;
    var pct = Math.round(score / r.items.length * 100);
    var byChapter = {}, chapterOrder = [];
    r.items.forEach(function (item, i) {
      var key = item.question.chapter || '';
      if (!byChapter[key]) {
        byChapter[key] = { name: labelFor(item.question), right: 0, total: 0 };
        chapterOrder.push(key);
      }
      byChapter[key].total++;
      if (r.answers[i] && r.answers[i].correct) byChapter[key].right++;
    });
    chapterOrder.sort(function (a, b) {
      var ca = CHAPTERS[a], cb = CHAPTERS[b];
      if (ca && cb && ca.number != null && cb.number != null) return ca.number - cb.number;
      return ca ? -1 : cb ? 1 : 0;
    });
    var missed = r.items.map(function (item, i) { return { item: item, answer: r.answers[i] }; })
      .filter(function (x) { return x.answer && !x.answer.correct; });

    app.innerHTML = '<div class="quiz-wrap">' +
      '<section class="card score-hero"><p class="muted" style="margin:0">' + escapeHtml(r.label) +
      ' &middot; ' + questionSetLabel(r.questionSet) + ' set</p>' +
      '<h1 tabindex="-1" class="score-big">' + score + ' / ' + r.items.length + '</h1>' +
      '<p><strong>' + pct + '%</strong> &middot; <span class="xp-chip">+' + r.xpEarned + ' XP earned</span></p>' +
      '<p class="muted">' + (pct === 100 ? 'A clean sweep.' : pct >= 80 ? 'Strong run.' :
        pct >= 60 ? 'Solid. The review below is where the rest lives.' :
        'Good first pass. Read the review, then retry the missed ones.') + '</p>' +
      '<div style="text-align:left;max-width:440px;margin:16px auto 0">' + levelBar() + '</div>' +
      '<div class="btn-row" style="justify-content:center">' +
      (missed.length ? '<button type="button" class="btn" data-action="retry-result">Retry ' + missed.length + ' missed</button>' : '') +
      (r.mode === 'retry' ? '' : '<button type="button" class="btn secondary" data-action="start" data-mode="' +
        escapeHtml(r.mode) + '"' + (r.chapterId ? ' data-chapter="' + escapeHtml(r.chapterId) + '"' : '') +
        ' data-question-set="' + normalizeQuestionSet(r.questionSet) + '">Play again</button>') +
      '<button type="button" class="btn secondary" data-action="nav" data-screen="home">Back home</button>' +
      '</div></section>' +

      '<section class="section card"><h2>Chapter by chapter</h2>' +
      chapterOrder.map(function (k) {
        var c = byChapter[k];
        return '<div class="chapter-row"><span>' + escapeHtml(c.name) + '</span>' +
          '<span class="chapter-score">' + c.right + ' / ' + c.total + '</span>' +
          '<div class="progress" role="progressbar" aria-label="' + escapeHtml(c.name) +
          '" aria-valuemin="0" aria-valuemax="' + c.total + '" aria-valuenow="' + c.right + '">' +
          '<div style="width:' + Math.round(c.right / c.total * 100) + '%"></div></div></div>';
      }).join('') + '</section>' +

      (missed.length
        ? '<section class="section"><h2>Review what you missed</h2>' + missed.map(function (x) {
            var q = x.item.question;
            return '<article class="missed-item"><span class="chapter-tag">' + escapeHtml(labelFor(q)) + '</span>' +
              '<h3>' + terms(q.q) + '</h3>' +
              '<p class="your-answer">&#10007; You picked: ' + terms(q.choices[x.answer.chosen]) + '</p>' +
              '<p class="right-answer">&#10003; Correct: ' + terms(q.choices[q.answer]) + '</p>' +
              (q.why ? '<p style="margin:0">' + terms(q.why) + '</p>' : '') + '</article>';
          }).join('') + '</section>'
        : '<section class="section card"><h2>Nothing missed</h2><p style="margin:0">Every question right. ' +
          'Try All chapters, or come back when the next chapter lands.</p></section>') +
      '</div>';
  }

  /* ---------- progress / profile ---------- */
  function renderProfile() {
    var summary = questionSetSummary(DATA, save.questionSet);
    app.innerHTML =
      '<h1 tabindex="-1">Progress</h1>' +
      '<p class="muted">Saved on this device only. ' + escapeHtml(chapterSummary(DATA.chapters)) +
      ', and adding chapters never resets any of this. You are using the <strong>' +
      summary.label + ' set</strong> (' + escapeHtml(summary.countsText) +
      '). You can change it on the Quiz tab, and switching never changes your progress.</p>' +
      '<div class="card level-card">' + levelBar() + '</div>' +
      '<section class="section"><h2>Your numbers</h2>' + statsGrid() + '</section>' +

      '<section class="section card"><h2>Recent runs</h2>' +
      (save.history.length
        ? '<ul class="history-list">' + save.history.slice(0, 15).map(function (h) {
            return '<li><span>' + escapeHtml(h.mode) +
              (h.set ? ' <span class="muted small">' + questionSetLabel(h.set) + ' set</span>' : '') +
              (h.date ? ' <span class="muted small">' + escapeHtml(h.date) + '</span>' : '') + '</span>' +
              '<span class="history-score">' + h.score + ' / ' + h.total +
              (h.xp ? ' <span class="muted small">+' + h.xp + ' XP</span>' : '') + '</span></li>';
          }).join('') + '</ul>'
        : '<p style="margin:0" class="muted">No finished runs yet. A Quick 10 is a good first one.</p>') +
      '</section>' +

      '<section class="section card"><h2>Backup and restore</h2>' +
      '<p class="muted">Progress lives in this browser, so keep a backup code somewhere safe. ' +
      'Paste it on another device, or after clearing browser data, to bring everything back. ' +
      'Clearing Safari website data erases the save if you do not have the code.</p>' +
      '<label class="field-label" for="backup-out">Your backup code</label>' +
      '<textarea class="code-box" id="backup-out" readonly rows="4">' + escapeHtml(encodeBackup(save)) + '</textarea>' +
      '<div class="btn-row"><button type="button" class="btn secondary" data-action="copy-backup">Copy backup code</button></div>' +
      '<label class="field-label" for="backup-in">Restore from a code</label>' +
      '<textarea class="code-box" id="backup-in" rows="4" placeholder="Paste a NASM CPT Quiz backup code">' +
      escapeHtml(backupInValue) + '</textarea>' +
      '<div class="btn-row"><button type="button" class="btn" data-action="import-backup">Restore progress</button></div>' +
      (profileMsg ? '<p class="form-msg ' + profileMsg.kind + '" role="status">' + escapeHtml(profileMsg.text) + '</p>' : '') +
      '<p class="small muted" style="margin:12px 0 0">Restoring replaces the progress on this device with the code you paste, question set included. ' +
      'A code made before the two sets existed still restores and lands on the Original set. ' +
      'A code from a version with more chapters still works here. Questions this version does not have yet are kept in the save and simply not shown.</p>' +
      '</section>' +

      '<section class="section card"><h2>Reset</h2>' +
      '<p class="muted">Wipe XP, levels, streaks, history, and the missed list on this device, and go back to the Original set.</p>' +
      (confirmingReset
        ? '<div class="reset-box"><p><strong>Reset everything?</strong> This cannot be undone unless you kept a backup code.</p>' +
          '<div class="btn-row"><button type="button" class="btn danger" data-action="reset-confirm">Yes, reset my progress</button>' +
          '<button type="button" class="btn secondary" data-action="reset-cancel">Keep my progress</button></div></div>'
        : '<button type="button" class="btn danger" data-action="reset-ask">Reset progress</button>') +
      '</section>';
  }

  /* ---------- terminology panel ---------- */
  function openTerm(key, opener) {
    var entry = TERM_INDEX[key];
    if (!entry) return;
    termOpener = opener || null;
    document.getElementById('term-title').textContent = entry.term;
    var full = document.getElementById('term-full');
    full.textContent = entry.full || '';
    full.hidden = !entry.full || entry.full === entry.term;
    document.getElementById('term-def').textContent = entry.def || '';
    document.getElementById('term-example').textContent = entry.example || '';
    document.getElementById('term-example-wrap').hidden = !entry.example;
    document.getElementById('term-scrim').hidden = false;
    document.getElementById('term-panel').hidden = false;
    document.getElementById('term-close').focus();
  }
  function closeTerm() {
    var panel = document.getElementById('term-panel');
    if (panel.hidden) return;
    panel.hidden = true;
    document.getElementById('term-scrim').hidden = true;
    if (termOpener && document.contains(termOpener)) termOpener.focus();
    termOpener = null;
  }

  /* ---------- routing and events ---------- */
  function render() {
    if (screen === 'quiz' && quiz) renderQuiz();
    else if (screen === 'results') renderResults();
    else if (screen === 'profile') renderProfile();
    else { screen = 'home'; renderHome(); }
    renderHeader();
  }
  function go(next) {
    screen = next;
    if (next !== 'profile') { confirmingReset = false; profileMsg = null; backupInValue = ''; }
    closeTerm();
    render();
    window.scrollTo(0, 0);
    var h = app.querySelector('h1'); if (h) h.focus();
  }

  document.addEventListener('click', function (event) {
    var el = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!el) {
      /* The whole choice row is tappable, except the term buttons inside
         it, which carry their own data-action and are handled below, so
         tapping a term never selects that choice. */
      var row = event.target.closest ? event.target.closest('.choice[data-choice]') : null;
      if (row && screen === 'quiz') answerChoice(Number(row.getAttribute('data-choice')));
      return;
    }
    var action = el.getAttribute('data-action');
    if (action === 'term') { openTerm(el.getAttribute('data-term'), el); return; }
    if (action === 'close-term') { closeTerm(); return; }
    if (action === 'nav') { go(el.getAttribute('data-screen')); return; }
    if (action === 'question-set') {
      /* Switching touches the picked set and nothing else in the save.
         Focus goes back to the same card after the re-render, so a
         keyboard user is not dropped at the top of the page. */
      save.questionSet = normalizeQuestionSet(el.getAttribute('data-question-set'));
      persist();
      closeTerm();
      render();
      var card = app.querySelector('[data-action="question-set"][data-question-set="' +
        save.questionSet + '"]');
      if (card) card.focus();
      return;
    }
    if (action === 'start') {
      closeTerm();
      /* data-question-set is only present on Play again, where it keeps
         the run in its own set. Home buttons leave it off and use the
         picked set. */
      startQuiz(el.getAttribute('data-mode'), el.getAttribute('data-chapter'), null,
        el.getAttribute('data-question-set'));
      return;
    }
    if (action === 'retry-result') {
      if (!lastResult) return;
      var missed = lastResult.items
        .filter(function (item, i) { return lastResult.answers[i] && !lastResult.answers[i].correct; })
        .map(function (item) { return item.question; });
      closeTerm();
      startQuiz('retry', null, missed, lastResult.questionSet);
      return;
    }
    if (action === 'choice') { answerChoice(Number(el.getAttribute('data-index'))); return; }
    if (action === 'next') { closeTerm(); nextQuestion(); return; }

    if (action === 'copy-backup') {
      var box = document.getElementById('backup-out');
      box.focus(); box.select(); box.setSelectionRange(0, box.value.length);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(box.value).then(
          function () { toast('Backup code copied.'); },
          function () { toast('Code selected. Copy it from the box.'); });
      } else {
        try { document.execCommand('copy'); toast('Backup code copied.'); }
        catch (e) { toast('Code selected. Copy it from the box.'); }
      }
      return;
    }
    if (action === 'import-backup') {
      backupInValue = document.getElementById('backup-in').value;
      try {
        save = decodeBackup(backupInValue);
        quiz = null; lastResult = null; confirmingReset = false; backupInValue = '';
        persist();
        profileMsg = { kind: 'good', text: 'Backup restored. Level ' + levelInfo(save.lifetimeXP).level +
          ', ' + save.lifetimeXP + ' lifetime XP, best streak ' + save.bestStreak + ', ' +
          questionSetLabel(save.questionSet) + ' set.' };
      } catch (e) {
        profileMsg = { kind: 'bad', text: e.message };
      }
      render();
      return;
    }
    if (action === 'reset-ask') { confirmingReset = true; render(); return; }
    if (action === 'reset-cancel') { confirmingReset = false; render(); return; }
    if (action === 'reset-confirm') {
      save = defaultSave(); quiz = null; lastResult = null;
      confirmingReset = false; profileMsg = null; backupInValue = '';
      persist(); render(); toast('Progress reset. Fresh start.');
      return;
    }
  });

  document.getElementById('term-scrim').addEventListener('click', closeTerm);
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeTerm();
  });

  render();

  /* Offline and home-screen support. Relative path, and only on http(s),
     so opening the file directly still works without a service worker. */
  if ('serviceWorker' in navigator &&
      (location.protocol === 'https:' || location.protocol === 'http:')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline is a bonus */ });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
