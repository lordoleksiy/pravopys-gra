/*
 * config.js — налаштування гри й Google Client ID.
 * Заповнює розробник ОДИН раз під час розгортання (docs/DEPLOY.md, Додаток Б ТЗ).
 *
 * Адрес Таблиць і Форм тут немає: кожен вчитель створює свій робочий простір
 * у кабінеті #/teacher, а учні отримують його через посилання класу #/c/<ID>.
 * Без googleClientId гра повністю працює, недоступний лише кабінет.
 */
window.Pravopys = window.Pravopys || {};

Pravopys.config = {
  quizSize: 12,
  trainingSize: 10,
  allowUnverifiedInGraded: false,
  networkTimeoutMs: 5000,

  // OAuth Client ID (тип Web application). Публічний ідентифікатор, не секрет.
  // Приклад: "123456789012-abcdefg.apps.googleusercontent.com"
  googleClientId: "609756018546-j536cbvin2kav1n870sefu35ijvojqfd.apps.googleusercontent.com",

  // Модель ШІ-помічника (генерація слів у кабінеті через OpenRouter). Вчитель може змінити її в «Налаштуваннях».
  aiModel: "anthropic/claude-sonnet-5.5",

  // Посилання для бейджа «§» у довіднику (лише гіперпосилання, сайт його не завантажує).
  pravopysPdfUrl: "https://mon.gov.ua/static-objects/mon/sites/1/zagalna%20serednya/Pravopys.2019/ukr.pravopys-2019.pdf"
};
