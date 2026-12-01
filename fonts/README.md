# Шрифти

Покладіть сюди файли шрифту **Onest** (OFL, кирилиця + латиниця) у форматі woff2:

- `Onest-Regular.woff2` (400)
- `Onest-SemiBold.woff2` (600)
- `Onest-Bold.woff2` (700–800)

Джерело: https://fonts.google.com/specimen/Onest (ліцензія SIL Open Font License — додайте поруч `OFL.txt`).
Разом ≤ 150 КБ (ТЗ § 12); бажано підмножина cyrillic + latin.

Поки файлів немає, сайт працює на системному шрифті (`system-ui`, Segoe UI, Roboto…) — це передбачено ТЗ (P10).
Підключення — у `styles.css` (`@font-face`).
