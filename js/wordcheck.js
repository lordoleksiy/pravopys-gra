/*
 * wordcheck.js — автоперевірка слів (ТЗ § 9.6): структура, правило теми, словник.
 * Шаблони варіантів для «Додати слово» (ТЗ § 9.5). Без залежностей від інших модулів.
 */
(function (P) {
  'use strict';

  var APOS = (P.util && P.util.APOS) || 'ʼ';
  var NOTHING = (P.util && P.util.NOTHING) || '—';
  var LT_URL = 'https://api.languagetool.org/v2/check';
  var LT_GAP_MS = 3500;
  var LT_MAX_FORMS = 60;
  var LT_MAX_BYTES = 15000;
  var LT_TIMEOUT_MS = 10000;
  var IGNORED_ISSUES = ['typographical', 'whitespace', 'style'];
  // Кожна форма — окремий абзац: якщо форми йдуть одним «реченням» через \n, LanguageTool
  // відповідає 400 «ErrorRateTooHigh» (перевірено на вбудованих словах 08.12.2026).
  var LT_SEP = '\n\n';

  var LT_CREDIT_HTML = 'Перевірка словником: <a href="https://languagetool.org" target="_blank" rel="noopener">LanguageTool</a>';

  // ---------- шаблони варіантів ----------
  // options(answer, display): display потрібен там, де варіанти залежать від місця пропуску.
  function afterGap(display) { var d = String(display || ''), i = d.indexOf('_'); return i < 0 ? '' : d.slice(i + 1).toLowerCase(); }
  function beforeGap(display) { var d = String(display || ''), i = d.indexOf('_'); return i < 0 ? '' : d.slice(0, i).toLowerCase(); }
  var TEMPLATES = {
    'apostrophe': { options: function () { return [APOS, NOTHING, 'ь']; } },
    // Перед о третій варіант — й (сьомий / район), § 26.
    'soft-sign': { options: function (answer, display) {
      return afterGap(display).charAt(0) === 'о' ? ['ь', 'й', NOTHING] : ['ь', NOTHING];
    } },
    // Літера, що випадає: к у дієсловах на -нути (тріснути), д після з/ж (виїзний, тижневий), інакше т (чесний), § 28.
    'simplification': { options: function (answer, display) {
      if (answer && answer !== NOTHING) return [answer, NOTHING];
      var b = beforeGap(display).slice(-1), a = afterGap(display);
      var letter = /^ну/.test(a) ? 'к' : (b === 'з' || b === 'ж') ? 'д' : 'т';
      return [letter, NOTHING];
    } },
    // Подвоєна й одна літера в однаковому порядку, хоч яка з них правильна, § 29–30.
    'doubling': { options: function (answer) {
      var ch = Array.from(answer || '');
      if (!ch.length) return null;
      return [ch[0] + ch[0], ch[0]];
    } }
  };

  function optionsFor(topicId, answer, display) {
    var t = Object.prototype.hasOwnProperty.call(TEMPLATES, topicId) ? TEMPLATES[topicId] : null;
    return t ? t.options(String(answer || ''), display) : null;
  }

  function normalize(s) {
    return String(s == null ? '' : s).replace(/['’]/g, APOS).trim().toLowerCase();
  }

  /** Форма для словника: регістр зберігається — у темі «Велика буква» «Дніпро» й «дніпро» різні слова. */
  function dictKey(s) {
    return String(s == null ? '' : s).replace(/['’]/g, APOS).trim();
  }

  function fill(display, opt) {
    return String(display).replace('_', opt === NOTHING ? '' : opt);
  }

  // ---------- рівень 1: структура ----------
  function structure(w, ctx) {
    var bad = [];
    ctx = ctx || {};
    var display = String(w.display || '');
    var opts = Array.isArray(w.options) ? w.options : [];
    var gaps = display.split('_').length - 1;
    if (gaps !== 1) bad.push('У «display» має бути рівно один «_» (зараз ' + gaps + ')');
    if (opts.length < 2 || opts.length > 3) bad.push('Потрібно 2–3 варіанти (зараз ' + opts.length + ')');
    if (opts.indexOf(w.answer) < 0) bad.push('Правильного варіанта «' + w.answer + '» немає серед варіантів');
    else if (gaps === 1 && fill(display, w.answer) !== w.full) {
      bad.push('Слово з підставленим варіантом («' + fill(display, w.answer) + '») не збігається з «' + w.full + '»');
    }
    if (!String(w.paragraph || '').trim()) bad.push('Не вказано §');
    if (!String(w.explanation || '').trim()) bad.push('Немає пояснення');
    if (ctx.topicExists && !ctx.topicExists(w.topic)) bad.push('Теми «' + w.topic + '» не існує');
    if (w.ruleId && ctx.ruleExists && !ctx.ruleExists(w.ruleId)) bad.push('Правила «' + w.ruleId + '» не існує');
    return bad;
  }

  // ---------- рівень 2: правило теми (апостроф, § 7) ----------
  var RULE_TITLES = {
    'apostrophe-labial': 'Апостроф після губних',
    'apostrophe-r': 'Апостроф після р',
    'apostrophe-prefix': 'Апостроф після префікса',
    'apostrophe-no-cluster': 'Без апострофа: два приголосні',
    'apostrophe-no-soft-r': 'Без апострофа: мʼякий р'
  };
  var LABIAL = 'бпвмф';
  var IOTATED = 'яюєї';
  var VOWELS = 'аеиіоуяюєї';
  var PREFIXES = ['з', 'с', 'від', 'під', 'роз', 'без', 'об', 'над', 'пред', 'між', 'ві', 'підо', 'надо', 'обі'];
  // р перед йотованим: шаблон display -> true (апостроф), false (без)
  var R_KNOWN = {
    'пір_я': true, 'бур_ян': true, 'подвір_я': true, 'матір_ю': true, 'матір_ʼю': true,
    'верф_я': true, 'бур_як': false, 'р_ябий': false, 'р_яд': false, 'гар_ячий': false,
    'пір_ям': true, 'бур_ʼяном': true
  };

  // повертає { expected: 'ʼ'|'—'|null, ruleId, note }
  function expectApostrophe(w) {
    var parts = normalize(w.display).split('_');
    if (parts.length !== 2) return { expected: null, ruleId: '', note: '' };
    var before = parts[0], after = parts[1];
    var c = before.slice(-1), next = after.charAt(0);
    if (!c || !next) return { expected: null, ruleId: '', note: '' };
    if (IOTATED.indexOf(next) < 0) {
      return { expected: NOTHING, ruleId: '', note: 'Апостроф пишемо лише перед я, ю, є, ї' };
    }
    if (c === 'р') {
      var key = before + '_' + after;
      if (Object.prototype.hasOwnProperty.call(R_KNOWN, key)) {
        return R_KNOWN[key]
          ? { expected: APOS, ruleId: 'apostrophe-r', note: 'р у кінці складу' }
          : { expected: NOTHING, ruleId: 'apostrophe-no-soft-r', note: 'мʼякий р' };
      }
      return { expected: null, ruleId: 'apostrophe-r', note: 'Положення р у складі автоматично не визначити' };
    }
    if (LABIAL.indexOf(c) >= 0) {
      var p2 = before.slice(0, -1);
      var prev = p2.slice(-1);
      if (!prev || VOWELS.indexOf(prev) >= 0 || prev === 'р') {
        return { expected: APOS, ruleId: 'apostrophe-labial', note: prev === 'р' ? 'р перед губним не заважає' : 'губний після голосного' };
      }
      // перед губним — приголосний: або префікс (розвʼязати), або приголосний кореня (свято)
      if (p2.length > 1 && PREFIXES.indexOf(p2) >= 0) { // однолітерні з-, с- збігаються з коренем (свято)
        return { expected: APOS, ruleId: 'apostrophe-prefix', note: 'префікс + корінь на губний' };
      }
      return { expected: NOTHING, ruleId: 'apostrophe-no-cluster', note: 'приголосний кореня перед губним' };
    }
    if (VOWELS.indexOf(c) >= 0 || c === 'ь') {
      return { expected: NOTHING, ruleId: '', note: 'після голосного або ь апостроф не пишемо' };
    }
    if (PREFIXES.indexOf(before) >= 0) {
      return { expected: APOS, ruleId: 'apostrophe-prefix', note: 'префікс на твердий приголосний' };
    }
    return { expected: null, ruleId: '', note: '' };
  }

  // ---------- рівень 2: мʼякий знак (§ 26–27) ----------
  var CONS = 'бвгґджзклмнпрстфхцчшщ';
  function expectSoftSign(w) {
    var before = beforeGap(normalize(w.display)), after = afterGap(normalize(w.display));
    var c = before.slice(-1), n = after.charAt(0);
    if (!c) return { expected: null, ruleId: '', note: '' };
    if (n === 'о' && CONS.indexOf(c) >= 0) return { expected: 'ь', ruleId: 'soft-sign-o', note: 'мʼякий приголосний перед о' };
    if (c === 'н' && (/^[жчшщ]/.test(after) || /^(ськ|ств)/.test(after))) {
      return { expected: NOTHING, ruleId: 'soft-sign-no-n', note: 'н перед ж, ч, ш, щ, -ськ-, -ств-' };
    }
    if ('зсц'.indexOf(c) >= 0 && /^к/.test(after)) return { expected: 'ь', ruleId: 'soft-sign-suffix', note: 'суфікс -зьк-, -ськ-, -цьк-' };
    if (/[ео]н$/.test(before) && /^к/.test(after)) return { expected: 'ь', ruleId: 'soft-sign-suffix', note: 'суфікс -еньк-, -оньк-' };
    if ('бпвмфр'.indexOf(c) >= 0 && (!after || CONS.indexOf(n) >= 0)) {
      return { expected: NOTHING, ruleId: 'soft-sign-no-labial', note: 'губний або р у кінці складу' };
    }
    if (!after && 'дтзсцлн'.indexOf(c) >= 0) return { expected: 'ь', ruleId: 'soft-sign-end', note: 'мʼякий приголосний у кінці слова' };
    return { expected: null, ruleId: '', note: 'Мʼякість приголосного автоматично не визначити' };
  }

  // ---------- рівень 2: спрощення (§ 28) ----------
  var SIMPL_KEEP = ['кістлявий', 'пестливий', 'хвастливий', 'запʼястний', 'хворостняк', 'шістнадцять', 'шістсот',
    'баластний', 'компостний', 'контрастний', 'форпостний', 'аванпостний'];
  function expectSimplification(w) {
    var before = beforeGap(normalize(w.display)), after = afterGap(normalize(w.display));
    var c = before.slice(-1);
    // Виняток визначаємо за словом з т на місці пропуску, а не за full: так зіпсована відповідь не стає «винятком».
    var withT = before + 'т' + after;
    var keep = SIMPL_KEEP.some(function (k) { return withT.indexOf(k) === 0; });
    if ('сзж'.indexOf(c) < 0 || !c) return { expected: null, ruleId: '', note: '' };
    if (keep) return { expected: 'т', ruleId: 'simplification-exceptions', note: 'слово-виняток' };
    if (c === 'с' && /^ськ/.test(after)) return { expected: 'т', ruleId: 'simplification-exceptions', note: 'т перед -ськ- зберігається' };
    if (/^ну/.test(after)) return { expected: NOTHING, ruleId: 'simplification-skn', note: 'група зкн, скн' };
    if (/^[нл]/.test(after)) return { expected: NOTHING, ruleId: 'simplification-main', note: 'група ждн, здн, стн, стл' };
    return { expected: null, ruleId: '', note: '' };
  }

  // ---------- рівень 2: подвоєння (§ 29–30) ----------
  var DBL_PREFIXES = ['без', 'роз', 'від', 'під', 'над', 'об', 'в', 'з', 'перед', 'між'];
  var DBL_NO_LONG = ['кутя', 'попадя', 'свиня', 'третя', 'статей'];
  function expectDoubling(w) {
    var before = beforeGap(normalize(w.display)), after = afterGap(normalize(w.display));
    var ch = Array.from(normalize(w.answer));
    var letter = ch[0];
    if (!letter || ch.length > 2 || (ch.length === 2 && ch[0] !== ch[1])) return { expected: null, ruleId: '', note: '' };
    var dbl = letter + letter;
    if (DBL_NO_LONG.indexOf(before + letter + after) >= 0) return { expected: letter, ruleId: 'doubling-long-no', note: 'слово-виняток' };
    if (DBL_PREFIXES.indexOf(before + letter) >= 0 && after) return { expected: dbl, ruleId: 'doubling-prefix', note: 'префікс + корінь' };
    var v = VOWELS.indexOf(before.slice(-1)) >= 0;
    if (v && 'дтзсцлнжчш'.indexOf(letter) >= 0) {
      if (after === 'ь') return { expected: letter, ruleId: 'doubling-long-no', note: 'родовий множини на -нь' };
      if (/^[яюєі]/.test(after)) return { expected: dbl, ruleId: 'doubling-long', note: 'подовжений мʼякий приголосний між голосними' };
    }
    return { expected: null, ruleId: '', note: 'Межу кореня й суфікса автоматично не визначити' };
  }

  var EXPECT = { apostrophe: expectApostrophe, 'soft-sign': expectSoftSign, simplification: expectSimplification, doubling: expectDoubling };
  var RULE_TITLES_MORE = {
    'soft-sign-end': 'Ь у кінці слова й складу', 'soft-sign-o': 'Ь перед о', 'soft-sign-suffix': 'Ь у суфіксах',
    'soft-sign-no-n': 'Без ь: н перед ж, ч, ш, щ', 'soft-sign-no-cluster': 'Без ь між мʼякими приголосними',
    'soft-sign-no-labial': 'Без ь після губних і р',
    'simplification-main': 'Спрощення: ждн, здн, стн, стл', 'simplification-skn': 'Спрощення: зкн, скн',
    'simplification-exceptions': 'Без спрощення',
    'doubling-prefix': 'Префікс + корінь', 'doubling-suffix': 'Корінь + суфікс з н',
    'doubling-long': 'Подовження мʼяких приголосних', 'doubling-long-no': 'Без подовження'
  };
  Object.keys(RULE_TITLES_MORE).forEach(function (k) { RULE_TITLES[k] = RULE_TITLES_MORE[k]; });

  function ruleCheck(w) {
    var out = { verdict: 'unknown', ruleId: '', note: '' };
    if (!w || !Object.prototype.hasOwnProperty.call(EXPECT, w.topic)) return out;
    var ans = normalize(w.answer);
    if (ans === '-' || ans === '–') ans = NOTHING;
    if (w.topic === 'apostrophe' && ans === 'ь') {
      out.verdict = 'contradicts';
      out.note = 'Суперечить правилу: у темі «Апостроф» варіант «ь» не буває правильним — якщо це виняток, позначте його';
      return out;
    }
    var e = EXPECT[w.topic](w);
    out.ruleId = e.ruleId;
    if (!e.expected) { out.note = e.note; return out; }
    var title = RULE_TITLES[e.ruleId] || (w.paragraph || '');
    if (ans === e.expected) {
      out.verdict = 'match';
      out.note = 'Відповідає правилу «' + title + '»';
    } else if (w.isException === true || w.isException === 'TRUE') {
      out.verdict = 'exception';
      out.note = 'Виняток із правила «' + title + '»';
    } else {
      out.verdict = 'contradicts';
      out.note = 'Суперечить правилу «' + title + '» — якщо це виняток, позначте його';
    }
    return out;
  }

  // ---------- детектори орфограм (етап 10, § 9.11) ----------
  // Один інтерфейс для тексту й автоперевірки: detect(topicId, слово) знаходить місця орфограм теми в
  // правильно написаному слові — і з орфограмою (мʼята), і без неї (свято). Кожне місце перевіряється
  // тим самим ruleCheck (рівень 2), тож правила тем живуть в одному місці.
  // spot: { at, len, answer, ruleId?, explain? } — у слові s замість s.substr(at, len) стоїть пропуск.
  var IOTA_RE = /[яюєї]/;
  function apostropheSpots(s) {
    var out = [];
    for (var i = 1; i < s.length; i++) {
      if (s[i] === APOS && i < s.length - 1) out.push({ at: i, len: 1, answer: APOS });
      else if (IOTA_RE.test(s[i]) && (LABIAL + 'р').indexOf(s[i - 1]) >= 0) out.push({ at: i, len: 0, answer: NOTHING });
    }
    return out;
  }

  function softSignSpots(s) {
    var out = [];
    for (var i = 1; i < s.length; i++) {
      if (s[i] === 'ь') out.push({ at: i, len: 1, answer: 'ь' });
      else if (s[i] === 'й' && s[i + 1] === 'о' && VOWELS.indexOf(s[i - 1]) >= 0) {
        out.push({ at: i, len: 1, answer: 'й', ruleId: 'soft-sign-o', explain: 'Після голосного перед о пишемо й.' });
      } else if (s[i - 1] === 'н' && (/^[жчшщ]/.test(s.slice(i)) || /^(ськ|ств)/.test(s.slice(i)))) {
        out.push({ at: i, len: 0, answer: NOTHING });
      }
    }
    return out;
  }

  // Прикметники й іменники, де група ст/зд/жд + н/л спрощується; дієслова на -нути (тріск → тріснути).
  var SIMPL_ADJ = /^(н(ий|ій|а|е|і|ого|ому|им|их|ими|у|ю|ої|ою|о|ість|ості|ик|ика|ики|иця|евий|ева|еве|еві|евого)|лив)/;
  var SIMPL_VERB = /^ну(ти|тися|в|вся|ла|ло|ли|вши)$/;
  // Слова, які лише схожі на спрощення: т чи д тут ніколи не було (ясний, весна, гаснути).
  var SIMPL_STOP = ['ясн', 'красн', 'прісн', 'тісн', 'масн', 'рясн', 'весн', 'сосн', 'лісн', 'кисн', 'гасн', 'висн',
    'мисл', 'промисл', 'пасл', 'посл', 'смисл', 'числ', 'весл', 'масл', 'ремесл', 'русл', 'гусл', 'тесл', 'кресл'];
  function simplificationSpots(s) {
    var out = [];
    for (var i = 1; i < s.length - 1; i++) {
      var two = s.slice(i - 1, i + 1), next = s[i + 1];
      // Т або Д збереглися (текст правильний): кістлявий, шістнадцять, туристський.
      if ((two === 'ст' || two === 'зд' || two === 'жд') && (next === 'н' || next === 'л' || s.slice(i + 1, i + 4) === 'ськ')) {
        out.push({ at: i, len: 1, answer: s[i] });
        continue;
      }
      if ('сзж'.indexOf(s[i]) < 0) continue;
      var before = s.slice(0, i + 1), after = s.slice(i + 1);
      if (SIMPL_STOP.some(function (p) { return s.indexOf(p) >= 0; })) continue;
      if (s[i] === 'с' && SIMPL_VERB.test(after) && i >= 2) { out.push({ at: i + 1, len: 0, answer: NOTHING }); continue; }
      if (s[i] === 'з' && SIMPL_VERB.test(after) && /[ия]з$/.test(before)) { out.push({ at: i + 1, len: 0, answer: NOTHING }); continue; }
      if (!SIMPL_ADJ.test(after)) continue;
      // з і ж — лише в коренях, де справді був д: їзд (виїзний), тиждень (тижневий).
      if ((s[i] === 'з' && !/їз$/.test(before)) || (s[i] === 'ж' && !/тиж$/.test(before))) continue;
      if (s[i] === 'с' && i < 2) continue;
      out.push({ at: i + 1, len: 0, answer: NOTHING });
    }
    return out;
  }

  var DBL_LETTERS = 'бвгґджзклмнпрстфхцчшщ';
  function doublingSpots(s) {
    var out = [];
    for (var i = 0; i < s.length - 1; i++) {
      if (s[i] === s[i + 1] && DBL_LETTERS.indexOf(s[i]) >= 0) {
        var a = s.slice(i + 2);
        out.push({ at: i, len: 2, answer: s[i] + s[i],
          ruleId: s[i] === 'н' && /^(и|і|я|а|е|о|у)/.test(a) && i > 0 && VOWELS.indexOf(s[i - 1]) >= 0 && !/^[яюєі]$/.test(a.charAt(0)) ? 'doubling-suffix' : '' });
        i++;
      }
    }
    // Свідомо одна літера: кутя, свиня, статей; родовий множини на -ань (знань); -аний, -яний, -иний.
    var k = DBL_NO_LONG.indexOf(s) >= 0 ? s.search(/[аеиіоуяюєї][дтзсцлнжчш](?=[яюєі]|ей$)/) + 1 : 0;
    if (k > 0) out.push({ at: k, len: 1, answer: s[k] });
    else if (s.length >= 5 && /[ая]нь$/.test(s)) out.push({ at: s.length - 2, len: 1, answer: 'н' });
    else if (s.length >= 6 && /[аяиї]ний$/.test(s)) {
      out.push({ at: s.length - 3, len: 1, answer: 'н', explain: 'Одну н пишемо в суфіксах -ан-, -ян-, -ин- прикметників (деревʼяний, орлиний).' });
    }
    return out;
  }

  var SPOTS = { apostrophe: apostropheSpots, 'soft-sign': softSignSpots, simplification: simplificationSpots, doubling: doublingSpots };

  function hasDetector(topicId) { return Object.prototype.hasOwnProperty.call(SPOTS, topicId); }

  /**
   * Місця орфограм теми в правильно написаному слові. Повертає слова-кандидати з одним пропуском:
   * { topic, display, answer, options, full, ruleId, verdict, note, explain, isException }, найкращі першими:
   * спершу ті, де орфограму пишуть (ʼ, ь, нн), і ті, що відповідають правилу теми.
   */
  function detect(topicId, word) {
    if (!hasDetector(topicId)) return [];
    var full = String(word || '').replace(/['’`]/g, APOS).trim();
    var s = full.toLowerCase();
    if (!/^[а-щьюяєіїґʼ]+$/.test(s)) return [];
    var found = SPOTS[topicId](s).map(function (sp) {
      var display = full.slice(0, sp.at) + '_' + full.slice(sp.at + sp.len);
      var answer = sp.len ? full.substr(sp.at, sp.len) : NOTHING;
      if (answer !== NOTHING && answer.toLowerCase() !== sp.answer) answer = sp.answer;
      var w = { topic: topicId, display: display, answer: answer, full: full, options: optionsFor(topicId, answer, display) || [] };
      var rc = ruleCheck(w);
      // Текст — правильне джерело: розбіжність із загальним правилом означає виняток.
      if (rc.verdict === 'contradicts') { w.isException = true; rc = ruleCheck(w); }
      else w.isException = rc.ruleId === 'simplification-exceptions' || rc.ruleId === 'doubling-long-no' ||
        rc.ruleId === 'apostrophe-no-cluster' || rc.ruleId === 'apostrophe-no-soft-r' || rc.ruleId === 'soft-sign-no-n';
      w.ruleId = rc.ruleId || sp.ruleId || '';
      w.verdict = rc.verdict;
      w.note = rc.note;
      w.explain = sp.explain || '';
      // Винятки (кінський, свято) цікавіші за звичайні місця в тому самому слові.
      w.rank = w.isException && rc.verdict !== 'unknown' ? -1 : (answer === NOTHING ? 2 : 0) + (rc.verdict === 'match' || rc.verdict === 'exception' ? 0 : 1);
      return w;
    }).filter(function (w) { return w.options.length >= 2 && w.options.indexOf(w.answer) >= 0; });
    found.sort(function (a, b) { return a.rank - b.rank; });
    return found;
  }

  // ---------- рівень 3: словник (LanguageTool) ----------
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function batches(forms) {
    var res = [], cur = [], bytes = 0;
    forms.forEach(function (f) {
      var b = f.length * 6 + 6; // кирилиця в URL-кодуванні — до 6 байтів на літеру
      if (cur.length && (cur.length >= LT_MAX_FORMS || bytes + b > LT_MAX_BYTES)) {
        res.push(cur); cur = []; bytes = 0;
      }
      cur.push(f); bytes += b;
    });
    if (cur.length) res.push(cur);
    return res;
  }

  function requestBatch(list) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, LT_TIMEOUT_MS) : null;
    var init = { method: 'POST', body: new URLSearchParams({ text: list.join(LT_SEP), language: 'uk' }) };
    if (ctl) init.signal = ctl.signal;
    return fetch(LT_URL, init).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (timer) clearTimeout(timer);
      var starts = [], pos = 0, known = {};
      list.forEach(function (f) { starts.push(pos); pos += f.length + LT_SEP.length; });
      list.forEach(function (f) { known[f] = true; });
      (j.matches || []).forEach(function (m) {
        var t = m.rule && m.rule.issueType;
        if (IGNORED_ISSUES.indexOf(t) >= 0) return;
        var a = m.offset, b = m.offset + m.length;
        list.forEach(function (f, i) {
          if (a < starts[i] + f.length && b > starts[i]) known[f] = false;
        });
      });
      return known;
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  function dictionary(forms) {
    try {
      var seen = {}, uniq = [];
      (forms || []).forEach(function (f) {
        f = dictKey(f);
        if (f && !seen[f]) { seen[f] = true; uniq.push(f); }
      });
      var bs = batches(uniq), known = {}, chain = Promise.resolve();
      bs.forEach(function (list, i) {
        chain = chain.then(function () { return i ? sleep(LT_GAP_MS) : null; })
          .then(function () { return requestBatch(list); })
          .then(function (k) { Object.keys(k).forEach(function (f) { known[f] = k[f]; }); });
      });
      return chain.then(function () { return { ok: true, known: known }; }, function (e) {
        return { ok: false, error: (e && e.name === 'AbortError') ? 'Тайм-аут' : String((e && e.message) || e) };
      });
    } catch (e) {
      return Promise.resolve({ ok: false, error: String((e && e.message) || e) });
    }
  }

  function formsOf(w) {
    var wrong = [];
    (w.options || []).forEach(function (o) {
      if (o !== w.answer) wrong.push(fill(w.display, o));
    });
    return { right: w.full, wrong: wrong };
  }

  // ---------- усе разом ----------
  function check(words, ctx, opts) {
    var offline = !!(opts && opts.offline);
    var items = words.map(function (w) {
      return { w: w, st: structure(w, ctx), rc: ruleCheck(w) };
    });
    var all = [];
    items.forEach(function (it) {
      if (it.st.length) return;
      var f = formsOf(it.w);
      all.push(f.right);
      f.wrong.forEach(function (x) { all.push(x); });
    });
    var dictP = (offline || !all.length)
      ? Promise.resolve({ ok: false, error: offline ? 'Офлайн' : '' })
      : dictionary(all);
    return dictP.then(function (d) {
      return items.map(function (it) {
        var w = it.w, res = { id: w.id, autoCheck: 'manual', autoNote: '', ruleId: it.rc.ruleId || w.ruleId || '', verdict: it.rc.verdict };
        if (it.st.length) { res.autoNote = it.st.join('; '); return res; }
        if (!d.ok) { res.autoNote = 'Немає зʼєднання зі словником — перевірте вручну'; return res; }
        var f = formsOf(w), nk = dictKey(f.right);
        // trustRight: слово взяте з правильного тексту (§ 9.11) — словник лише підтверджує, що інші варіанти — помилки.
        if (!d.known[nk] && !(opts && opts.trustRight)) { res.autoNote = 'Словник не знає слова «' + f.right + '»'; return res; }
        for (var i = 0; i < f.wrong.length; i++) {
          if (d.known[dictKey(f.wrong[i])]) {
            res.autoNote = 'Варіант «' + f.wrong[i] + '» теж є в словнику — можливо, два правильні написання';
            return res;
          }
        }
        if (it.rc.verdict === 'contradicts') { res.autoNote = it.rc.note; return res; }
        res.autoCheck = 'ok';
        res.autoNote = it.rc.note || 'Словник підтвердив';
        return res;
      });
    });
  }

  P.wordcheck = {
    TEMPLATES: TEMPLATES, optionsFor: optionsFor, normalize: normalize, structure: structure,
    ruleCheck: ruleCheck, detect: detect, hasDetector: hasDetector, dictionary: dictionary, formsOf: formsOf, check: check,
    LT_CREDIT_HTML: LT_CREDIT_HTML
  };
})(window.Pravopys = window.Pravopys || {});
