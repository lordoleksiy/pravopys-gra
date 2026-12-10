/*
 * google.js — робочий простір вчителя в його Google Диску (ТЗ § 7).
 * Вантажиться й виконується ТІЛЬКИ на #/teacher; гра учня від нього не залежить.
 *
 * Вхід: Google Identity Services, модель токена, єдиний scope drive.file.
 * Токен живе лише в пам'яті сторінки. Ключів і секретів немає.
 *
 * ensure() — одна ідемпотентна процедура для «Підключити Google Диск»,
 * «Продовжити» після збою і «Перевірити все»: кожен крок спершу шукає
 * ресурс (appProperties, потім точна назва серед файлів застосунку)
 * і створює лише відсутній (ТЗ § 7.6).
 */
(function (P) {
  'use strict';

  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var DRIVE = 'https://www.googleapis.com/drive/v3';
  var SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  var FORMS = 'https://forms.googleapis.com/v1/forms';
  var MIME = {
    folder: 'application/vnd.google-apps.folder',
    sheet: 'application/vnd.google-apps.spreadsheet',
    form: 'application/vnd.google-apps.form'
  };
  var NAMES = {
    folder: 'Правопис-гра',
    content: 'Правопис-гра — контент',
    results: 'Правопис-гра — результати',
    roster: 'Правопис-гра — Класи'
  };
  // Поля Форми результатів (ТЗ § 9.3): ключ → назва питання.
  // Поля зі старих Форм (room, team) лишаються у Формі, але гра їх не заповнює.
  var FIELDS = [
    ['name', 'Імʼя'], ['className', 'Клас'], ['topic', 'Тема'], ['quiz', 'Контрольна'], ['mode', 'Режим'],
    ['attempt', 'Спроба'], ['score', 'Оцінка'], ['correct', 'Правильних'], ['total', 'Усього слів'],
    ['mistakes', 'Помилки'], ['check', 'Код перевірки'], ['version', 'Версія контенту'],
    ['words', 'Слова контрольної'], ['status', 'Стан'], ['leaves', 'Виходів зі сторінки'],
    ['rosterKey', 'Відбиток імені зі списку класу'],
    ['room', 'Код кімнати'], ['team', 'Команда']
  ];
  var LEGACY_FIELDS = { room: 1, team: 1 };
  var FIELD_DESC = 'Поле гри: ';           // опис питання = «Поле гри: name» — так поле знаходиться, навіть якщо назву змінили
  var SHEET_TABS = ['topics', 'rules', 'words', 'tests', 'Інструкція', 'settings', 'roster'];
  var HIDDEN_TABS = { settings: 1, roster: 1 };

  /* ---------- вхід ---------- */

  // Токен (~1 год) зберігається в localStorage, щоб перезавантаження сторінки не вимагало входу знову.
  // Після закінчення — вхід одним кліком без екрана згоди (login_hint). «Вийти» стирає все.
  var saved = P.store.get('teacher.auth', null) || {};
  var token = saved.token || null, tokenExp = +saved.exp || 0, hint = saved.hint || '';
  var tokenClient = null, gisLoading = null;
  if (token && Date.now() >= tokenExp) token = null;

  function saveAuth() {
    if (!token && !hint) { P.store.remove('teacher.auth'); return; }
    P.store.set('teacher.auth', { token: token || '', exp: token ? tokenExp : 0, hint: hint });
  }
  function setHint(email) { if (email && email !== hint) { hint = email; saveAuth(); } }

  function clientId() { return P.content.cfg().googleClientId; }

  /** Причина, чому кабінет недоступний на цій сторінці, або ''. */
  function unavailableReason() {
    if (location.protocol === 'file:') {
      return 'Кабінет працює лише з адреси сайту (https://…) — Google не дозволяє вхід зі сторінки, відкритої з файлу. Гра з файлу працює повністю.';
    }
    if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      return 'Кабінет працює лише через https://.';
    }
    if (!/\.apps\.googleusercontent\.com$/.test(clientId())) {
      return 'Розробник ще не вписав googleClientId у config.js (docs/DEPLOY.md, крок 3). Гра працює, кабінет — ні.';
    }
    return '';
  }

  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () {
        gisLoading = null;
        reject(new Error('Не вдалося завантажити вхід Google (accounts.google.com). Перевірте інтернет або блокувальник реклами.'));
      };
      document.head.appendChild(s);
    });
    return gisLoading;
  }

  function policyMessage() {
    return 'Схоже, адміністратор шкільного акаунта Google Workspace блокує сторонні застосунки. ' +
      'Увійдіть особистим акаунтом Gmail або попросіть адміністратора дозволити застосунок з Client ID ' +
      clientId() + ' (Адмін-консоль → Безпека → Доступ і керування даними → Елементи керування API).';
  }

  function authError(code, detail) {
    var msg;
    if (/admin_policy|org_internal|restricted|policy/i.test(code + ' ' + (detail || ''))) msg = policyMessage();
    else if (code === 'popup_closed') msg = 'Вікно входу закрито. Спробуйте ще раз.';
    else if (code === 'popup_failed_to_open') msg = 'Браузер заблокував вікно входу. Дозвольте спливні вікна для цього сайту.';
    else if (code === 'access_denied') msg = 'Доступ не надано. Без нього сайт не може створити файли у вашому Диску.';
    else msg = 'Вхід не вдався: ' + code + (detail ? ' (' + detail + ')' : '');
    var e = new Error(msg);
    e.code = code;
    return e;
  }

  /** Відкриває вікно входу Google. Повертає Promise, який виконується після отримання токена. */
  function signIn() {
    var why = unavailableReason();
    if (why) return Promise.reject(new Error(why));
    return loadGis().then(function () {
      return new Promise(function (resolve, reject) {
        var cfg = {
          client_id: clientId(),
          scope: SCOPE,
          callback: function (resp) {
            if (resp.error) { reject(authError(resp.error, resp.error_description)); return; }
            if (!google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
              reject(authError('access_denied', 'не надано доступ до файлів застосунку'));
              return;
            }
            token = resp.access_token;
            tokenExp = Date.now() + (parseInt(resp.expires_in, 10) || 3600) * 1000 - 60000;
            saveAuth();
            resolve();
          },
          error_callback: function (e) { reject(authError((e && e.type) || 'unknown', e && e.message)); }
        };
        if (hint) cfg.login_hint = hint;
        tokenClient = google.accounts.oauth2.initTokenClient(cfg);
        tokenClient.requestAccessToken({ prompt: '' });
      });
    });
  }

  function signedIn() { return !!token && Date.now() < tokenExp; }

  /** «Вийти»: відкликає доступ сайту. Файли лишаються в Диску. */
  function signOut() {
    var t = token;
    token = null; tokenExp = 0; hint = '';
    saveAuth();
    return new Promise(function (resolve) {
      if (!t || !(window.google && google.accounts && google.accounts.oauth2)) { resolve(); return; }
      try { google.accounts.oauth2.revoke(t, function () { resolve(); }); } catch (e) { resolve(); }
      setTimeout(resolve, 3000);
    });
  }

  /* ---------- REST ---------- */

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function api(method, url, body, attempt) {
    if (!signedIn()) {
      var ex = new Error('Сеанс входу завершився. Увійдіть ще раз.');
      ex.code = 'auth';
      return Promise.reject(ex);
    }
    var opt = { method: method, headers: { Authorization: 'Bearer ' + token } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(url, opt).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : {}; } catch (e) { j = { raw: t.slice(0, 200) }; }
        if (r.ok) return j;
        var msg = (j && j.error && j.error.message) || ('HTTP ' + r.status);
        var reason = j && j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason || '';
        if ((r.status === 429 || r.status >= 500) && (attempt || 0) < 2) {
          return sleep(1500 * ((attempt || 0) + 1)).then(function () { return api(method, url, body, (attempt || 0) + 1); });
        }
        var err = new Error(msg);
        err.status = r.status;
        err.reason = reason;
        if (r.status === 401) { token = null; saveAuth(); err.code = 'auth'; err.message = 'Сеанс входу завершився. Увійдіть ще раз.'; }
        if (r.status === 403 && /admin|policy|domain|organization/i.test(msg + reason)) err.message = policyMessage() + ' (' + msg + ')';
        throw err;
      });
    }, function () {
      throw new Error('Немає зʼєднання з Google. Перевірте інтернет.');
    });
  }

  function q(s) { return encodeURIComponent(s); }

  /* ---------- пошук простору (ТЗ § 7.2) ---------- */

  function listFiles(query) {
    var url = DRIVE + '/files?q=' + q(query) + '&orderBy=createdTime desc&pageSize=50' +
      '&fields=' + q('files(id,name,mimeType,appProperties,createdTime,parents)');
    return api('GET', url).then(function (r) { return r.files || []; });
  }

  function byRole(role) {
    return listFiles("appProperties has { key='pravopys' and value='1' } and appProperties has { key='role' and value='" +
      role + "' } and trashed = false");
  }

  /** Файли застосунку з точною назвою, ще без appProperties (створення перервалось між кроками). */
  function untagged(name, mime) {
    return listFiles("name = '" + name.replace(/'/g, "\\'") + "' and mimeType = '" + mime + "' and trashed = false")
      .then(function (files) {
        return files.filter(function (f) { return !(f.appProperties && f.appProperties.pravopys === '1'); });
      });
  }

  function tag(id, role, folderId, extra) {
    return api('GET', DRIVE + '/files/' + id + '?fields=parents').then(function (cur) {
      var parents = (cur.parents || []).filter(function (p) { return p !== folderId; });
      var props = { pravopys: '1', role: role };
      Object.keys(extra || {}).forEach(function (k) { props[k] = extra[k]; });
      var url = DRIVE + '/files/' + id + '?fields=id' +
        (folderId && (cur.parents || []).indexOf(folderId) < 0 ? '&addParents=' + q(folderId) : '') +
        (folderId && parents.length ? '&removeParents=' + q(parents.join(',')) : '');
      return api('PATCH', url, { appProperties: props });
    });
  }

  /** Знаходить простір. Повертає { folderId, contentId, formId, settings, warnings } (поля можуть бути порожні). */
  function find() {
    return Promise.all([byRole('folder'), byRole('content'), byRole('results')]).then(function (r) {
      var ws = { folderId: '', contentId: '', formId: '', settings: null, warnings: [], filled: false };
      if (r[0].length) ws.folderId = r[0][0].id;
      if (r[1].length) {
        ws.contentId = r[1][0].id;
        ws.filled = !!(r[1][0].appProperties && r[1][0].appProperties.filled === '1');
      }
      var forms = r[2];
      if (!ws.contentId) { ws.formId = forms.length ? forms[0].id : ''; return ws; }
      return readSettings(ws.contentId).then(function (s) {
        ws.settings = s;
        var ref = s && s.formId && forms.filter(function (f) { return f.id === s.formId; })[0];
        ws.formId = ref ? ref.id : (forms.length ? forms[0].id : '');
        return ws;
      }, function () {
        ws.formId = forms.length ? forms[0].id : '';
        return ws;
      });
    });
  }

  function readSettings(sheetId) {
    return api('GET', SHEETS + '/' + sheetId + '/values/' + q('settings!A1:B60')).then(function (r) {
      var s = P.content.parseSettings(r.values || []);
      return Object.keys(s).length ? s : null;
    }, function (e) {
      if (e.status === 400 || e.status === 404) return null; // листа немає
      throw e;
    });
  }

  function account() {
    return api('GET', DRIVE + '/about?fields=' + q('user(displayName,emailAddress)')).then(function (r) {
      setHint(r.user && r.user.emailAddress);
      return r.user || {};
    });
  }

  /* ---------- Таблиця вчителя (ТЗ § 7.2, § 9.1) ---------- */

  function cellValue(v) {
    if (v === true) return 'TRUE';
    if (v === false) return 'FALSE';
    return v == null ? '' : String(v);
  }

  // Рядки-зразки (example = TRUE): показують формат, гра їх ігнорує. Вбудований контент не копіюється.
  var EXAMPLES = {
    topics: [{ id: 't-zrazok', title: 'Велика буква', color: 'violet', illustration: '', order: '10', paragraphs: '§ 49', example: true }],
    rules: [{ id: 'r-zrazok', topic: 't-zrazok', title: 'Імена з великої', text: 'Імена людей пишемо з великої букви.',
      examples: 'Оксана; Тарас', paragraph: '§ 49', example: true }],
    words: [{ id: 'w-zrazok', topic: 'apostrophe', display: 'сім_я', options: 'ʼ | — | ь', answer: 'ʼ', full: 'сімʼя',
      ruleId: 'apostrophe-labial', paragraph: '§ 7', isException: false,
      explanation: 'Після губного м перед я пишемо апостроф.', emoji: '👨‍👩‍👧', autoCheck: '', autoNote: '', verified: false, verifiedAt: '', example: true }],
    tests: [{ id: 'q-zrazok', title: 'Апостроф (зразок)', topics: 'apostrophe', wordIds: '', size: '12', genre: 'choose', className: '5-А',
      createdAt: '', example: true }]
  };

  function sheetRows(kind) {
    var fields = P.content.FIELDS[kind];
    return [fields.slice()].concat(EXAMPLES[kind].map(function (o) {
      return fields.map(function (f) { return cellValue(o[f]); });
    }));
  }

  function instructionRows() {
    return [
      ['Ваші власні слова, теми й контрольні для «Правопис-гри»'],
      [''],
      ['Вбудовані теми й слова живуть на сайті й оновлюються самі — тут їх немає. Відкривати цю Таблицю не обовʼязково: слова й контрольні додаються в кабінеті вчителя.'],
      [''],
      ['Кілька слів: кабінет → «Слова» → «Додати слово». Автоперевірка запуститься сама.'],
      ['Контрольна: кабінет → «Контрольні» → «Нова контрольна».'],
      ['Багато слів: кабінет → «Слова» → «Згенерувати з ШІ» (потрібен ключ OpenRouter). Слова проходять автоперевірку, ви обираєте, що додати.'],
      ['Рядки, вставлені сюди вручну: кабінет → «Слова» → «Перевірити всі».'],
      [''],
      ['Правила'],
      ['• Рядки з example = TRUE — зразки, гра їх ігнорує.'],
      ['• emoji — одне емоджі до слова або порожньо. Змінити його зручніше в кабінеті: «Слова» → емоджі біля слова.'],
      ['• Видаляти слова, теми й контрольні можна в кабінеті; відновити — лише через історію версій цієї Таблиці.'],
      ['• Апостроф — лише ʼ (U+02BC). Символи \' і ’ сайт замінить сам, але покаже попередження.'],
      ['• У display рівно один «_»; варіанти в options — через «|»; «—» означає «нічого не писати».'],
      ['• color теми — одна з назв: blue, green, orange, violet, red, teal.'],
      ['• genre контрольної: choose — «Обери правильно», spot — «Знайди помилку», type — «Впиши літеру».'],
      ['• До контрольної потрапляють лише слова з autoCheck = ok або verified = TRUE.'],
      ['• Рядок заголовків і лист settings не змінюйте: settings заповнює кабінет («Перевірити все» відновить його).']
    ];
  }

  function gridCol(sheetId, col) {
    return { sheetId: sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 };
  }

  function listRule(values) {
    return { condition: { type: 'ONE_OF_LIST', values: values.map(function (v) { return { userEnteredValue: v }; }) },
      showCustomUi: true, strict: false };
  }

  function rangeRule(ref) {
    return { condition: { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: ref }] }, showCustomUi: true, strict: false };
  }

  var DATA_TABS = ['topics', 'rules', 'words', 'tests'];

  function sheetsMeta(id) {
    return api('GET', SHEETS + '/' + id + '?fields=' + q('sheets(properties(sheetId,title,index),protectedRanges(protectedRangeId))'));
  }

  /** Додає відсутні листи (наприклад tests у Таблиці за ТЗ 2.0). Повертає { gid, prot, extra, added }. */
  function ensureTabs(id) {
    return sheetsMeta(id).then(function (ss) {
      var have = {};
      (ss.sheets || []).forEach(function (s) { have[s.properties.title] = s; });
      var add = SHEET_TABS.filter(function (t) { return !have[t]; });
      var extra = (ss.sheets || []).filter(function (s) { return SHEET_TABS.indexOf(s.properties.title) < 0; });
      var p = add.length ? api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: add.map(function (t) {
        return { addSheet: { properties: { title: t, hidden: !!HIDDEN_TABS[t] } } };
      }) }).then(function () { return sheetsMeta(id); }) : Promise.resolve(ss);
      return p.then(function (s2) {
        var gid = {}, prot = 0;
        (s2.sheets || []).forEach(function (s) {
          gid[s.properties.title] = s.properties.sheetId;
          prot += (s.protectedRanges || []).length;
        });
        return { gid: gid, prot: prot, extra: extra, added: add };
      });
    });
  }

  /** Нова Таблиця: листи, текстовий формат, заголовки й зразки, списки, захист. Повторний виклик безпечний. */
  function fillContent(id) {
    return ensureTabs(id).then(function (o) {
      var gid = o.gid, reqs = [];
      SHEET_TABS.forEach(function (t) {
        reqs.push({ repeatCell: { range: { sheetId: gid[t] }, cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
          fields: 'userEnteredFormat.numberFormat' } });
      });
      DATA_TABS.concat(['settings']).forEach(function (t) {
        reqs.push({ repeatCell: { range: { sheetId: gid[t], startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } });
        reqs.push({ updateSheetProperties: { properties: { sheetId: gid[t], gridProperties: { frozenRowCount: 1 } },
          fields: 'gridProperties.frozenRowCount' } });
      });
      Object.keys(HIDDEN_TABS).forEach(function (t) {
        reqs.push({ updateSheetProperties: { properties: { sheetId: gid[t], hidden: true }, fields: 'hidden' } });
      });
      // Випадаючі списки (ТЗ § 9.1): topic (вбудовані + власні), color, TRUE/FALSE. Нестрогі — лише підказка.
      var F = P.content.FIELDS;
      var builtinTopics = ((P.bundled && P.bundled.topics) || []).map(function (t) { return t.id; });
      reqs.push({ setDataValidation: { range: gridCol(gid.topics, F.topics.indexOf('color')), rule: listRule(Object.keys(P.content.PALETTE)) } });
      reqs.push({ setDataValidation: { range: gridCol(gid.rules, F.rules.indexOf('topic')), rule: listRule(builtinTopics.concat(['(власна тема — id з листа topics)'])) } });
      reqs.push({ setDataValidation: { range: gridCol(gid.words, F.words.indexOf('topic')), rule: listRule(builtinTopics.concat(['(власна тема — id з листа topics)'])) } });
      reqs.push({ setDataValidation: { range: gridCol(gid.words, F.words.indexOf('autoCheck')), rule: listRule(['ok', 'manual']) } });
      reqs.push({ setDataValidation: { range: gridCol(gid.tests, F.tests.indexOf('genre')), rule: listRule(['choose', 'spot', 'type']) } });
      ['isException', 'verified', 'example'].forEach(function (f) {
        reqs.push({ setDataValidation: { range: gridCol(gid.words, F.words.indexOf(f)), rule: listRule(['TRUE', 'FALSE']) } });
      });
      ['topics', 'rules', 'tests'].forEach(function (t) {
        reqs.push({ setDataValidation: { range: gridCol(gid[t], F[t].indexOf('example')), rule: listRule(['TRUE', 'FALSE']) } });
      });
      if (!o.prot) {
        DATA_TABS.forEach(function (t) {
          reqs.push({ addProtectedRange: { protectedRange: { range: { sheetId: gid[t], startRowIndex: 0, endRowIndex: 1 },
            description: 'Заголовки — не змінюйте, інакше гра не прочитає лист', warningOnly: true } } });
        });
        reqs.push({ addProtectedRange: { protectedRange: { range: { sheetId: gid.settings },
          description: 'Заповнює кабінет вчителя', warningOnly: true } } });
      }
      // Порожній «Аркуш1» нової Таблиці прибираємо.
      o.extra.forEach(function (s) { reqs.push({ deleteSheet: { sheetId: s.properties.sheetId } }); });
      SHEET_TABS.forEach(function (t, i) {
        reqs.push({ updateSheetProperties: { properties: { sheetId: gid[t], index: i }, fields: 'index' } });
      });
      return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: reqs });
    }).then(function () {
      return api('POST', SHEETS + '/' + id + '/values:batchClear', { ranges: DATA_TABS.concat(["'Інструкція'"]) });
    }).then(function () {
      return api('POST', SHEETS + '/' + id + '/values:batchUpdate', {
        valueInputOption: 'RAW',
        data: DATA_TABS.map(function (t) { return { range: t + '!A1', values: sheetRows(t) }; })
          .concat([{ range: "'Інструкція'!A1", values: instructionRows() }])
      });
    });
  }

  /** Таблиця за ТЗ 2.0: додати лист tests із заголовками, не чіпаючи даних вчителя. */
  function upgradeContent(id) {
    return ensureTabs(id).then(function (o) {
      var notes = [];
      if (o.added.indexOf('settings') >= 0) notes.push('лист settings відновлено');
      if (o.added.indexOf('tests') < 0) return notes;
      return api('POST', SHEETS + '/' + id + '/values:batchUpdate', {
        valueInputOption: 'RAW', data: [{ range: 'tests!A1', values: sheetRows('tests') }]
      }).then(function () {
        return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: [
          { repeatCell: { range: { sheetId: o.gid.tests }, cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
            fields: 'userEnteredFormat.numberFormat' } },
          { repeatCell: { range: { sheetId: o.gid.tests, startRowIndex: 0, endRowIndex: 1 },
            cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
          { updateSheetProperties: { properties: { sheetId: o.gid.tests, gridProperties: { frozenRowCount: 1 } },
            fields: 'gridProperties.frozenRowCount' } }
        ] });
      }).then(function () { notes.push('додано лист контрольних'); return notes; });
    });
  }

  /* ---------- запис у Таблицю з кабінету (ТЗ § 5.8) ---------- */

  function colName(i) {
    var s = '';
    i++;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  /** Читає лист: { header: [...], rows: [[...]] } (rows без заголовка, rows[i] — рядок i + 2). */
  function readTab(id, tab, retried) {
    return api('GET', SHEETS + '/' + id + '/values/' + q(tab + '!A1:AZ5000')).then(function (r) {
      var v = r.values || [];
      return { header: (v[0] || []).map(function (h) { return String(h).trim(); }), rows: v.slice(1) };
    }, function (e) {
      // Старa Таблиця без потрібного листа (наприклад tests): додаємо відсутні листи й читаємо ще раз.
      if (!retried && e && e.status === 400 && /Unable to parse range/i.test(e.message || '') && SHEET_TABS.indexOf(tab) >= 0) {
        return upgradeContent(id).then(function () { return readTab(id, tab, true); });
      }
      throw e;
    });
  }

  /** Заголовок листа з усіма потрібними стовпцями (відсутні дописуються в кінець). */
  function ensureHeader(id, tab, data) {
    var fields = P.content.FIELDS[tab], header = data.header.slice();
    var lower = header.map(function (h) { return h.toLowerCase(); });
    var missing = fields.filter(function (f) { return lower.indexOf(f.toLowerCase()) < 0; });
    if (!missing.length) return Promise.resolve(header);
    header = header.concat(missing);
    return api('PUT', SHEETS + '/' + id + '/values/' + q(tab + '!A1') + '?valueInputOption=RAW',
      { range: tab + '!A1', majorDimension: 'ROWS', values: [header] }).then(function () { return header; });
  }

  function rowFor(header, obj, prev) {
    return header.map(function (h, i) {
      var key = null;
      Object.keys(obj).forEach(function (k) { if (k.toLowerCase() === h.toLowerCase()) key = k; });
      return key ? cellValue(obj[key]) : (prev && prev[i] != null ? prev[i] : '');
    });
  }

  /** Додає рядки в кінець листа одним записом. Повертає номер першого доданого рядка. */
  function appendRows(id, tab, objs) {
    return readTab(id, tab).then(function (data) {
      return ensureHeader(id, tab, data).then(function (header) {
        var rowNum = data.rows.length + 2;
        return api('PUT', SHEETS + '/' + id + '/values/' + q(tab + '!A' + rowNum) + '?valueInputOption=RAW',
          { range: tab + '!A' + rowNum, majorDimension: 'ROWS', values: objs.map(function (o) { return rowFor(header, o); }) })
          .then(function () { return rowNum; });
      });
    });
  }

  function appendRow(id, tab, obj) { return appendRows(id, tab, [obj]); }

  /**
   * Додає рядки в кілька листів одним записом values:batchUpdate (нова тема з ШІ: topics, rules, words).
   * byTab — { tab: [obj, …] }.
   */
  function appendToTabs(id, byTab) {
    var tabs = Object.keys(byTab).filter(function (t) { return byTab[t] && byTab[t].length; });
    return Promise.all(tabs.map(function (t) {
      return readTab(id, t).then(function (data) {
        return ensureHeader(id, t, data).then(function (header) { return { tab: t, header: header, next: data.rows.length + 2 }; });
      });
    })).then(function (list) {
      return api('POST', SHEETS + '/' + id + '/values:batchUpdate', {
        valueInputOption: 'RAW',
        data: list.map(function (x) {
          return { range: x.tab + '!A' + x.next, majorDimension: 'ROWS', values: byTab[x.tab].map(function (o) { return rowFor(x.header, o); }) };
        })
      });
    });
  }

  /**
   * Оновлює рядок із цим id (номер рядка — лише підказка: вчитель міг вставити рядки).
   * Змінює лише передані поля.
   */
  function updateById(id, tab, recId, patch) {
    return readTab(id, tab).then(function (data) {
      var idCol = data.header.map(function (h) { return h.toLowerCase(); }).indexOf('id');
      var idx = -1;
      data.rows.forEach(function (r, i) { if (idx < 0 && String(r[idCol] || '').trim() === recId) idx = i; });
      if (idx < 0) throw new Error('Рядок «' + recId + '» не знайдено в листі ' + tab + '. Оновіть сторінку.');
      return ensureHeader(id, tab, data).then(function (header) {
        var rowNum = idx + 2;
        return api('PUT', SHEETS + '/' + id + '/values/' + q(tab + '!A' + rowNum + ':' + colName(header.length - 1) + rowNum) + '?valueInputOption=RAW',
          { range: tab + '!A' + rowNum + ':' + colName(header.length - 1) + rowNum, majorDimension: 'ROWS',
            values: [rowFor(header, patch, data.rows[idx])] })
          .then(function () { return rowNum; });
      });
    });
  }

  /** Кілька оновлень одного листа одним читанням: patches = { id: patch }. */
  function updateMany(id, tab, patches) {
    return readTab(id, tab).then(function (data) {
      return ensureHeader(id, tab, data).then(function (header) {
        var idCol = header.map(function (h) { return h.toLowerCase(); }).indexOf('id');
        var updates = [];
        data.rows.forEach(function (r, i) {
          var p = patches[String(r[idCol] || '').trim()];
          if (!p) return;
          var range = tab + '!A' + (i + 2) + ':' + colName(header.length - 1) + (i + 2);
          updates.push({ range: range, majorDimension: 'ROWS', values: [rowFor(header, p, r)] });
        });
        if (!updates.length) return 0;
        return api('POST', SHEETS + '/' + id + '/values:batchUpdate', { valueInputOption: 'RAW', data: updates })
          .then(function () { return updates.length; });
      });
    });
  }

  /**
   * Видалення рядків за id (ТЗ § 9.8): ids = { words: [...], rules: [...], topics: [...], tests: [...] }.
   * Номери рядків шукаються заново (вчитель міг вставляти рядки), усе видаляється одним batchUpdate.
   * Повертає кількість видалених рядків.
   */
  function deleteByIds(id, ids) {
    var tabs = Object.keys(ids || {}).filter(function (t) { return ids[t] && ids[t].length; });
    if (!tabs.length) return Promise.resolve(0);
    return Promise.all([sheetsMeta(id)].concat(tabs.map(function (t) { return readTab(id, t); }))).then(function (r) {
      var gid = {}, reqs = [];
      (r[0].sheets || []).forEach(function (s) { gid[s.properties.title] = s.properties.sheetId; });
      tabs.forEach(function (t, k) {
        var data = r[k + 1], want = {};
        ids[t].forEach(function (x) { want[x] = 1; });
        var idCol = data.header.map(function (h) { return h.toLowerCase(); }).indexOf('id');
        if (idCol < 0 || gid[t] == null) return;
        var rows = [];
        data.rows.forEach(function (row, i) { if (want[String(row[idCol] || '').trim()]) rows.push(i + 1); });
        rows.sort(function (a, b) { return b - a; }); // знизу вгору, щоб індекси не зсувались
        rows.forEach(function (ix) {
          reqs.push({ deleteDimension: { range: { sheetId: gid[t], dimension: 'ROWS', startIndex: ix, endIndex: ix + 1 } } });
        });
      });
      if (!reqs.length) return 0;
      return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: reqs }).then(function () { return reqs.length; });
    });
  }

  /* ---------- прибирання копії вбудованого контенту (простори за ТЗ 2.0, § 7.2) ---------- */

  var COMPARE = {
    topics: ['title', 'color', 'illustration', 'order', 'paragraphs'],
    rules: ['topic', 'title', 'text', 'examples', 'paragraph'],
    // options не порівнюємо: у ТЗ 2.1 вбудовані слова отримали третій варіант, тож стара копія відрізняється саме тут.
    words: ['topic', 'display', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation']
  };

  function normCell(f, v) {
    var s = cellValue(v).trim().replace(/['’]/g, 'ʼ');
    if (f === 'options') return P.content.parseOptions(s).join('|');
    if (f === 'answer' && (s === '-' || s === '–')) return '—';
    if (f === 'isException') return P.util.parseBool(s) ? 'TRUE' : 'FALSE';
    if (f === 'examples') return s.split(';').map(function (x) { return x.trim(); }).filter(Boolean).join(';');
    if (f === 'order') { var n = parseFloat(s); return isFinite(n) ? String(n) : s; }
    return s;
  }

  /**
   * Видаляє рядки з id вбудованого контенту, якщо вчитель їх не змінював;
   * змінені отримують новий id і стають власними словами (слова — на автоперевірку).
   * Повертає { removed, kept }.
   */
  function cleanupBundled(id) {
    var res = { removed: 0, kept: 0 };
    return sheetsMeta(id).then(function (ss) {
      var gid = {};
      (ss.sheets || []).forEach(function (s) { gid[s.properties.title] = s.properties.sheetId; });
      // Слова першими: якщо видалити правило раніше, змінене слово може лишитися без правила.
      return ['words', 'rules', 'topics'].reduce(function (chain, kind) {
        return chain.then(function () {
          if (gid[kind] == null) return null;
          var builtin = {};
          ((P.bundled && P.bundled[kind]) || []).forEach(function (o) { builtin[o.id] = o; });
          return readTab(id, kind).then(function (data) {
            var lower = data.header.map(function (h) { return h.toLowerCase(); });
            var col = function (f) { return lower.indexOf(f.toLowerCase()); };
            var del = [], patches = {};
            data.rows.forEach(function (r, i) {
              var rid = String(r[col('id')] || '').trim(), b = builtin[rid];
              if (!b) return;
              var same = COMPARE[kind].every(function (f) {
                return col(f) < 0 || normCell(f, r[col(f)]) === normCell(f, b[f]);
              });
              if (same) del.push(i + 1); // 0-based індекс рядка в листі (заголовок — 0)
              else {
                var p = { id: P.util.newId(kind) };
                if (kind === 'words') { p.autoCheck = ''; p.autoNote = ''; p.verified = 'FALSE'; }
                patches[rid] = p;
              }
            });
            var keep = Object.keys(patches).length;
            res.kept += keep;
            res.removed += del.length;
            var p = keep ? updateMany(id, kind, patches) : Promise.resolve();
            return p.then(function () {
              if (!del.length) return null;
              // Знизу вгору, щоб індекси не зсувались.
              del.sort(function (a, b) { return b - a; });
              return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: del.map(function (ix) {
                return { deleteDimension: { range: { sheetId: gid[kind], dimension: 'ROWS', startIndex: ix, endIndex: ix + 1 } } };
              }) });
            });
          });
        });
      }, Promise.resolve());
    }).then(function () { return res; });
  }

  /* ---------- список класу (ТЗ § 9.10) ---------- */

  var ROSTER_HEAD = ['className', 'order', 'lastName', 'firstName', 'key'];

  /** Закрита Таблиця «Класи» (без permissions.create — бачить лише вчитель). Повертає id або ''. */
  function rosterSheet(ws, create) {
    return byRole('roster').then(function (f) {
      if (f.length) return f[0].id;
      return untagged(NAMES.roster, MIME.sheet).then(function (u) {
        if (u.length) return tag(u[0].id, 'roster', ws.folderId).then(function () { return u[0].id; });
        if (!create) return '';
        return api('POST', SHEETS, { properties: { title: NAMES.roster, locale: 'uk_UA' }, sheets: [{ properties: { title: 'classes' } }] })
          .then(function (r) { return tag(r.spreadsheetId, 'roster', ws.folderId).then(function () { return r.spreadsheetId; }); });
      });
    });
  }

  function rosterList(data) {
    var h = data.header.map(function (x) { return x.toLowerCase(); });
    return data.rows.map(function (r) {
      var o = {};
      ROSTER_HEAD.forEach(function (f) { var i = h.indexOf(f.toLowerCase()); o[f] = i >= 0 ? String(r[i] || '').trim() : ''; });
      o.order = parseInt(o.order, 10) || 0;
      return o;
    }).filter(function (o) { return o.className && o.key; });
  }

  /** Усі учні всіх класів: [{ className, order, lastName, firstName, key }]. */
  function readRoster(ws) {
    return rosterSheet(ws, false).then(function (id) {
      return id ? readTab(id, 'classes').then(rosterList) : [];
    });
  }

  /**
   * Замінює список класу cls (students = [{ lastName, firstName, key }]; [] — видалити клас)
   * у закритій Таблиці «Класи» і відбитки в прихованому листі roster відкритої Таблиці.
   * Повертає новий повний список.
   */
  function saveClass(ws, cls, students) {
    var nc = P.roster.normClass(cls), sheetId = '';
    return rosterSheet(ws, true).then(function (id) {
      sheetId = id;
      return readTab(id, 'classes').catch(function () { return { header: [], rows: [] }; });
    }).then(function (data) {
      var full = rosterList(data).filter(function (o) { return P.roster.normClass(o.className) !== nc; })
        .concat(students.map(function (s, i) {
          return { className: cls, order: i + 1, lastName: s.lastName, firstName: s.firstName, key: s.key };
        }));
      var rows = [ROSTER_HEAD].concat(full.map(function (o) { return ROSTER_HEAD.map(function (f) { return String(o[f]); }); }));
      return api('POST', SHEETS + '/' + sheetId + '/values:batchClear', { ranges: ['classes'] }).then(function () {
        return api('PUT', SHEETS + '/' + sheetId + '/values/' + q('classes!A1') + '?valueInputOption=RAW',
          { range: 'classes!A1', majorDimension: 'ROWS', values: rows });
      }).then(function () {
        return ensureTabs(ws.contentId);
      }).then(function () {
        return api('POST', SHEETS + '/' + ws.contentId + '/values:batchClear', { ranges: ['roster'] });
      }).then(function () {
        var pub = [['className', 'key']].concat(full.map(function (o) { return [o.className, o.key]; }));
        return api('PUT', SHEETS + '/' + ws.contentId + '/values/' + q('roster!A1') + '?valueInputOption=RAW',
          { range: 'roster!A1', majorDimension: 'ROWS', values: pub });
      }).then(function () { return full; });
    });
  }

  /* ---------- Форма результатів ---------- */

  function fieldKeyOf(item) {
    var d = String(item.description || '');
    if (d.indexOf(FIELD_DESC) === 0) return d.slice(FIELD_DESC.length).trim();
    var t = String(item.title || '').trim().toLowerCase().replace(/['’]/g, 'ʼ');
    for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i][1].toLowerCase() === t) return FIELDS[i][0];
    return '';
  }

  /** { key: questionId } для полів гри у Формі. */
  function questionMap(form) {
    var map = {};
    (form.items || []).forEach(function (it) {
      var k = fieldKeyOf(it);
      var qid = it.questionItem && it.questionItem.question && it.questionItem.question.questionId;
      if (k && qid && !map[k]) map[k] = qid;
    });
    return map;
  }

  function getForm(id) {
    return api('GET', FORMS + '/' + id).catch(function (e) {
      if (e.status === 404 || e.status === 403) return null; // Форму видалено або вона не наша
      throw e;
    });
  }

  /** Поля, збір email вимкнено, опубліковано, доступ «будь-хто з посиланням може відповідати». */
  function configureForm(form) {
    var map = questionMap(form);
    var missing = FIELDS.filter(function (f) { return !map[f[0]] && !LEGACY_FIELDS[f[0]]; });
    var reqs = [];
    if (!form.settings || form.settings.emailCollectionType !== 'DO_NOT_COLLECT') {
      reqs.push({ updateSettings: { settings: { emailCollectionType: 'DO_NOT_COLLECT' }, updateMask: 'emailCollectionType' } });
    }
    var base = (form.items || []).length;
    missing.forEach(function (f, i) {
      reqs.push({ createItem: { item: { title: f[1], description: FIELD_DESC + f[0],
        questionItem: { question: { required: false, textQuestion: { paragraph: false } } } }, location: { index: base + i } } });
    });
    var p = reqs.length
      ? api('POST', FORMS + '/' + form.formId + ':batchUpdate', { requests: reqs, includeFormInResponse: true })
        .then(function (r) { return r.form || getForm(form.formId); })
      : Promise.resolve(form);
    return p.then(function (f) {
      // За документацією Forms API форма, створена через API, без цього не приймає відповідей — викликаємо завжди.
      return api('POST', FORMS + '/' + f.formId + ':setPublishSettings', {
        publishSettings: { publishState: { isPublished: true, isAcceptingResponses: true } }, updateMask: 'publishState'
      }).then(function () {
        return api('POST', DRIVE + '/files/' + f.formId + '/permissions?fields=id',
          { type: 'anyone', role: 'reader', view: 'published' });
      }).then(function () { return f; });
    });
  }

  function settingsRows(form, map) {
    var rows = [['key', 'value'], ['formId', form.formId],
      ['formResponse', form.responderUri.replace(/\/viewform.*$/, '/formResponse')],
      ['formUrl', form.responderUri]];
    FIELDS.forEach(function (f) {
      if (map[f[0]]) rows.push(['entry.' + f[0], 'entry.' + parseInt(map[f[0]], 16)]);
    });
    return rows;
  }

  /**
   * Тихо додає у Форму поля, яких бракує (напр. «Слова контрольної»), і оновлює лист settings.
   * Повертає нові settings або null, якщо нічого не змінилось.
   */
  function upgradeForm(ws) {
    var s = ws.settings || {};
    var lacking = FIELDS.some(function (f) { return !LEGACY_FIELDS[f[0]] && !s['entry.' + f[0]]; });
    if (!lacking || !s.formId) return Promise.resolve(null);
    return getForm(s.formId).then(function (f) {
      if (!f) return null;
      return configureForm(f).then(function (form) {
        var rows = settingsRows(form, questionMap(form));
        return api('POST', SHEETS + '/' + ws.contentId + '/values:batchClear', { ranges: ['settings'] }).then(function () {
          return api('PUT', SHEETS + '/' + ws.contentId + '/values/' + q('settings!A1') + '?valueInputOption=RAW',
            { range: 'settings!A1', majorDimension: 'ROWS', values: rows });
        }).then(function () { return P.content.parseSettings(rows); });
      });
    });
  }

  /* ---------- відповіді ---------- */

  /** Усі відповіді Форми як об'єкти { key: value, createTime, id }. */
  function responses(formId, settings) {
    var byNum = {};
    Object.keys(settings || {}).forEach(function (k) {
      var m = /^entry\.(\w+)$/.exec(k), n = /^entry\.(\d+)$/.exec(settings[k] || '');
      if (m && n) byNum[n[1]] = m[1];
    });
    var out = [];
    function page(tokenStr) {
      return api('GET', FORMS + '/' + formId + '/responses?pageSize=5000' + (tokenStr ? '&pageToken=' + q(tokenStr) : ''))
        .then(function (r) {
          (r.responses || []).forEach(function (x) {
            var o = { id: x.responseId, createTime: x.lastSubmittedTime || x.createTime };
            Object.keys(x.answers || {}).forEach(function (qid) {
              var key = byNum[String(parseInt(qid, 16))];
              var a = x.answers[qid].textAnswers;
              if (key && a && a.answers && a.answers[0]) o[key] = a.answers[0].value;
            });
            out.push(o);
          });
          return r.nextPageToken ? page(r.nextPageToken) : out;
        });
    }
    return page('');
  }

  /* ---------- створення / перевірка (ТЗ § 7.2, 7.6) ---------- */

  var STEPS = [
    ['folder', 'Папка «Правопис-гра»'],
    ['content', 'Таблиця для ваших слів і контрольних'],
    ['form', 'Форма результатів'],
    ['access', 'Доступ за посиланням і налаштування'],
    ['test', 'Тестовий запис']
  ];

  /**
   * Створює відсутнє й виправляє зламане. onStep(id, status, detail), status: run | ok | fail.
   * opts.create === false — не створювати Таблицю, якщо її немає (лише перевірка).
   */
  function ensure(onStep, opts) {
    opts = opts || {};
    var ws = null, form = null, map = null, notes = [];
    var current = '';
    function step(id, fn) {
      return function (prev) {
        current = id;
        onStep(id, 'run');
        return Promise.resolve(fn(prev)).then(function (detail) { onStep(id, 'ok', detail || ''); return detail; });
      };
    }

    return find().then(function (found) {
      ws = found;
      notes = notes.concat(found.warnings);
    })
      .then(step('folder', function () {
        if (ws.folderId) return 'є';
        return untagged(NAMES.folder, MIME.folder).then(function (u) {
          if (u.length) { ws.folderId = u[0].id; return tag(ws.folderId, 'folder').then(function () { return 'знайдено'; }); }
          return api('POST', DRIVE + '/files?fields=id', {
            name: NAMES.folder, mimeType: MIME.folder, appProperties: { pravopys: '1', role: 'folder' }
          }).then(function (f) { ws.folderId = f.id; return 'створено'; });
        });
      }))
      .then(step('content', function () {
        var created = false;
        var p = ws.contentId ? Promise.resolve() : untagged(NAMES.content, MIME.sheet).then(function (u) {
          if (u.length) { ws.contentId = u[0].id; return tag(ws.contentId, 'content', ws.folderId); }
          if (opts.create === false) throw new Error('Таблицю не знайдено. Натисніть «Підключити Google Диск».');
          return api('POST', SHEETS, {
            properties: { title: NAMES.content, locale: 'uk_UA' },
            sheets: SHEET_TABS.map(function (t) { return { properties: { title: t, hidden: !!HIDDEN_TABS[t] } }; })
          }).then(function (r) {
            ws.contentId = r.spreadsheetId;
            created = true;
            return tag(ws.contentId, 'content', ws.folderId);
          });
        });
        return p.then(function () {
          if (ws.filled) {
            // Існуюча Таблиця: дані вчителя не чіпаємо, лише додаємо відсутні листи (tests, settings).
            return upgradeContent(ws.contentId).then(function (notes) { return notes.length ? notes.join(', ') : 'є'; });
          }
          return fillContent(ws.contentId)
            .then(function () { return tag(ws.contentId, 'content', ws.folderId, { filled: '1' }); })
            .then(function () { ws.filled = true; return created ? 'створено (порожні листи для ваших слів і контрольних)' : 'підготовлено'; });
        });
      }))
      .then(step('form', function () {
        var how = 'є';
        var p = (ws.formId ? getForm(ws.formId) : Promise.resolve(null)).then(function (f) {
          if (f) return f;
          return untagged(NAMES.results, MIME.form).then(function (u) {
            if (u.length) {
              return getForm(u[0].id).then(function (f2) {
                if (!f2) return null;
                how = 'знайдено';
                return tag(f2.formId, 'results', ws.folderId).then(function () { return f2; });
              });
            }
            return null;
          });
        }).then(function (f) {
          if (f) return f;
          how = ws.formId ? 'Форму було видалено — створено нову' : 'створено';
          return api('POST', FORMS, { info: { title: NAMES.results, documentTitle: NAMES.results } }).then(function (nf) {
            return tag(nf.formId, 'results', ws.folderId).then(function () { return nf; });
          });
        });
        return p.then(configureForm).then(function (f) {
          form = f;
          ws.formId = f.formId;
          map = questionMap(f);
          return how + ', опубліковано';
        });
      }))
      .then(step('access', function () {
        return api('POST', DRIVE + '/files/' + ws.contentId + '/permissions?fields=id', { type: 'anyone', role: 'reader' })
          .then(function () {
            var rows = settingsRows(form, map);
            return api('POST', SHEETS + '/' + ws.contentId + '/values:batchClear', { ranges: ['settings'] }).then(function () {
              return api('PUT', SHEETS + '/' + ws.contentId + '/values/' + q('settings!A1') + '?valueInputOption=RAW',
                { range: 'settings!A1', majorDimension: 'ROWS', values: rows });
            }).then(function () {
              ws.settings = P.content.parseSettings(rows);
              return 'Таблиця — читання за посиланням; Форма — відповіді за посиланням';
            });
          });
      }))
      .then(step('test', function () { return testRecord(ws, form, true); }))
      .then(function () {
        ws.warnings = notes;
        return ws;
      }, function (e) {
        onStep(current, 'fail', e.message || String(e));
        e.ws = ws;
        throw e;
      });
  }

  /**
   * Тестовий запис тим самим шляхом, що й учень (no-cors POST у formResponse),
   * потім пошук його через responses.list. Якщо не дійшов — діагностика й одна спроба виправлення.
   */
  function testRecord(ws, form, allowFix) {
    var fcfg = P.content.formFromSettings(ws.settings);
    if (!fcfg) return Promise.reject(new Error('Лист settings не містить адреси Форми.'));
    var marker = 'Тест кабінету ' + Math.random().toString(36).slice(2, 7);
    var payload = { name: marker, className: '', topic: 'ping', quiz: '', mode: 'ping', attempt: '1',
      score: '12', correct: '12', total: '12', mistakes: '', check: '', version: P.content.version() };
    return P.outbox.sendNow(payload, fcfg).then(function () {
      var tries = 0;
      function poll() {
        tries++;
        return responses(ws.formId, ws.settings).then(function (list) {
          var hit = list.filter(function (x) { return x.name === marker; })[0];
          if (hit) return 'запис дійшов і прочитаний кабінетом';
          if (tries >= 12) return null;
          return sleep(2500).then(poll);
        });
      }
      return poll();
    }).then(function (res) {
      if (res) return res;
      return getForm(ws.formId).then(function (f) {
        var st = f && f.publishSettings && f.publishSettings.publishState;
        var why = !f ? 'Форму не знайдено.' :
          st && !st.isPublished ? 'Форма не опублікована.' :
          st && !st.isAcceptingResponses ? 'Форма не приймає відповіді.' :
          f.settings && f.settings.emailCollectionType && f.settings.emailCollectionType !== 'DO_NOT_COLLECT'
            ? 'Форма вимагає email (для шкільних акаунтів — вхід у Google).' :
          'Можливо, адміністратор шкільного акаунта обмежив відповіді своїм доменом — тоді учні без входу не зможуть надсилати результати. Спробуйте особистий акаунт Gmail.';
        if (allowFix && f) {
          return configureForm(f).then(function () { return testRecord(ws, f, false); })
            .then(function (r) { return r + ' (після виправлення: ' + why + ')'; });
        }
        throw new Error('Тестовий запис не дійшов за 30 с. ' + why);
      });
    });
  }

  P.google = {
    FIELDS: FIELDS,
    upgradeForm: upgradeForm,
    STEPS: STEPS,
    unavailableReason: unavailableReason,
    signIn: signIn,
    signedIn: signedIn,
    hint: function () { return hint; },
    signOut: signOut,
    account: account,
    find: find,
    ensure: ensure,
    readSettings: readSettings,
    appendRow: appendRow,
    appendRows: appendRows,
    appendToTabs: appendToTabs,
    updateById: updateById,
    updateMany: updateMany,
    deleteByIds: deleteByIds,
    cleanupBundled: cleanupBundled,
    responses: responses,
    readRoster: readRoster,
    saveClass: saveClass,
    sheetUrl: function (id) { return 'https://docs.google.com/spreadsheets/d/' + id + '/edit'; },
    formEditUrl: function (id) { return 'https://docs.google.com/forms/d/' + id + '/edit'; },
    folderUrl: function (id) { return 'https://drive.google.com/drive/folders/' + id; }
  };
})(window.Pravopys = window.Pravopys || {});
