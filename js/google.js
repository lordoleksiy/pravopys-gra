/*
 * google.js — робочий простір вчителя в його Google Диску (ТЗ § 7).
 * Вантажиться й виконується ТІЛЬКИ на #/teacher; гра учня від нього не залежить.
 *
 * Вхід: Google Identity Services, модель токена, єдиний scope drive.file.
 * Токен живе лише в пам'яті сторінки. Ключів і секретів немає.
 *
 * ensure() — одна ідемпотентна процедура для «Створити робочий простір»,
 * «Продовжити» після збою і «Перевірити простір»: кожен крок спершу шукає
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
    results: 'Правопис-гра — результати'
  };
  // Поля Форми результатів (ТЗ § 9.3): ключ → назва питання.
  var FIELDS = [
    ['name', 'Імʼя'], ['className', 'Клас'], ['topic', 'Тема'], ['mode', 'Режим'], ['room', 'Код кімнати'],
    ['team', 'Команда'], ['score', 'Бали'], ['total', 'З якої кількості'], ['mistakes', 'Помилки'],
    ['check', 'Код перевірки'], ['version', 'Версія контенту']
  ];
  var FIELD_DESC = 'Поле гри: ';           // опис питання = «Поле гри: name» — так поле знаходиться, навіть якщо назву змінили
  var SHEET_TABS = ['topics', 'rules', 'words', 'Інструкція', 'settings'];

  /* ---------- вхід ---------- */

  var token = null, tokenExp = 0, tokenClient = null, gisLoading = null;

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
        tokenClient = google.accounts.oauth2.initTokenClient({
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
            resolve();
          },
          error_callback: function (e) { reject(authError((e && e.type) || 'unknown', e && e.message)); }
        });
        tokenClient.requestAccessToken({ prompt: '' });
      });
    });
  }

  function signedIn() { return !!token && Date.now() < tokenExp; }

  /** «Вийти»: відкликає доступ сайту. Файли лишаються в Диску. */
  function signOut() {
    var t = token;
    token = null; tokenExp = 0;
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
        if (r.status === 401) { token = null; err.code = 'auth'; err.message = 'Сеанс входу завершився. Увійдіть ще раз.'; }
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
        if (r[1].length > 1) ws.warnings.push('Знайдено ' + r[1].length + ' Таблиці контенту — використовується найновіша. Зайві можна видалити в Диску.');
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
    return api('GET', DRIVE + '/about?fields=' + q('user(displayName,emailAddress)')).then(function (r) { return r.user || {}; });
  }

  /* ---------- Таблиця контенту ---------- */

  function cellValue(v) {
    if (v === true) return 'TRUE';
    if (v === false) return 'FALSE';
    return v == null ? '' : String(v);
  }

  function rowsOf(kind) {
    var fields = P.content.FIELDS[kind];
    var src = (P.bundled && P.bundled[kind]) || [];
    return [fields.slice()].concat(src.map(function (o) {
      return fields.map(function (f) { return cellValue(o[f]); });
    }));
  }

  function instructionRows() {
    return [
      ['Як додати слова або нову тему (без файлів і коду)'],
      [''],
      ['1. Скопіюйте промпт для ШІ (docs/AI_PROMPT.md на сайті гри) і вставте його в будь-який чат ШІ разом із текстом потрібного § з PDF «Українського правопису» 2019.'],
      ['2. ШІ поверне рядки для листів topics / rules / words. Вставте їх у кінець відповідних листів. Окремі слова можна додавати вручну за зразком наявних рядків.'],
      ['3. Кабінет вчителя → вкладка «Контент»: там видно помилки з номером рядка й неперевірені слова. Зміни зʼявляються в учнів одразу, без оновлення сайту.'],
      ['4. Звірте слова з PDF правопису й словниками → поставте verified = TRUE і заповніть verifiedBy. Неперевірені слова є лише в тренуванні.'],
      [''],
      ['Правила'],
      ['• Апостроф — лише ʼ (U+02BC). Символи \' і ’ сайт замінить сам, але покаже попередження.'],
      ['• У display рівно один «_»; варіанти в options — через «|»; «—» означає «нічого не писати».'],
      ['• color теми — одна з назв: blue, green, orange, violet, red, teal.'],
      ['• Для контрольної в темі потрібно щонайменше 12 перевірених слів.'],
      ['• Рядок заголовків і лист settings не змінюйте: settings заповнює кабінет («Перевірити простір» відновить його).']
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

  /** Заповнює Таблицю з data/bundled.js: аркуші, текстовий формат, дані, списки, захист. Повторний виклик безпечний. */
  function fillContent(id) {
    return api('GET', SHEETS + '/' + id + '?fields=' + q('sheets(properties(sheetId,title,index),protectedRanges(protectedRangeId))'))
      .then(function (ss) {
        var have = {};
        (ss.sheets || []).forEach(function (s) { have[s.properties.title] = s; });
        var add = SHEET_TABS.filter(function (t) { return !have[t]; }).map(function (t) {
          return { addSheet: { properties: { title: t, hidden: t === 'settings' } } };
        });
        // Порожній «Аркуш1» нової Таблиці прибираємо, якщо він не з наших.
        var extra = (ss.sheets || []).filter(function (s) { return SHEET_TABS.indexOf(s.properties.title) < 0; });
        if (!add.length) return { ss: ss, extra: extra };
        return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: add }).then(function () {
          return api('GET', SHEETS + '/' + id + '?fields=' + q('sheets(properties(sheetId,title,index),protectedRanges(protectedRangeId))'))
            .then(function (s2) { return { ss: s2, extra: extra }; });
        });
      })
      .then(function (o) {
        var gid = {}, prot = 0;
        (o.ss.sheets || []).forEach(function (s) {
          gid[s.properties.title] = s.properties.sheetId;
          prot += (s.protectedRanges || []).length;
        });
        var reqs = [];
        SHEET_TABS.forEach(function (t) {
          reqs.push({ repeatCell: { range: { sheetId: gid[t] }, cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
            fields: 'userEnteredFormat.numberFormat' } });
        });
        ['topics', 'rules', 'words', 'settings'].forEach(function (t) {
          reqs.push({ repeatCell: { range: { sheetId: gid[t], startRowIndex: 0, endRowIndex: 1 },
            cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } });
          reqs.push({ updateSheetProperties: { properties: { sheetId: gid[t], gridProperties: { frozenRowCount: 1 } },
            fields: 'gridProperties.frozenRowCount' } });
        });
        reqs.push({ updateSheetProperties: { properties: { sheetId: gid.settings, hidden: true }, fields: 'hidden' } });
        // Випадаючі списки (ТЗ § 7.2): topic, ruleId, color, TRUE/FALSE. Нестрогі — лише підказка.
        var W = P.content.FIELDS.words, R = P.content.FIELDS.rules, T = P.content.FIELDS.topics;
        reqs.push({ setDataValidation: { range: gridCol(gid.topics, T.indexOf('color')),
          rule: listRule(Object.keys(P.content.PALETTE)) } });
        reqs.push({ setDataValidation: { range: gridCol(gid.rules, R.indexOf('topic')), rule: rangeRule('=topics!$A$2:$A') } });
        reqs.push({ setDataValidation: { range: gridCol(gid.words, W.indexOf('topic')), rule: rangeRule('=topics!$A$2:$A') } });
        reqs.push({ setDataValidation: { range: gridCol(gid.words, W.indexOf('ruleId')), rule: rangeRule('=rules!$A$2:$A') } });
        ['isException', 'verified'].forEach(function (f) {
          reqs.push({ setDataValidation: { range: gridCol(gid.words, W.indexOf(f)), rule: listRule(['TRUE', 'FALSE']) } });
        });
        if (!prot) {
          ['topics', 'rules', 'words'].forEach(function (t) {
            reqs.push({ addProtectedRange: { protectedRange: { range: { sheetId: gid[t], startRowIndex: 0, endRowIndex: 1 },
              description: 'Заголовки — не змінюйте, інакше гра не прочитає лист', warningOnly: true } } });
          });
          reqs.push({ addProtectedRange: { protectedRange: { range: { sheetId: gid.settings },
            description: 'Заповнює кабінет вчителя', warningOnly: true } } });
        }
        o.extra.forEach(function (s) { reqs.push({ deleteSheet: { sheetId: s.properties.sheetId } }); });
        SHEET_TABS.forEach(function (t, i) {
          reqs.push({ updateSheetProperties: { properties: { sheetId: gid[t], index: i }, fields: 'index' } });
        });
        return api('POST', SHEETS + '/' + id + ':batchUpdate', { requests: reqs });
      })
      .then(function () {
        return api('POST', SHEETS + '/' + id + '/values:batchClear', { ranges: ['topics', 'rules', 'words', "'Інструкція'"] });
      })
      .then(function () {
        return api('POST', SHEETS + '/' + id + '/values:batchUpdate', {
          valueInputOption: 'RAW',
          data: [
            { range: 'topics!A1', values: rowsOf('topics') },
            { range: 'rules!A1', values: rowsOf('rules') },
            { range: 'words!A1', values: rowsOf('words') },
            { range: "'Інструкція'!A1", values: instructionRows() }
          ]
        });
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
    var missing = FIELDS.filter(function (f) { return !map[f[0]]; });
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
    ['content', 'Таблиця контенту'],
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
          if (opts.create === false) throw new Error('Таблицю контенту не знайдено. Створіть робочий простір.');
          return api('POST', SHEETS, {
            properties: { title: NAMES.content, locale: 'uk_UA' },
            sheets: SHEET_TABS.map(function (t) { return { properties: { title: t, hidden: t === 'settings' } }; })
          }).then(function (r) {
            ws.contentId = r.spreadsheetId;
            created = true;
            return tag(ws.contentId, 'content', ws.folderId);
          });
        });
        return p.then(function () {
          if (ws.filled) {
            // Існуюча Таблиця: дані вчителя не чіпаємо, лише повертаємо лист settings, якщо його видалили.
            return api('GET', SHEETS + '/' + ws.contentId + '?fields=' + q('sheets(properties(title))')).then(function (ss) {
              var has = (ss.sheets || []).some(function (s) { return s.properties.title === 'settings'; });
              if (has) return 'є';
              return api('POST', SHEETS + '/' + ws.contentId + ':batchUpdate', { requests: [
                { addSheet: { properties: { title: 'settings', hidden: true } } }
              ] }).then(function () { return 'лист settings відновлено'; });
            });
          }
          return fillContent(ws.contentId)
            .then(function () { return tag(ws.contentId, 'content', ws.folderId, { filled: '1' }); })
            .then(function () { ws.filled = true; return created ? 'створено й заповнено з вбудованої копії' : 'заповнено'; });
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
    var payload = { name: marker, className: '', topic: 'test', mode: 'test', room: '', team: '',
      score: '12', total: '12', mistakes: '', check: '', version: P.content.version() };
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
    STEPS: STEPS,
    unavailableReason: unavailableReason,
    signIn: signIn,
    signedIn: signedIn,
    signOut: signOut,
    account: account,
    find: find,
    ensure: ensure,
    readSettings: readSettings,
    responses: responses,
    sheetUrl: function (id) { return 'https://docs.google.com/spreadsheets/d/' + id + '/edit'; },
    formEditUrl: function (id) { return 'https://docs.google.com/forms/d/' + id + '/edit'; },
    folderUrl: function (id) { return 'https://drive.google.com/drive/folders/' + id; }
  };
})(window.Pravopys = window.Pravopys || {});
