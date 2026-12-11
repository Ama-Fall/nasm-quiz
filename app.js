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

  /* ================= shop =================
     Cosmetics only, bought with coins. Coins come from one place:
     exchanging spendable XP at 5 XP = 1 coin. Level always runs on
     lifetime XP, which never goes down, so exchanging and spending can
     never lower a level. No real money, no random boxes: every item is
     listed at a fixed price and stays bought.

     Prices are set from the real XP rules above. A good Quick 10 (8 of
     10 right) earns about 96 to 110 XP, a perfect one 141 XP, so about
     19 to 28 coins: the 15 and 18 coin starters are reachable after
     roughly one good Quick 10. A perfect Expanded run of 90 earns
     1,741 XP (348 coins) and a realistic one far less, so the 260 to
     380 coin pieces take several sessions. */
  var EXCHANGE_XP = 5;      // 5 spendable XP ...
  var EXCHANGE_COINS = 1;   // ... exchanges for 1 coin

  var SHOP_SLOTS = [
    { id: 'top', name: 'Training tops' },
    { id: 'bottom', name: 'Bottoms' },
    { id: 'shoes', name: 'Shoes' },
    { id: 'hat', name: 'Hats and caps' },
    { id: 'glasses', name: 'Glasses' },
    { id: 'bag', name: 'Bags' },
    { id: 'background', name: 'Backgrounds' },
    { id: 'effect', name: 'Answer effects' },
    { id: 'theme', name: 'Themes' }
  ];

  /* Art fields (style, colours, graphic) ride on the item itself, so the
     character drawing below needs no second table to stay in sync. */
  var SHOP_ITEMS = [
    { id:'top-tee', slot:'top', name:'Indigo Training Tee', price:0, desc:'The everyday session tee, pulse line and all.', style:'tee', main:'#2c3a78', light:'#3a4c96', dark:'#1e2854', accent:'#3fd8e8', graphic:'pulse' },
    { id:'top-mint', slot:'top', name:'Mint Session Tee', price:18, desc:'Deep green with a mint training ring.', style:'tee', main:'#176b57', light:'#1f8a6e', dark:'#0f4a3c', accent:'#5ee6b0', graphic:'ring' },
    { id:'top-white', slot:'top', name:'Court White Tee', price:40, desc:'Clean white with an indigo barbell print.', style:'tee', main:'#d9deef', light:'#eef1fb', dark:'#a9b2d2', accent:'#2c3a78', graphic:'bar' },
    { id:'top-long', slot:'top', name:'Graphite Long Sleeve', price:65, desc:'A fitted long sleeve with cyan seam lines.', style:'long', main:'#2b3049', light:'#3a4060', dark:'#1b1f31', accent:'#3fd8e8' },
    { id:'top-hoodie', slot:'top', name:'Violet Warmup Hoodie', price:110, desc:'Hood, drawstrings, and a kangaroo pocket for cold mornings.', style:'hoodie', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#b79cff' },
    { id:'top-zip', slot:'top', name:'Cyan Quarter Zip', price:165, desc:'A coach style quarter zip with a cyan chest band.', style:'zip', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8' },
    { id:'top-jacket', slot:'top', name:'Coral Track Jacket', price:260, desc:'Full zip track jacket with sleeve stripes.', style:'jacket', main:'#9c3d33', light:'#b8503f', dark:'#6e2a23', accent:'#ff9a7a' },

    { id:'bottom-joggers', slot:'bottom', name:'Charcoal Joggers', price:0, desc:'Tapered joggers with ribbed cuffs.', style:'joggers', main:'#2e3348', light:'#3d435e', dark:'#1e2233', accent:'#3fd8e8' },
    { id:'bottom-track', slot:'bottom', name:'Navy Track Pants', price:35, desc:'Classic track pants with a cyan side stripe.', style:'track', main:'#1f2c63', light:'#2a3a7d', dark:'#141e45', accent:'#3fd8e8' },
    { id:'bottom-shorts', slot:'bottom', name:'Shorts Over Leggings', price:70, desc:'Training shorts layered over full leggings.', style:'shorts', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#5ee6b0' },
    { id:'bottom-cargo', slot:'bottom', name:'Slate Cargo Joggers', price:130, desc:'Cargo pockets for keys, cards, and earbuds.', style:'cargo', main:'#3a4356', light:'#4a556c', dark:'#272e3d', accent:'#b79cff' },
    { id:'bottom-tech', slot:'bottom', name:'Black Tech Pants', price:200, desc:'Black tech fabric with cyan knee seams.', style:'tech', main:'#191c2b', light:'#262b40', dark:'#0f1119', accent:'#3fd8e8' },

    { id:'shoes-white', slot:'shoes', name:'White Trainers', price:0, desc:'Reliable white trainers with a cyan sole line.', main:'#c9d0e8', light:'#e6eaf8', dark:'#8d97ba', accent:'#3fd8e8' },
    { id:'shoes-cyan', slot:'shoes', name:'Cyan Runners', price:25, desc:'Light runners in deep cyan.', main:'#17748e', light:'#1f94b4', dark:'#0f5064', accent:'#5ee6b0' },
    { id:'shoes-coral', slot:'shoes', name:'Coral Court Shoes', price:80, desc:'Coral court shoes with white laces.', main:'#a8442f', light:'#c4563a', dark:'#752d1f', accent:'#f3f5ff' },
    { id:'shoes-violet', slot:'shoes', name:'Violet Knit Trainers', price:150, desc:'Knit trainers in violet.', main:'#4a3290', light:'#5d42ad', dark:'#332266', accent:'#b79cff' },
    { id:'shoes-mint', slot:'shoes', name:'Mint Racers', price:280, desc:'Race day shoes, saved for big efforts.', main:'#14705a', light:'#1b8f72', dark:'#0c4d3d', accent:'#3fd8e8' },

    { id:'hat-none', slot:'hat', name:'No Hat', price:0, desc:'Just the short crop.', style:'none' },
    { id:'hat-cap', slot:'hat', name:'Cyan Training Cap', price:15, desc:'A curved brim cap with a pulse line.', style:'cap', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8' },
    { id:'hat-beanie', slot:'hat', name:'Indigo Beanie', price:50, desc:'Ribbed beanie for early outdoor sessions.', style:'beanie', main:'#2c3a78', light:'#3a4c96', dark:'#1e2854', accent:'#ff9a7a' },
    { id:'hat-coral', slot:'hat', name:'Coral Cap', price:95, desc:'The same training cap in coral.', style:'cap', main:'#9c3d33', light:'#b8503f', dark:'#6e2a23', accent:'#f3f5ff' },
    { id:'hat-five', slot:'hat', name:'Violet Five Panel', price:150, desc:'A five panel cap with a woven patch.', style:'fivepanel', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#3fd8e8' },

    { id:'glasses-none', slot:'glasses', name:'No Glasses', price:0, desc:'Nothing in the way.', style:'none' },
    { id:'glasses-clear', slot:'glasses', name:'Study Frames', price:45, desc:'Clear frames for long reading sessions.', style:'clear' },
    { id:'glasses-cyan', slot:'glasses', name:'Cyan Sport Shades', price:100, desc:'Wraparound shades with cyan lenses.', style:'sport', main:'#1b7d99' },
    { id:'glasses-violet', slot:'glasses', name:'Violet Sport Shades', price:175, desc:'Wraparound shades with violet lenses.', style:'sport', main:'#5d42ad' },

    { id:'bag-none', slot:'bag', name:'No Bag', price:0, desc:'Travel light.', style:'none' },
    { id:'bag-pack', slot:'bag', name:'Training Backpack', price:85, desc:'Books, shoes, and a water bottle in the side pocket.', style:'backpack', main:'#26315e', light:'#323f78', dark:'#182040', accent:'#3fd8e8' },
    { id:'bag-duffel', slot:'bag', name:'Gym Duffel', price:140, desc:'A proper gym duffel, parked by your feet.', style:'duffel', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#ff9a7a' },
    { id:'bag-sling', slot:'bag', name:'Violet Training Sling', price:190, desc:'A cross body sling for light days.', style:'sling', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#5ee6b0' },

    { id:'bg-gym', slot:'background', name:'Midnight Gym', price:0, desc:'Arched windows, a rack, and the moon outside.', art:'gym' },
    { id:'bg-track', slot:'background', name:'Night Track', price:75, desc:'Floodlights and lane lines after dark.', art:'track' },
    { id:'bg-studio', slot:'background', name:'Indigo Studio', price:120, desc:'Studio rings and light bars.', art:'studio' },
    { id:'bg-city', slot:'background', name:'City Lights', price:200, desc:'A rooftop view over lit windows.', art:'city' },
    { id:'bg-summit', slot:'background', name:'Dawn Summit', price:380, desc:'Coral dawn behind the peaks. The big one.', art:'summit' },

    { id:'effect-spark', slot:'effect', name:'Cyan Spark', price:0, desc:'Small cyan sparks on correct answers.', art:'spark' },
    { id:'effect-pulse', slot:'effect', name:'Heart Rate Pulse', price:60, desc:'A mint pulse line behind your athlete.', art:'pulse' },
    { id:'effect-rings', slot:'effect', name:'Training Rings', price:130, desc:'Orbit rings in violet, cyan, and coral.', art:'rings' },
    { id:'effect-confetti', slot:'effect', name:'Finish Line Confetti', price:190, desc:'Confetti in the quiz colours.', art:'confetti' },
    { id:'effect-aura', slot:'effect', name:'Second Wind', price:320, desc:'Rising currents of light when the streak gets going.', art:'aura' },

    { id:'theme-midnight', slot:'theme', name:'Midnight Indigo', price:0, desc:'The original night training look.', art:'midnight', swatch:['#0c101f','#3fd8e8','#b79cff','#ff9a7a'] },
    { id:'theme-current', slot:'theme', name:'Deep Current', price:80, desc:'Deep teal water with bright cyan.', art:'current', swatch:['#08151a','#35e0d0','#6fc3ff','#ffb59c'] },
    { id:'theme-violet', slot:'theme', name:'Violet Night', price:120, desc:'Violet takes the lead, cyan supports.', art:'violet', swatch:['#120e26','#b79cff','#3fd8e8','#ff9a7a'] },
    { id:'theme-dusk', slot:'theme', name:'Coral Dusk', price:160, desc:'Warm coral and pink over a plum base.', art:'dusk', swatch:['#171020','#ff9a7a','#ff8fc0','#3fd8e8'] },
    { id:'theme-mint', slot:'theme', name:'Mint Circuit', price:210, desc:'Mint green circuits on deep green.', art:'mint', swatch:['#0a1714','#5ee6b0','#3fd8e8','#b79cff'] }
  ];
  var ITEM_BY_ID = {};
  SHOP_ITEMS.forEach(function (item) { ITEM_BY_ID[item.id] = item; });
  var DEFAULT_EQUIPPED = {
    top: 'top-tee', bottom: 'bottom-joggers', shoes: 'shoes-white',
    hat: 'hat-none', glasses: 'glasses-none', bag: 'bag-none',
    background: 'bg-gym', effect: 'effect-spark', theme: 'theme-midnight'
  };
  function freeItemIds() {
    return SHOP_ITEMS.filter(function (i) { return i.price === 0; })
      .map(function (i) { return i.id; });
  }

  /* Exchange spendable XP for coins, in whole 5 XP blocks. amount is an
     XP number or 'all'. Asking for more than the balance fails cleanly
     instead of quietly exchanging part of it. Lifetime XP is never
     touched, so the level cannot move. */
  function exchangeXP(save, amount) {
    var balance = int(save.spendableXP);
    var want = amount === 'all' ? balance : Math.floor(Number(amount));
    if (!isFinite(want) || want <= 0) return { ok: false, reason: 'amount', xp: 0, coins: 0 };
    if (want > balance) return { ok: false, reason: 'xp', need: want - balance, xp: 0, coins: 0 };
    var blocks = Math.floor(want / EXCHANGE_XP);
    if (blocks <= 0) return { ok: false, reason: 'xp', need: EXCHANGE_XP - balance, xp: 0, coins: 0 };
    save.spendableXP = balance - blocks * EXCHANGE_XP;
    save.coins = int(save.coins) + blocks * EXCHANGE_COINS;
    return { ok: true, xp: blocks * EXCHANGE_XP, coins: blocks * EXCHANGE_COINS };
  }

  function buyItem(save, id) {
    var item = ITEM_BY_ID[id];
    if (!item) return { ok: false, reason: 'unknown' };
    if (save.ownedItems.indexOf(id) >= 0) return { ok: false, reason: 'owned', item: item };
    if (int(save.coins) < item.price) {
      return { ok: false, reason: 'coins', need: item.price - int(save.coins), item: item };
    }
    save.coins = int(save.coins) - item.price;
    save.ownedItems.push(id);
    save.equipped[item.slot] = id;   // wear it straight away
    return { ok: true, item: item };
  }

  /* Equip an owned item, or, if it is already on and is not the free
     default, take it off back to that default. */
  function toggleEquip(save, id) {
    var item = ITEM_BY_ID[id];
    if (!item || save.ownedItems.indexOf(id) < 0) return { ok: false, reason: 'unowned' };
    if (save.equipped[item.slot] === id && DEFAULT_EQUIPPED[item.slot] !== id) {
      save.equipped[item.slot] = DEFAULT_EQUIPPED[item.slot];
      return { ok: true, equipped: false, item: item };
    }
    save.equipped[item.slot] = id;
    return { ok: true, equipped: true, item: item };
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
      history: [],                          // {date, mode, set, score, total, xp}, newest first
      spendableXP: 0,                       // XP not yet exchanged for coins
      coins: 0,
      ownedItems: freeItemIds(),
      equipped: Object.assign({}, DEFAULT_EQUIPPED)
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
    /* Shop fields. A save or backup from before the shop existed has no
       spendableXP: it starts equal to the lifetime XP already earned
       (he earned it, and the level still runs on lifetime XP), with 0
       coins and the free defaults owned and equipped. Nothing earned
       is wiped and no paid item is given away. A missing or damaged
       spendableXP gets the same migration; a real stored balance,
       including 0 after exchanging everything, is kept exactly.
       Unknown item IDs are dropped, free defaults are always owned,
       and an equipped ID must be a known, owned item in that slot. */
    s.spendableXP = (typeof raw.spendableXP === 'number' && isFinite(raw.spendableXP) &&
      raw.spendableXP >= 0) ? Math.floor(raw.spendableXP) : s.lifetimeXP;
    s.coins = int(raw.coins);
    s.ownedItems = freeItemIds();
    if (Array.isArray(raw.ownedItems)) {
      raw.ownedItems.forEach(function (id) {
        if (ITEM_BY_ID[id] && s.ownedItems.indexOf(id) < 0) s.ownedItems.push(id);
      });
    }
    s.equipped = Object.assign({}, DEFAULT_EQUIPPED);
    if (raw.equipped && typeof raw.equipped === 'object' && !Array.isArray(raw.equipped)) {
      Object.keys(DEFAULT_EQUIPPED).forEach(function (slot) {
        var id = raw.equipped[slot];
        if (ITEM_BY_ID[id] && ITEM_BY_ID[id].slot === slot &&
            s.ownedItems.indexOf(id) >= 0) s.equipped[slot] = id;
      });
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
    /* A save object that predates the shop and never passed through
       sanitizeSave still gets the migration here, before this answer. */
    if (typeof save.spendableXP !== 'number' || !isFinite(save.spendableXP)) {
      save.spendableXP = save.lifetimeXP;
    }
    save.lifetimeXP += xp;
    save.spendableXP += xp;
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

  /* ================= character art =================
     A tall, lean young athlete drawn as a refined flat vector, with adult
     proportions: the figure runs about 29..509 in a 320x540 box and the
     head scaled to about 1:7.2 of the figure, with a visible neck, sloped
     shoulders, elbows, wrists and hands, knees, and shoes grounded on a
     shadow. One arm hangs relaxed and the other bends in at the elbow.
     Clothes are drawn from the item's own style and colours over the same
     body, so every combination fits. Pure string building, so Node tests
     can render every item. */

  var SKIN = { base:'#6a4630', light:'#7d563c', hi:'#8a6447', shade:'#553623', deep:'#412818', line:'#38220f' };

  var svgUid = 0;

  /* ---------- backgrounds ---------- */
  function bgSVG(item, u){
    var kind = item.art;
    var sky = {
      gym:['#1b2450','#111832','#0c1122'], track:['#14224a','#0e1834','#0a0f20'],
      studio:['#26205a','#181540','#100e2c'], city:['#101c40','#0d1530','#090e1e'],
      summit:['#3a2a63','#1d1c4a','#10142e']
    }[kind] || ['#1b2450','#111832','#0c1122'];
    var s = '<defs><linearGradient id="sky'+u+'" x1="0" y1="0" x2="0" y2="1">'+
      '<stop offset="0" stop-color="'+sky[0]+'"/><stop offset=".55" stop-color="'+sky[1]+'"/>'+
      '<stop offset="1" stop-color="'+sky[2]+'"/></linearGradient></defs>'+
      '<rect width="320" height="540" fill="url(#sky'+u+')"/>';
    if(kind==='gym'){
      /* arched window glow, wall panels, a rack and bench in silhouette */
      s += '<ellipse cx="160" cy="180" rx="150" ry="190" fill="#3fd8e8" opacity=".07"/>'+
        '<path d="M62 470 V150 a98 98 0 0 1 196 0 V470 Z" fill="#16204a"/>'+
        '<path d="M74 470 V156 a86 86 0 0 1 172 0 V470 Z" fill="#1a2757"/>'+
        '<g stroke="#3fd8e8" stroke-width="2" opacity=".22"><path d="M160 72 V470"/><path d="M117 82 V470"/><path d="M203 82 V470"/><path d="M76 190 H244"/><path d="M76 300 H244"/></g>'+
        '<g fill="#e8f6ff">'+[[105,120,1.6],[190,100,1.3],[225,150,1.6],[140,160,1.1],[95,230,1.1],[230,250,1.2]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".8"/>';}).join('')+'</g>'+
        '<circle cx="218" cy="116" r="13" fill="#dfe9ff" opacity=".9"/><circle cx="212" cy="112" r="11" fill="#1a2757"/>'+
        /* squat rack silhouette, left */
        '<g fill="#0a0f22"><rect x="18" y="250" width="7" height="222" rx="2"/><rect x="52" y="250" width="7" height="222" rx="2"/>'+
        '<rect x="14" y="244" width="50" height="7" rx="3"/><rect x="8" y="466" width="62" height="7" rx="3"/>'+
        '<rect x="2" y="286" width="76" height="5" rx="2.5"/>'+
        '<rect x="6" y="264" width="9" height="50" rx="4"/><rect x="17" y="272" width="7" height="34" rx="3"/>'+
        '<rect x="65" y="264" width="9" height="50" rx="4"/><rect x="56" y="272" width="7" height="34" rx="3"/></g>'+
        /* dumbbell rack, right */
        '<g fill="#0a0f22"><rect x="252" y="396" width="64" height="6" rx="3"/><rect x="252" y="438" width="64" height="6" rx="3"/>'+
        '<rect x="256" y="396" width="6" height="76"/><rect x="306" y="396" width="6" height="76"/></g>'+
        '<g fill="#232f5e">'+[268,292].map(function(x){return '<rect x="'+(x-11)+'" y="378" width="7" height="18" rx="3"/><rect x="'+(x+4)+'" y="378" width="7" height="18" rx="3"/><rect x="'+(x-5)+'" y="385" width="10" height="4"/>';}).join('')+
        [268,292].map(function(x){return '<rect x="'+(x-13)+'" y="414" width="8" height="24" rx="3"/><rect x="'+(x+5)+'" y="414" width="8" height="24" rx="3"/><rect x="'+(x-6)+'" y="424" width="12" height="4"/>';}).join('')+'</g>';
    } else if(kind==='track'){
      s += '<ellipse cx="160" cy="150" rx="170" ry="150" fill="#b79cff" opacity=".08"/>'+
        '<g fill="#e8f6ff">'+[[40,60,1.5],[90,36,1.2],[150,70,1.4],[215,44,1.6],[275,80,1.2],[60,130,1.1],[300,150,1.3],[185,110,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".85"/>';}).join('')+'</g>'+
        '<circle cx="262" cy="72" r="19" fill="#e6edff"/><circle cx="254" cy="66" r="16" fill="#14224a"/>'+
        /* floodlights */
        '<g stroke="#0a0f22" stroke-width="5"><path d="M34 470 V150"/><path d="M292 470 V150"/></g>'+
        '<g fill="#0d1430"><rect x="8" y="112" width="54" height="34" rx="5"/><rect x="266" y="112" width="54" height="34" rx="5"/></g>'+
        '<g fill="#bdf3fa">'+[18,35,52,276,293,310].map(function(x){return '<circle cx="'+x+'" cy="122" r="5"/><circle cx="'+x+'" cy="137" r="5"/>';}).join('')+'</g>'+
        '<path d="M35 146 L150 470 L-40 470 Z" fill="#3fd8e8" opacity=".06"/><path d="M293 146 L360 470 L180 470 Z" fill="#3fd8e8" opacity=".06"/>'+
        '<path d="M0 470 H320 V540 H0 Z" fill="#2b1d3d"/>'+
        '<g stroke="#ff9a7a" stroke-width="3" opacity=".75"><path d="M-10 496 H330"/><path d="M-10 524 H330"/></g>'+
        '<g stroke="#f3f5ff" stroke-width="3" opacity=".55"><path d="M60 470 L20 540"/><path d="M160 470 V540"/><path d="M262 470 L302 540"/></g>';
      return s + '<ellipse cx="160" cy="510" rx="86" ry="11" fill="#000" opacity=".38"/>';
    } else if(kind==='studio'){
      s += '<ellipse cx="160" cy="250" rx="128" ry="230" fill="#b79cff" opacity=".13"/>'+
        '<g fill="none" stroke="#b79cff"><circle cx="160" cy="252" r="128" stroke-width="2" opacity=".45"/>'+
        '<circle cx="160" cy="252" r="104" stroke-width="1.4" opacity=".28"/>'+
        '<circle cx="160" cy="252" r="152" stroke-width="1.2" opacity=".16"/></g>'+
        '<g stroke="#3fd8e8" stroke-width="3" stroke-linecap="round" opacity=".8"><path d="M26 90 V430"/><path d="M294 90 V430"/></g>'+
        '<g stroke="#ff9a7a" stroke-width="3" stroke-linecap="round" opacity=".65"><path d="M42 130 V400"/><path d="M278 130 V400"/></g>';
    } else if(kind==='city'){
      s += '<g fill="#e8f6ff">'+[[30,50,1.4],[80,90,1.1],[140,40,1.5],[205,80,1.1],[260,46,1.4],[300,110,1.1],[110,130,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".85"/>';}).join('')+'</g>'+
        '<circle cx="52" cy="76" r="16" fill="#e6edff"/><circle cx="45" cy="71" r="13" fill="#101c40"/>';
      var buildings = [[0,300,44],[38,238,36],[70,330,30],[228,318,32],[256,252,38],[290,300,32],[96,368,26],[202,376,24]];
      s += buildings.map(function(b,i){
        var wins='';
        for(var y=b[1]+16;y<452;y+=19){ for(var x=b[0]+7;x<b[0]+b[2]-6;x+=11){
          if(((x*7+y*13+i*29)%5)<2) wins+='<rect x="'+x+'" y="'+y+'" width="5" height="7" rx="1" fill="'+((x+y)%3?'#7fe6f2':'#ff9a7a')+'" opacity=".85"/>';
        }}
        return '<rect x="'+b[0]+'" y="'+b[1]+'" width="'+b[2]+'" height="'+(472-b[1])+'" fill="#0b1229"/>'+wins;
      }).join('')+
        '<path d="M160 472 V210" stroke="#0b1229" stroke-width="6"/><circle cx="160" cy="198" r="10" fill="#0b1229"/>'+
        '<circle cx="160" cy="198" r="4" fill="#3fd8e8"/><path d="M160 188 V168" stroke="#0b1229" stroke-width="3"/>';
    } else if(kind==='summit'){
      s += '<circle cx="160" cy="300" r="86" fill="#ff9a7a" opacity=".16"/><circle cx="160" cy="300" r="58" fill="#ffb59c" opacity=".20"/>'+
        '<g fill="#e8f6ff">'+[[36,56,1.4],[96,36,1.1],[230,48,1.4],[288,92,1.1],[60,130,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".8"/>';}).join('')+'</g>'+
        '<path d="M0 360 L70 268 L128 330 L196 240 L258 322 L320 262 V472 H0 Z" fill="#1b1e4c"/>'+
        '<path d="M196 240 L218 268 L205 274 L196 264 L186 276 L176 268 Z" fill="#cfd9ff" opacity=".9"/>'+
        '<path d="M70 268 L88 290 L78 295 L70 287 L61 297 L54 290 Z" fill="#cfd9ff" opacity=".75"/>'+
        '<path d="M0 430 L84 356 L160 420 L238 350 L320 416 V472 H0 Z" fill="#121737"/>';
    }
    /* floor + grounded shadow */
    s += '<path d="M0 470 H320 V540 H0 Z" fill="#0a0e20"/>'+
      '<path d="M0 470 H320" stroke="#3fd8e8" stroke-width="2" opacity=".18"/>'+
      '<ellipse cx="160" cy="512" rx="118" ry="15" fill="#3fd8e8" opacity=".07"/>'+
      '<ellipse cx="160" cy="510" rx="86" ry="11" fill="#000" opacity=".42"/>';
    return s;
  }

  /* ---------- effect aura (also bursts on correct answers in the UI) ---------- */
  function effectSVG(item){
    var k = item.art;
    if(k==='spark'){
      return '<g fill="#3fd8e8">'+[[58,150,7],[266,120,6],[48,300,5],[278,270,7],[76,430,5],[252,420,5]].map(function(p){
        return '<path d="M'+p[0]+' '+(p[1]-p[2])+' L'+(p[0]+p[2]*.28)+' '+(p[1]-p[2]*.28)+' L'+(p[0]+p[2])+' '+p[1]+' L'+(p[0]+p[2]*.28)+' '+(p[1]+p[2]*.28)+' L'+p[0]+' '+(p[1]+p[2])+' L'+(p[0]-p[2]*.28)+' '+(p[1]+p[2]*.28)+' L'+(p[0]-p[2])+' '+p[1]+' L'+(p[0]-p[2]*.28)+' '+(p[1]-p[2]*.28)+' Z" opacity=".9"/>';
      }).join('')+'</g>';
    }
    if(k==='pulse'){
      return '<path d="M8 292 H74 l10-26 14 52 10-26 h104 l10-26 14 52 10-26 h66" fill="none" stroke="#5ee6b0" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" opacity=".8"/>'+
        '<path d="M8 292 H74 l10-26 14 52 10-26 h104 l10-26 14 52 10-26 h66" fill="none" stroke="#5ee6b0" stroke-width="9" stroke-linejoin="round" opacity=".14"/>';
    }
    if(k==='rings'){
      return '<g fill="none"><circle cx="160" cy="268" r="132" stroke="#b79cff" stroke-width="3" opacity=".65"/>'+
        '<circle cx="160" cy="268" r="148" stroke="#3fd8e8" stroke-width="2" stroke-dasharray="4 10" opacity=".7"/>'+
        '<circle cx="160" cy="268" r="116" stroke="#ff9a7a" stroke-width="2" opacity=".4"/></g>'+
        '<circle cx="160" cy="120" r="5" fill="#3fd8e8"/><circle cx="288" cy="330" r="5" fill="#ff9a7a"/><circle cx="44" cy="372" r="5" fill="#5ee6b0"/>';
    }
    if(k==='confetti'){
      var cols=['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0','#ff8fc0'];
      var out='';
      for(var i=0;i<34;i++){
        var x=(i*47+23)%306+7, y=(i*83+31)%440+24, r=(i*37)%70-35;
        if(x>92&&x<228&&y>60&&y<470) x = x<160? x-72 : x+72;
        out += i%3===0
          ? '<circle cx="'+x+'" cy="'+y+'" r="3.4" fill="'+cols[i%5]+'"/>'
          : '<rect x="'+x+'" y="'+y+'" width="9" height="4.5" rx="2" fill="'+cols[i%5]+'" transform="rotate('+r+' '+x+' '+y+')"/>';
      }
      return out;
    }
    if(k==='aura'){
      return '<ellipse cx="160" cy="272" rx="108" ry="238" fill="#3fd8e8" opacity=".10"/>'+
        '<ellipse cx="160" cy="272" rx="86" ry="222" fill="#b79cff" opacity=".10"/>'+
        '<g fill="none" stroke-linecap="round">'+
        '<path d="M66 470 C50 380 78 300 62 210 C52 152 70 100 92 62" stroke="#3fd8e8" stroke-width="3.5" opacity=".75"/>'+
        '<path d="M254 470 C270 380 242 300 258 210 C268 152 250 100 228 62" stroke="#b79cff" stroke-width="3.5" opacity=".75"/>'+
        '<path d="M86 486 C76 410 94 340 84 262" stroke="#5ee6b0" stroke-width="2.5" opacity=".6"/>'+
        '<path d="M234 486 C244 410 226 340 236 262" stroke="#ff9a7a" stroke-width="2.5" opacity=".6"/></g>'+
        '<g fill="#bdf3fa">'+[[70,180],[250,150],[58,330],[264,310],[92,70],[228,52]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="3"/>';}).join('')+'</g>';
    }
    return '';
  }

  /* ---------- body geometry ----------
     Figure stands 34..506 in a 320x540 box. Head 34..98 (64 units) against
     a 472-unit figure is about 1:7.4, an adult ratio. Chin 98, shoulders
     122, waist 212, crotch 264, knees 370, ankles 476. */

  /* One arm, viewer-left coordinates; the right arm is the same path flipped.
     Slight bend at the elbow, wrist at hip level, hand to mid-thigh. */
  var ARM_PATH =
    'M116 118 '+
    'C102 120 93 132 89 150 '+          /* deltoid */
    'C86 172 84 192 85 206 '+           /* outer upper arm to elbow */
    'C86 230 89 250 92 267 '+           /* outer forearm */
    'L105 269 '+                         /* wrist */
    'C103 247 102 226 103 209 '+        /* inner forearm */
    'C107 187 113 164 121 146 '+        /* inner upper arm */
    'C125 134 125 123 116 118 Z';
  var HAND_PATH =
    'M92 265 '+
    'C90 277 90 289 92 298 '+
    'C94 304 99 306 103 304 '+
    'C107 302 108 297 108 290 '+
    'C108 285 109 280 110 276 '+        /* thumb side */
    'C112 282 113 285 115 285 '+
    'C117 285 116 277 112 270 '+
    'C109 265 104 263 100 263 Z';

  var ARM_R =
    'M204 118 C218 120 228 132 233 150 C237 172 239 192 238 205 '+
    'C233 229 228 249 224 264 L211 261 C214 240 217 221 218 207 '+
    'C214 184 207 162 200 146 C196 134 196 122 204 118 Z';
  var HAND_R =
    'M224 261 C227 273 228 285 226 295 C224 301 219 303 215 301 '+
    'C211 299 210 294 210 287 C210 282 209 277 208 273 '+
    'C206 279 205 282 203 282 C201 282 202 274 206 267 '+
    'C209 262 214 259 218 259 Z';
  function armSVG(side, sleeve){
    if(side==='R'){
      return '<path d="'+ARM_R+'" fill="'+SKIN.base+'"/>'+
        '<path d="M204 118 C218 120 228 132 233 150 C237 172 239 192 238 205 C233 229 228 249 224 264 L218 263 C224 216 224 156 212 121 Z" fill="'+SKIN.shade+'" opacity=".8"/>'+
        '<path d="M200 146 C207 162 214 184 218 207 C217 221 214 240 211 261 L207 260 C211 216 206 172 196 140 Z" fill="'+SKIN.light+'" opacity=".55"/>'+
        '<path d="M219 208 C226 210 233 209 238 205" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.6" opacity=".55"/>'+
        '<path d="'+HAND_R+'" fill="'+SKIN.base+'"/>'+
        '<g stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".6" fill="none">'+
        '<path d="M214 283 V297"/><path d="M219 284 V299"/><path d="M223 283 V296"/></g>';
    }
    var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
    var s = '<g'+t+'>';
    /* skin arm + hand */
    s += '<path d="'+ARM_PATH+'" fill="'+SKIN.base+'"/>'+
      '<path d="M116 118 C102 120 93 132 89 150 C86 172 84 192 85 206 C86 230 89 250 92 267 L98 268 C93 218 94 156 106 121 Z" fill="'+SKIN.light+'" opacity=".75"/>'+
      '<path d="M121 146 C113 164 107 187 103 209 C102 226 103 247 105 269 L101 269 C98 222 103 172 114 138 Z" fill="'+SKIN.shade+'" opacity=".8"/>'+
      '<path d="M86 205 C92 209 98 210 103 209" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.6" opacity=".55"/>'+
      '<path d="'+HAND_PATH+'" fill="'+SKIN.base+'"/>'+
      '<path d="M92 265 C90 277 90 289 92 298 C93 302 95 304 98 305 C95 292 95 279 97 265 Z" fill="'+SKIN.light+'" opacity=".7"/>'+
      '<g stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".6" fill="none">'+
      '<path d="M97 286 V300"/><path d="M102 287 V302"/><path d="M106 286 V298"/></g>';
    if(sleeve) s += sleeve;
    return s+'</g>';
  }

  function sleeveSVG(top, side){
    if(side==='R' && top.style!=='tee'){
      var d=top, r='';
      r += '<path d="M192 110 C214 112 232 126 239 148 C244 170 245 194 243 208 C238 234 232 254 228 268 L208 264 C212 240 215 220 214 207 C210 182 202 156 193 138 C189 128 188 117 192 110 Z" fill="'+d.main+'"/>';
      r += '<path d="M192 110 C214 112 232 126 239 148 C243 170 244 194 243 208 C238 234 232 254 228 268 L221 267 C229 212 228 148 210 115 Z" fill="'+d.dark+'" opacity=".55"/>';
      r += '<g fill="none" stroke="'+d.dark+'" stroke-width="1.8" opacity=".8"><path d="M216 201 C226 205 235 204 242 200"/><path d="M214 217 C224 221 233 220 240 216"/></g>';
      if(d.style==='jacket'){
        r += '<path d="M232 130 C240 172 239 222 231 266" fill="none" stroke="'+d.accent+'" stroke-width="5"/>'+
             '<path d="M224 124 C232 168 231 220 224 265" fill="none" stroke="#f3f5ff" stroke-width="2.4" opacity=".9"/>';
      }
      if(d.style==='long'){
        r += '<path d="M206 166 C218 170 231 168 240 162" fill="none" stroke="'+d.accent+'" stroke-width="2.4" opacity=".85"/>';
      }
      r += '<path d="M211 250 L231 254 L228 268 L208 264 Z" fill="'+d.dark+'"/>';
      return r;
    }
    var c=top, style=top.style;
    if(style==='tee') return '';   /* short sleeves are part of the torso silhouette */
    /* long sleeve: follows the arm, a little looser for hoodies and jackets */
    var s = '<path d="M126 112 C104 114 90 128 86 150 C83 172 83 192 85 206 '+
      'C86 230 90 252 93 '+(268)+ ' L112 270 C110 246 109 224 111 206 '+
      'C114 184 120 158 127 140 C130 130 130 120 126 112 Z" fill="'+c.main+'"/>';
    s += '<path d="M128 110 C106 112 90 126 84 148 C81 170 80 192 81 207 C82 232 86 253 89 268 L96 269 C89 212 90 148 108 115 Z" fill="'+c.light+'" opacity=".65"/>';
    s += '<path d="M128 138 C119 156 112 183 108 207 C106 224 107 246 109 270 L102 270 C99 218 105 164 118 124 Z" fill="'+c.dark+'" opacity=".7"/>';
    /* elbow creases */
    s += '<g fill="none" stroke="'+c.dark+'" stroke-width="1.8" opacity=".8">'+
      '<path d="M84 199 C92 204 100 205 107 203"/><path d="M85 215 C93 219 100 220 107 218"/></g>';
    if(style==='jacket'){
      s += '<path d="M90 130 C83 170 83 220 88 266" fill="none" stroke="'+c.accent+'" stroke-width="5"/>'+
           '<path d="M98 124 C91 168 91 220 95 267" fill="none" stroke="#f3f5ff" stroke-width="2.4" opacity=".9"/>';
    }
    if(style==='long'){
      s += '<path d="M84 162 C93 168 106 170 117 166" fill="none" stroke="'+c.accent+'" stroke-width="2.4" opacity=".85"/>';
    }
    /* cuff */
    s += '<path d="M88 254 L109 256 L109 270 L89 268 Z" fill="'+c.dark+'"/>'+
         '<g stroke="'+c.main+'" stroke-width="1.4" opacity=".7"><path d="M98 255 V269"/><path d="M103 255 V270"/><path d="M108 256 V270"/></g>';
    return s;
  }

  function torsoSVG(top){
    var c=top, style=top.style;
    var hem = style==='hoodie' ? 252 : 248;
    var body = style==='tee'
      ? 'M144 103 C131 106 117 112 107 121 '+
        'C96 128 88 140 86 154 C85 162 85 169 87 176 L115 186 '+
        'C117 174 119 163 122 154 C120 184 121 218 120 '+hem+' '+
        'L200 '+hem+' C199 218 200 184 198 154 '+
        'C201 163 203 174 206 187 L237 178 C239 170 239 162 238 153 '+
        'C235 139 226 127 213 121 C203 112 189 106 176 103 '+
        'C171 112 149 112 144 103 Z'
      : 'M144 103 C130 106 115 113 106 124 '+
        'C112 148 117 176 120 204 C122 220 121 234 120 '+hem+' '+
        'L200 '+hem+' C199 234 198 220 200 204 C203 176 208 148 214 124 '+
        'C205 113 190 106 176 103 '+
        'C171 112 149 112 144 103 Z';
    var s='';
    if(style==='hoodie'){
      /* hood resting behind the neck and shoulders */
      s += '<path d="M126 128 C118 102 132 84 160 84 C188 84 202 102 194 128 C186 116 174 110 160 110 C146 110 134 116 126 128 Z" fill="'+c.dark+'"/>'+
           '<path d="M132 122 C128 102 140 90 160 90 C180 90 192 102 188 122 C180 112 171 108 160 108 C149 108 140 112 132 122 Z" fill="'+c.main+'"/>';
    }
    s += '<path d="'+body+'" fill="'+c.main+'"/>';
    /* light from the left, shade at the sides, soft folds */
    s += '<path d="M144 103 C130 106 116 113 107 123 C113 150 118 180 120 210 C121 224 120 236 120 '+hem+' L136 '+hem+' C132 198 132 148 141 108 Z" fill="'+c.light+'" opacity=".38"/>';
    s += '<path d="M213 123 C207 150 202 180 200 210 C199 224 200 236 200 '+hem+' L186 '+hem+' C190 200 192 150 197 112 C204 115 209 118 213 123 Z" fill="'+c.dark+'" opacity=".48"/>';
    s += '<g fill="none" stroke="'+c.dark+'" stroke-width="2" opacity=".5" stroke-linecap="round">'+
      '<path d="M127 182 C132 202 133 220 131 238"/><path d="M195 178 C191 200 190 218 192 236"/>'+
      '<path d="M140 232 C152 236 170 236 182 232" opacity=".5"/></g>';
    /* chest shape, kept subtle */
    s += '<path d="M128 158 C142 166 178 166 194 158 C186 172 136 172 128 158 Z" fill="'+c.dark+'" opacity=".28"/>';

    if(style==='tee'){
      s += '<path d="M87 176 L115 186 L113 193 L88 183 Z" fill="'+c.dark+'"/>'+
        '<path d="M237 178 L206 187 L208 194 L236 185 Z" fill="'+c.dark+'"/>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.2" opacity=".8">'+
        '<path d="M112 118 C106 132 104 146 106 160"/><path d="M208 118 C214 132 216 146 214 160"/></g>'+
        '<path d="M107 121 C96 128 88 140 86 154 C86 160 86 166 87 172 C92 148 100 132 114 122 Z" fill="'+c.light+'" opacity=".8"/>';
    }
    if(style==='tee'||style==='long'){
      /* ribbed crew collar */
      s += '<path d="M142 101 C148 114 172 114 178 101 C176 121 144 121 142 101 Z" fill="'+c.dark+'"/>'+
           '<path d="M145 104 C151 113 169 113 175 104" fill="none" stroke="'+c.accent+'" stroke-width="2.2"/>';
      if(c.graphic==='pulse'){
        s += '<path d="M132 186 H148 l5-12 8 24 5-12 h22" fill="none" stroke="'+c.accent+'" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>';
      } else if(c.graphic==='bar'){
        s += '<g fill="'+c.accent+'"><rect x="136" y="182" width="48" height="4.5" rx="2"/>'+
          '<rect x="130" y="172" width="6" height="24" rx="3"/><rect x="138" y="176" width="5" height="16" rx="2"/>'+
          '<rect x="184" y="172" width="6" height="24" rx="3"/><rect x="177" y="176" width="5" height="16" rx="2"/></g>';
      } else if(c.graphic==='ring'){
        s += '<circle cx="160" cy="186" r="15" fill="none" stroke="'+c.accent+'" stroke-width="3.4"/>'+
             '<circle cx="160" cy="186" r="8" fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".65"/>';
      }
      if(style==='long'){
        s += '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".8">'+
          '<path d="M126 132 C138 142 144 158 146 178"/><path d="M194 132 C182 142 176 158 174 178"/></g>';
      }
      s += '<path d="M120 '+(hem-7)+' H200" stroke="'+c.dark+'" stroke-width="2.4" opacity=".8"/>';
    }
    if(style==='hoodie'){
      s += '<path d="M140 104 C146 120 174 120 180 104 C178 128 142 128 140 104 Z" fill="'+c.dark+'"/>'+
        /* drawstrings */
        '<g stroke="#e9edff" stroke-width="2.6" stroke-linecap="round" fill="none">'+
        '<path d="M151 118 C149 132 149 142 151 152"/><path d="M169 118 C171 132 171 142 169 152"/></g>'+
        '<circle cx="151" cy="155" r="3" fill="'+c.accent+'"/><circle cx="169" cy="155" r="3" fill="'+c.accent+'"/>'+
        /* kangaroo pocket */
        '<path d="M132 252 L140 210 H180 L188 252 Z" fill="'+c.main+'"/>'+
        '<path d="M132 252 L140 210 H180 L188 252" fill="none" stroke="'+c.dark+'" stroke-width="2.6"/>'+
        '<path d="M140 210 L152 226 M180 210 L168 226" stroke="'+c.dark+'" stroke-width="2.6" fill="none"/>'+
        '<path d="M120 240 H200 V252 H120 Z" fill="'+c.dark+'" opacity=".85"/>';
    }
    if(style==='zip'){
      s += '<path d="M142 100 H178 L176 122 H144 Z" fill="'+c.dark+'"/>'+
        '<path d="M160 104 V164" stroke="#dfe6ff" stroke-width="3"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.4">'+[112,120,128,136,144,152].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="158" width="8" height="13" rx="3" fill="#dfe6ff"/>'+
        '<path d="M120 200 C146 190 176 190 200 200 L200 214 C176 204 146 204 121 214 Z" fill="'+c.accent+'" opacity=".9"/>'+
        '<circle cx="182" cy="148" r="6" fill="none" stroke="'+c.accent+'" stroke-width="2.4"/>';
    }
    if(style==='jacket'){
      s += '<path d="M140 98 H180 L178 120 H142 Z" fill="'+c.dark+'"/>'+
        '<path d="M160 102 V248" stroke="#e9edff" stroke-width="3.2"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.3" opacity=".8">'+[118,134,150,166,182,198,214,230].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="112" width="8" height="14" rx="3" fill="#e9edff"/>'+
        '<g fill="none" stroke="'+c.accent+'" stroke-width="4"><path d="M110 134 C127 124 142 120 156 120"/><path d="M210 134 C193 124 178 120 164 120"/></g>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.4"><path d="M126 212 L142 204"/><path d="M194 212 L178 204"/></g>'+
        '<path d="M120 236 H200 V248 H120 Z" fill="'+c.dark+'"/>';
    }
    return s;
  }

  function legsSVG(bottom){
    var c=bottom, style=bottom.style;
    /* hip block */
    var s = '<path d="M119 226 H201 C203 246 201 262 196 274 L124 274 C119 262 117 246 119 226 Z" fill="'+c.main+'"/>';
    function leg(side){
      var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
      var g='<g'+t+'>';
      if(style==='shorts'){
        /* leggings underneath, shorts over the thigh */
        g += '<path d="M121 250 C115 300 111 340 110 372 C108 410 108 444 109 476 L133 476 C134 440 136 406 139 374 C143 332 150 292 158 264 L158 250 Z" fill="#1c2138"/>';
        g += '<path d="M121 250 C115 300 111 340 110 372 C108 410 108 444 109 476 L117 476 C114 400 117 320 128 252 Z" fill="#2a3152" opacity=".8"/>';
        g += '<path d="M117 232 C112 272 109 306 110 338 L147 342 C150 312 154 284 159 262 L159 232 Z" fill="'+c.main+'"/>';
        g += '<path d="M117 232 C112 272 109 306 110 338 L121 339 C119 300 122 264 128 234 Z" fill="'+c.light+'" opacity=".7"/>';
        g += '<path d="M110 328 L147 332 L147 342 L110 338 Z" fill="'+c.dark+'"/>';
        g += '<path d="M114 240 C110 278 108 308 109 336" fill="none" stroke="'+c.accent+'" stroke-width="4"/>';
        g += '<path d="M122 258 L140 249" stroke="'+c.dark+'" stroke-width="2.4" fill="none"/>';
        return g+'</g>';
      }
      var wide = style==='track' ? 4 : style==='cargo' ? 3 : 0;
      g += '<path d="M'+(121-wide)+' 238 C117 290 113 332 '+(112-wide)+' 370 '+
        'C111 408 111 444 '+(112-(style==='track'?2:0))+' 478 L138 478 '+
        'C139 442 141 406 143 372 C146 330 152 290 159 262 L159 238 Z" fill="'+c.main+'"/>';
      g += '<path d="M'+(120-wide)+' 238 C113 282 108 326 '+(108-wide)+' 368 C106 404 106 442 107 478 L116 478 C112 396 114 310 127 240 Z" fill="'+c.light+'" opacity=".6"/>';
      g += '<path d="M159 262 C151 290 144 330 140 372 C137 406 135 442 134 478 L127 478 C128 400 135 318 152 258 Z" fill="'+c.dark+'" opacity=".8"/>';
      /* knee + fabric folds */
      g += '<g fill="none" stroke="'+c.dark+'" stroke-width="2" opacity=".7" stroke-linecap="round">'+
        '<path d="M111 364 C119 370 131 370 139 365"/><path d="M113 300 C122 306 134 306 144 301" opacity=".5"/>'+
        '<path d="M109 424 C117 429 127 429 134 425" opacity=".5"/></g>';
      /* pocket */
      g += '<path d="M121 256 L140 247" stroke="'+c.dark+'" stroke-width="2.6" fill="none"/>';
      if(style==='track'){
        g += '<path d="M114 240 C108 320 105 400 106 476" fill="none" stroke="'+c.accent+'" stroke-width="5"/>'+
             '<path d="M122 240 C116 320 113 400 114 476" fill="none" stroke="#f3f5ff" stroke-width="2.2" opacity=".85"/>';
      }
      if(style==='cargo'){
        g += '<rect x="105" y="316" width="32" height="40" rx="5" fill="'+c.main+'" stroke="'+c.dark+'" stroke-width="2.4"/>'+
             '<path d="M105 329 H137" stroke="'+c.dark+'" stroke-width="2.4"/>'+
             '<circle cx="121" cy="335" r="2.6" fill="'+c.accent+'"/>';
      }
      if(style==='tech'){
        g += '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".85">'+
          '<path d="M109 340 C120 348 133 348 142 342"/><path d="M107 446 L134 446"/></g>'+
          '<rect x="128" y="262" width="5" height="26" rx="2.5" fill="'+c.dark+'"/>';
      }
      if(style==='joggers'||style==='cargo'||style==='tech'){
        g += '<path d="M106 458 H135 L134 478 H107 Z" fill="'+c.dark+'"/>'+
             '<g stroke="'+c.main+'" stroke-width="1.5" opacity=".8">'+[112,117,122,127].map(function(x){return '<path d="M'+x+' 459 V477"/>';}).join('')+'</g>';
      }
      return g+'</g>';
    }
    s += leg('L') + leg('R');
    /* waistband + drawcord, mostly under the top hem */
    s += '<path d="M120 226 H200 V240 H120 Z" fill="'+c.dark+'"/>';
    if(style!=='tech'){
      s += '<g stroke="#e9edff" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".9">'+
        '<path d="M154 240 C152 250 152 256 154 262"/><path d="M166 240 C168 250 168 256 166 262"/></g>';
    }
    s += '<path d="M160 240 V264" stroke="'+c.dark+'" stroke-width="2.2" opacity=".8"/>';
    return s;
  }

  function shoeSVG(shoes, side){
    var c=shoes;
    var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
    /* front three-quarter trainer: collar, laces, toe box, sole */
    return '<g'+t+'><g transform="translate(-5 0) rotate(-3 125 490)">'+
      '<path d="M108 502 C105 490 108 480 114 473 L136 473 C142 480 144 491 142 502 Z" fill="'+c.main+'"/>'+
      '<path d="M108 502 C105 490 108 480 114 473 L121 473 C116 482 114 492 115 502 Z" fill="'+c.light+'"/>'+
      '<path d="M136 473 C142 480 144 491 142 502 L134 502 C135 492 135 482 132 473 Z" fill="'+c.dark+'" opacity=".8"/>'+
      '<ellipse cx="125" cy="474" rx="11" ry="4.5" fill="'+c.dark+'"/>'+
      '<path d="M117 476 L133 476 L130 490 H120 Z" fill="'+c.dark+'" opacity=".55"/>'+
      '<g stroke="#f3f5ff" stroke-width="2.6" stroke-linecap="round">'+
      '<path d="M118 479 H132"/><path d="M119 484 H131"/><path d="M120 489 H130"/></g>'+
      '<path d="M109 494 C118 489 134 489 142 494" fill="none" stroke="'+c.accent+'" stroke-width="3.4"/>'+
      '<path d="M106 500 H144 C146 500 147 502 146 505 C145 508 142 509 138 509 H112 C107 509 104 507 104 504 C104 501 105 500 106 500 Z" fill="#eef1ff"/>'+
      '<path d="M104 505 H146" stroke="'+c.accent+'" stroke-width="2.6"/>'+
      '</g></g>';
  }

  function neckSVG(){
    return '<path d="M149 84 H171 L173 110 C180 114 186 118 190 124 L130 124 C134 118 140 114 147 110 Z" fill="'+SKIN.shade+'"/>'+
      '<path d="M151 84 H162 L161 116 L148 116 C149 105 150 94 151 84 Z" fill="'+SKIN.base+'"/>'+
      '<path d="M149 90 C155 97 165 97 171 90 L172 101 C165 107 155 107 148 101 Z" fill="'+SKIN.deep+'" opacity=".8"/>';
  }
  function headSVG(){
    var s='';
    /* neck is drawn before the top, so collars sit over it */
    /* ears */
    s += '<ellipse cx="136" cy="72" rx="4.2" ry="7.5" fill="'+SKIN.shade+'"/><ellipse cx="184" cy="72" rx="4.2" ry="7.5" fill="'+SKIN.shade+'"/>'+
         '<ellipse cx="136" cy="72" rx="2.2" ry="4.5" fill="'+SKIN.deep+'" opacity=".7"/><ellipse cx="184" cy="72" rx="2.2" ry="4.5" fill="'+SKIN.deep+'" opacity=".7"/>';
    /* face */
    s += '<path d="M160 34 C177 34 185 47 184 63 C183 78 179 90 170 96 C165 99 155 99 150 96 C141 90 137 78 136 63 C135 47 143 34 160 34 Z" fill="'+SKIN.base+'"/>';
    s += '<path d="M160 34 C146 34 138 44 137 60 C136 76 140 90 149 97 C143 78 143 54 150 38 Z" fill="'+SKIN.light+'" opacity=".8"/>';
    s += '<path d="M184 63 C183 78 179 90 170 96 C176 78 177 56 172 40 C180 45 184 53 184 63 Z" fill="'+SKIN.shade+'" opacity=".85"/>';
    /* cheek and brow planes */
    /* light facial hair shadow along the jaw */
    s += '<path d="M139 74 C141 88 146 95 152 98 C157 100 163 100 168 98 C174 95 179 88 181 74 C179 86 174 91 168 93 C163 95 157 95 152 93 C146 91 141 86 139 74 Z" fill="#1c130c" opacity=".26"/>';
    s += '<path d="M150 84 C155 82 165 82 170 84 C165 87 155 87 150 84 Z" fill="#1c130c" opacity=".15"/>';
    /* short cropped hair with a natural hairline */
    s += '<path d="M135 64 C133 42 144 29 160 29 C176 29 187 42 185 64 '+
         'C184 59 183 55 181 52 C177 47 169 45 160 45 C151 45 143 47 139 52 '+
         'C137 55 136 59 135 64 Z" fill="#17120e"/>';
    s += '<path d="M140 44 C146 35 154 32 162 32 C152 35 145 40 141 48 Z" fill="#332920" opacity=".9"/>';
    s += '<g stroke="#2b2119" stroke-width="1.3" opacity=".8" fill="none">'+
         '<path d="M146 38 C152 34 160 33 168 34"/><path d="M142 44 C150 39 162 38 172 40"/></g>';
    /* brows */
    s += '<g fill="none" stroke="#1a130d" stroke-width="2.7" stroke-linecap="round">'+
         '<path d="M142 63 C147 60 153 60 157 62"/><path d="M163 62 C167 60 173 60 178 63"/></g>';
    /* eyes: small, almond, dark irises */
    [149.5,170.5].forEach(function(x){
      s += '<path d="M'+(x-5.6)+' 69 C'+(x-3)+' 66.6 '+(x+3)+' 66.6 '+(x+5.6)+' 69 C'+(x+3)+' 71.2 '+(x-3)+' 71.2 '+(x-5.6)+' 69 Z" fill="#e9e2d8"/>'+
        '<circle cx="'+x+'" cy="68.8" r="2.5" fill="#241408"/><circle cx="'+x+'" cy="68.8" r="1.3" fill="#0d0703"/>'+
        '<circle cx="'+(x+1.1)+'" cy="67.7" r=".9" fill="#fff" opacity=".95"/>'+
        '<path d="M'+(x-5.6)+' 69 C'+(x-3)+' 66.6 '+(x+3)+' 66.6 '+(x+5.6)+' 69" fill="none" stroke="#241408" stroke-width="1.7"/>';
    });
    /* nose */
    s += '<path d="M160 68 C159 74 158 78 156 81 C158 84 162 84 164 81 C162 78 161 74 160 68 Z" fill="'+SKIN.shade+'" opacity=".65"/>';
    s += '<path d="M158 69 C157 74 157 78 158 81" fill="none" stroke="'+SKIN.hi+'" stroke-width="1.8" opacity=".8"/>';
    s += '<g fill="'+SKIN.deep+'"><ellipse cx="155.5" cy="82.5" rx="2" ry="1.3"/><ellipse cx="164.5" cy="82.5" rx="2" ry="1.3"/></g>';
    s += '<path d="M153 82 C156 85 164 85 167 82" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.4" opacity=".6"/>';
    /* mouth: closed, relaxed */
    s += '<path d="M151 89 C155 86.8 158 87 160 88 C162 87 165 86.8 169 89 C166 93.4 154 93.4 151 89 Z" fill="#5a3428"/>';
    s += '<path d="M151 88.6 C156 91 164 91 169 88.6" fill="none" stroke="#33190e" stroke-width="1.6"/>';
    s += '<path d="M155 92 C158 93.2 162 93.2 165 92" fill="none" stroke="#7a4a38" stroke-width="1.6" opacity=".9"/>';
    return s;
  }

  function hatSVG(hat){
    if(!hat || hat.style==='none') return '';
    var c=hat;
    if(c.style==='beanie'){
      return '<path d="M133 58 C131 34 143 22 160 22 C177 22 189 34 187 58 Z" fill="'+c.main+'"/>'+
        '<path d="M133 58 C131 34 143 22 160 22 C148 26 141 40 141 58 Z" fill="'+c.light+'" opacity=".7"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.6" opacity=".7" fill="none">'+
        [146,154,162,170,178].map(function(x){return '<path d="M'+x+' 26 C'+(x-2)+' 36 '+(x-2)+' 46 '+x+' 56"/>';}).join('')+'</g>'+
        '<rect x="131" y="52" width="58" height="13" rx="6" fill="'+c.dark+'"/>'+
        '<g stroke="'+c.main+'" stroke-width="1.8">'+[139,147,155,163,171,179].map(function(x){return '<path d="M'+x+' 54 V63"/>';}).join('')+'</g>'+
        '<rect x="172" y="55" width="12" height="7" rx="2" fill="'+c.accent+'"/>';
    }
    /* cap, worn forwards: crown, panels, curved brim toward the viewer */
    return '<path d="M134 56 C132 34 144 23 160 23 C176 23 188 34 186 56 Z" fill="'+c.main+'"/>'+
      '<path d="M134 56 C132 34 144 23 160 23 C149 27 142 40 142 56 Z" fill="'+c.light+'" opacity=".75"/>'+
      '<g fill="none" stroke="'+c.dark+'" stroke-width="1.8" opacity=".85">'+
      '<path d="M160 24 V56"/><path d="M160 24 C150 32 145 43 144 56"/><path d="M160 24 C170 32 175 43 176 56"/></g>'+
      '<circle cx="160" cy="24" r="3.4" fill="'+c.dark+'"/>'+
      (c.style==='fivepanel' ? '<rect x="148" y="38" width="24" height="13" rx="3" fill="#f3f5ff"/><path d="M153 44.5 H159 l2-4 3 8 2-4 h3" fill="none" stroke="'+c.accent+'" stroke-width="2" stroke-linejoin="round"/>' :
        '<path d="M150 45 H156 l2.5-5 4 10 2.5-5 h6" fill="none" stroke="'+c.accent+'" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>')+
      '<path d="M128 62 C136 54 148 51 160 51 C172 51 184 54 192 62 C186 69 174 72 160 72 C146 72 134 69 128 62 Z" fill="'+c.dark+'"/>'+
      '<path d="M132 61 C140 55 150 53 160 53 C170 53 180 55 188 61 C180 66 170 68 160 68 C150 68 140 66 132 61 Z" fill="'+c.main+'"/>';
  }

  function glassesSVG(g){
    if(!g || g.style==='none') return '';
    if(g.style==='clear'){
      return '<g fill="rgba(190,230,245,.14)" stroke="#22283f" stroke-width="2.6">'+
        '<rect x="139" y="61" width="20" height="16" rx="5"/><rect x="161" y="61" width="20" height="16" rx="5"/></g>'+
        '<path d="M159 65 C160 63.6 160 63.6 161 65" fill="none" stroke="#22283f" stroke-width="2.6"/>'+
        '<path d="M139 64 L134 62 M181 64 L186 62" stroke="#22283f" stroke-width="2.6"/>'+
        '<path d="M143 75 L151 63 M166 75 L174 63" stroke="#bdf3fa" stroke-width="2" opacity=".55"/>';
    }
    /* sport shades */
    return '<path d="M136 60 H184 C185 72 180 79 171 79 C165 79 162 76 160 72 C158 76 155 79 149 79 C140 79 135 72 136 60 Z" fill="#141a2e"/>'+
      '<path d="M139 63 H157 C157 71 154 76 148 76 C142 76 139 71 139 63 Z" fill="'+g.main+'" opacity=".92"/>'+
      '<path d="M163 63 H181 C181 71 178 76 172 76 C166 76 163 71 163 63 Z" fill="'+g.main+'" opacity=".92"/>'+
      '<path d="M142 74 L151 64 M167 74 L176 64" stroke="#eafcff" stroke-width="3" opacity=".75"/>'+
      '<rect x="135" y="58" width="50" height="4.5" rx="2.2" fill="#141a2e"/>';
  }

  function bagBackSVG(bag){
    if(!bag) return '';
    if(bag.style==='backpack'){
      return '<path d="M104 150 C100 128 112 112 132 108 L188 108 C208 112 220 128 216 150 L212 252 C211 272 198 282 182 282 L138 282 C122 282 109 272 108 252 Z" fill="'+bag.dark+'"/>'+
        '<path d="M104 150 C100 128 112 112 132 108 L146 108 C128 116 118 134 118 160 L120 280 C113 276 109 266 108 252 Z" fill="'+bag.main+'"/>'+
        '<path d="M216 150 C220 128 208 112 188 108 L176 108 C194 116 203 134 203 160 L201 280 C208 276 211 266 212 252 Z" fill="'+bag.main+'" opacity=".65"/>'+
        '<rect x="96" y="216" width="16" height="44" rx="7" fill="'+bag.main+'"/><rect x="208" y="216" width="16" height="44" rx="7" fill="'+bag.main+'"/>'+
        '<rect x="99" y="196" width="10" height="26" rx="5" fill="'+bag.accent+'"/><rect x="101" y="190" width="6" height="8" rx="2" fill="#dfe6ff"/>';
    }
    return '';
  }
  function bagFrontSVG(bag){
    if(!bag || bag.style==='none') return '';
    if(bag.style==='backpack'){
      return '<g fill="none" stroke="'+bag.main+'" stroke-width="11">'+
        '<path d="M128 112 C122 150 121 196 126 238"/><path d="M192 112 C198 150 199 196 194 238"/></g>'+
        '<g fill="none" stroke="'+bag.accent+'" stroke-width="2.6">'+
        '<path d="M128 112 C122 150 121 196 126 238"/><path d="M192 112 C198 150 199 196 194 238"/></g>'+
        '<path d="M124 176 H196" stroke="'+bag.dark+'" stroke-width="6"/>'+
        '<rect x="152" y="169" width="16" height="14" rx="3" fill="#22283f"/><rect x="157" y="173" width="6" height="6" fill="'+bag.accent+'"/>';
    }
    if(bag.style==='sling'){
      return '<path d="M196 110 C176 150 150 196 122 238" fill="none" stroke="'+bag.dark+'" stroke-width="10"/>'+
        '<path d="M196 110 C176 150 150 196 122 238" fill="none" stroke="'+bag.accent+'" stroke-width="2.4"/>'+
        '<path d="M92 238 C104 226 130 224 142 236 C150 252 148 278 138 292 C122 302 100 300 90 288 C84 270 84 252 92 238 Z" fill="'+bag.main+'"/>'+
        '<path d="M92 238 C104 226 130 224 142 236 C128 232 108 236 98 248 C90 260 89 278 92 292 C85 274 85 252 92 238 Z" fill="'+bag.light+'" opacity=".7"/>'+
        '<path d="M94 252 C110 242 130 242 144 250" fill="none" stroke="'+bag.dark+'" stroke-width="3.4"/>'+
        '<circle cx="140" cy="251" r="3.4" fill="#dfe6ff"/>'+
        '<rect x="104" y="268" width="26" height="16" rx="4" fill="none" stroke="'+bag.accent+'" stroke-width="2.6"/>';
    }
    if(bag.style==='duffel'){
      /* gym duffel on the floor beside his right foot */
      return '<ellipse cx="262" cy="508" rx="52" ry="8" fill="#000" opacity=".4"/>'+
        '<path d="M216 500 C212 474 228 458 262 458 C296 458 312 474 308 500 C306 508 298 512 288 512 L236 512 C226 512 218 508 216 500 Z" fill="'+bag.main+'"/>'+
        '<path d="M216 500 C212 474 228 458 262 458 C240 462 228 480 230 512 C222 511 218 507 216 500 Z" fill="'+bag.light+'" opacity=".7"/>'+
        '<ellipse cx="222" cy="485" rx="9" ry="24" fill="'+bag.dark+'"/><ellipse cx="302" cy="485" rx="9" ry="24" fill="'+bag.dark+'" opacity=".8"/>'+
        '<path d="M228 472 H296" stroke="'+bag.dark+'" stroke-width="4"/>'+
        '<g stroke="#dfe6ff" stroke-width="1.6">'+[240,252,264,276,288].map(function(x){return '<path d="M'+x+' 469 V475"/>';}).join('')+'</g>'+
        '<g fill="none" stroke="'+bag.dark+'" stroke-width="6"><path d="M242 512 V462 C242 444 252 436 262 436 C272 436 282 444 282 462 V512"/></g>'+
        '<path d="M236 492 H288" stroke="'+bag.accent+'" stroke-width="5"/>'+
        '<rect x="252" y="482" width="20" height="9" rx="3" fill="#f3f5ff"/>';
    }
    return '';
  }

  function characterSVG(equipped, opts){
    opts = opts || {};
    var u = ++svgUid;
    /* Unknown or mismatched IDs fall back to the free default, so a
       damaged save still draws a whole person. */
    var get = function(slot){
      var item = equipped && ITEM_BY_ID[equipped[slot]];
      return item && item.slot === slot ? item : ITEM_BY_ID[DEFAULT_EQUIPPED[slot]];
    };
    var top=get('top'), bottom=get('bottom'), shoes=get('shoes'), hat=get('hat'),
        glasses=get('glasses'), bag=get('bag'), bg=get('background'), effect=get('effect');
    var s = '';
    s += bgSVG(bg, u);
    s += effectSVG(effect);
    s += bagBackSVG(bag);
    s += legsSVG(bottom);
    s += shoeSVG(shoes,'L') + shoeSVG(shoes,'R');
    s += neckSVG();
    s += armSVG('L') + armSVG('R');
    s += torsoSVG(top);
    if(top.style!=='tee'){
      s += sleeveSVG(top,'L') + sleeveSVG(top,'R');
    }
    s += bagFrontSVG(bag);
    /* Head, hat, and glasses scale together about the chin, which puts
       the head at about 1:7.2 of the whole figure. */
    s += '<g transform="translate(160 100) scale(.94) translate(-160 -100)">' +
      headSVG() + hatSVG(hat) + glassesSVG(glasses) + '</g>';
    var vb = opts.viewBox || '0 0 320 540';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+vb+'" role="img" aria-label="'+
      escapeHtml(opts.label||'Your athlete')+'" preserveAspectRatio="xMidYMid meet">'+s+'</svg>';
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
    termMatcher: termMatcher, linkTerms: linkTerms, shuffle: shuffle,
    EXCHANGE_XP: EXCHANGE_XP, EXCHANGE_COINS: EXCHANGE_COINS,
    SHOP_SLOTS: SHOP_SLOTS, SHOP_ITEMS: SHOP_ITEMS, ITEM_BY_ID: ITEM_BY_ID,
    DEFAULT_EQUIPPED: DEFAULT_EQUIPPED, exchangeXP: exchangeXP,
    buyItem: buyItem, toggleEquip: toggleEquip, characterSVG: characterSVG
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
      '<span class="stat stat-coins" title="Coins. Exchange spendable XP for more in the shop.">' +
        coinIcon() + save.coins + '</span>' +
      '<span class="stat stat-streak" title="Correct answers in a row"><span class="stat-label">Streak</span>' +
        save.currentStreak + '</span>' +
      '<span class="stat stat-days" title="Days studied in a row"><span class="stat-label">Days</span>' +
        effectiveDailyStreak(save) + '</span>';
    document.getElementById('level-fill').style.width = Math.round(li.fraction * 100) + '%';
    document.documentElement.setAttribute('data-theme', save.equipped.theme);
    ['home', 'shop', 'profile'].forEach(function (s) {
      var tab = document.getElementById('tab-' + s);
      if (!tab) return;
      var current = s === 'home' ? (screen !== 'shop' && screen !== 'profile') : screen === s;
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
      '<section class="hero"><div class="hero-text"><p class="eyebrow">Train the brain</p>' +
      '<h1 tabindex="-1">NASM CPT Quiz</h1>' +
      '<p class="subtitle">' + escapeHtml(chapterSummary(DATA.chapters)) + '</p></div>' +
      '<div class="hero-character">' +
      characterSVG(save.equipped, { label: 'Your athlete' }) + '</div>' +
      '<p class="hero-copy">Practice questions written for this quiz, in two sets. You are using the ' +
      '<strong>' + summary.label + ' set</strong> right now: ' + escapeHtml(summary.countsText) + '. ' +
      'Tap any highlighted term for a plain English definition, earn XP, and keep the streak alive. ' +
      'New chapters get added here as you finish them, and your progress carries over. ' +
      'XP also exchanges for coins in the shop, where your athlete gets new gear.</p></section>' +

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
    if (correct) celebrate(16);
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
      '<section class="section shop-top">' +
      '<div class="character-card">' +
      characterSVG(save.equipped, { label: 'Your athlete, as currently dressed' }) + '</div>' +
      '<div class="card"><h2>Your athlete</h2>' +
      '<p><strong>' + save.spendableXP + ' spendable XP</strong> &middot; <strong>' +
      save.coins + ' coins</strong> &middot; ' + save.ownedItems.length + ' of ' +
      SHOP_ITEMS.length + ' items owned.</p>' +
      '<ul class="equipped-list">' + SHOP_SLOTS.map(function (slot) {
        return '<li><span class="muted">' + slot.name + '</span><strong>' +
          escapeHtml((ITEM_BY_ID[save.equipped[slot.id]] || {}).name || 'Default') + '</strong></li>';
      }).join('') + '</ul>' +
      '<div class="btn-row"><button type="button" class="btn" data-action="nav" ' +
      'data-screen="shop">Open the shop</button></div></div></section>' +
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
      'A code made before the two sets existed still restores and lands on the Original set, and a code made before the shop keeps every number, with spendable XP starting at the lifetime XP in the code. ' +
      'A code from a version with more chapters still works here. Questions this version does not have yet are kept in the save and simply not shown.</p>' +
      '</section>' +

      '<section class="section card"><h2>Reset</h2>' +
      '<p class="muted">Wipe XP, levels, streaks, history, the missed list, coins, and every bought item on this device, and go back to the Original set.</p>' +
      (confirmingReset
        ? '<div class="reset-box"><p><strong>Reset everything?</strong> This cannot be undone unless you kept a backup code.</p>' +
          '<div class="btn-row"><button type="button" class="btn danger" data-action="reset-confirm">Yes, reset my progress</button>' +
          '<button type="button" class="btn secondary" data-action="reset-cancel">Keep my progress</button></div></div>'
        : '<button type="button" class="btn danger" data-action="reset-ask">Reset progress</button>') +
      '</section>';
  }

  /* ---------- shop and character ---------- */
  function coinIcon() {
    return '<svg class="coin-icon" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10" fill="#14506b" stroke="#3fd8e8" stroke-width="2.4"/>' +
      '<path d="M5 12h4l2-4 3 8 2-4h3" fill="none" stroke="#5ee6b0" stroke-width="2.2" ' +
      'stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  /* Preview crops, so a cap card shows the head and a shoe card the feet
     instead of a tiny full figure. Every preview is the athlete as
     currently dressed, with just this item swapped in. */
  var PREVIEW_VIEW = {
    top: '52 70 216 215', bottom: '66 205 188 315', shoes: '62 425 196 105',
    hat: '98 2 124 128', glasses: '98 2 124 128', bag: '0 0 320 540',
    background: '0 0 320 540', effect: '0 0 320 540'
  };
  function itemPreview(item) {
    if (item.slot === 'theme') {
      var c = item.swatch;
      return '<div class="item-preview"><svg viewBox="0 0 320 200" role="img" aria-label="' +
        escapeHtml(item.name) + ' colours">' +
        '<rect width="320" height="200" fill="' + c[0] + '"/>' +
        '<rect x="26" y="30" width="268" height="34" rx="12" fill="' + c[1] + '"/>' +
        '<rect x="26" y="82" width="190" height="26" rx="10" fill="' + c[2] + '" opacity=".9"/>' +
        '<rect x="26" y="126" width="128" height="26" rx="10" fill="' + c[3] + '" opacity=".9"/>' +
        '<circle cx="272" cy="139" r="24" fill="none" stroke="' + c[1] + '" stroke-width="6"/></svg></div>';
    }
    var preview = {};
    Object.keys(DEFAULT_EQUIPPED).forEach(function (k) { preview[k] = save.equipped[k]; });
    preview[item.slot] = item.id;
    return '<div class="item-preview">' +
      characterSVG(preview, { viewBox: PREVIEW_VIEW[item.slot], label: item.name + ' preview' }) + '</div>';
  }

  function itemCard(item) {
    var owned = save.ownedItems.indexOf(item.id) >= 0;
    var equipped = save.equipped[item.slot] === item.id;
    var action;
    if (equipped && DEFAULT_EQUIPPED[item.slot] === item.id) {
      action = '<button type="button" class="btn small-btn secondary" disabled>Equipped</button>';
    } else if (equipped) {
      action = '<button type="button" class="btn small-btn secondary" data-action="equip" data-id="' +
        item.id + '">Take off</button>';
    } else if (owned) {
      action = '<button type="button" class="btn small-btn" data-action="equip" data-id="' +
        item.id + '">Equip</button>';
    } else if (save.coins >= item.price) {
      action = '<button type="button" class="btn small-btn" data-action="buy" data-id="' +
        item.id + '">Buy for ' + item.price + ' coins</button>';
    } else {
      action = '<button type="button" class="btn small-btn secondary" disabled>Need ' +
        (item.price - save.coins) + ' more coins</button>';
    }
    return '<article class="item-card' + (equipped ? ' equipped' : '') + '">' + itemPreview(item) +
      '<h3>' + escapeHtml(item.name) + '</h3>' +
      '<p class="small muted item-desc">' + escapeHtml(item.desc) + '</p>' +
      '<p class="item-price">' + (equipped ? '<span class="equipped-tag">&#10003; Equipped</span>'
        : owned ? '<span class="owned-tag">Owned</span>'
        : item.price === 0 ? 'Free' : coinIcon() + ' ' + item.price + ' coins') + '</p>' +
      action + '</article>';
  }

  function renderShop() {
    var blocks = Math.floor(save.spendableXP / EXCHANGE_XP);
    app.innerHTML =
      '<h1 tabindex="-1">Shop</h1>' +
      '<p class="muted">Cosmetics only, at fixed prices, bought with coins you earn by studying. ' +
      'No real money and nothing random. Your level runs on lifetime XP, so exchanging and ' +
      'spending never lowers it.</p>' +
      '<section class="shop-top">' +
      '<div class="character-card">' + characterSVG(save.equipped, { label: 'Your athlete, as currently dressed' }) + '</div>' +
      '<div class="card exchange-card"><h2>Exchange XP for coins</h2>' +
      '<p><strong>' + EXCHANGE_XP + ' XP = ' + EXCHANGE_COINS + ' coin.</strong> You have <strong>' +
      save.spendableXP + ' spendable XP</strong> and <strong>' + save.coins + ' coins</strong>. ' +
      'Lifetime XP (' + save.lifetimeXP + ') and your level stay exactly as they are.</p>' +
      '<p class="small muted">One good Quick 10 earns roughly 19 to 28 coins worth of XP, ' +
      'so a starter item is about one good run away.</p>' +
      '<div class="btn-row">' +
      [50, 100, 250].map(function (n) {
        return '<button type="button" class="btn secondary small-btn" data-action="exchange" data-amount="' +
          n + '"' + (save.spendableXP >= n ? '' : ' disabled') + '>' + n + ' XP &rarr; ' +
          (n / EXCHANGE_XP * EXCHANGE_COINS) + ' coins</button>';
      }).join('') +
      '<button type="button" class="btn small-btn" data-action="exchange" data-amount="all"' +
      (blocks ? '' : ' disabled') + '>Exchange all' +
      (blocks ? ' (' + blocks * EXCHANGE_XP + ' XP &rarr; ' + blocks * EXCHANGE_COINS + ' coins)' : '') +
      '</button></div>' +
      '<p class="small muted" style="margin:12px 0 0">Owned: ' + save.ownedItems.length + ' of ' +
      SHOP_ITEMS.length + ' items.</p></div></section>' +
      SHOP_SLOTS.map(function (slot) {
        return '<section class="section"><h2>' + slot.name + '</h2><div class="item-grid">' +
          SHOP_ITEMS.filter(function (i) { return i.slot === slot.id; }).map(itemCard).join('') +
          '</div></section>';
      }).join('');
  }

  /* A short burst in the equipped effect colours on a correct answer.
     Decoration only: it never blocks a tap, and it is skipped entirely
     for anyone who asks their device for reduced motion. */
  function celebrate(count) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var colours = {
      spark: ['#3fd8e8', '#bdf3fa'], pulse: ['#5ee6b0', '#3fd8e8'],
      rings: ['#b79cff', '#3fd8e8', '#ff9a7a'],
      confetti: ['#3fd8e8', '#b79cff', '#ff9a7a', '#5ee6b0', '#ff8fc0'],
      aura: ['#3fd8e8', '#b79cff', '#5ee6b0']
    }[(ITEM_BY_ID[save.equipped.effect] || {}).art] || ['#3fd8e8'];
    var layer = document.createElement('div');
    layer.className = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < count; i++) {
      var bit = document.createElement('span');
      bit.className = 'fx-bit' + (i % 3 === 0 ? ' round' : '');
      bit.style.background = colours[i % colours.length];
      bit.style.left = (18 + Math.random() * 64) + '%';
      bit.style.animationDelay = (Math.random() * 0.18) + 's';
      bit.style.setProperty('--drift', (Math.random() * 120 - 60) + 'px');
      bit.style.setProperty('--spin', (Math.random() * 420 - 210) + 'deg');
      layer.appendChild(bit);
    }
    document.body.appendChild(layer);
    setTimeout(function () { layer.remove(); }, 1500);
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
    else if (screen === 'shop') renderShop();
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

    if (action === 'exchange') {
      var amount = el.getAttribute('data-amount');
      var done = exchangeXP(save, amount === 'all' ? 'all' : Number(amount));
      if (done.ok) {
        persist();
        toast(done.xp + ' XP exchanged for ' + done.coins + (done.coins === 1 ? ' coin.' : ' coins.'));
      } else {
        toast('Not enough spendable XP for that exchange yet.');
      }
      render();
      return;
    }
    if (action === 'buy') {
      var bought = buyItem(save, el.getAttribute('data-id'));
      if (bought.ok) {
        persist();
        toast(bought.item.name + ' bought and equipped.');
        if (bought.item.slot === 'effect') celebrate(26);
      } else if (bought.reason === 'coins') {
        toast('You need ' + bought.need + ' more coins for that one.');
      }
      render();
      return;
    }
    if (action === 'equip') {
      var changed = toggleEquip(save, el.getAttribute('data-id'));
      if (changed.ok) {
        persist();
        toast(changed.item.name + (changed.equipped ? ' equipped.' : ' taken off.'));
        if (changed.equipped && changed.item.slot === 'effect') celebrate(26);
      }
      render();
      return;
    }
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
