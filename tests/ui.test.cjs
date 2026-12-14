const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const active = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Ünnepi bejgli', product_kind: 'seasonal', dietary_tags: 'GM, LM', is_available: true, show_on_homepage: true, seasonal_price_huf: 2500, image_url: null, order_until: '2099-10-28T18:00:00', pickup_from: '2020-01-01', pickup_until: '2099-12-31', sort_order: 10, product_prices: [] };
const expired = { ...active, id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'Lejárt ajánlat', order_until: '2020-01-01T18:00:00' };
const hidden = { ...active, id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', name: 'Inaktív ajánlat', is_available: false };
const cake = { ...active, id: 'dddddddd-dddd-dddd-dddd-dddddddddddd', name: 'Torta', product_kind: 'cake', product_prices: [{ slices: 8, price_huf: 14000 }] };
const christmas = { ...active, pickup_from: '2026-12-23', pickup_until: '2026-12-23', pickup_time_from: '10:00:00', pickup_time_until: '12:00:00' };
const settle = () => new Promise(resolve => setTimeout(resolve, 25));

async function page(file, rows, scripts, now = '2026-10-19T08:00:00Z', legacySchema = false, blackouts = [], storage = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e));
  const dom = new JSDOM(fs.readFileSync(file, 'utf8'), { url: 'https://example.com/', runScripts: 'outside-only', virtualConsole: vc });
  const w = dom.window;
  for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);
  const RealDate = w.Date;
  w.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return new RealDate(now).getTime(); }
  };
  await settle();
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.emailjs = { init() {} };
  w.$ = w.jQuery = selector => ({
    modal(action) {
      const el = w.document.querySelector(selector);
      if (!el) return;
      const wasOpen = el.classList.contains('show');
      el.classList.toggle('show', action === 'show');
      if (wasOpen && action === 'hide') el.dispatchEvent(new w.Event('hidden.bs.modal'));
    },
    one(type, listener) { w.document.querySelector(selector)?.addEventListener(type, listener, { once: true }); return this; },
    on() {}, each() {}, find() { return this; }, val() { return ''; }
  });
  const settings = { id: 1, min_lead_days: 2, rush_within_days: 5, rush_surcharge_huf: 3000, charge_rush_surcharge: true, block_cakes_on_monday: true };
  w.cremesSupabase = () => ({
    auth: { getSession: async () => ({ data: { session: { user: { email: 'admin@example.com' } } } }) },
    rpc: async () => ({ data: true }),
    from(table) {
      const editable = table === 'blackout_ranges' ? blackouts : rows;
      let list = table === 'products' || table === 'blackout_ranges' ? [...editable] : table === 'order_settings' ? [settings] : table === 'pickup_slots' ? Array.from({ length: 7 }, (_, weekday) => ({ weekday, label: '12–14', sort_order: 0 })) : [];
      let op = 'read'; let payload; let selection = '';
      const q = {
        select(columns) { selection = columns || ''; return q; }, order() { return q; }, limit() { return q; },
        eq(k, v) { list = list.filter(r => r[k] === v); return q; },
        update(value) { op = 'update'; payload = value; return q; },
        insert(value) { op = 'insert'; payload = value; return q; },
        delete() { op = 'delete'; return q; },
        single() { return Promise.resolve({ data: list[0], error: null }); },
        then(resolve, reject) {
          if (legacySchema === 'offline' && table === 'products') {
            return Promise.resolve({ error: { message: 'A katalógus átmenetileg nem elérhető.' } }).then(resolve, reject);
          }
          if (legacySchema && table === 'products') {
            if (selection.includes('pickup_time_from')) {
              return Promise.resolve({ error: { code: '42703', message: 'column products.pickup_time_from does not exist' } }).then(resolve, reject);
            }
            if (payload && Object.hasOwn(payload, 'pickup_time_from')) {
              return Promise.resolve({ error: { code: 'PGRST204', message: "Could not find the 'pickup_time_from' column of 'products' in the schema cache" } }).then(resolve, reject);
            }
          }
          if (op === 'update') list.forEach(r => Object.assign(r, payload));
          if (op === 'insert') editable.push({ id: 'new-id', ...payload });
          if (op === 'delete') list.forEach(r => editable.splice(editable.indexOf(r), 1));
          return Promise.resolve({ data: list, error: null }).then(resolve, reject);
        }
      };
      return q;
    }
  });
  for (const script of scripts) {
    if (script === 'inline') {
      for (const el of w.document.querySelectorAll('script:not([src])')) vm.runInContext(el.textContent, dom.getInternalVMContext());
    } else if (fs.existsSync(script)) vm.runInContext(fs.readFileSync(script, 'utf8'), dom.getInternalVMContext());
  }
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  await settle();
  return { dom, w, errors, setNow(value) { now = value; } };
}

test('homepage shows active seasonal products after cakes, with logo and closed label', async () => {
  const { dom, w, errors } = await page('index.html', [christmas, expired, hidden, cake], ['js/seasonal.js', 'js/seasonal-home.js']);
  try {
    const section = w.document.getElementById('seasonal-home');
    assert.ok(section, 'seasonal homepage section exists');
    assert.equal(section.hidden, false);
    assert.match(section.textContent, /Ünnepi bejgli/);
    assert.match(section.textContent, /2026\. 12\. 23\. 10:00–12:00/);
    assert.match(section.textContent, /A rendelés lezárult/);
    assert.doesNotMatch(section.textContent, /Inaktív ajánlat/);
    assert.equal(section.querySelector('img').getAttribute('src'), '/images/logo.png');
    assert.equal(section.previousElementSibling.classList.contains('cake-collection'), true);
    assert.equal(section.querySelectorAll('a').length, 1);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
test('homepage hides seasonal section when no product is active', async () => {
  const { dom, w } = await page('index.html', [hidden, cake], ['js/seasonal.js', 'js/seasonal-home.js']);
  try { assert.equal(w.document.getElementById('seasonal-home')?.hidden, true); }
  finally { dom.window.close(); }
});

test('the homepage and checkout catalogs work before the pickup-hours migration', async () => {
  const rows = [active, cake];
  const home = await page('index.html', rows, ['js/seasonal.js', 'js/seasonal-home.js'], undefined, true);
  const order = await page('rendeles/index.html', rows, ['js/seasonal.js', 'js/order-page.js', 'inline'], undefined, true);
  try {
    assert.match(home.w.document.getElementById('seasonal-home-cards').textContent, /Ünnepi bejgli/);
    const doc = order.w.document;
    doc.querySelector('#seasonalProductsGrid .add-to-cart-btn').click();
    assert.deepEqual(Array.from(order.w.cremesSlotsForDate('2026-10-19')), ['12–14']);
    assert.match(doc.getElementById('productsGrid').textContent, /Torta/);
  } finally { home.dom.window.close(); order.dom.window.close(); }
});

test('admin can save a seasonal product without custom hours before the migration', async () => {
  const rows = [{ ...active }];
  const { dom, w } = await page('admin.html', rows, ['js/seasonal.js', 'js/admin.js'], undefined, true);
  try {
    const doc = w.document;
    doc.querySelector('[data-edit-seasonal]').click();
    doc.getElementById('seasonalName').value = 'Régi átvételi rend';
    doc.getElementById('seasonalForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    assert.equal(rows[0].name, 'Régi átvételi rend');
  } finally { dom.window.close(); }
});
for (const orderPage of ['rendeles.html', 'rendeles/index.html']) {
test(orderPage + ': a pickup blackout blocks both dates and still allows ordering for a later day', async () => {
  const blackouts = [
    { starts_on: '2026-12-24', ends_on: '2027-01-04', message: '<Ünnepi szünet>', blocks_cakes_only: false },
    { starts_on: '2027-01-06', ends_on: '2027-01-06', message: '', blocks_cakes_only: false }
  ];
  const { dom, w, errors } = await page(orderPage, [active, cake], ['js/seasonal.js', 'js/order-page.js', 'inline'], '2026-12-27T08:00:00Z', false, blackouts);
  try {
    const doc = w.document;
    doc.querySelector('#seasonalProductsGrid .add-to-cart-btn').click();
    const date = doc.getElementById('atvetel_napja');
    const slot = doc.getElementById('atvetel_intervallum');
    const notice = doc.getElementById('seasonalPickupMessage');
    assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-12-24')), []);
    date.value = '2027-01-04';
    date.dispatchEvent(new w.Event('change'));
    const holidayNotice = 'Átvételi szünet 2026. december 24. – 2027. január 4. <Ünnepi szünet>';
    assert.equal(date.validationMessage, holidayNotice);
    assert.equal(notice.textContent, holidayNotice);
    assert.equal(notice.children.length, 0);
    assert.equal(slot.disabled, true);
    await assert.rejects(w.cremesSubmitOrder({ pickup_date: date.value }), /Ünnepi szünet/);
    date.value = '2027-01-05';
    date.dispatchEvent(new w.Event('change'));
    assert.equal(date.validationMessage, '');
    assert.equal(slot.disabled, false);
    assert.ok(Array.from(slot.options).some(option => option.value === '12–14'));
    date.value = '2027-01-06';
    date.dispatchEvent(new w.Event('change'));
    assert.equal(notice.textContent, 'Átvételi szünet 2027. január 6. Kérjük, válasszon másik napot.');
    assert.equal(slot.disabled, true);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test(orderPage + ': Christmas items offer only their configured pickup slot', async () => {
  const { dom, w, errors, setNow } = await page(orderPage, [christmas, cake], ['js/seasonal.js', 'js/order-page.js', 'inline']);
  try {
    const doc = w.document;
    const grid = doc.getElementById('seasonalProductsGrid');
    assert.match(grid.textContent, /2026\. 12\. 23\. 10:00–12:00/);
    grid.querySelector('.add-to-cart-btn').click();
    const date = doc.getElementById('atvetel_napja');
    assert.equal(date.min, '2026-12-23');
    assert.equal(date.max, '2026-12-23');
    assert.match(doc.getElementById('seasonalPickupMessage').textContent, /10:00–12:00/);
    date.value = '2026-12-23';
    date.dispatchEvent(new w.Event('change'));
    const slot = doc.getElementById('atvetel_intervallum');
    const offered = () => Array.from(slot.options, option => option.value).filter(Boolean);
    assert.deepEqual(offered(), ['10:00–12:00']);
    doc.querySelector('#productsGrid .add-to-cart-btn').click();
    assert.deepEqual(offered(), []);
    assert.match(date.validationMessage, /idősáv/);
    doc.querySelectorAll('#orderItemsTableBody [data-remove-id]')[1].click();
    slot.value = '10:00–12:00';
    for (const [id, value] of Object.entries({ nev: 'Teszt Elek', email: 'test@example.com', telefonszam: '+36301234567' })) doc.getElementById(id).value = value;
    doc.getElementById('btnSummary').click();
    const summary = doc.getElementById('summaryModal');
    assert.equal(summary.classList.contains('show'), true);
    assert.match(summary.textContent, /10:00–12:00/);
    assert.equal(w.buildSheetPayload().atvetel_intervallum, '10:00–12:00');
    setNow('2026-12-23T09:00:00Z');
    w.cremesRefreshPickupConstraints();
    assert.deepEqual(offered(), [], 'the slot closes at 10:00 Budapest time');
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test(orderPage + ': seasonal cart, mixed cart and removal obey pickup and fee rules', async () => {
  const box = { ...active, id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', name: 'Ünnepi Box' };
  const { dom, w, errors } = await page(orderPage, [cake, active, expired, hidden, box], ['js/seasonal.js', 'js/order-page.js', 'inline']);
  try {
    const doc = w.document;
    const section = doc.getElementById('seasonalOrderSection');
    const notice = doc.querySelector('.guest-notice');
    const form = doc.getElementById('orderForm');
    assert.ok(notice.compareDocumentPosition(form) & w.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.deepEqual(
      Array.from(form.querySelectorAll(':scope > section > h2'), heading => heading.textContent),
      ['Megrendelő adatai', 'Termékek', 'Átvételi adatok', 'Kiegészítők (opcionális)']
    );
    assert.equal(section.parentElement, doc.getElementById('orderProductsTitle').parentElement);
    assert.equal(section.hidden, false);
    assert.deepEqual(Array.from(section.querySelectorAll('.product-name'), name => name.textContent), ['Ünnepi bejgli', 'Ünnepi Box']);
    assert.equal(section.querySelector('img').getAttribute('src'), '/images/logo.png');
    section.querySelectorAll('.add-to-cart-btn')[1].click();
    assert.equal(w.cremesCartItems()[0].productId, box.id);
    doc.querySelector('#orderItemsTableBody [data-remove-id]').click();
    section.querySelector('.add-to-cart-btn').click();
    const today = w.CremesSeasonal.budapestNow().slice(0, 10);
    const date = w.document.getElementById('atvetel_napja');
    assert.equal(date.min, today);
    date.value = today;
    date.dispatchEvent(new w.Event('change'));
    assert.equal(w.rushFeeHuf(), 0);
    assert.equal(date.validationMessage, '');
    const slot = w.document.getElementById('atvetel_intervallum');
    slot.value = '12–14';
    w.cremesRefreshPickupConstraints();
    assert.equal(slot.value, '12–14', 'periodic deadline checks preserve the selected time slot');
    w.document.querySelector('#productsGrid .add-to-cart-btn').click();
    assert.ok(date.min > today);
    assert.notEqual(date.validationMessage, '');
    assert.equal(w.rushFeeHuf(), 3000);
    const removeButtons = w.document.querySelectorAll('#orderItemsTableBody [data-remove-id]');
    assert.ok(removeButtons.length, 'cart removal controls exist');
    removeButtons[1].click();
    assert.equal(date.min, today);
    assert.equal(w.rushFeeHuf(), 0);
    w.CREMES_ORDER.products.find(p => p.id === active.id).order_until = '2020-01-01T18:00:00';
    w.cremesRefreshPickupConstraints();
    assert.match(date.validationMessage, /lezárult/);
    assert.equal(slot.disabled, true);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});
}
test('admin can add, edit and delete a pickup blackout with a customer message', async () => {
  const blackouts = [];
  const { dom, w, errors } = await page('admin.html', [], ['js/seasonal.js', 'js/admin.js'], undefined, false, blackouts);
  try {
    const doc = w.document;
    const form = doc.getElementById('blackoutForm');
    const start = doc.getElementById('blackoutStart');
    const end = doc.getElementById('blackoutEnd');
    const message = doc.getElementById('blackoutMessage');
    const save = async () => {
      form.dispatchEvent(new w.Event('submit', { cancelable: true }));
      await settle();
    };
    doc.getElementById('blackoutAddOpen').click();
    start.value = '2026-12-24';
    end.value = '2026-12-23';
    await save();
    assert.match(end.validationMessage, /nem lehet korábbi/);
    assert.equal(blackouts.length, 0);
    end.value = '2027-01-04';
    end.dispatchEvent(new w.Event('input'));
    message.value = '  Ünnepi szünet  ';
    await save();
    assert.deepEqual(blackouts[0], {
      id: 'new-id', starts_on: '2026-12-24', ends_on: '2027-01-04', blocks_cakes_only: false, message: 'Ünnepi szünet'
    });
    doc.querySelector('[data-edit-blackout]').click();
    assert.equal(message.value, 'Ünnepi szünet');
    message.value = '';
    await save();
    assert.equal(blackouts[0].message, '');
    doc.querySelector('[data-edit-blackout]').click();
    doc.getElementById('drawerDelete').click();
    doc.getElementById('confirmOk').click();
    await settle();
    assert.equal(blackouts.length, 0);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test('admin can add and edit seasonal products with Budapest deadline and logo preview', async () => {
  const rows = [{ ...active }, { ...cake }];
  const { dom, w, errors } = await page('admin.html', rows, ['js/seasonal.js', 'js/admin.js']);
  try {
    const add = w.document.getElementById('seasonalAdd');
    assert.ok(add, 'seasonal add button exists');
    add.click();
    assert.equal(w.document.getElementById('seasonalForm').hidden, false);
    assert.equal(w.document.getElementById('seasonalPreview').getAttribute('src'), '/images/logo.png');
    for (const [id, value] of Object.entries({ seasonalName: 'Új finomság', seasonalPrice: '3200', seasonalTags: 'GM', seasonalDeadline: '2026-10-28T18:00', seasonalFrom: '2026-10-29', seasonalUntil: '2026-10-31', seasonalTimeFrom: '10:00' })) w.document.getElementById(id).value = value;
    const timeUntil = w.document.getElementById('seasonalTimeUntil');
    w.document.getElementById('seasonalForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    assert.equal(rows.length, 2, 'a half-configured slot cannot be saved');
    assert.match(timeUntil.validationMessage, /mindkét/);
    timeUntil.value = '12:00';
    timeUntil.dispatchEvent(new w.Event('input'));
    w.document.getElementById('seasonalForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    assert.match(w.document.getElementById('seasonalList').textContent, /Új finomság/);
    w.document.querySelector('[data-edit-seasonal="new-id"]').click();
    assert.equal(w.document.getElementById('seasonalDeadline').value, '2026-10-28T18:00');
    assert.equal(w.document.getElementById('seasonalTimeFrom').value, '10:00');
    assert.equal(timeUntil.value, '12:00');
    w.document.getElementById('seasonalTimeFrom').value = '';
    timeUntil.value = '';
    w.document.getElementById('seasonalName').value = 'Módosított finomság';
    w.document.getElementById('seasonalActive').checked = false;
    w.document.getElementById('seasonalForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    assert.match(w.document.getElementById('seasonalList').textContent, /Módosított finomság/);
    assert.equal(rows.find(r => r.id === 'new-id').is_available, false);
    assert.equal(rows.find(r => r.id === 'new-id').pickup_time_until, null);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

for (const file of ['rendeles.html', 'rendeles/index.html']) {
  const scripts = ['js/seasonal.js', 'js/order-page.js', 'inline'];
  function fillOrder(w) {
    for (const [id, value] of Object.entries({ nev: 'Teszt Elek', email: 'test@example.com', telefonszam: '+36301234567', atvetel_napja: '2026-10-22' })) w.document.getElementById(id).value = value;
    w.cremesRefreshPickupConstraints();
    w.document.getElementById('atvetel_intervallum').value = '12–14';
  }

  test(file + ': cart merges matching variants, edits quantities and restores current prices on reload', async () => {
    const variants = { ...cake, product_prices: [...cake.product_prices, { slices: 12, price_huf: 19000 }] };
    const first = await page(file, [variants], scripts);
    const doc = first.w.document;
    let storage;
    try {
      const add = doc.querySelector('#productsGrid .add-to-cart-btn');
      add.click();
      add.click();
      const size = doc.querySelector('#productsGrid .size-select');
      size.value = '12';
      add.click();
      assert.deepEqual(Array.from(first.w.cremesCartItems(), item => [item.szeletek, item.qty]), [[8, 2], [12, 1]]);
      doc.getElementById('floatingCart').click();
      assert.equal(doc.getElementById('cartModal').classList.contains('show'), true);
      doc.querySelector('[data-change="1"]').click();
      doc.querySelectorAll('[data-change="-1"]')[0].click();
      assert.equal(doc.querySelector('.floating-cart__badge').textContent, '3');
      assert.match(doc.getElementById('orderItemsSubtotal').textContent, /47\s000/);
      const extra = doc.getElementById('tuzijatek');
      extra.click();
      doc.getElementById('nev').value = 'Teszt Elek';
      storage = { [first.w.CremesCartStorage.key]: first.w.localStorage.getItem(first.w.CremesCartStorage.key) };
      assert.doesNotMatch(Object.values(storage)[0], /Teszt Elek/);
    } finally { first.dom.window.close(); }

    const offline = await page(file, [], scripts, undefined, 'offline', [], storage);
    try {
      const doc = offline.w.document;
      assert.equal(offline.w.cremesCartItems().length, 2);
      assert.match(doc.getElementById('orderItemsTableBody').textContent, /Torta/);
      assert.match(doc.getElementById('cartPickupProblem').textContent, /termékadatok betöltése nem sikerült/);
      assert.equal(doc.getElementById('btnSummaryFromCart').disabled, true);
      assert.equal(offline.w.localStorage.getItem(offline.w.CremesCartStorage.key), Object.values(storage)[0]);
    } finally { offline.dom.window.close(); }

    variants.product_prices = [{ slices: 8, price_huf: 15000 }];
    const reloaded = await page(file, [variants], scripts, undefined, false, [], storage);
    try {
      const doc = reloaded.w.document;
      const [available, unavailable] = reloaded.w.cremesCartItems();
      assert.equal(available.totalPrice, 30000);
      assert.equal(unavailable.unavailable, true);
      assert.match(doc.getElementById('orderItemsTableBody').textContent, /Már nem rendelhető/);
      assert.match(doc.getElementById('cartPickupProblem').textContent, /távolítsa el/);
      assert.equal(doc.getElementById('tuzijatek').checked, true);
      doc.querySelector('[data-remove-extra]').click();
      assert.equal(doc.getElementById('tuzijatek').checked, false);
      doc.querySelectorAll('[data-remove-id]')[1].click();
      doc.querySelector('[data-remove-id]').click();
      assert.equal(doc.getElementById('btnSummaryFromCart').disabled, true);
      assert.equal(reloaded.w.localStorage.getItem(reloaded.w.CremesCartStorage.key), null);
      assert.deepEqual(reloaded.errors, []);
    } finally { reloaded.dom.window.close(); }
  });

  test(file + ': checkout transitions wait for the cart and clear persisted items only after acceptance', async () => {
    const { dom, w, errors } = await page(file, [cake], scripts);
    try {
      const doc = w.document;
      doc.querySelector('#productsGrid .add-to-cart-btn').click();
      fillOrder(w);
      doc.getElementById('floatingCart').click();
      doc.getElementById('btnSummaryFromCart').click();
      assert.equal(doc.getElementById('cartModal').classList.contains('show'), false);
      assert.equal(doc.getElementById('summaryModal').classList.contains('show'), true);
      w.cremesSubmitOrder = async () => { throw new Error('A mentés nem sikerült.'); };
      await w.finalizeOrderFromModal();
      assert.equal(doc.getElementById('summarySubmissionError').textContent, 'A mentés nem sikerült.');
      assert.equal(w.cremesCartItems().length, 1);
      assert.ok(w.localStorage.getItem(w.CremesCartStorage.key));
      let accepted = 0;
      w.cremesSubmitOrder = async () => { accepted++; await settle(); return { ok: true, order_number: 42 }; };
      w.emailjs.send = async () => {};
      await Promise.all([w.finalizeOrderFromModal(), w.finalizeOrderFromModal()]);
      assert.equal(accepted, 1);
      assert.equal(doc.getElementById('summaryModal').classList.contains('show'), false);
      assert.equal(doc.getElementById('thankyouModal').classList.contains('show'), true);
      assert.equal(doc.querySelector('.floating-cart__badge').textContent, '0');
      assert.equal(w.localStorage.getItem(w.CremesCartStorage.key), null);
      assert.deepEqual(errors, []);
    } finally { dom.window.close(); }
  });

  test(file + ': elapsed and under-48-hour slots are unavailable, including mixed carts', async () => {
    const { dom, w } = await page(file, [active, cake], scripts, '2026-10-19T20:00:00Z');
    try {
      w.document.querySelector('#seasonalProductsGrid .add-to-cart-btn').click();
      assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-10-19')), []);
      assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-10-20')), ['12–14']);
      w.document.querySelector('#productsGrid .add-to-cart-btn').click();
      assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-10-21')), []);
      assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-10-22')), ['12–14']);
      w.document.querySelectorAll('#orderItemsTableBody [data-remove-id]')[1].click();
      assert.deepEqual(Array.from(w.cremesSlotsForDate('2026-10-20')), ['12–14']);
    } finally { dom.window.close(); }
  });

  test(file + ': invalid fields block both summary entry points and focus the error', async () => {
    const { dom, w } = await page(file, [cake], scripts);
    try {
      w.document.querySelector('#productsGrid .add-to-cart-btn').click();
      fillOrder(w);
      for (const button of ['btnSummary', 'btnSummaryFromCart']) {
        for (const [id, value] of [['email', 'hibas'], ['email', 'test@example'], ['nev', '   '], ['telefonszam', '123'], ['atvetel_intervallum', '']]) {
          fillOrder(w);
          w.document.getElementById(id).value = value;
          w.document.getElementById(button).click();
          assert.equal(w.document.getElementById('summaryModal').classList.contains('show'), false, id);
          assert.equal(w.document.activeElement.id, id);
        }
      }
      fillOrder(w);
      w.document.getElementById('btnSummary').click();
      assert.equal(w.document.getElementById('summaryModal').classList.contains('show'), true);
    } finally { dom.window.close(); }
  });

  test(file + ': names and notes stay literal in summary and thank-you views', async () => {
    const { dom, w } = await page(file, [cake], scripts);
    try {
      w.document.querySelector('#productsGrid .add-to-cart-btn').click();
      fillOrder(w);
      const markup = '<img src=x onerror="alert(1)"><b>TESZT</b>&';
      w.document.getElementById('nev').value = markup;
      w.document.getElementById('megjegyzes').value = markup;
      w.document.getElementById('btnSummary').click();
      for (const id of ['summaryCustomer', 'summaryNotes']) {
        assert.equal(w.document.getElementById(id).querySelector('img,b'), null);
        assert.ok(w.document.getElementById(id).textContent.includes(markup));
      }
      w.openThankyouModal(w.buildSheetPayload());
      assert.equal(w.document.getElementById('thankyouSummary').querySelector('img,b'), null);
      assert.ok(w.document.getElementById('thankyouSummary').textContent.includes(markup));
    } finally { dom.window.close(); }
  });

  test(file + ': a selected slot expiring while the summary is open blocks final submission', async () => {
    const { dom, w, setNow } = await page(file, [active], scripts);
    try {
      w.document.querySelector('#seasonalProductsGrid .add-to-cart-btn').click();
      fillOrder(w);
      w.document.getElementById('atvetel_napja').value = '2026-10-19';
      w.cremesRefreshPickupConstraints();
      w.document.getElementById('atvetel_intervallum').value = '12–14';
      w.document.getElementById('btnSummary').click();
      assert.equal(w.document.getElementById('summaryModal').classList.contains('show'), true);
      setNow('2026-10-19T10:00:00Z');
      await w.finalizeOrderFromModal();
      assert.equal(w.document.getElementById('summaryModal').classList.contains('show'), false);
      assert.equal(w.document.getElementById('atvetel_napja').validity.valid, false);
      assert.equal(w.document.getElementById('thankyouModal').classList.contains('show'), false);
      assert.equal(w.cremesCartItems().length, 1);
    } finally { dom.window.close(); }
  });
}
