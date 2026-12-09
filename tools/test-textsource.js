// Запуск: node tools/test-textsource.js (без залежностей).
// Етап 10 «Матеріал з тексту» (ТЗ § 9.11, критерій 33 § 14): детектори орфограм на вбудованих словах
// і розбір абзацу підручника на тему «Апостроф» — усі слова з орфограмою знайдено, жодне не має хибного answer.
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.resolve(__dirname, '..');
const sandbox = { window: {}, console };
sandbox.window.Pravopys = { util: { APOS: 'ʼ', NOTHING: '—' } };
sandbox.Pravopys = sandbox.window.Pravopys;
vm.createContext(sandbox);
['data/bundled.js', 'js/wordcheck.js', 'js/textsource.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(REPO, f), 'utf8'), sandbox, { filename: f }));
const P = sandbox.window.Pravopys;
const B = P.bundled;
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const fill = (d, a) => d.replace('_', a === '—' ? '' : a);

// 1. Детектор знаходить (серед місць слова) місце кожного вбудованого слова (крім правил, які з одного слова не визначити).
const UNDETECTABLE = ['soft-sign-no-cluster', 'soft-sign-no-labial'];
const miss = [];
let n = 0;
B.words.forEach(w => {
  if (UNDETECTABLE.indexOf(w.ruleId) >= 0) return;
  n++;
  const spots = P.wordcheck.detect(w.topic, w.full);
  if (!spots.some(s => s.display === w.display && s.answer === w.answer)) {
    miss.push(w.full + ' (' + w.display + ' ' + w.answer + ' → ' + (spots[0] ? spots[0].display + ' ' + spots[0].answer : 'нічого') + ')');
  }
});
ok('детектори: місце вбудованого слова знайдено (' + (n - miss.length) + ' з ' + n + ')', miss.length === 0, miss.join('; '));

// 2. Кожне знайдене місце дає правильне слово, і правильна відповідь серед варіантів.
const bad = [];
B.words.forEach(w => P.wordcheck.detect(w.topic, w.full).forEach(s => {
  if (fill(s.display, s.answer) !== s.full || s.options.indexOf(s.answer) < 0) bad.push(s.display + ' ' + s.answer);
}));
ok('кожне місце: display + answer = full, answer серед варіантів', bad.length === 0, bad.join('; '));

// 3. Слова без орфограм теми не дають кандидатів.
const CLEAN = { apostrophe: ['мама', 'пісня', 'моя', 'яблуко', 'дерево', 'ніч', 'вітер', 'зібралася', 'цвірінькали'],
  'soft-sign': ['мама', 'дім', 'сонце', 'рука'], simplification: ['весна', 'ясний', 'гаснути', 'пісня', 'лісний', 'красний', 'місто', 'весело'],
  doubling: ['мама', 'година', 'зелений', 'день', 'тиждень'] };
const fp = [];
Object.keys(CLEAN).forEach(t => CLEAN[t].forEach(x => { if (P.wordcheck.detect(t, x).length) fp.push(t + ': ' + x); }));
ok('слова без орфограм теми — без кандидатів', fp.length === 0, fp.join('; '));

// 4. Абзац на тему «Апостроф» (≈ 80 слів): усі слова з орфограмою, жодного хибного answer.
const TEXT = 'Вранці вся сімʼя зібралася на подвірʼї. Мама принесла мʼяту й пʼять яблук, а тато — свіже пірʼя для подушки. ' +
  'Над буряком кружляли бджоли, у бурʼяні цвірінькали горобці. Ми з\'їли сніданок і пішли на свято в село. ' +
  'Дорогою бачили цвяхи на старому мосту та рябу курку біля хати. Біля під’їзду стояв дідусь, який розповів про памʼять нашого роду. ' +
  '«Здоровʼя — найбільше багатство», — сказав він. Мавпячі витівки молодшого брата всіх розсмішили, а сестра обвʼязала шию теплим шарфом. ' +
  'Увечері ми гралися в мʼяча й співали пісню про рідний край, де розлягаються поля і вʼються річки.';
const words = P.textSource.words(TEXT);
ok('абзац ≈ 80 слів', words.length >= 70 && words.length <= 95, words.length + ' слів');
const EXPECT = ['сімʼя', 'подвірʼї', 'мʼяту', 'пʼять', 'пірʼя', 'буряком', 'бурʼяні', 'зʼїли', 'свято', 'цвяхи', 'рябу', 'підʼїзду',
  'памʼять', 'здоровʼя', 'мавпячі', 'обвʼязала', 'мʼяча', 'вʼються'];
const out = P.textSource.extract(TEXT, ['apostrophe'], { existing: () => [], rule: id => B.rules.filter(r => r.id === id)[0], topic: () => ({ paragraphs: '§ 7' }) });
const got = out.cands.map(w => w.full);
const lost = EXPECT.filter(x => got.indexOf(x) < 0), extra = got.filter(x => EXPECT.indexOf(x) < 0);
ok('«Апостроф»: знайдено всі ' + EXPECT.length + ' слів з орфограмою, зайвих немає', !lost.length && !extra.length, 'бракує: ' + lost.join(', ') + '; зайві: ' + extra.join(', '));
const wrongAns = out.cands.filter(w => fill(w.display, w.answer) !== w.full || TEXT.replace(/['’]/g, 'ʼ').toLowerCase().indexOf(w.full) < 0);
ok('жодне слово з тексту не має хибного answer', wrongAns.length === 0, wrongAns.map(w => w.display + ' ' + w.answer).join('; '));
const fmt = out.cands.filter(w => P.wordcheck.structure(w).length);
ok('кандидати проходять структуру (рівень 1): §, пояснення, варіанти', fmt.length === 0, fmt.map(w => w.full + ': ' + P.wordcheck.structure(w).join(', ')).join('; '));
ok('апостроф і без апострофа: є обидва', out.cands.some(w => w.answer === 'ʼ') && out.cands.some(w => w.answer === '—'));

// 5. Наявні слова не дублюються, а беруться наявні.
const have = [{ id: 'apostrophe-005', full: 'сімʼя' }, { id: 'apostrophe-003', full: 'пʼять' }];
const out2 = P.textSource.extract(TEXT, ['apostrophe'], { existing: () => have, rule: () => null, topic: () => null });
ok('дублікати наявних слів не створюються — береться наявне', out2.reused.join() === 'apostrophe-005,apostrophe-003' &&
  !out2.cands.some(w => w.full === 'сімʼя' || w.full === 'пʼять'), out2.reused.join());

// 6. Теми без детектора пропускаються; ліміт 40 кандидатів.
const out3 = P.textSource.extract(TEXT, ['apostrophe', 'capital'], { existing: () => [] });
ok('власна тема без детектора — у skipped', out3.skipped.join() === 'capital' && out3.topics.join() === 'apostrophe');
const long = Array.from({ length: 60 }, (_, i) => 'пʼять' + 'абвгдежзклмн'[i % 12] + 'а' + 'абвгд'[Math.floor(i / 12)]).join(' ');
const out4 = P.textSource.extract(long, ['apostrophe'], { existing: () => [] });
ok('не більше 40 кандидатів за раз', out4.cands.length === 40 && out4.truncated, out4.cands.length);

// 7. Інші теми на реальних реченнях.
const MIX = 'Сьогодні маленький учитель приніс туманний ранок і знання. Чесний тиждень, щасливий кінчик, ввічливий кістлявий кінь. Тріснути, тиснути.';
const mix = P.textSource.extract(MIX, ['soft-sign', 'simplification', 'doubling'], { existing: () => [] });
const byT = t => mix.cands.filter(w => w.topic === t).map(w => w.full).sort().join(',');
ok('«Мʼякий знак» у реченнях', byT('soft-sign') === ['сьогодні', 'маленький', 'учитель', 'кінчик', 'кінь', 'тиждень'].sort().join(','), byT('soft-sign'));
ok('«Спрощення» у реченнях', byT('simplification') === ['чесний', 'щасливий', 'кістлявий', 'тріснути', 'тиснути'].sort().join(','), byT('simplification'));
ok('«Подвоєння» у реченнях', byT('doubling') === ['туманний', 'знання', 'ввічливий'].sort().join(','), byT('doubling'));

res.forEach(r => console.log(r[0] + '  ' + r[1] + (r[2] && r[0] === 'FAIL' ? '  — ' + r[2] : '')));
const fails = res.filter(r => r[0] === 'FAIL').length;
console.log('\n' + (res.length - fails) + ' / ' + res.length + ' PASS');
process.exit(fails ? 1 : 0);
