/*
 * data/bundled.js — вбудований контент (ТЗ § 9.2), перевірений розробником.
 * Той самий формат, що й листи Таблиці вчителя (ТЗ § 9.1), але в Таблицю не копіюється:
 * виправлення тут доходять до всіх вчителів з наступним відкриттям сайту.
 * Усі слова вважаються перевіреними (autoCheck/verified не потрібні).
 * Перед публікацією — tools/check.html. Апостроф — лише ʼ (U+02BC).
 */
window.Pravopys = window.Pravopys || {};

Pravopys.bundled = {
  topics: [
    { id: "apostrophe", title: "Апостроф", color: "blue", illustration: "apostrophe", order: 1, paragraphs: "§ 7" }
  ],

  rules: [
    { id: "apostrophe-labial", topic: "apostrophe", title: "Апостроф після губних",
      text: "Пишемо апостроф перед я, ю, є, ї після б, п, в, м, ф.",
      examples: "бʼю; пʼять; мʼята; здоровʼя", paragraph: "§ 7" },
    { id: "apostrophe-r", topic: "apostrophe", title: "Апостроф після р",
      text: "Пишемо апостроф після р у кінці складу перед я, ю, є, ї.",
      examples: "пірʼя; бурʼян; подвірʼя; матірʼю", paragraph: "§ 7" },
    { id: "apostrophe-prefix", topic: "apostrophe", title: "Апостроф після префікса",
      text: "Пишемо апостроф після префікса, що закінчується на твердий приголосний, перед я, ю, є, ї.",
      examples: "зʼїзд; підʼїзд; зʼявитися; розʼяснення", paragraph: "§ 7" },
    { id: "apostrophe-no-cluster", topic: "apostrophe", title: "Без апострофа: два приголосні",
      text: "Не пишемо апостроф, якщо перед губним стоїть інший приголосний кореня (крім р).",
      examples: "свято; цвях; тьмяний; мавпячий", paragraph: "§ 7" },
    { id: "apostrophe-no-soft-r", topic: "apostrophe", title: "Без апострофа: мʼякий р",
      text: "Не пишемо апостроф, коли р звучить мʼяко перед я, ю, є.",
      examples: "буряк; рябий; ряд; гарячий", paragraph: "§ 7" }
  ],

  words: [
    { id: "apostrophe-001", topic: "apostrophe", display: "м_ята", options: "ʼ | — | ь", answer: "ʼ", full: "мʼята",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного м перед я пишемо апостроф." },
    { id: "apostrophe-002", topic: "apostrophe", display: "б_ю", options: "ʼ | —", answer: "ʼ", full: "бʼю",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного б перед ю пишемо апостроф." },
    { id: "apostrophe-003", topic: "apostrophe", display: "п_ять", options: "ʼ | —", answer: "ʼ", full: "пʼять",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного п перед я пишемо апостроф." },
    { id: "apostrophe-004", topic: "apostrophe", display: "здоров_я", options: "ʼ | — | ь", answer: "ʼ", full: "здоровʼя",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного в перед я пишемо апостроф." },
    { id: "apostrophe-005", topic: "apostrophe", display: "сім_я", options: "ʼ | — | ь", answer: "ʼ", full: "сімʼя",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного м перед я пишемо апостроф." },
    { id: "apostrophe-006", topic: "apostrophe", display: "пам_ять", options: "ʼ | — | ь", answer: "ʼ", full: "памʼять",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: false,
      explanation: "Після губного м перед я пишемо апостроф." },
    { id: "apostrophe-007", topic: "apostrophe", display: "пір_я", options: "ʼ | — | ь", answer: "ʼ", full: "пірʼя",
      ruleId: "apostrophe-r", paragraph: "§ 7", isException: false,
      explanation: "Після р у кінці складу перед я пишемо апостроф." },
    { id: "apostrophe-008", topic: "apostrophe", display: "бур_ян", options: "ʼ | — | ь", answer: "ʼ", full: "бурʼян",
      ruleId: "apostrophe-r", paragraph: "§ 7", isException: false,
      explanation: "Після р у кінці складу перед я пишемо апостроф." },
    { id: "apostrophe-009", topic: "apostrophe", display: "подвір_я", options: "ʼ | — | ь", answer: "ʼ", full: "подвірʼя",
      ruleId: "apostrophe-r", paragraph: "§ 7", isException: false,
      explanation: "Після р у кінці складу перед я пишемо апостроф." },
    { id: "apostrophe-010", topic: "apostrophe", display: "з_їзд", options: "ʼ | — | ь", answer: "ʼ", full: "зʼїзд",
      ruleId: "apostrophe-prefix", paragraph: "§ 7", isException: false,
      explanation: "Після префікса з- перед ї пишемо апостроф." },
    { id: "apostrophe-011", topic: "apostrophe", display: "під_їзд", options: "ʼ | — | ь", answer: "ʼ", full: "підʼїзд",
      ruleId: "apostrophe-prefix", paragraph: "§ 7", isException: false,
      explanation: "Після префікса під- перед ї пишемо апостроф." },
    { id: "apostrophe-012", topic: "apostrophe", display: "з_явитися", options: "ʼ | — | ь", answer: "ʼ", full: "зʼявитися",
      ruleId: "apostrophe-prefix", paragraph: "§ 7", isException: false,
      explanation: "Після префікса з- перед я пишемо апостроф." },
    { id: "apostrophe-013", topic: "apostrophe", display: "св_ято", options: "ʼ | —", answer: "—", full: "свято",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним в стоїть с із кореня, тому апостроф не пишемо." },
    { id: "apostrophe-014", topic: "apostrophe", display: "цв_ях", options: "ʼ | —", answer: "—", full: "цвях",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним в стоїть ц із кореня, тому апостроф не пишемо." },
    { id: "apostrophe-015", topic: "apostrophe", display: "тьм_яний", options: "ʼ | — | ь", answer: "—", full: "тьмяний",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним м стоїть приголосний кореня, тому апостроф не пишемо." },
    { id: "apostrophe-016", topic: "apostrophe", display: "мавп_ячий", options: "ʼ | — | ь", answer: "—", full: "мавпячий",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним п стоїть в із кореня, тому апостроф не пишемо." },
    { id: "apostrophe-017", topic: "apostrophe", display: "бур_як", options: "ʼ | — | ь", answer: "—", full: "буряк",
      ruleId: "apostrophe-no-soft-r", paragraph: "§ 7", isException: true,
      explanation: "Тут р звучить мʼяко, тому апостроф не пишемо." },
    { id: "apostrophe-018", topic: "apostrophe", display: "торф_яний", options: "ʼ | — | ь", answer: "ʼ", full: "торфʼяний",
      ruleId: "apostrophe-labial", paragraph: "§ 7", isException: true,
      explanation: "Перед губним ф стоїть р — він не заважає, тому апостроф пишемо." },
    { id: "apostrophe-019", topic: "apostrophe", display: "різдв_яний", options: "ʼ | — | ь", answer: "—", full: "різдвяний",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним в стоїть д із кореня, тому апостроф не пишемо." },
    { id: "apostrophe-020", topic: "apostrophe", display: "моркв_яний", options: "ʼ | — | ь", answer: "—", full: "морквяний",
      ruleId: "apostrophe-no-cluster", paragraph: "§ 7", isException: true,
      explanation: "Перед губним в стоїть к із кореня, тому апостроф не пишемо." }
  ]
};
