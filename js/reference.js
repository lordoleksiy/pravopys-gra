/*
 * reference.js — довідник теми (#/topic/:id) і колекція карток винятків (#/collection).
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;

  function notFound(setScreen) {
    setScreen('stub',
      '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a><h1 class="bar-title">Тему не знайдено</h1></header>' +
      '<div class="card notice"><p>Такої теми немає в контенті. Можливо, її прибрали з Таблиці.</p></div>' +
      '<p><a class="btn btn-primary" href="#/">На головну</a></p>');
  }

  function renderTopic(el, topicId, setScreen) {
    var t = P.content.topic(topicId);
    if (!t) { notFound(setScreen); return; }
    var ui = P.ui;
    var rules = P.content.rulesOf(t.id);
    var exceptions = P.content.wordsOf(t.id).filter(function (w) { return w.isException; });
    var quiz = P.content.canQuiz(t.id);

    var rulesHtml = rules.map(function (r) {
      var hasIllus = ui.hasSprite('rule-' + r.id);
      return '<article class="card rule">' +
        '<div class="rule-head">' + (hasIllus ? ui.illus('rule-' + r.id, r.id, t.hex, 'rule-illus') : '') +
        '<h2 class="rule-title">' + esc(r.title) + '</h2>' + ui.paraBadge(r.paragraph) + '</div>' +
        '<p class="rule-text">' + esc(r.text) + '</p>' +
        (r.examples.length ? '<ul class="examples">' + r.examples.map(function (e) {
          return '<li>' + ui.highlightExample(e) + '</li>';
        }).join('') + '</ul>' : '') +
        '</article>';
    }).join('') || '<div class="card notice"><p>Для цієї теми ще немає правил.</p></div>';

    var exHtml = exceptions.length ? '<section class="section" aria-labelledby="ex-h">' +
      '<h2 id="ex-h" class="section-title">Винятки й пастки</h2><ul class="ex-list">' +
      exceptions.map(function (w) {
        return '<li class="card ex"><span class="ex-word">' + ui.wordFull(w) + '</span>' +
          '<span class="ex-why">' + esc(w.explanation) + '</span>' + ui.paraBadge(w.paragraph) +
          (w.admitted ? '' : '<span class="chip chip-warn" title="Слово ще не перевірене вчителем">не перевірено</span>') +
          '</li>';
      }).join('') + '</ul></section>' : '';

    var aq = P.game.activeQuiz();
    var quizBtn = aq && aq.key === 'topic:' + t.id
      ? '<a class="btn btn-primary btn-mode" href="' + P.game.quizHref(aq) + '">Продовжити контрольну<small>' +
        aq.answers.length + ' з ' + aq.words.length + '</small></a>'
      : quiz.ok
      ? '<a class="btn btn-primary btn-mode" href="#/play/quiz/' + encodeURIComponent(t.id) + '">Контрольна<small>оцінка вчителю</small></a>'
      : '<button class="btn btn-primary btn-mode" type="button" disabled aria-describedby="quiz-hint">Контрольна<small>оцінка вчителю</small></button>';
    var weak = P.progress.weak();
    var weakN = P.content.wordsOf(t.id).filter(function (w) { return weak[w.id]; }).length;
    var fixLink = weakN ? '<a class="dock-fix" href="#/play/fix/' + encodeURIComponent(t.id) + '">Виправ помилки: ' +
      weakN + ' ' + P.ui.plural(weakN, 'слово', 'слова', 'слів') + ' →</a>' : '';
    var quizHint = quiz.ok ? '' :
      '<p id="quiz-hint" class="dock-hint">Контрольна стане доступною, коли в темі буде ≥ ' + quiz.need +
      ' перевірених слів (зараз ' + quiz.have + ').</p>';

    setScreen('topic',
      '<header class="topic-head" style="' + ui.topicStyle(t) + '">' +
      '<a class="back back-on" href="#/" aria-label="На головну">←</a>' +
      ui.topicIllus(t, 'head-illus') +
      '<div><h1 class="topic-title">' + esc(t.title) + '</h1>' +
      (t.paragraphs ? '<span class="chip chip-on">' + esc(t.paragraphs) + '</span>' : '') +
      ' <span class="topic-stars">' + ui.starsHtml(P.progress.stars(t.id)) + '</span></div></header>' +
      '<section class="section rules" aria-label="Правила" style="' + ui.topicStyle(t) + '">' + rulesHtml + '</section>' +
      '<div style="' + ui.topicStyle(t) + '">' + exHtml + '</div>' +
      '<div class="dock-space"></div>' +
      '<nav class="dock" aria-label="Почати гру">' + fixLink + quizHint +
      '<div class="dock-row"><a class="btn btn-milk btn-mode" href="#/play/training/' + encodeURIComponent(t.id) + '">Тренування<small>без оцінки</small></a>' +
      quizBtn + '</div></nav>');
  }

  function renderCollection(el, setScreen) {
    var ui = P.ui;
    var have = P.progress.collection();
    var groups = P.content.topics().map(function (t) {
      var ex = P.content.wordsOf(t.id).filter(function (w) { return w.isException; });
      if (!ex.length) return '';
      var opened = ex.filter(function (w) { return have[w.id]; }).length;
      return '<section class="section" style="' + ui.topicStyle(t) + '">' +
        '<h2 class="section-title">' + esc(t.title) + ' <span class="chip">' + opened + ' / ' + ex.length + '</span></h2>' +
        '<div class="cards">' + ex.map(function (w) {
          if (!have[w.id]) {
            return '<div class="ccard ccard-closed" aria-label="Закрита картка"><span>?</span></div>';
          }
          return '<article class="ccard ccard-open">' +
            (w.emoji ? '<span class="ccard-emoji" aria-hidden="true">' + esc(w.emoji) + '</span>' : '') +
            '<span class="ccard-word">' + ui.wordFull(w) + '</span>' +
            '<span class="ccard-why">' + esc(w.explanation) + '</span>' + ui.paraBadge(w.paragraph) + '</article>';
        }).join('') + '</div></section>';
    }).join('');

    setScreen('collection',
      '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a><h1 class="bar-title">Колекція</h1></header>' +
      '<p class="lead">Правильно відповідай на слова-винятки в іграх — і картки відкриватимуться.</p>' +
      (groups || '<div class="card notice"><p>Поки що немає слів-винятків.</p></div>'));
  }

  P.reference = { renderTopic: renderTopic, renderCollection: renderCollection };
})(window.Pravopys = window.Pravopys || {});
