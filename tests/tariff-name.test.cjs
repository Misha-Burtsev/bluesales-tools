const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../bluesales-helper.user.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const context = vm.createContext({
  Date: class { getMonth() { return 10; } },
  norm: text => String(text || '').toLowerCase(),
  r2: x => Math.round(x * 100) / 100
});
vm.runInContext(section('  const TAR_WORDS =', '  function tarFind(') +
  section('  const MONTHS =', '\n') +
  section('  function tarName(', '  // теги клиента'), context);

test('a monthly tariff with an explicit course month keeps that month in the sale name', () => {
  const title = 'Годовой курс ЕГЭ | Математика (с куратором) | декабрь';
  assert.equal(context.tarName({ k: 'мат мес кур', n: title }), title);
});

test('a monthly tariff without an explicit month keeps the automatic month', () => {
  assert.equal(context.tarName({ k: 'мат мес кур' }), 'Годовой курс ЕГЭ | Математика (с куратором) | ноябрь');
  assert.equal(context.tarName({ k: 'мат мес кур', n: 'Математика' }), 'Математика | ноябрь');
  assert.equal(context.tarName({ k: 'мат год кур', n: 'Математика' }), 'Математика');
});

vm.runInContext(section('  const bookingTariff', '  const TAR_KEY') +
  section('  const histSale =', '  const histRep =') +
  section('  const PAYS =', '  const PAY_GR =') +
  section('  const saleShare =', '  // один раз: суммы смен') +
  section('  function histAddDays(', '  const statsHtml ='), context);

test('booking and higher mathematics default to excluded, with manual tariff overrides', () => {
  const counts = vm.runInContext('tariffCounts', context);
  assert.equal(counts({ k: 'бронь' }), false);
  assert.equal(counts({ k: 'вышка', n: 'Высшая математика' }), false);
  assert.equal(counts({ k: 'мат мес кур' }), true);
  assert.equal(counts({ k: 'Доплата за бронь' }), true);
  assert.equal(counts({ k: 'бронь', countSale: true }), true);
  assert.equal(counts({ k: 'мат мес кур', countSale: false }), false);
});

test('a booking in history contributes money while a split top-up contributes to the counter', () => {
  const history = [];
  context.histGet = () => history;
  context.histSave = () => true;
  context.dmyDate = () => new Date(2026, 11, 23);
  const booking = { price: 1000, share: 0.5, cnt: true, countSale: false };
  const topUp = { price: 6000, share: 0.5, cnt: true };
  const other = { price: 9000, share: 0.5, cnt: false, countSale: true };
  assert.equal(context.histAddDays([['23.12.2026', [booking, topUp, other]]]), true);
  assert.equal(history[0].rep.bought, 0.5);
  assert.equal(history[0].rep.sum, 3500);
  assert.equal(history[0].sales[0].countSale, false);
});

context.MANAGERS = [['m', 'Миша'], ['k', 'Ксюша']];
vm.runInContext(section('  const MOP_FORMS =', '  // day –'), context);

test('Telegram import keeps a marked booking title and uses the amount paid, not the balance', () => {
  const report = [
    'https://bluesales.ru/app/messenger/?dialogId=42',
    'Матклуб, 10 класс | Бронь',
    '1 000 рублей (остаток 8 900 рублей)',
    'МОП: Миша и Ксюша',
    'Иван Петров',
  ].join('\n');
  const [booking] = context.parseSales(report);
  const counts = vm.runInContext('name => defaultCount(kindByName(name))', context);
  assert.equal(booking.bad, '');
  assert.equal(booking.name, 'Матклуб, 10 класс | Бронь');
  assert.equal(booking.fio, 'Иван Петров');
  assert.equal(booking.price, '1000');
  assert.equal(booking.mops.length, 2);
  assert.equal(counts(booking.name), false);
  const [topUp] = context.parseSales(report.replace('| Бронь', '| Доплата за бронь'));
  assert.match(topUp.name, /Доплата за бронь/);
  assert.equal(counts(topUp.name), true);
});


vm.runInContext(section('  const saleMops =', '  // shT') +
  section('  const sheetSale =', '  async function sheetPost'), context);

test('transfer sends the booking and higher maths dropdown values and keeps the paid amount', () => {
  const payload = vm.runInContext('sheetSale', context);
  const counts = vm.runInContext('name => defaultCount(kindByName(name))', context);
  for (const [name, kind, pay, price] of [
    ['Матклуб, 10 класс | Бронь', 'Бронь', 'Бронь', 1000],
    ['Высшмат. Математический анализ III', 'Высшая', 'Высшая математика', 7900],
    ['мат анализ 1 часть', 'Высшая', 'Высшая математика', 7900],
    ['Доплата за бронь', '1 предмет', 'Месяц', 8900],
    ['Комбо | ЕГЭ', 'Комбо', 'Месяц', 11490],
  ]) {
    const row = payload('22.12.2026', { name, price, share: 0.5 });
    assert.deepEqual([row.kind, row.pay, row.sum, row.mops], [kind, pay, price, 2]);
    if (kind === 'Бронь' || kind === 'Высшая') assert.equal(counts(name), false);
  }
  const explicit = payload('22.12.2026', { name: 'Матклуб', pay: 'Бронь', price: 1000, share: 0.5 });
  assert.deepEqual([explicit.kind, explicit.pay], ['Бронь', 'Бронь']);
});

test('a combo counts the two programs by manager share but carries one payment into the sheet', () => {
  const run = code => vm.runInContext(code, context);
  const combo = { name: 'Комплект с куратором', productKind: 'Комбо', price: 11490, dlg: '42' };
  const saleCount = run('saleCount'), salePart = run('salePart'), checkCount = run('checkCount');
  for (const [share, sold, checks] of [[1, 2, 1], [0.5, 1, 0.5], [0.33, 0.67, 0.33]]) {
    const sale = { ...combo, share };
    assert.equal(saleCount(sale), sold);
    assert.equal(checkCount(sold, [sale]), checks);
    assert.equal(salePart(sale), 11490 / Math.round(1 / share));
  }
  assert.equal(saleCount({ name: 'Русский язык + Математика', share: 1 }), 2);
  assert.equal(saleCount({ ...combo, share: 1, countSale: false }), 0);
  const row = run('sheetSale')('23.12.2026', { ...combo, share: 0.33 });
  assert.deepEqual([row.kind, row.sum, row.mops], ['Комбо', 11490, 3]);
});

test('historical combo adds only the missing program share and keeps manual figures and report text', () => {
  const migrate = vm.runInContext('migrateSaleCounts', context);
  const rep = { bought: 2.33, sum: 3830 };
  const sales = [{ name: 'Математика + Русский язык', share: 0.33, price: 11490 }];
  const text = 'купили (кол-во программ) - 2,33\nМоя заметка';
  const updated = migrate(rep, sales, text);
  assert.equal(updated, 'купили (кол-во программ) - 2,67\nМоя заметка');
  assert.equal(migrate(rep, sales, updated), updated);
  assert.equal(rep.bought, 2.67);
  assert.equal(rep.sum, 3830);
});

test('catalog imports read only the selected section from combined files and backups', () => {
  vm.runInContext(section('  const TAR_KEY =', '\n') +
    section('  const SNIP_KEY =', '  function tarOnInput(') +
    section('  const CATALOGS =', '  function closeTariffs('), context);
  const read = context.catalogImport;
  const tariff = { k: 'Набор', u: 'https://example.org', p: '11490', n: 'Два курса' };
  const phrase = { k: 'привет', v: 'Добрый день!' };
  const combined = JSON.stringify({ app: 'bluesales-tariffs', tar: [tariff], snip: [phrase] });
  assert.equal(read('snip', combined, []).result[0].v, phrase.v);
  const imported = read('tar', combined, [{ ...tariff, productKind: 'Комбо', countSale: false }]);
  assert.equal(imported.result.length, 1);
  assert.equal(imported.result[0].productKind, 'Комбо');
  assert.equal(imported.result[0].countSale, false);
  const auto = JSON.stringify({ app: 'bluesales-tariffs', tar: [{ ...tariff, productKind: null, countSale: null }] });
  assert.equal(read('tar', auto, imported.result).result[0].productKind, null);
  const snippetFile = JSON.stringify({ app: 'bluesales-snippets', snip: [phrase] });
  assert.throws(() => read('tar', snippetFile, []), /нет данных/);
  assert.equal(read('snip', snippetFile, []).result.length, 1);
  const backup = JSON.stringify({ app: 'bluesales-helper', data: { bsTariffs: JSON.stringify([tariff]), bsSnippets: JSON.stringify([phrase]) } });
  assert.equal(read('snip', backup, []).result[0].k, phrase.k);
});

test('Telegram import recognizes a custom tariff title in a separate line or beside the amount', () => {
  const title = 'Полный комплект';
  for (const nameAndPrice of [title + '\n11 490 рублей', title + ' – 11 490 рублей']) {
    const [sale] = context.parseSales(
      ['https://bluesales.ru/app/messenger/?dialogId=42', nameAndPrice, 'МОП: Миша', 'Иван Петров'].join('\n'),
      name => name === title
    );
    assert.equal(sale.name, title);
    assert.equal(sale.fio, 'Иван Петров');
    assert.equal(sale.price, '11490');
  }
});

test('custom tariff counts survive JSON import, preserve legacy settings and distinguish zero from automatic', () => {
  const read = context.catalogImport;
  const parse = context.parseCountUnits;
  const units = vm.runInContext('tariffUnits', context);
  const tariff = { k: 'мат мес кур', u: 'https://example.org', p: '6990', countSale: false };
  const file = tar => JSON.stringify({ app: 'bluesales-tariffs', tar: [tar] });
  assert.equal(parse('0,5'), 0.5);
  assert.equal(parse('3'), 3);
  assert.equal(parse(' '), null);
  assert.ok(Number.isNaN(parse('-1')));
  assert.ok(Number.isNaN(parse('1,2,3')));
  for (const amount of [0, 0.5, 3]) {
    const configured = read('tar', file({ ...tariff, countUnits: amount }), []).result[0];
    assert.equal(units(configured), amount);
    assert.equal(read('tar', file(tariff), [configured]).result[0].countUnits, amount);
    assert.equal(read('tar', file({ ...tariff, countUnits: null }), [configured]).result[0].countUnits, null);
  }
  assert.equal(units(tariff), 0);
  assert.equal(units({ k: 'комбо' }), 2);
});

test('custom count changes programs while the saved check, amount and sheet payload use the original sale', () => {
  const run = code => vm.runInContext(code, context);
  const count = run('saleCount'), check = run('checkCount'), part = run('salePart'), row = run('sheetSale'), save = run('histSale');
  const sale = { name: 'Математика', share: 0.5, price: 6990, productKind: '1 предмет', dlg: '4242' };
  const payment = row('23.12.2026', sale);
  for (const [units, expected] of [[0, 0], [0.5, 0.25], [3, 1.5], [undefined, 0.5]]) {
    const configured = { ...sale, countUnits: units };
    assert.equal(count(save(configured)), expected);
    assert.equal(check(expected, [configured]), 0.5);
    assert.equal(part(configured), 3495);
    assert.deepEqual(row('23.12.2026', configured), payment);
  }
  assert.equal(count({ ...sale, countUnits: 3, countSale: false }), 0);
  assert.equal(count({ ...sale, countUnits: 3, cnt: false }), 0);
});

test('tariff groups infer the subject and round-trip explicit assignments with colors', () => {
  const { tariffGroup, tariffGroups, catalogImport } = context;
  const defaults = vm.runInContext('TAR_GROUPS', context);
  assert.equal(tariffGroup({ k: 'полугод мат кур' }, defaults), 'math');
  assert.equal(tariffGroup({ k: 'полугод сам', n: 'Русский язык' }, defaults), 'rus');
  assert.equal(tariffGroup({ k: 'годовой', n: 'Математика + Русский язык' }, defaults), 'combo');
  assert.equal(tariffGroup({ k: 'мат', group: '' }, defaults), '');
  const custom = { id: 'club', name: 'Матклуб', color: '#008877' };
  const file = (tar, groups) => JSON.stringify({ app: 'bluesales-tariffs', tar, groups });
  const tariff = { k: 'мат', p: '9900' };
  const imported = catalogImport('tar', file([{ ...tariff, group: custom.id }], [custom]), []);
  assert.deepEqual(JSON.parse(JSON.stringify(imported.groups)), [custom]);
  assert.equal(tariffGroup(imported.result[0], [...defaults, ...imported.groups]), custom.id);
  assert.equal(tariffGroup(imported.result[0], defaults), '');
  assert.equal(catalogImport('tar', file([tariff]), imported.result).result[0].group, custom.id);
  const reset = catalogImport('tar', file([{ ...tariff, group: null }]), imported.result).result[0];
  assert.equal(reset.group, null);
  assert.equal(tariffGroup(reset, defaults), 'math');
  assert.equal(tariffGroups([{ ...custom, color: 'invalid' }, custom, custom]).length, 1);
});

test('tariff periods distinguish monthly blocks, full courses, and manual overrides', () => {
  const { tariffPeriod, catalogImport } = context;
  const cases = [
    ['мат полугод кур блок', 'Полугодовой 2027 | Математика | январь', 'month'],
    ['мат мес кур', 'Годовой курс ЕГЭ | Математика', 'month'],
    ['мат кур полугод весь', 'Полугодовой 2027 | Математика', 'half'],
    ['мат год сам', 'Годовой курс ЕГЭ | Математика', 'year'],
    ['оплата', 'Полугодовой 2027 | Математика | январь', 'month'],
    ['оплата', 'Полугодовой 2027 | Математика', 'half'],
    ['оплата', 'Годовой курс ЕГЭ | Математика', 'year'],
    ['бронь', 'Матклуб 10 класс | Бронь', 'other'],
  ];
  for (const [k, n, period] of cases) assert.equal(tariffPeriod({ k, n }), period);
  const { 0: k, 1: n } = cases[0];
  const file = item => JSON.stringify({ app: 'bluesales-tariffs', tar: [item] });
  const configured = catalogImport('tar', file({ k, n, period: 'half' }), []).result;
  assert.equal(tariffPeriod(configured[0]), 'half');
  assert.equal(tariffPeriod(catalogImport('tar', file({ k, n }), configured).result[0]), 'half');
  assert.equal(tariffPeriod(catalogImport('tar', file({ k, n, period: null }), configured).result[0]), 'month');
});

test('tariff bonus import preserves legacy settings, explicit zero and automatic reset', () => {
  const tariff = { k: 'мат', p: '6990' };
  const read = (item, list = []) => context.catalogImport('tar', JSON.stringify({
    app: 'bluesales-tariffs', tar: [item]
  }), list).result[0];
  const saved = read({ ...tariff, bonus: '1 200,50' });
  assert.equal(saved.bonus, 1200.5);
  assert.equal(read(tariff, [saved]).bonus, 1200.5);
  assert.equal(read({ ...tariff, bonus: 0 }, [saved]).bonus, 0);
  assert.equal(read({ ...tariff, bonus: null }, [saved]).bonus, null);
  assert.throws(() => read({ ...tariff, bonus: -1 }));
  assert.throws(() => read({ ...tariff, bonus: '1,234' }));
});

test('fixed bonus survives archiving and discounts, splits by manager and yields to manual entry', () => {
  context.jget = (_, fallback) => fallback;
  const { premOn, premSum, premSave, premCalc, histSale } = vm.runInContext(
    section('  const PREM_KEY =', '  // всем продажам без премии') +
    section('  const premPart =', '  const premWhy =') +
    '({premOn, premSum, premSave, premCalc, histSale})', context);
  const sale = { price: 5000, disc: '10%', share: 0.33, tarPrem: 600 };
  premSave(sale, null, 202612);
  const archived = histSale(sale);
  assert.equal(archived.tarPrem, 600);
  assert.equal(premOn([archived]), true);
  assert.equal(premSum([archived]).v, 200);
  const edited = { ...sale, premIn: '450,50' };
  premSave(edited, sale, 202612);
  assert.equal(edited.prem, 450.5);
  const reset = { ...edited, premIn: '' };
  premSave(reset, edited, 202612);
  assert.equal(reset.prem, 600);
  const zero = { ...reset, tarPrem: 0 };
  premSave(zero, reset, 202612);
  assert.equal(zero.prem, 0);
  assert.equal(premOn([zero]), true);
  const rates = { t: [0.1, 0.2, 0, 0], p: Array(6).fill(['', 0, 0]) };
  assert.equal(premCalc(zero, rates), 0);
  assert.equal(premCalc({ price: 5000 }, rates), 500);
});
