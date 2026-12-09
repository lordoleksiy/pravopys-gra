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

  /** Текст відповіді: content буває рядком, масивом частин або null (тоді — у reasoning). */
  function messageText(msg) {
    if (!msg) return '';
    var c = msg.content;
    if (Array.isArray(c)) c = c.map(function (p) { return typeof p === 'string' ? p : (p && p.text) || ''; }).join('');
    c = String(c || '');
    if (c.indexOf('{') < 0 && typeof msg.reasoning === 'string') c = msg.reasoning;
    return c;
  }

  /** Один запит до OpenRouter; повертає { text, finish }. */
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
      // Міркування моделі не потрібні: інакше вони з'їдають ліміт, і content приходить порожнім.
      body: JSON.stringify({
        model: model(), temperature: temperature, max_tokens: 16000,
        reasoning: { effort: 'low', exclude: true }, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: text }]
      })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (timer) clearTimeout(timer);
        if (r.status === 401) throw new Error('OpenRouter не прийняв ключ. Перевірте його на вкладці «Налаштування».');
        if (r.status === 402) throw new Error('На рахунку OpenRouter закінчились кошти.');
        if (!r.ok || j.error) throw new Error('OpenRouter: ' + ((j.error && j.error.message) || 'HTTP ' + r.status));
        var ch = j.choices && j.choices[0];
        return { text: messageText(ch && ch.message), finish: (ch && (ch.finish_reason || ch.native_finish_reason)) || '' };
      });
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw new Error(e && e.name === 'AbortError' ? 'ШІ не відповів вчасно. Спробуйте ще раз.' : 'Немає зʼєднання з openrouter.ai.');
    });
  }

  /** JSON-об'єкт з тексту моделі (також з ```json … ```), або null. */
  function extractJson(text) {
    var t = String(text || '').replace(/```(?:json)?/gi, ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
  }

  /**
   * Запит, що має повернути JSON, який проходить valid(j). Невдалу відповідь повторюємо один раз;
   * якщо й друга невдала — помилка з причиною (обрізано за лімітом, порожньо, початок відповіді).
   */
  function askJson(text, temperature, valid) {
    function once() {
      return chat(text, temperature).then(function (r) {
        var j = extractJson(r.text);
        return { j: j && valid(j) ? j : null, r: r };
      });
    }
    return once().then(function (x) { return x.j ? x : once(); }).then(function (x) {
      if (x.j) return x.j;
      var why = x.r.finish === 'length' ? 'відповідь обрізано за лімітом довжини'
        : !x.r.text.trim() ? 'відповідь порожня' : 'початок відповіді: «' + x.r.text.trim().slice(0, 80) + '…»';
      throw new Error('ШІ відповів не у форматі JSON (' + why + '). Спробуйте ще раз або іншу модель у «Налаштуваннях».');
    });
  }

  /** Запит до OpenRouter. Повертає масив слів (ще без автоперевірки). */
  function generate(topicId, count, wish) {
    var topic = P.content.topic(topicId);
    if (!topic) return Promise.reject(new Error('Оберіть тему.'));
    return askJson(prompt(topic, count, wish), 0.4, function (j) { return Array.isArray(j.words); }).then(function (j) {
      var list = j.words;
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

  /* ---------- нова тема з ШІ (ТЗ § 9.7) ---------- */

  // Орфограма, яку грають усі жанри (§ 4.1): літери (до 3), апостроф або «нічого».
  var ORTHO_RE = /^[А-ЩЬЮЯЄІЇҐа-щьюяєіїґʼ]{1,3}$/;

  /**
   * Чому слово не годиться для жанрів «Обери правильно», «Знайди помилку», «Впиши літеру», «Швидкий раунд».
   * Порожній масив — годиться.
   */
  function genreProblems(w) {
    var bad = [], opts = w.options || [];
    opts.forEach(function (o) {
      if (o !== NOTHING && !ORTHO_RE.test(o)) bad.push('варіант «' + o + '» не можна вписати (лише 1–3 літери, ʼ або «нічого»)');
    });
    var seen = {};
    opts.forEach(function (o) { if (seen[o]) bad.push('варіант «' + o + '» повторюється'); seen[o] = 1; });
    opts.forEach(function (o) {
      if (o !== w.answer && String(w.display).replace('_', o === NOTHING ? '' : o) === w.full) bad.push('неправильний варіант «' + o + '» дає те саме слово');
    });
    return bad;
  }

  function topicPrompt(title, wish) {
    var have = P.content.topics().map(function (t) { return t.title; });
    var colors = Object.keys(P.content.PALETTE);
    return [
      'Ти — методист з української мови для 5 класу. Підготуй нову тему для вебтренажера орфографії',
      'за чинним «Українським правописом» 2019 року.',
      '',
      'ТЕМА: «' + String(title).trim() + '»',
      wish ? 'ПОБАЖАННЯ ВЧИТЕЛЯ: ' + wish : '',
      'ТЕМИ, ЯКІ ВЖЕ Є: ' + have.join(', '),
      '',
      'МЕХАНІКА ГРИ (усі жанри працюють на тих самих словах):',
      '- «Обери правильно»: слово з пропуском, учень обирає з 2–3 варіантів;',
      '- «Знайди помилку»: серед трьох слів теми одне написане неправильним варіантом;',
      '- «Впиши літеру»: учень сам вводить пропущене з клавіатури телефона.',
      'Тому в кожному слові рівно ОДНА орфограма, і кожен варіант — це 1–3 літери, апостроф ʼ або «' + NOTHING + '» (нічого не писати).',
      'Регістр — теж варіант: для великої букви варіанти «Д» і «д».',
      'Якщо тема не вміщається в таку механіку (пунктуація, розбір речення, разом/окремо/через дефіс, наголос),',
      'поверни {"reject":"<коротке пояснення українською для вчителя>"} і нічого більше.',
      '',
      'ЗРОБИ:',
      '1. topic: title (до 30 знаків), color — одне з: ' + colors.join(', ') + ', paragraphs — § правопису (напр. «§ 49–50»).',
      '2. rules: 2–4 правила. key — r1, r2…; title — до 5 слів; text — одне просте речення для 10–11-річного учня;',
      '   examples — 3–4 приклади; paragraph — точний § правопису. Ніколи не вигадуй §: якщо не певен — найближчий загальний §.',
      '3. words: 16 слів, з них 30–40 % винятків чи складних випадків (isException true). Лише загальновживані слова без подвійних написань.',
      '   full — слово; display — те саме слово з «_» на місці орфограми; answer — правильний варіант; options — 2–3 варіанти з answer;',
      '   підстановка будь-якого іншого варіанта має давати НЕправильне написання; rule — key правила;',
      '   explanation — до 15 слів з правилом; paragraph — §; emoji — одне емоджі (Unicode 13 або старше) до ЗНАЧЕННЯ слова або "".',
      '4. Апостроф — лише символ ʼ (U+02BC).',
      '',
      'Відповідай ЛИШЕ JSON без пояснень:',
      '{"topic":{"title":"Велика буква","color":"violet","paragraphs":"§ 49–50"},',
      ' "rules":[{"key":"r1","title":"Імена людей","text":"Імена та прізвища людей пишемо з великої букви.","examples":["Тарас","Оксана"],"paragraph":"§ 49"}],',
      ' "words":[{"full":"Тарас","display":"_арас","answer":"Т","options":["Т","т"],"rule":"r1","paragraph":"§ 49","isException":false,"emoji":"👦","explanation":"Імʼя людини пишемо з великої букви."}]}'
    ].filter(function (s) { return s !== ''; }).join('\n');
  }

  /**
   * «Нова тема з ШІ»: { topic, rules, words } з новими id (ще не записано в Таблицю й без автоперевірки).
   * Тему, що не вміщається в механіку гри, ШІ відхиляє — тоді помилка з його поясненням.
   */
  function generateTopic(title, wish) {
    title = String(title || '').trim();
    if (!title) return Promise.reject(new Error('Введіть назву теми.'));
    return askJson(topicPrompt(title, wish), 0.4, function (j) {
      return !!j.reject || (!!j.topic && Array.isArray(j.rules) && Array.isArray(j.words));
    }).then(function (j) {
      if (j && j.reject) throw new Error('Ця тема не підходить для гри: ' + String(j.reject).trim());
      if (!j || !j.topic || !Array.isArray(j.rules) || !Array.isArray(j.words)) throw new Error('ШІ не повернув тему, правила й слова. Спробуйте ще раз.');
      var colors = Object.keys(P.content.PALETTE);
      var topic = {
        id: P.util.newId('topics'), title: String(j.topic.title || title).trim().slice(0, 40),
        color: colors.indexOf(j.topic.color) >= 0 ? j.topic.color : colors[Math.floor(Math.random() * colors.length)],
        paragraphs: String(j.topic.paragraphs || '').trim()
      };
      var keyToId = {};
      var rules = j.rules.slice(0, 4).map(function (r) {
        var id = P.util.newId('rules');
        if (r && r.key) keyToId[String(r.key)] = id;
        var ex = Array.isArray(r.examples) ? r.examples : String(r.examples || '').split(';');
        return {
          id: id, topic: topic.id, title: String(r.title || '').trim(), text: String(r.text || '').trim(),
          examples: ex.map(fixApos).filter(Boolean), paragraph: String(r.paragraph || topic.paragraphs).trim()
        };
      }).filter(function (r) { return r.text; });
      if (!rules.length) throw new Error('ШІ не дав правил теми. Спробуйте ще раз.');
      var seen = {};
      var words = j.words.map(function (x) {
        var w = toWord(x || {}, topic);
        w.ruleId = keyToId[String((x && (x.rule || x.ruleId)) || '')] || '';
        if (!w.paragraph) w.paragraph = (rules.filter(function (r) { return r.id === w.ruleId; })[0] || rules[0]).paragraph;
        return w;
      }).filter(function (w) {
        var k = fixApos(w.full);
        if (!k || seen[k]) return false;
        seen[k] = 1;
        return true;
      });
      return { topic: topic, rules: rules, words: words };
    });
  }

  /** 4–6 емоджі до слова (ТЗ § 9.5, п. 6). Надсилається лише саме слово. */
  function suggestEmoji(full) {
    var text = [
      'Запропонуй 6 різних емоджі, які ілюструють ЗНАЧЕННЯ українського слова «' + String(full || '').trim() + '» для учня 5 класу.',
      'Лише емоджі з Unicode 13 або старших версій, по одному в елементі масиву. Нічого, що підказує написання (літер, цифр-підказок).',
      'Відповідай ЛИШЕ JSON без пояснень: {"emoji":["🌿","🍃"]}'
    ].join('\n');
    return askJson(text, 0.7, function (j) { return Array.isArray(j.emoji); }).then(function (j) {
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
    generate: generate, suggestEmoji: suggestEmoji, prompt: prompt, toWord: toWord,
    generateTopic: generateTopic, topicPrompt: topicPrompt, genreProblems: genreProblems
  };
})(window.Pravopys = window.Pravopys || {});
