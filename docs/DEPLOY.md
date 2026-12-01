# Розгортання «Правопис-гра» (розробник, один раз для всього проєкту)

Після цих кроків розробник не потрібен (P7): кожен вчитель сам входить через Google і створює свій
робочий простір у кабінеті `#/teacher` (ТЗ § 7). Таблиць і Форм для вчителів розробник не створює.

## 0. Перевірити локально

Відкрийте `index.html` подвійним кліком (`file://`). Гра має повністю працювати на вбудованій копії
`data/bundled.js`, навіть без інтернету. Кабінет вчителя працює лише з HTTPS-адреси сайту
або з `http://localhost` (вимога OAuth).

## 1. Сайт — GitHub Pages

1. Репозиторій: `pravopys-gra`. Деплой робить GitHub Actions (`.github/workflows/pages.yml`):
   кожен push у `main` → перевірка JS і посилань → публікація на Pages.
2. Settings → Pages → Source: **GitHub Actions** (один раз).
3. Через 1–2 хвилини після push сайт буде на `https://<user>.github.io/pravopys-gra/`.

Шрифти: покладіть Onest (woff2) у `fonts/` (див. `fonts/README.md`). Без них працює системний шрифт.

## 2. Google Cloud проєкт (безкоштовно)

1. [console.cloud.google.com](https://console.cloud.google.com/) → новий проєкт «Правопис-гра».
2. APIs & Services → Library → увімкніть **Google Drive API**, **Google Sheets API**, **Google Forms API**.
3. OAuth consent screen:
   - тип користувачів — **External**;
   - назва застосунку «Правопис-гра», email підтримки;
   - домашня сторінка — адреса сайту, політика конфіденційності — `https://<user>.github.io/<repo>/privacy.html`;
   - scopes — **лише** `https://www.googleapis.com/auth/drive.file`;
   - Publishing status → **Publish app** («In production»). У статусі Testing увійти можуть тільки
     додані тестові користувачі. `drive.file` — нечутливий scope, тому повна перевірка Google не потрібна.
4. Credentials → Create credentials → **OAuth client ID** → тип **Web application**:
   - Authorized JavaScript origins: `https://<user>.github.io` і для розробки `http://localhost:8000`;
   - Authorized redirect URIs — порожньо.
5. Скопіюйте Client ID (`<NUMBER>-<HASH>.apps.googleusercontent.com`). Це публічний ідентифікатор, не секрет.

## 3. config.js

```js
Pravopys.config = {
  quizSize: 12,
  trainingSize: 10,
  allowUnverifiedInGraded: false,
  networkTimeoutMs: 5000,
  googleClientId: "<NUMBER>-<HASH>.apps.googleusercontent.com",
  pravopysPdfUrl: "https://mon.gov.ua/static-objects/mon/sites/1/zagalna%20serednya/Pravopys.2019/ukr.pravopys-2019.pdf"
};
```

Закомітьте зміни. Це останній обовʼязковий крок розробника.

## 4. Перевірка після розгортання

- `#/teacher` → «Увійти через Google» → «Створити робочий простір»: усі кроки ✓, тестовий запис пройшов.
- У Google Диску зʼявилась папка «Правопис-гра» з Таблицею контенту й Формою результатів.
- Вкладка «Клас» → відкрити посилання класу з телефона → пройти контрольну → «Надіслати вчителю»
  → запис зʼявився у вкладці «Результати» з кодом ✓.
- Режим польоту → результат «Збережено на телефоні» → увімкнути мережу → запис дійшов.
- Вхід тим самим акаунтом на іншому компʼютері знаходить наявний простір.

## 5. Передати вчителям

Лише адресу сайту. Підказка для вчителя: «Відкрийте сайт → „Для вчителя“ → увійдіть через Google →
„Створити робочий простір“ → надішліть учням посилання класу».

## Необовʼязково: оновити вбудований контент

`tools/snapshot.html` на опублікованому сайті → вставити посилання класу будь-якого простору →
«Завантажити» → «Зберегти bundled.js» → покласти файл у `data/` → коміт. Вбудована копія — запасний
варіант для гри офлайн і шаблон для нових просторів.
