const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../bluesales-helper.user.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const date = '15.11.2026';
const month = { y: 2026, m: 11, sheet: 'Ноябрь' };
const sentSale = dlg => ({ id: dlg, dlg, price: 800, sh: 1, shT: { sum: 800, email: '', mops: 1 } });
const sheetRow = dlg => ({ dlg, ym: 202611, sum: 800, email: '', mops: 1, d: date });
const clone = data => JSON.parse(JSON.stringify(data));

function setup(current, history = []) {
  const state = { current, history, writes: 0 };
  const ctx = vm.createContext({
    ddmm: () => date, ymOf: () => 202611, toSheet: x => x.cnt !== false, saleTotal: x => x.price,
    shBad: x => x.shT.email !== (x.email || ''),
    sheetUrl: () => 'connected', withHist: f => f, teamOn: () => false,
    sheetBusy: false, teamBusy: false, ico: () => '', ICO: { sync: '' },
    salesGet: () => clone(state.current), histGet: () => clone(state.history),
    salesSet: sales => { state.current = sales; state.writes++; },
    histSave: h => { state.history = h; }
  });
  vm.runInContext(section('  const shTab =', '  const shSent =') +
    section('  const shOrder =', '  async function sheetSend(') +
    section('  function tabMatch(', '  // маленькие иконки') +
    section('  const syncRow =', '  // строка таблицы →') +
    '\nglobalThis.renderSync = syncCard;', ctx);
  return { state, ctx, reconcile: snapshot => ctx.tabMatch(true, snapshot) };
}

test('reconciliation clears the deleted row’s marker while retaining the sale and other markers', () => {
  const removed = sentSale('1'), retained = sentSale('2'), historical = sentSale('3');
  const { state, reconcile } = setup([removed, retained], [{ d: date, sales: [historical] }]);
  reconcile({ months: [month], rows: [sheetRow('2')] });
  assert.deepEqual(clone(state.current), [{ id: '1', dlg: '1', price: 800 }, retained]);
  assert.deepEqual(clone(state.history[0].sales), [{ id: '3', dlg: '3', price: 800 }]);
  assert.equal(state.writes, 1);
});

test('an unavailable month leaves sent markers alone, and a manual row still matches an unsent current sale', () => {
  const sent = sentSale('1'), unsent = { id: '2', dlg: '2', price: 800 };
  const { state, reconcile } = setup([sent, unsent]);
  reconcile({ months: [{ y: 2026, m: 11, err: 'Нет листа' }], rows: [] });
  assert.equal(state.writes, 0);
  const { only } = reconcile({ months: [month], rows: [sheetRow('1'), sheetRow('2')] });
  assert.equal(only.length, 0);
  assert.equal(state.writes, 0);
  assert.equal(state.current[1].sh, undefined);
});


test('History flags a deleted current sale even after Today cleared the marker', () => {
  const removed = { id: '1', dlg: '1', price: 9900 };
  const retained = sentSale('2');
  const otherManager = { id: '3', dlg: '3', price: 9900, cnt: false };
  const { state, ctx, reconcile } = setup([removed, retained, otherManager]);
  ctx.sheetTab = { months: [month], rows: [sheetRow('2')] };
  const { pair } = reconcile(ctx.sheetTab);
  const statuses = ctx.histSheetSales({ now: true, sales: state.current }, pair);
  assert.deepEqual(Array.from(statuses), ['miss', 'ok', null]);
  assert.match(ctx.histCurrentSheetLabel(statuses[0]), /нет в табл\./);
  assert.match(ctx.histCurrentSheetLabel(statuses[1]), /✓ табл\./);
  assert.equal(ctx.histCurrentSheetLabel(statuses[2]), '');

  const html = ctx.renderSync(null, null, { miss: statuses.filter(st => st === 'miss').length, exp: 0 }, []);
  assert.match(html, /не отправлено 1/);
  assert.doesNotMatch(html, /всё сходится|data-a="tabexp"/);
});

test('fixing an exported booking updates B and F in place on the sale date', async () => {
  const script = fs.readFileSync(path.join(__dirname, '../bluesales-sheet.gs'), 'utf8');
  const serverSection = (start, end) => script.slice(script.indexOf(start), script.indexOf(end, script.indexOf(start)));
  const booking = { ...sentSale('42'), name: 'Матклуб, 10 класс | Бронь', price: 1000, share: 0.5 };
  const makeRow = day => [booking.name, '1 предмет', '=checks', '=share',
    'https://bluesales.ru/app/messenger/?dialogId=42', 'Месяц', 1000, '=rate', '', '=bonus', 2, '=payout', '', '=daily', day];
  const values = [[], makeRow('14.11'), makeRow('15.11')];
  const before = clone(values);
  const writes = [];
  const sheet = {
    getName: () => 'Ноябрь',
    getRange: (row, col) => ({
      setValue(value) {
        writes.push([row, col, value]);
        values[row - 1][col - 1] = value;
      }
    })
  };
  const server = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ({}) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    out: value => value,
    monthSheet: (_, p, memo) => memo[p.y * 100 + p.m] ||= {
      sh: sheet, n: values.length, vals: values, forms: values.map(() => [''])
    }
  });
  vm.runInContext(serverSection('const COL =', 'function doGet()') +
    serverSection('function dayOf(', 'function pickSheet(') +
    serverSection('function findSale(', '// строки оплат и премия') +
    serverSection('const dayKey =', 'function monthSheet(') +
    serverSection('function dmOf(', '// Копируем формулы'), server);

  let history = [{ d: date, end: 1, sales: [booking] }];
  const requests = [];
  const ctx = vm.createContext({
    histGet: () => clone(history),
    histSave: result => { history = result; },
    saleTotal: x => x.price,
    bookingTariff: /бронь/i,
    topUpTariff: /доплата/i,
    higherMathTariff: /высш/i,
    toSheet: () => true,
    rub: String,
    sheetPost: body => {
      requests.push(clone(body));
      return server.doPost({ postData: { contents: JSON.stringify(body) } });
    }
  });
  vm.runInContext(section('  const PAYS =', '  const PAY_GR =') +
    section('  const saleMops =', '  async function sheetPost(') +
    section('  const shOrder =', '  async function sheetSend(') +
    section('  async function sheetFix(', '  const fixMsg =') +
    '\nglobalThis.markFound = shHere; globalThis.isMismatch = shBad;', ctx);

  ctx.markFound(booking, { sum: 1000, email: '', mops: 2, kind: '1 предмет', pay: 'Месяц' });
  assert.equal(ctx.isMismatch(booking), true);
  assert.equal((await ctx.sheetFix(0, 1, 0)).fix, 1);
  assert.equal(requests[0].fixTypes[0].fixDetails, false);
  assert.deepEqual(writes, [[3, 2, 'Бронь'], [3, 6, 'Бронь']]);
  before[2][1] = before[2][5] = 'Бронь';
  assert.deepEqual(values, before);
  assert.equal(ctx.isMismatch(history[0].sales[0]), false);
  assert.equal((await ctx.sheetFix(0, 1, 0)).n, 0);
  assert.equal(requests.length, 1);

  values.push(makeRow(''));
  const ambiguous = server.doPost({ postData: { contents: JSON.stringify(requests[0]) } });
  assert.equal(ambiguous.res[0].st, 'err');
  assert.equal(writes.length, 2);
});

test('reconciliation prefers the same date for repeated payments in a chat', () => {
  const booking = sentSale('42');
  const { reconcile } = setup([], [{ d: date, sales: [booking] }]);
  const earlier = { ...sheetRow('42'), d: '14.11.2026' };
  const intended = { ...sheetRow('42'), kind: 'Бронь', pay: 'Бронь' };
  assert.equal(reconcile({ months: [month], rows: [earlier, intended] }).pair.get('0:0'), intended);
});
