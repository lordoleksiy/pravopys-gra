/*
 * textsource.js — матеріал для контрольної з тексту підручника чи диктанту (ТЗ § 9.11, етап 10).
 * Без ШІ й без мережі: текст ділиться на слова, детектори орфограм (wordcheck.detect — ті самі правила,
 * що в автоперевірці) знаходять місця орфограм, з кожного слова робиться кандидат у форматі Таблиці.
 * Залежить лише від P.wordcheck; дані Таблиці (наявні слова, правила, теми) передаються через ctx.
 */
(function (P) {
  'use strict';

  var MAX_CHARS = 3000;
  var MAX_CANDS = 40; // ліміт LanguageTool на одну перевірку (§ 9.6)
  var APOS = (P.util && P.util.APOS) || 'ʼ';
  var WORD_RE = /[А-ЩЬЮЯЄІЇҐа-щьюяєіїґʼ]+/g;

  /** Текст → слова по порядку; слово на початку речення пишеться з малої (крім слів з великої всередині). */
  function words(text) {
    var t = String(text || '').slice(0, MAX_CHARS).replace(/['’`]/g, APOS);
    var out = [], m;
    WORD_RE.lastIndex = 0;
    while ((m = WORD_RE.exec(t))) {
      var w = m[0].replace(new RegExp('^' + APOS + '+|' + APOS + '+$', 'g'), '');
      if (w.length < 2) continue;
      var head = t.slice(0, m.index).replace(/[\s«»"„“”(\[—–-]+$/, '');
      var start = !head || /[.!?…:\n]$/.test(head);
      // Слово з великої на початку речення — звичайне слово; ВСІ ВЕЛИКІ (заголовок) — теж.
      if ((start && w.slice(1) === w.slice(1).toLowerCase()) || (w.length > 1 && w === w.toUpperCase())) w = w.toLowerCase();
      out.push(w);
    }
    return out;
  }

  function key(s) { return String(s || '').replace(/['’`]/g, APOS).trim().toLowerCase(); }

  /**
   * Кандидати з тексту для вибраних тем.
   * ctx: { existing(topicId) -> [word] (наявні слова теми), rule(id) -> правило, topic(id) -> тема }
   * Результат: { cands: [нові слова без id], reused: [id наявних слів], topics: [теми з детектором],
   *              skipped: [теми без детектора], found: кількість слів з орфограмами, truncated: true, якщо
   *              нових більше за MAX_CANDS, tooLong: true, якщо текст обрізано }
   */
  function extract(text, topicIds, ctx) {
    ctx = ctx || {};
    var wc = P.wordcheck;
    var topics = (topicIds || []).filter(function (t) { return wc.hasDetector(t); });
    var skipped = (topicIds || []).filter(function (t) { return !wc.hasDetector(t); });
    var list = words(text);
    var have = {};
    topics.forEach(function (t) {
      have[t] = {};
      ((ctx.existing && ctx.existing(t)) || []).forEach(function (w) { have[t][key(w.full)] = w.id; });
    });
    var cands = [], reused = [], seen = {}, found = 0, truncated = false;
    list.forEach(function (word) {
      topics.forEach(function (t) {
        var k = t + '|' + key(word);
        if (seen[k]) return;
        seen[k] = true;
        if (have[t][key(word)]) { found++; if (reused.indexOf(have[t][key(word)]) < 0) reused.push(have[t][key(word)]); return; }
        var spot = wc.detect(t, word)[0];
        if (!spot) return;
        found++;
        if (cands.length >= MAX_CANDS) { truncated = true; return; }
        cands.push(toWord(spot, ctx));
      });
    });
    return { cands: cands, reused: reused, topics: topics, skipped: skipped, found: found, truncated: truncated,
      tooLong: String(text || '').length > MAX_CHARS };
  }

  /** Місце орфограми → слово у форматі Таблиці (без id), як з форми «Додати слово» чи з ШІ. */
  function toWord(spot, ctx) {
    var rule = spot.ruleId && ctx.rule ? ctx.rule(spot.ruleId) : null;
    if (rule && rule.topic && rule.topic !== spot.topic) rule = null;
    var topic = ctx.topic ? ctx.topic(spot.topic) : null;
    var paragraph = (rule && rule.paragraph) || (topic && String(topic.paragraphs || '').split(/[,–-]/)[0].trim()) || '';
    var explanation = spot.explain || (rule && rule.text) || ('Так пишемо за правилом ' + (paragraph || 'правопису') + '.');
    return {
      id: '', topic: spot.topic, display: spot.display, options: spot.options.slice(), answer: spot.answer, full: spot.full,
      ruleId: rule ? rule.id : '', paragraph: paragraph, isException: !!spot.isException, explanation: explanation, emoji: ''
    };
  }

  P.textSource = { MAX_CHARS: MAX_CHARS, MAX_CANDS: MAX_CANDS, words: words, extract: extract };
})(window.Pravopys = window.Pravopys || {});
