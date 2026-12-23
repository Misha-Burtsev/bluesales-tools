const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../bluesales-helper.user.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const context = vm.createContext({
  Date: class { getMonth() { return 10; } },
  norm: text => text.toLowerCase()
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

vm.runInContext(section('  const nonCountTariff', '  const TAR_KEY') +
  section('  const histSale =', '  const histRep =') +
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
  const counts = vm.runInContext('countsByName', context);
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
