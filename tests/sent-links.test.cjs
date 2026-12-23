const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../bluesales-helper.user.js'), 'utf8');
const section = source.slice(source.indexOf('  function sentLinkTexts('), source.indexOf('  const CATALOGS'));
const payment = 'https://pay.example/checkout?plan=math&price=7000';
const second = 'https://pay.example/club';
const tariffs = [{ u: payment }, { u: payment }, { u: second }, { u: 'https://school.example/sales/shop/deal?id=5' }];
function counter() {
  let links = 0;
  const ctx = vm.createContext({
    URL, URLSearchParams, FormData, TAR_KEY: 'bsTariffs', jget: () => tariffs,
    linksGet: () => links, linksSet: n => { links = n; }
  });
  vm.runInContext(section, ctx);
  return (body, url = '/api?command=dialogs.sendMessage') => {
    ctx.tarSent(url, body);
    return links;
  };
}

test('counts saved links pasted in messages with punctuation and tracking; repeated tariffs and orders count once', () => {
  const send = counter();
  const text = 'Оплата: (https://PAY.example/checkout/?utm_source=chat&price=7000&plan=math). ' +
    second + '! ' + second + ' https://school.example/sales/shop/deal?id=5&source=chat /sales/shop/deal?id=5';
  assert.equal(send(JSON.stringify({ message: text })), 3);
  assert.equal(send(JSON.stringify({ message: second })), 4);
});

test('reads string bodies, encoded query and form bodies without treating other payment URLs as saved', () => {
  const send = counter();
  const fields = new URLSearchParams({ message: payment });
  assert.equal(send(fields.toString()), 1);
  assert.equal(send(fields), 2);
  const form = new FormData();
  form.set('message', '<a href="https://pay.example/checkout?plan=math&amp;price=7000">Оплата</a>');
  assert.equal(send(form), 3);
  assert.equal(send('', '/api?command=dialogs.sendMessage&' + fields), 4);
  assert.equal(send(JSON.stringify({ text: 'https://pay.example/club-other https://pay.example/checkout?plan=math&price=9000' })), 4);
});
