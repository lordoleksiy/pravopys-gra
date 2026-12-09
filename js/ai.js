/*
 * ai.js — ШІ-помічник кабінету: генерує слова для теми через OpenRouter (https://openrouter.ai).
 * Ключ вводить вчитель; він зберігається лише в localStorage цього браузера й надсилається
 * тільки на openrouter.ai. Згенеровані слова далі проходять ту саму автоперевірку (wordcheck.js).
 */
(function (P) {
  'use strict';

  var URL = 'https://openrouter.ai/api/v1/chat/completions';
  var DEFAULT_MODEL = 'anthropic/claude-sonnet-5.5';
  var TIMEOUT_MS = 90000;
  var APOS = P.util.APOS, NOTHING = P.util.NOTHING;

  function key() { return String(P.store.get('ai.key', '') || ''); }
  function setKey(k) { if (k) P.store.set('ai.key', String(k).trim()); else P.store.remove('ai.key'); }
  function model() { return String(P.store.get('ai.model', '') || P.content.cfg().aiModel || DEFAULT_MODEL); }
  function setModel(m) { if (m && m !== (P.content.cfg().aiModel || DEFAULT_MODEL)) P.store.set('ai.model', m); else P.store.remove('ai.model'); }
  function maskedKey() { var k = key(); return k ? k.slice(0, 8) + '…' + k.slice(-4) : ''; }

  function prompt(topic, count, wish) {
    var rules = P.content.rulesOf(topic.id);
    var tpl = P.wordcheck.TEMPLATES[topic.id];
    var have = P.content.wordsOf(topic.id).map(function (w) { return w.full; });
    return [
      'Ти — помічник вчителя української мови 5 класу. Підготуй слова для вправи «встав пропущену орфограму»',
      'за чинним «Українським правописом» 2019 року.',
      '',
      'ТЕМА: «' + topic.title + '»' + (topic.paragraphs ? ' (' + topic.paragraphs + ')' : ''),
      rules.length ? 'ПРАВИЛА ТЕМИ (ruleId — назва — текст — §):\n' + rules.map(function (r) {
        return '- ' + r.id + ' — ' + r.title + ' — ' + r.text + ' — ' + r.paragraph;
      }).join('\n') : 'Правил у темі ще немає: ruleId лишай порожнім, § бери з правопису.',
      'УЖЕ Є (не повторюй): ' + (have.length ? have.join(', ') : 'немає'),
      '',
      'ЗРОБИ: ' + count + ' нових слів, з них 30–40 % — винятки чи складні випадки (isException true).',
      wish ? 'ПОБАЖАННЯ ВЧИТЕЛЯ: ' + wish : '',
      '',
      'ВИМОГИ:',
      '1. Лише загальновживані слова, відомі 10–11-річному учню. Жодних сумнівних чи подвійних написань.',
      '2. display — слово з рівно одним «_» на місці орфограми; підстановка answer у display дає full.',
      '3. options — 2 або 3 варіанти, answer серед них; «' + NOTHING + '» означає «нічого не писати».' +
        (tpl ? ' Для цієї теми варіанти задає сайт, тож options можна не вказувати.' : ''),
      '4. Апостроф — лише символ ʼ (U+02BC).',
      '5. explanation — до 15 слів, просто, з правилом; paragraph — § правопису, напр. «§ 7».',
      '6. ruleId — лише з наведеного списку правил або порожньо.',
      '7. emoji — одне емоджі (Unicode 13 або старше), що ілюструє ЗНАЧЕННЯ слова, а не написання; для абстрактних слів — порожній рядок.',
      '',
      'Відповідай ЛИШЕ JSON без пояснень:',
      '{"words":[{"full":"мʼята","display":"м_ята","answer":"ʼ","options":["ʼ","' + NOTHING + '","ь"],' +
        '"ruleId":"","paragraph":"§ 7","isException":false,"emoji":"🌿","explanation":"Після губного м перед я пишемо апостроф."}]}'
    ].filter(function (s) { return s !== ''; }).join('\n');
  }

  function fixApos(s) { return String(s == null ? '' : s).replace(/['’`]/g, APOS).trim(); }

  /** Витягає JSON з відповіді моделі (навіть якщо його обгорнуто в ```json). */
  function parseJson(text) {
    var t = String(text || ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('ШІ відповів не у форматі JSON. Спробуйте ще раз.');
    var j = JSON.parse(t.slice(a, b + 1));
    if (!j || !Array.isArray(j.words)) throw new Error('ШІ не повернув список слів. Спробуйте ще раз.');
    return j.words;
  }

  /** Сирий запис моделі → слово у форматі Таблиці (без id). */
  function toWord(x, topic) {
    var answer = fixApos(x.answer);
    if (!answer || answer === '-' || answer === '–' || /^нічого$/i.test(answer)) answer = NOTHING;
    var tpl = P.wordcheck.optionsFor(topic.id, answer, fixApos(x.display));
    var opts = tpl || (Array.isArray(x.options) ? x.options : String(x.options || '').split('|')).map(function (o) {
      o = fixApos(o);
      return (!o || o === '-' || o === '–') ? NOTHING : o;
    }).filter(Boolean);
    var ruleId = String(x.ruleId || '').trim();
    if (ruleId && !(P.content.rule(ruleId) && P.content.rule(ruleId).topic === topic.id)) ruleId = '';
    var rule = ruleId && P.content.rule(ruleId);
    return {
      id: '', topic: topic.id, display: fixApos(x.display), options: opts, answer: answer, full: fixApos(x.full),
      ruleId: ruleId, paragraph: String(x.paragraph || (rule && rule.paragraph) || topic.paragraphs || '').trim(),
      isException: x.isException === true || /^(true|так)$/i.test(String(x.isException)),
      explanation: String(x.explanation || '').trim(), emoji: P.util.cleanEmoji(x.emoji).value
    };
  }

  /** Один запит до OpenRouter; повертає текст відповіді моделі. */
  function chat(text, temperature) {
    var k = key();
    if (!k) return Promise.reject(new Error('Вставте ключ OpenRouter.'));
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl && setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    return fetch(URL, {
      method: 'POST',
      signal: ctrl ? ctrl.signal : undefined,
      headers: {
        'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json',
        'HTTP-Referer': location.origin + location.pathname, 'X-Title': 'Pravopys-gra'
      },
      body: JSON.stringify({
        model: model(), temperature: temperature, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: text }]
      })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) throw new Error('OpenRouter не прийняв ключ. Перевірте його на вкладці «Налаштування».');
        if (r.status === 402) throw new Error('На рахунку OpenRouter закінчились кошти.');
        if (!r.ok) throw new Error('OpenRouter: ' + ((j.error && j.error.message) || 'HTTP ' + r.status));
        var msg = j.choices && j.choices[0] && j.choices[0].message;
        if (timer) clearTimeout(timer);
        return String((msg && msg.content) || '');
      });
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw new Error(e && e.name === 'AbortError' ? 'ШІ не відповів вчасно. Спробуйте ще раз.' : 'Немає зʼєднання з openrouter.ai.');
    });
  }

  /** Запит до OpenRouter. Повертає масив слів (ще без автоперевірки). */
  function generate(topicId, count, wish) {
    var topic = P.content.topic(topicId);
    if (!topic) return Promise.reject(new Error('Оберіть тему.'));
    return chat(prompt(topic, count, wish), 0.4).then(parseJson).then(function (list) {
      var seen = {};
      P.content.wordsOf(topicId).forEach(function (w) { seen[P.wordcheck.normalize(w.full)] = 1; });
      return list.map(function (x) { return toWord(x || {}, topic); }).filter(function (w) {
        var n = P.wordcheck.normalize(w.full);
        if (!n || seen[n]) return false;
        seen[n] = 1;
        return true;
      });
    });
  }

  /** 4–6 емоджі до слова (ТЗ § 9.5, п. 6). Надсилається лише саме слово. */
  function suggestEmoji(full) {
    var text = [
      'Запропонуй 6 різних емоджі, які ілюструють ЗНАЧЕННЯ українського слова «' + String(full || '').trim() + '» для учня 5 класу.',
      'Лише емоджі з Unicode 13 або старших версій, по одному в елементі масиву. Нічого, що підказує написання (літер, цифр-підказок).',
      'Відповідай ЛИШЕ JSON без пояснень: {"emoji":["🌿","🍃"]}'
    ].join('\n');
    return chat(text, 0.7).then(function (t) {
      var a = t.indexOf('{'), b = t.lastIndexOf('}');
      var j = a >= 0 && b > a ? JSON.parse(t.slice(a, b + 1)) : null;
      var seen = {}, out = [];
      ((j && j.emoji) || []).forEach(function (e) {
        var v = P.util.cleanEmoji(e).value;
        if (v && !seen[v]) { seen[v] = 1; out.push(v); }
      });
      if (!out.length) throw new Error('ШІ не запропонував емоджі. Спробуйте ще раз або введіть своє.');
      return out.slice(0, 6);
    });
  }

  P.ai = {
    DEFAULT_MODEL: DEFAULT_MODEL, key: key, setKey: setKey, model: model, setModel: setModel, maskedKey: maskedKey,
    generate: generate, suggestEmoji: suggestEmoji, prompt: prompt, toWord: toWord
  };
})(window.Pravopys = window.Pravopys || {});
