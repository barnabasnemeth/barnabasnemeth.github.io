// Order-page data and rules. Prices sent to the server are ignored there.
(function () {
  let pending = null;
  const pickupDateFormat = new Intl.DateTimeFormat('hu-HU', {
    dateStyle: 'long',
    timeZone: 'UTC'
  });
  const cartKey = 'cremes-order-cart-v1';

  function readCart() {
    try {
      return JSON.parse(window.localStorage.getItem(cartKey));
    } catch {
      return null;
    }
  }

  function writeCart(cart) {
    try {
      if (cart) window.localStorage.setItem(cartKey, JSON.stringify(cart));
      else window.localStorage.removeItem(cartKey);
    } catch {
      // The cart remains usable in this page if browser storage is unavailable.
    }
  }

  window.CremesCartStorage = { key: cartKey, read: readCart, write: writeCart };

  function budapestToday() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Budapest',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function weekdayOf(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }

  function settings() {
    return (window.CREMES_ORDER && window.CREMES_ORDER.settings) || {};
  }

  async function cremesEnsureOrderData() {
    if (!pending) pending = fetchOrderData();
    return pending;
  }

  async function fetchOrderData() {
    const client = window.cremesSupabase();
    const [productsRes, settingsRes, slotsRes, blackoutsRes] = await Promise.all([
      window.CremesSeasonal.selectWithPickupHours(
        columns => client.from('products').select(columns).eq('is_available', true).order('sort_order'),
        'id,name,dietary_tags,image_url,show_on_homepage,is_available,sort_order,product_kind,seasonal_price_huf,order_until,pickup_from,pickup_until,product_prices(slices,price_huf)'
      ),
      client.from('order_settings').select('*').eq('id', 1).single(),
      client.from('pickup_slots').select('weekday,label,sort_order').order('sort_order'),
      client.from('blackout_ranges').select('starts_on,ends_on,blocks_cakes_only,message').order('starts_on')
    ]);

    const error = productsRes.error || settingsRes.error || slotsRes.error || blackoutsRes.error;
    if (error) throw error;

    const products = (productsRes.data || []).map(row => {
      const prices = {};
      let unitPrice = null;
      (row.product_prices || []).forEach(price => {
        if (price.slices == null) unitPrice = price.price_huf;
        else prices[price.slices] = price.price_huf;
      });
      return {
        product_kind: row.product_kind,
        is_available: row.is_available,
        order_until: row.order_until,
        pickup_from: row.pickup_from,
        pickup_until: row.pickup_until,
        pickup_time_from: row.pickup_time_from,
        pickup_time_until: row.pickup_time_until,
        id: row.id,
        name: row.name,
        dietaryTags: row.dietary_tags || '',
        imageUrl: row.image_url || '',
        showOnHomepage: row.show_on_homepage,
        prices,
        unitPrice: row.product_kind === 'seasonal' ? row.seasonal_price_huf : unitPrice
      };
    });

    window.CREMES_ORDER = {
      products,
      settings: settingsRes.data,
      slots: slotsRes.data || [],
      blackouts: blackoutsRes.data || []
    };
    return window.CREMES_ORDER;
  }

  function cremesSlotsForDate(dateStr) {
    if (!dateStr || !window.CREMES_ORDER) return [];
    const products = cartProducts();
    if (cremesPickupBlock(dateStr, products.some(p => Number(p.cartSlices) > 0))) return [];
    const rules = window.CremesSeasonal;
    const hours = rules.pickupHours(products);
    if (hours?.empty) return [];
    if (hours && rules.onlySeasonal(products)) {
      return rules.pickupSlotAllowed(products, dateStr, hours.label, leadDays()) ? [hours.label] : [];
    }
    const day = weekdayOf(dateStr);
    return window.CREMES_ORDER.slots
      .filter(slot => Number(slot.weekday) === day)
      .filter(slot => !hours || rules.slotFitsHours(slot.label, hours))
      .filter(slot => rules.pickupSlotAllowed(products, dateStr, slot.label, leadDays()))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(slot => slot.label);
  }

  function cremesMinPickupDate() {
    return pickupBounds().min;
  }

  function cartProducts() {
    const items = typeof window.cremesCartItems === 'function' ? window.cremesCartItems() : [];
    const products = window.CREMES_ORDER?.products || [];
    return items.map(item => ({ ...(products.find(p => p.id === item.productId) || { product_kind: 'cake' }), cartSlices: item.szeletek }));
  }

  function leadDays() {
    const lead = Number(settings().min_lead_days);
    return Number.isFinite(lead) ? lead : 2;
  }

  function pickupBounds() {
    const products = cartProducts();
    const delay = window.CremesSeasonal.onlySeasonal(products) ? 0 : leadDays() * 86400000;
    const earliest = window.CremesSeasonal.budapestNow(new Date(Date.now() + delay)).slice(0, 10);
    return window.CremesSeasonal.pickupBounds(products, earliest, 0);
  }

  function cartProblem() {
    const unavailable = window.cremesCartItems?.().find(item => item.unavailable);
    if (unavailable) return 'A(z) „' + unavailable.tortaNev + '” már nem rendelhető. Kérjük, távolítsa el a kosárból.';
    const products = cartProducts();
    const expired = products.find(p => p.product_kind === 'seasonal' && !window.CremesSeasonal.isOrderable(p));
    if (expired) return 'A(z) „' + expired.name + '” rendelése lezárult. Kérjük, távolítsa el a kosárból.';
    if (pickupBounds().empty) return 'A kosár termékeihez nincs közös átvételi nap. Kérjük, adja le őket külön rendelésben.';
    if (window.CremesSeasonal.pickupHours(products)?.empty) return 'A kosár termékeihez nincs közös átvételi idősáv. Kérjük, adja le őket külön rendelésben.';
    return '';
  }

  function cremesRefreshPickupConstraints() {
    const input = document.getElementById('atvetel_napja');
    if (!input || !window.CREMES_ORDER) return;
    const bounds = pickupBounds();
    input.min = bounds.min;
    if (bounds.max) input.max = bounds.max;
    else input.removeAttribute('max');
    const products = cartProducts();
    const hours = window.CremesSeasonal.pickupHours(products);
    const seasonal = products.some(p => p.product_kind === 'seasonal');
    let problem = cartProblem() || cremesPickupBlock(input.value, products.some(p => Number(p.cartSlices) > 0));
    if (!problem && input.value && !cremesSlotsForDate(input.value).length) {
      const noSharedHours = hours && !window.CremesSeasonal.onlySeasonal(products) &&
        !window.CREMES_ORDER.slots.some(slot => Number(slot.weekday) === weekdayOf(input.value) &&
          window.CremesSeasonal.slotFitsHours(slot.label, hours));
      problem = noSharedHours
        ? 'Erre a napra nincs közös átvételi idősáv a kosár termékeihez. Kérjük, adja le őket külön rendelésben.'
        : 'Erre a napra nincs választható átvételi idősáv.';
    }
    input.setCustomValidity(problem);
    const cartPickupProblem = document.getElementById('cartPickupProblem');
    if (cartPickupProblem && cartPickupProblem.textContent !== problem) {
      cartPickupProblem.textContent = problem;
      cartPickupProblem.hidden = !problem;
    }
    const message = document.getElementById('seasonalPickupMessage');
    if (message) {
      const dates = bounds.min === bounds.max ? bounds.min : bounds.min + ' – ' + bounds.max;
      message.textContent = problem || (seasonal ? 'A kosár alapján átvehető: ' + dates + (hours ? ', ' + hours.label : '') + '.' : '');
      message.hidden = !message.textContent;
      message.classList.toggle('text-danger', !!problem);
    }
    const warning = document.getElementById('urgencyWarning');
    if (warning) warning.classList.toggle('d-none', !input.value || !cremesIsRush(input.value));
    const rushNotice = document.querySelector('[data-rush-notice]');
    if (rushNotice) rushNotice.hidden = window.CremesSeasonal.onlySeasonal(products);
    if (typeof window.updatePickupSlots === 'function') window.updatePickupSlots();
  }

  function cremesDayDiff(dateStr) {
    if (!dateStr) return null;
    const today = budapestToday();
    const [y1, m1, d1] = today.split('-').map(Number);
    const [y2, m2, d2] = dateStr.split('-').map(Number);
    const a = Date.UTC(y1, m1 - 1, d1);
    const b = Date.UTC(y2, m2 - 1, d2);
    return Math.round((b - a) / 86400000);
  }

  function cremesIsRush(dateStr) {
    if (window.CremesSeasonal.onlySeasonal(cartProducts())) return false;
    const diff = cremesDayDiff(dateStr);
    if (diff == null) return false;
    const within = Number(settings().rush_within_days);
    const days = Number.isFinite(within) ? within : 5;
    return diff < days;
  }

  function pickupBlackoutMessage(range) {
    const start = pickupDateFormat.format(new Date(range.starts_on));
    const dates = range.starts_on === range.ends_on
      ? start
      : start + ' – ' + pickupDateFormat.format(new Date(range.ends_on));
    const label = range.blocks_cakes_only ? 'Tortaátvételi szünet' : 'Átvételi szünet';
    const message = range.message?.trim() || 'Kérjük, válasszon másik napot.';
    return label + ' ' + dates + ' ' + message;
  }

  function cremesPickupBlock(dateStr, hasSliceCake) {
    const problem = cartProblem();
    if (problem) return problem;
    if (!dateStr) return '';
    const ranges = window.CREMES_ORDER?.blackouts || [];
    const closed = ranges.find(range =>
      !range.blocks_cakes_only && dateStr >= range.starts_on && dateStr <= range.ends_on
    );
    if (closed) return pickupBlackoutMessage(closed);
    const bounds = pickupBounds();
    if (dateStr < bounds.min || (bounds.max && dateStr > bounds.max)) return 'Az átvétel napja nem esik a kosárhoz engedélyezett időszakba.';
    if (!hasSliceCake) return '';
    const cfg = settings();
    if (cfg.block_cakes_on_monday && weekdayOf(dateStr) === 1) {
      return cfg.monday_block_message || 'Hétfőn torta nem adható át.';
    }
    const hit = ranges.find(range =>
      range.blocks_cakes_only && dateStr >= range.starts_on && dateStr <= range.ends_on
    );
    if (hit) return pickupBlackoutMessage(hit);
    return '';
  }

  function escapeText(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatAdminFee(amount) {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value)) return '';
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' Ft';
  }

  function rushNoticeFromSettings(cfg) {
    const text = String(cfg.guest_notice_rush || '').trim();
    const fee = Number(cfg.rush_surcharge_huf);
    if (!text || !Number.isFinite(fee) || fee <= 0) return '';
    const formatted = formatAdminFee(fee);
    if (!formatted) return text;
    if (/\d[\d.\s\u00a0\u202f]*\s*Ft/i.test(text)) {
      return text.replace(/\d[\d.\s\u00a0\u202f]*\s*Ft/i, formatted);
    }
    return text;
  }

  function cremesApplyOrderCopy(data) {
    const cfg = data.settings || {};
    const list = document.querySelector('.guest-notice-list');
    if (list) {
      list.replaceChildren();
      [cfg.guest_notice_allergy, rushNoticeFromSettings(cfg)].forEach((text, index) => {
        if (!text) return;
        const li = document.createElement('li');
        if (index === 1) li.dataset.rushNotice = '';
        li.textContent = text;
        list.appendChild(li);
      });
    }
    const help = document.getElementById('pickupHelpText');
    if (help && cfg.pickup_help_text) help.textContent = cfg.pickup_help_text;
    const warning = document.getElementById('urgencyWarning');
    if (warning && cfg.rush_warning_text) {
      const rest = String(cfg.rush_warning_text).replace(/^Figyelem!\s*/i, '');
      warning.innerHTML = '<strong>Figyelem!</strong> ' + escapeText(rest);
    }
  }

  async function cremesSubmitOrder(body) {
    cremesRefreshPickupConstraints();
    const problem = cremesPickupBlock(body.pickup_date, cartProducts().some(p => Number(p.cartSlices) > 0));
    if (problem) throw new Error(problem);
    if (!cremesSlotsForDate(body.pickup_date).includes(body.pickup_slot)) {
      throw new Error('A választott átvételi idősáv már nem elérhető.');
    }
    const client = window.cremesSupabase();
    const { data, error } = await client.rpc('submit_order', { payload: body });
    if (error) {
      const message = error.message || 'Sajnáljuk, hiba történt a mentésnél.';
      throw new Error(message);
    }
    if (!data || data.ok !== true || data.order_number == null) {
      throw new Error('A rendelés mentése nem sikerült.');
    }
    return data;
  }

  function cremesValidateOrderForm() {
    cremesRefreshPickupConstraints();
    const form = document.getElementById('orderForm');
    const name = document.getElementById('nev');
    const email = document.getElementById('email');
    name.setCustomValidity(name.value.trim() ? '' : 'Kérjük, adja meg a nevét.');
    email.setCustomValidity(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) ? '' : 'Kérjük, érvényes email címet adjon meg.');
    if (form.checkValidity()) return true;
    form.classList.add('was-validated');
    const invalid = form.querySelector(':invalid');
    if (invalid) {
      invalid.focus();
      invalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
      invalid.reportValidity();
    }
    return false;
  }

  window.cremesEnsureOrderData = cremesEnsureOrderData;
  window.cremesSlotsForDate = cremesSlotsForDate;
  window.cremesMinPickupDate = cremesMinPickupDate;
  window.cremesIsRush = cremesIsRush;
  window.cremesPickupBlock = cremesPickupBlock;
  window.cremesApplyOrderCopy = cremesApplyOrderCopy;
  window.cremesSubmitOrder = cremesSubmitOrder;
  window.cremesRefreshPickupConstraints = cremesRefreshPickupConstraints;
  window.cremesValidateOrderForm = cremesValidateOrderForm;

  document.addEventListener('input', event => {
    if (event.target.id === 'nev' || event.target.id === 'email') event.target.setCustomValidity('');
  });

  document.addEventListener('DOMContentLoaded', () => {
    cremesEnsureOrderData()
      .then(data => {
        cremesApplyOrderCopy(data);
        if (typeof window.updatePickupSlots === 'function') window.updatePickupSlots();
        if (typeof window.renderOrderItemsTable === 'function') window.renderOrderItemsTable();
      })
      .catch(err => console.error('Rendelési adatok betöltése sikertelen:', err));
  });
})();
