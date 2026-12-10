import {
  PILOT_CONFIG,
  CROPS,
  ROUTE_STOPS,
  KK_DROPOFF_ZONES,
  INITIAL_BATCHES,
  INITIAL_LORRY,
  TRANSPARENCY_DATA
} from './data.js';
import { I18N } from './i18n.js';
import { startSync, syncPush } from './sync.js';
import {
  formatRm,
  calculateOrderBreakdown,
  computeLorryStats,
  canPoolBatch,
  placeDemoOrder,
  dispatchPooledLorry,
  buildDriverSheetText
} from './logic.js';

const STORAGE_KEY = 'agrolink_sabah_pilot_v1';
const cropsById = Object.fromEntries(CROPS.map((c) => [c.id, c]));

function loadPersistedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.batches) || !parsed.lorry) return null;
    return parsed;
  } catch {
    return null;
  }
}

const saved = loadPersistedState();

const state = {
  lang: saved?.lang === 'en' ? 'en' : 'bm',
  fontScale: Number(saved?.fontScale) || 1,
  activeTab: ['buyer', 'farmer', 'driver', 'corridor'].includes(saved?.activeTab)
    ? saved.activeTab
    : 'buyer',
  surplusOnly: Boolean(saved?.surplusOnly),
  batches: saved?.batches || structuredClone(INITIAL_BATCHES),
  lorry: saved?.lorry || structuredClone(INITIAL_LORRY),
  orders: Array.isArray(saved?.orders) ? saved.orders : [],
  selectedBatchId: saved?.selectedBatchId || INITIAL_BATCHES[0].id,
  orderQtyKg: Number(saved?.orderQtyKg) || INITIAL_BATCHES[0].minOrderKg,
  buyerTypeId: saved?.buyerTypeId || 'stall',
  buyerFeeRate: Number(saved?.buyerFeeRate) || PILOT_CONFIG.buyerFeeRate,
  dropoffId: saved?.dropoffId || KK_DROPOFF_ZONES[0].id,
  lastOrderText: '',
  orderError: '',
  farmerMessage: '',
  driverMessage: '',
  driverError: ''
};

function persistState() {
  syncPush(state);
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lang: state.lang,
        fontScale: state.fontScale,
        activeTab: state.activeTab,
        surplusOnly: state.surplusOnly,
        batches: state.batches,
        lorry: state.lorry,
        orders: state.orders,
        selectedBatchId: state.selectedBatchId,
        orderQtyKg: state.orderQtyKg,
        buyerTypeId: state.buyerTypeId,
        buyerFeeRate: state.buyerFeeRate,
        dropoffId: state.dropoffId
      })
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function resetDemoState() {
  state.batches = structuredClone(INITIAL_BATCHES);
  state.lorry = structuredClone(INITIAL_LORRY);
  state.orders = [];
  state.selectedBatchId = INITIAL_BATCHES[0].id;
  state.orderQtyKg = INITIAL_BATCHES[0].minOrderKg;
  state.buyerFeeRate = PILOT_CONFIG.buyerFeeRate;
  state.lastOrderText = '';
  state.orderError = '';
  state.farmerMessage = '';
  state.driverMessage = '';
  state.driverError = '';
  persistState();
  renderAll();
  showToast(t().resetDoneMsg);
}

function t() {
  return I18N[state.lang];
}

function showToast(msg) {
  const toastEl = document.getElementById('toast');
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function statusPill(status) {
  const txt = t().status[status] || status;
  return `<span class="pill pill-status-${escapeHtml(status)}">${escapeHtml(txt)}</span>`;
}

function makeWaLink(phone, text) {
  const clean = String(phone || PILOT_CONFIG.supportWhatsappNumber).replace(/\D/g, '');
  return `https://wa.me/${clean}?text=${encodeURIComponent(text)}`;
}

function updateChrome() {
  const dict = t();
  document.documentElement.lang = state.lang === 'bm' ? 'ms' : 'en';
  document.documentElement.style.setProperty('--font-scale', String(state.fontScale));

  document.getElementById('brand-title').textContent = dict.brandTitle;
  document.getElementById('brand-subtitle').textContent = dict.brandSubtitle;
  document.getElementById('font-label').textContent = dict.fontLabel;
  document.getElementById('help-btn-text').textContent = dict.helpBtn;
  document.getElementById('demo-banner-title').textContent = dict.demoBannerTitle;
  document.getElementById('demo-banner-body').textContent = dict.demoBannerBody;
  document.getElementById('btn-reset-demo').textContent = dict.resetDemoBtn;
  document.getElementById('role-prompt').textContent = dict.rolePrompt;

  document.getElementById('kpi-row').innerHTML = dict.kpiRow
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-icon" aria-hidden="true">${k.icon}</div>
        <div>
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-val">${escapeHtml(k.value)}</div>
          <div class="kpi-note">${escapeHtml(k.note)}</div>
        </div>
      </div>
    `
    )
    .join('');

  const waHelp = document.getElementById('btn-whatsapp-help');
  waHelp.href = makeWaLink(
    PILOT_CONFIG.supportWhatsappNumber,
    state.lang === 'bm'
      ? 'Hai pasukan AgroLink Sabah, saya perlukan bantuan pendaftaran/pesanan.'
      : 'Hi AgroLink Sabah team, I need help with listing or ordering.'
  );

  document.getElementById('btn-lang-bm').classList.toggle('active', state.lang === 'bm');
  document.getElementById('btn-lang-bm').setAttribute('aria-pressed', String(state.lang === 'bm'));
  document.getElementById('btn-lang-en').classList.toggle('active', state.lang === 'en');
  document.getElementById('btn-lang-en').setAttribute('aria-pressed', String(state.lang === 'en'));

  const fontMap = {
    'btn-font-sm': 0.92,
    'btn-font-md': 1,
    'btn-font-lg': 1.18
  };
  for (const [id, scale] of Object.entries(fontMap)) {
    const btn = document.getElementById(id);
    const active = state.fontScale === scale;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  document.querySelectorAll('.role-tab').forEach((btn) => {
    const key = btn.dataset.tab;
    const isActive = key === state.activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
    const span = btn.querySelector('.tab-label');
    if (span && dict.nav[key]) span.textContent = dict.nav[key];
  });

  ['buyer', 'farmer', 'driver', 'corridor'].forEach((tab) => {
    const panel = document.getElementById(`panel-${tab}`);
    const active = tab === state.activeTab;
    panel.hidden = !active;
    panel.classList.toggle('active', active);
  });
}

function renderSummaryLinesHtml(b, br) {
  const feePct = Math.round(br.buyerFeeRate * 100);
  const altLine =
    feePct === 3
      ? `${escapeHtml(b.pilotAbNote)} <strong>${formatRm(br.buyerFeeAt2Pct)}</strong>.`
      : `${escapeHtml(b.pilotAbNoteAlt)} <strong>${formatRm(br.buyerFeeAt3Pct)}</strong>.`;

  return `
    <div class="summary-line">
      <span>${escapeHtml(b.produceSubtotal)} (${br.qtyKg} kg × ${formatRm(br.pricePerKg)})</span>
      <strong>${formatRm(br.produceSubtotal)}</strong>
    </div>
    <div class="summary-line">
      <span>${escapeHtml(b.pooledDelivery)}</span>
      <strong>${formatRm(br.deliveryFee)}</strong>
    </div>
    <div class="summary-line">
      <span>${escapeHtml(b.platformFee)} (${feePct}% Pilot)</span>
      <strong>${formatRm(br.buyerFee)}</strong>
    </div>
    <div class="summary-line">
      <span>${escapeHtml(b.farmerDriverFee)}</span>
      <strong>RM0.00</strong>
    </div>
    <div class="summary-line total">
      <span>${escapeHtml(b.totalPayable)}</span>
      <span>${formatRm(br.totalPayable)}</span>
    </div>
    <p class="mini-note">${altLine}</p>
    <p class="mini-note">${escapeHtml(b.priceDynamicNote)}</p>
  `;
}

function renderBuyerPanel() {
  const dict = t();
  const b = dict.buyer;
  const visibleBatches = state.batches.filter((item) => {
    if (item.weightKg <= 0 || item.status === 'delivered' || item.status === 'paid') return false;
    return state.surplusOnly ? item.isSurplus : true;
  });

  const selected =
    visibleBatches.find((x) => x.id === state.selectedBatchId) || visibleBatches[0] || null;

  if (selected && selected.id !== state.selectedBatchId) {
    state.selectedBatchId = selected.id;
    state.orderQtyKg = Math.min(selected.minOrderKg, selected.weightKg);
    state.orderError = '';
  }

  const cardsHtml = visibleBatches.length
    ? visibleBatches
        .map((item) => {
          const crop = cropsById[item.cropId];
          const cropName = state.lang === 'bm' ? crop.nameBm : crop.nameEn;
          const grade = state.lang === 'bm' ? crop.gradeBm : crop.gradeEn;
          const farmer = state.lang === 'bm' ? item.farmerName : item.farmerNameEn;
          const pickup = state.lang === 'bm' ? item.pickupWindowBm : item.pickupWindowEn;
          const delivery = state.lang === 'bm' ? item.deliveryWindowBm : item.deliveryWindowEn;
          const isSelected = selected && selected.id === item.id;
          const askMsg =
            state.lang === 'bm'
              ? `Hai, saya berminat dengan ${cropName} (${item.subDistrict}, ${formatRm(item.pricePerKg)}/kg).`
              : `Hi, I am interested in ${cropName} (${item.subDistrict}, ${formatRm(item.pricePerKg)}/kg).`;

          return `
            <article class="produce-card ${isSelected ? 'selected' : ''}">
              <div class="produce-top">
                <div class="crop-thumb" style="background:${escapeHtml(item.photoTone)}" aria-hidden="true">${crop.emoji}</div>
                <div class="produce-head">
                  <div class="produce-title-row">
                    <h3 class="produce-name">${escapeHtml(cropName)} (${escapeHtml(grade)})</h3>
                    <span class="price-tag">${formatRm(item.pricePerKg)} / kg</span>
                  </div>
                  <p class="produce-meta">${escapeHtml(farmer)} • ${escapeHtml(item.subDistrict)}</p>
                  <div class="badge-row">
                    <span class="pill pill-demo">${escapeHtml(dict.badges.demo)}</span>
                    ${item.isSurplus ? `<span class="pill pill-surplus">⚡ ${escapeHtml(dict.badges.surplus)}</span>` : ''}
                    <span class="pill pill-pod">💵 ${escapeHtml(dict.badges.pod)}</span>
                    ${statusPill(item.status)}
                    ${!item.hasWhatsapp ? `<span class="pill pill-demo">📞 ${escapeHtml(dict.badges.noWa)}</span>` : ''}
                  </div>
                </div>
              </div>
              <div class="specs-grid">
                <div class="spec-item">${escapeHtml(b.available)}: <strong>${item.weightKg} kg</strong></div>
                <div class="spec-item">${escapeHtml(b.minOrder)}: <strong>${item.minOrderKg} kg</strong></div>
                <div class="spec-item">${escapeHtml(b.pickup)}: <strong>${escapeHtml(pickup)}</strong></div>
                <div class="spec-item">${escapeHtml(b.delivery)}: <strong>${escapeHtml(delivery)}</strong></div>
              </div>
              <div class="card-actions">
                <button type="button" class="btn btn-primary" data-select-batch="${escapeHtml(item.id)}">
                  ${escapeHtml(b.selectToOrder)}
                </button>
                ${
                  item.hasWhatsapp
                    ? `<a class="btn btn-secondary" target="_blank" rel="noopener noreferrer" href="${makeWaLink(item.phone, askMsg)}">💬 ${escapeHtml(b.askWhatsapp)}</a>`
                    : `<a class="btn btn-outline" href="tel:+${escapeHtml(item.phone)}">📞 ${escapeHtml(b.callPhone)}</a>`
                }
              </div>
            </article>
          `;
        })
        .join('')
    : `<div class="card"><p>${escapeHtml(b.emptyCart)}</p></div>`;

  let checkoutHtml = `<p>${escapeHtml(b.emptyCart)}</p>`;
  if (selected) {
    const crop = cropsById[selected.cropId];
    const cropName = state.lang === 'bm' ? crop.nameBm : crop.nameEn;
    const breakdown = calculateOrderBreakdown({
      pricePerKg: selected.pricePerKg,
      qtyKg: state.orderQtyKg,
      buyerFeeRate: state.buyerFeeRate
    });
    const zoneOptions = KK_DROPOFF_ZONES.map((z) => {
      const lbl = state.lang === 'bm' ? z.labelBm : z.labelEn;
      return `<option value="${escapeHtml(z.id)}" ${z.id === state.dropoffId ? 'selected' : ''}>${escapeHtml(lbl)}</option>`;
    }).join('');
    const typeOptions = b.buyerTypes
      .map(
        (bt) =>
          `<option value="${escapeHtml(bt.id)}" ${bt.id === state.buyerTypeId ? 'selected' : ''}>${escapeHtml(bt.label)}</option>`
      )
      .join('');
    const feeOptions = b.feeModes
      .map(
        (fm) =>
          `<option value="${fm.rate}" ${fm.rate === state.buyerFeeRate ? 'selected' : ''}>${escapeHtml(fm.label)}</option>`
      )
      .join('');

    checkoutHtml = `
      <div class="form-grid">
        <p class="produce-meta"><strong>${escapeHtml(cropName)}</strong> — ${formatRm(selected.pricePerKg)}/kg (${escapeHtml(b.minOrder)}: ${selected.minOrderKg} kg, ${escapeHtml(b.available)}: ${selected.weightKg} kg)</p>
        <div class="field">
          <label for="select-buyer-type">${escapeHtml(b.buyerTypeLabel)}</label>
          <select id="select-buyer-type">${typeOptions}</select>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="input-order-qty">${escapeHtml(b.orderQtyLabel)}</label>
            <input id="input-order-qty" type="number" min="${selected.minOrderKg}" max="${selected.weightKg}" value="${state.orderQtyKg}" />
          </div>
          <div class="field">
            <label for="select-fee-mode">${escapeHtml(b.feeModeLabel)}</label>
            <select id="select-fee-mode">${feeOptions}</select>
          </div>
        </div>
        <div class="field">
          <label for="select-dropoff">${escapeHtml(b.dropoffLabel)}</label>
          <select id="select-dropoff">${zoneOptions}</select>
        </div>

        <div class="summary-lines">
          ${renderSummaryLinesHtml(b, breakdown)}
        </div>

        <button type="button" id="btn-confirm-order" class="btn btn-primary btn-block">
          ✅ ${escapeHtml(b.confirmBtn)}
        </button>

        ${state.orderError ? `<div class="alert-error">${escapeHtml(state.orderError)}</div>` : ''}
        ${
          state.lastOrderText
            ? `
          <div class="alert-success">${escapeHtml(b.orderSuccess)}</div>
          <pre class="whatsapp-preview">${escapeHtml(state.lastOrderText)}</pre>
          <a class="btn btn-secondary btn-block" target="_blank" rel="noopener noreferrer" href="${makeWaLink(PILOT_CONFIG.supportWhatsappNumber, state.lastOrderText)}">
            💬 ${escapeHtml(b.whatsappOrderBtn)}
          </a>
        `
            : ''
        }
      </div>
    `;
  }

  const historyHtml = '';

  const panel = document.getElementById('panel-buyer');
  panel.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(b.heading)}</h2>
      <p class="section-sub">${escapeHtml(b.sub)}</p>
      <div class="scope-note">${escapeHtml(b.scopeNotice)}</div>
    </div>

    <div class="filter-bar">
      <button type="button" id="btn-filter-all" class="filter-btn ${!state.surplusOnly ? 'active' : ''}">${escapeHtml(b.filterAll)}</button>
      <button type="button" id="btn-filter-surplus" class="filter-btn ${state.surplusOnly ? 'active' : ''}">⚡ ${escapeHtml(b.filterSurplus)}</button>
    </div>

    <div class="grid-two">
      <div class="produce-list">${cardsHtml}</div>
      <aside class="card" aria-label="${escapeHtml(b.checkoutTitle)}">
        <h3 class="card-title">🧾 ${escapeHtml(b.checkoutTitle)}</h3>
        ${checkoutHtml}
        ${historyHtml}
      </aside>
    </div>
  `;

  panel.querySelector('#btn-filter-all')?.addEventListener('click', () => {
    state.surplusOnly = false;
    persistState();
    renderAll();
  });
  panel.querySelector('#btn-filter-surplus')?.addEventListener('click', () => {
    state.surplusOnly = true;
    persistState();
    renderAll();
  });
  panel.querySelectorAll('[data-select-batch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-select-batch');
      const found = state.batches.find((x) => x.id === id);
      if (!found) return;
      state.selectedBatchId = id;
      state.orderQtyKg = Math.min(found.minOrderKg, found.weightKg);
      state.lastOrderText = '';
      state.orderError = '';
      persistState();
      renderBuyerPanel();
    });
  });

  const updateLiveBreakdown = () => {
    const summaryEl = panel.querySelector('.summary-lines');
    if (selected && summaryEl) {
      const br = calculateOrderBreakdown({
        pricePerKg: selected.pricePerKg,
        qtyKg: state.orderQtyKg,
        buyerFeeRate: state.buyerFeeRate
      });
      summaryEl.innerHTML = renderSummaryLinesHtml(b, br);
    }
  };

  panel.querySelector('#input-order-qty')?.addEventListener('input', (e) => {
    state.orderQtyKg = Number(e.target.value);
    state.orderError = '';
    persistState();
    updateLiveBreakdown();
  });

  panel.querySelector('#select-fee-mode')?.addEventListener('change', (e) => {
    state.buyerFeeRate = Number(e.target.value);
    persistState();
    updateLiveBreakdown();
  });

  panel.querySelector('#select-buyer-type')?.addEventListener('change', (e) => {
    state.buyerTypeId = e.target.value;
    persistState();
  });

  panel.querySelector('#select-dropoff')?.addEventListener('change', (e) => {
    state.dropoffId = e.target.value;
    persistState();
  });

  panel.querySelector('#btn-confirm-order')?.addEventListener('click', () => {
    if (!selected) return;
    const zone = KK_DROPOFF_ZONES.find((z) => z.id === state.dropoffId) || KK_DROPOFF_ZONES[0];
    const dropoffLabel = state.lang === 'bm' ? zone.labelBm : zone.labelEn;
    const buyerTypeObj = b.buyerTypes.find((bt) => bt.id === state.buyerTypeId) || b.buyerTypes[0];

    const result = placeDemoOrder({
      batches: state.batches,
      batchId: selected.id,
      qtyKg: state.orderQtyKg,
      buyerTypeLabel: buyerTypeObj.label,
      dropoffLabel,
      feeRate: state.buyerFeeRate,
      lang: state.lang,
      cropsById
    });

    if (!result.ok) {
      state.orderError = b.qtyError;
      state.lastOrderText = '';
      renderBuyerPanel();
      return;
    }

    state.batches = result.updatedBatches;
    state.orders.unshift(result.orderRecord);
    state.orderError = '';
    state.lastOrderText = result.whatsappText;
    const nextItem = state.batches.find((x) => x.id === selected.id);
    if (nextItem && nextItem.weightKg > 0) {
      state.orderQtyKg = Math.min(nextItem.minOrderKg, nextItem.weightKg);
    }
    persistState();
    renderAll();
    showToast(b.orderSuccess);
  });
  showOrders(panel, 'buyer');
}

function renderFarmerPanel() {
  const dict = t();
  const f = dict.farmer;

  const cropOptions = CROPS.map((c) => {
    const lbl = state.lang === 'bm' ? c.nameBm : c.nameEn;
    return `<option value="${escapeHtml(c.id)}">${c.emoji} ${escapeHtml(lbl)}</option>`;
  }).join('');

  const batchCards = state.batches
    .map((item) => {
      const crop = cropsById[item.cropId];
      const cropName = state.lang === 'bm' ? crop.nameBm : crop.nameEn;
      const farmer = state.lang === 'bm' ? item.farmerName : item.farmerNameEn;
      return `
        <article class="produce-card">
          <div class="produce-title-row">
            <h4 class="produce-name">${crop.emoji} ${escapeHtml(cropName)} — ${item.weightKg} kg</h4>
            <span class="price-tag">${formatRm(item.pricePerKg)}/kg</span>
          </div>
          <p class="produce-meta">${escapeHtml(farmer)} • ${escapeHtml(item.subDistrict)}</p>
          <div class="badge-row">
            <span class="pill pill-demo">${escapeHtml(dict.badges.demo)}</span>
            ${item.isSurplus ? `<span class="pill pill-surplus">⚡ ${escapeHtml(dict.badges.surplus)}</span>` : ''}
            <span class="pill pill-pod">💵 ${escapeHtml(dict.badges.pod)}</span>
            <span class="pill pill-pod">${escapeHtml(dict.badges.zeroFee)}</span>
            ${statusPill(item.status)}
          </div>
          <div class="card-actions">
            ${
              item.status === 'pooled'
                ? `<button type="button" class="btn btn-outline" data-farmer-status="${escapeHtml(item.id)}:delivered">${escapeHtml(f.markDelivered)}</button>`
                : ''
            }
            ${
              item.status !== 'paid'
                ? `<button type="button" class="btn btn-primary" data-farmer-status="${escapeHtml(item.id)}:paid">✅ ${escapeHtml(f.markPaid)}</button>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  const panel = document.getElementById('panel-farmer');
  panel.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(f.heading)}</h2>
      <p class="section-sub">${escapeHtml(f.sub)}</p>
      <div class="scope-note">${escapeHtml(f.scopeNotice)}</div>
    </div>

    <div class="grid-two-equal">
      <div class="card">
        <h3 class="card-title">🌱 ${escapeHtml(f.formTitle)}</h3>
        <form id="farmer-form" class="form-grid">
          <div class="field">
            <label for="f-name">${escapeHtml(f.farmerName)}</label>
            <input id="f-name" type="text" required placeholder="${escapeHtml(f.farmerNamePlaceholder)}" />
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="f-area">${escapeHtml(f.subDistrict)}</label>
              <select id="f-area">
                <option value="Kundasang / PPK">Kundasang / Pusat Kutipan PPK</option>
                <option value="Mesilau">Mesilau</option>
                <option value="Pekan Ranau">Pekan Ranau</option>
                <option value="Bundu Tuhan">Bundu Tuhan</option>
              </select>
            </div>
            <div class="field">
              <label for="f-crop">${escapeHtml(f.crop)}</label>
              <select id="f-crop">${cropOptions}</select>
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="f-weight">${escapeHtml(f.weight)}</label>
              <input id="f-weight" type="number" min="10" max="5000" value="80" required />
            </div>
            <div class="field">
              <label for="f-min">${escapeHtml(f.minOrder)}</label>
              <input id="f-min" type="number" min="5" max="1000" value="20" required />
            </div>
          </div>
          <div class="field">
            <label for="f-price">${escapeHtml(f.price)}</label>
            <input id="f-price" type="number" step="0.10" min="0.50" max="30" value="2.50" required />
          </div>

          <label class="check-field">
            <input id="f-surplus" type="checkbox" checked />
            <span>${escapeHtml(f.surplusCheck)}</span>
          </label>

          <label class="check-field">
            <input id="f-has-wa" type="checkbox" checked />
            <span>${escapeHtml(f.hasWaCheck)}</span>
          </label>

          <button type="submit" class="btn btn-primary btn-block">${escapeHtml(f.submitBtn)}</button>
          ${state.farmerMessage ? `<div class="alert-success">${escapeHtml(state.farmerMessage)}</div>` : ''}
        </form>

        <div class="offline-box">
          <strong>📞 ${escapeHtml(f.offlineBoxTitle)}</strong>
          <p class="mini-note" style="color:#78350f">${escapeHtml(f.offlineBoxBody)} (${escapeHtml(PILOT_CONFIG.supportPhoneDisplay)})</p>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">📋 ${escapeHtml(f.myBatchesTitle)}</h3>
        <div class="produce-list">${batchCards}</div>
      </div>
    </div>
  `;

  panel.querySelector('#farmer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = panel.querySelector('#f-name').value.trim();
    const subDistrict = panel.querySelector('#f-area').value;
    const cropId = panel.querySelector('#f-crop').value;
    const weightKg = Number(panel.querySelector('#f-weight').value);
    const minOrderKg = Math.min(weightKg, Number(panel.querySelector('#f-min').value));
    const pricePerKg = Number(panel.querySelector('#f-price').value);
    const isSurplus = panel.querySelector('#f-surplus').checked;
    const hasWhatsapp = panel.querySelector('#f-has-wa').checked;

    const newBatch = {
      id: `NEW-${Date.now().toString(36)}`,
      ts: Date.now(),
      isDemo: true,
      farmerName: `${name} (Contoh Baru)`,
      farmerNameEn: `${name} (New Demo)`,
      subDistrict,
      cropId,
      weightKg,
      minOrderKg,
      pricePerKg,
      isSurplus,
      pickupWindowBm: 'Esok, 6:30 PG',
      pickupWindowEn: 'Tomorrow, 6:30 AM',
      deliveryWindowBm: 'Esok, 10:30 PG (KK)',
      deliveryWindowEn: 'Tomorrow, 10:30 AM (KK)',
      paymentTerm: 'POD',
      status: 'ready',
      phone: PILOT_CONFIG.supportWhatsappNumber,
      hasWhatsapp,
      photoTone: '#dcfce7'
    };

    state.batches.unshift(newBatch);
    state.farmerMessage = f.addedSuccess;
    persistState();
    renderAll();
    showToast(f.addedSuccess);
  });

  panel.querySelectorAll('[data-farmer-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [id, nextStatus] = btn.getAttribute('data-farmer-status').split(':');
      const target = state.batches.find((b) => b.id === id);
      if (target) {
        target.status = nextStatus;
        persistState();
        renderAll();
      }
    });
  });
  showOrders(panel, 'farmer');
}

function showOrders(panel, role) {
  const bm = state.lang === 'bm';
  const label = {
    pending: bm ? 'Menunggu pengesahan petani' : 'Waiting for farmer to confirm',
    confirmed: bm ? 'Disahkan oleh petani' : 'Confirmed by farmer',
    declined: bm ? 'Ditolak oleh petani' : 'Declined by farmer'
  };
  const cards = state.orders.map((o) => `
    <article class="card">
      <strong>${escapeHtml(o.emoji)} ${escapeHtml(o.cropName)}, ${o.qtyKg} kg — ${formatRm(o.totalPayable)}</strong>
      <p class="produce-meta">${escapeHtml(o.id)} • ${escapeHtml(o.farmerName || '')} → ${escapeHtml(o.dropoffLabel)}</p>
      <p><strong>${label[o.status] || ''}</strong></p>
      ${role === 'farmer' && o.status === 'pending' ? `
        <div class="card-actions">
          <button type="button" class="btn btn-primary" data-order="${escapeHtml(o.id)}" data-to="confirmed">${bm ? 'Sahkan pesanan' : 'Confirm order'}</button>
          <button type="button" class="btn btn-outline" data-order="${escapeHtml(o.id)}" data-to="declined">${bm ? 'Tolak' : 'Decline'}</button>
        </div>` : ''}
    </article>`).join('');
  const title = role === 'farmer' ? (bm ? 'Pesanan Masuk' : 'Incoming Orders') : (bm ? 'Status Pesanan' : 'Order Status');
  const empty = bm ? 'Belum ada pesanan.' : 'No orders yet.';
  panel.insertAdjacentHTML(role === 'farmer' ? 'afterbegin' : 'beforeend',
    `<section><h3>📦 ${title}</h3>${cards || `<p>${empty}</p>`}</section>`);
}

function answerOrder(id, to) {
  const order = state.orders.find((o) => o.id === id);
  if (!order || order.status !== 'pending') return;
  state.orders = state.orders.map((o) => (o.id === id ? { ...o, status: to } : o));
  if (to === 'declined') {
    state.batches = state.batches.map((b) => b.id === order.batchId
      ? { ...b, weightKg: b.weightKg + order.qtyKg, minOrderKg: order.prevMinKg }
      : b);
  }
  persistState();
  renderAll();
}

function renderDriverPanel() {
  const dict = t();
  const d = dict.driver;
  const stats = computeLorryStats(state.lorry, state.batches);
  const sheetText = buildDriverSheetText({
    lang: state.lang,
    lorry: state.lorry,
    pooledBatches: stats.pooledBatches,
    cropsById
  });

  const poolableBatches = state.batches.filter(
    (b) => b.weightKg > 0 && (b.status === 'ready' || b.status === 'pooled')
  );
  const listHtml = poolableBatches
    .map((item) => {
      const crop = cropsById[item.cropId];
      const cropName = state.lang === 'bm' ? crop.nameBm : crop.nameEn;
      const farmer = state.lang === 'bm' ? item.farmerName : item.farmerNameEn;
      const isPooled = item.status === 'pooled';
      return `
        <article class="produce-card">
          <div class="produce-title-row">
            <h4 class="produce-name">${crop.emoji} ${escapeHtml(cropName)} — ${item.weightKg} kg</h4>
            ${statusPill(item.status)}
          </div>
          <p class="produce-meta">${escapeHtml(farmer)} • ${escapeHtml(item.subDistrict)}</p>
          <div class="card-actions">
            ${
              isPooled
                ? `<button type="button" class="btn btn-outline" data-driver-unpool="${escapeHtml(item.id)}">${escapeHtml(d.unpoolBtn)}</button>`
                : `<button type="button" class="btn btn-primary" data-driver-pool="${escapeHtml(item.id)}">${escapeHtml(d.poolBtn)}</button>`
            }
          </div>
        </article>
      `;
    })
    .join('');

  const lorryLabel = state.lang === 'bm' ? state.lorry.labelBm : state.lorry.labelEn;
  const driverNote = state.lang === 'bm' ? state.lorry.driverNoteBm : state.lorry.driverNoteEn;

  const panel = document.getElementById('panel-driver');
  panel.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(d.heading)}</h2>
      <p class="section-sub">${escapeHtml(d.sub)}</p>
      <div class="scope-note">${escapeHtml(d.scopeNotice)}</div>
    </div>

    <div class="grid-two-equal">
      <div class="card">
        <div class="badge-row" style="margin-top:0;margin-bottom:0.5rem;">
          <span class="pill pill-demo">${escapeHtml(dict.badges.demo)}</span>
          <span class="pill pill-pod">${escapeHtml(dict.badges.zeroFee)}</span>
        </div>
        <h3 class="card-title">🚚 ${escapeHtml(d.capacityTitle)}</h3>
        <p class="produce-meta"><strong>${escapeHtml(lorryLabel)}</strong> — ${escapeHtml(driverNote)}</p>

        <div class="meter-track" aria-label="Lorry capacity used">
          <div class="meter-fill" style="width:${stats.utilizationPct}%"></div>
        </div>

        <div class="stats-row">
          <div class="stat-box">
            <div class="stat-label">${escapeHtml(d.ownLoad)}</div>
            <div class="stat-val">${state.lorry.ownHarvestKg} kg</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">${escapeHtml(d.pooledLoad)}</div>
            <div class="stat-val">${stats.pooledKg} kg</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">${escapeHtml(d.freeSpace)}</div>
            <div class="stat-val" style="color:var(--green-primary)">${stats.remainingKg} kg</div>
          </div>
        </div>

        <form id="lorry-cap-form" class="form-row-2" style="margin-top:0.75rem;">
          <div class="field">
            <label for="l-total">${escapeHtml(d.totalCap)}</label>
            <input id="l-total" type="number" min="500" max="10000" value="${state.lorry.totalCapacityKg}" />
          </div>
          <div class="field">
            <label for="l-own">${escapeHtml(d.ownLoad)}</label>
            <input id="l-own" type="number" min="0" max="10000" value="${state.lorry.ownHarvestKg}" />
          </div>
          <button type="submit" class="btn btn-secondary">${escapeHtml(d.updateCapBtn)}</button>
          <button type="button" id="btn-dispatch-lorry" class="btn btn-primary">▶ ${escapeHtml(d.dispatchBtn)}</button>
        </form>
        ${state.driverMessage ? `<div class="alert-success">${escapeHtml(state.driverMessage)}</div>` : ''}

        <h4 style="margin:1.1rem 0 0.4rem;">📲 ${escapeHtml(d.sheetTitle)}</h4>
        <pre class="whatsapp-preview">${escapeHtml(sheetText)}</pre>
        <div class="card-actions">
          <button type="button" id="btn-copy-sheet" class="btn btn-primary">📋 ${escapeHtml(d.copySheetBtn)}</button>
          <a class="btn btn-secondary" target="_blank" rel="noopener noreferrer" href="${makeWaLink(state.lorry.driverPhone, sheetText)}">💬 WhatsApp</a>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">📦 ${escapeHtml(d.stagedTitle)}</h3>
        ${state.driverError ? `<div class="alert-error" style="margin-bottom:0.8rem;">${escapeHtml(state.driverError)}</div>` : ''}
        <div class="produce-list">${listHtml}</div>
      </div>
    </div>
  `;

  
panel.querySelector('#lorry-cap-form')?.addEventListener('submit', (e) => {
    e.preventDefault();

    const total = Number(panel.querySelector('#l-total').value);
    const own = Number(panel.querySelector('#l-own').value);
    const pooled = computeLorryStats(state.lorry, state.batches).pooledKg;

    if (total > 0 && own >= 0 && own + pooled <= total) {
        state.lorry.totalCapacityKg = total;
        state.lorry.ownHarvestKg = own;
        state.driverError = '';
        state.driverMessage = '';
        persistState();
        renderDriverPanel();
    } else {
        state.driverError = `Invalid capacity. Your total load would be ${own + pooled} kg, but the lorry capacity is ${total} kg.`;
        state.driverMessage = '';
        renderDriverPanel();
    }
});


  panel.querySelector('#btn-dispatch-lorry')?.addEventListener('click', () => {
    const res = dispatchPooledLorry(state.batches);
    if (res.count === 0) {
      state.driverError = d.noPooledErr;
      state.driverMessage = '';
      renderDriverPanel();
      return;
    }
    state.batches = res.updatedBatches;
    state.driverError = '';
    state.driverMessage = d.dispatchedMsg;
    persistState();
    renderAll();
    showToast(d.dispatchedMsg);
  });

  panel.querySelectorAll('[data-driver-pool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-driver-pool');
      const check = canPoolBatch(state.lorry, state.batches, id);
      if (!check.ok) {
        state.driverError = d.overloadErr;
        state.driverMessage = '';
        renderDriverPanel();
        return;
      }
      const target = state.batches.find((b) => b.id === id);
      if (target) target.status = 'pooled';
      state.driverError = '';
      state.driverMessage = '';
      persistState();
      renderAll();
    });
  });

  panel.querySelectorAll('[data-driver-unpool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-driver-unpool');
      const target = state.batches.find((b) => b.id === id);
      if (target) target.status = 'ready';
      state.driverError = '';
      state.driverMessage = '';
      persistState();
      renderAll();
    });
  });

  panel.querySelector('#btn-copy-sheet')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(sheetText);
      showToast(d.copiedMsg);
    } catch {
      showToast(d.copiedMsg);
    }
  });
}

function buildElevationSvg(lang) {
  const labels =
    lang === 'bm'
      ? ['Kundasang (1,500m)', 'Pekan Nabalu (900m)', 'Tamparuli (120m)', 'Inanam (25m)', 'Kota Kinabalu (5m)']
      : ['Kundasang (1,500m)', 'Pekan Nabalu (900m)', 'Tamparuli (120m)', 'Inanam (25m)', 'Kota Kinabalu (5m)'];

  return `
    <div class="elevation-wrap">
      <svg class="elevation-svg" viewBox="0 0 720 175" role="img" aria-label="Kundasang to Kota Kinabalu elevation profile">
        <defs>
          <linearGradient id="hillGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#86efac" stop-opacity="0.7" />
            <stop offset="100%" stop-color="#dcfce7" stop-opacity="0.15" />
          </linearGradient>
        </defs>
        <path d="M 40 42 L 205 76 L 370 124 L 535 138 L 680 144 L 680 160 L 40 160 Z" fill="url(#hillGrad)" />
        <polyline points="40,42 205,76 370,124 535,138 680,144" fill="none" stroke="#166534" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="40" cy="42" r="8" fill="#166534" />
        <circle cx="205" cy="76" r="7" fill="#15803d" />
        <circle cx="370" cy="124" r="7" fill="#15803d" />
        <circle cx="535" cy="138" r="7" fill="#15803d" />
        <circle cx="680" cy="144" r="8" fill="#0f172a" />

        <text x="40" y="24" font-size="12" font-weight="700" fill="#0f172a" text-anchor="start">${escapeHtml(labels[0])}</text>
        <text x="205" y="58" font-size="12" font-weight="700" fill="#0f172a" text-anchor="middle">${escapeHtml(labels[1])}</text>
        <text x="370" y="106" font-size="12" font-weight="700" fill="#0f172a" text-anchor="middle">${escapeHtml(labels[2])}</text>
        <text x="535" y="120" font-size="12" font-weight="700" fill="#0f172a" text-anchor="middle">${escapeHtml(labels[3])}</text>
        <text x="680" y="126" font-size="12" font-weight="700" fill="#0f172a" text-anchor="end">${escapeHtml(labels[4])}</text>

        <text x="40" y="168" font-size="11" font-weight="700" fill="#166534" text-anchor="start">KM 0</text>
        <text x="205" y="168" font-size="11" font-weight="700" fill="#334155" text-anchor="middle">KM 34</text>
        <text x="370" y="168" font-size="11" font-weight="700" fill="#334155" text-anchor="middle">KM 65</text>
        <text x="535" y="168" font-size="11" font-weight="700" fill="#334155" text-anchor="middle">KM 89</text>
        <text x="680" y="168" font-size="11" font-weight="700" fill="#0f172a" text-anchor="end">KM 100</text>
      </svg>
    </div>
  `;
}

function renderCorridorPanel() {
  const c = t().corridor;

  const stopsHtml = ROUTE_STOPS.map((s) => {
    const name = state.lang === 'bm' ? s.nameBm : s.nameEn;
    const role = state.lang === 'bm' ? s.roleBm : s.roleEn;
    return `
      <div class="route-node">
        <div class="route-km">KM ${s.km} • ${s.elevationM}m</div>
        <div class="route-name">${escapeHtml(name)}</div>
        <div class="route-meta">${escapeHtml(role)}</div>
      </div>
    `;
  }).join('');

  const pricesHtml = CROPS.map((crop) => {
    const name = state.lang === 'bm' ? crop.nameBm : crop.nameEn;
    return `
      <div class="data-item">
        <strong>${crop.emoji} ${escapeHtml(name)} — ${escapeHtml(crop.refRangeRm)}</strong>
        <span class="mini-note">${escapeHtml(crop.sourceNote)}</span>
      </div>
    `;
  }).join('');

  const verifiedHtml = TRANSPARENCY_DATA.verifiedFacts
    .map((x) => {
      const lbl = state.lang === 'bm' ? x.labelBm : x.labelEn;
      const val = state.lang === 'bm' ? x.valueBm : x.valueEn;
      return `<div class="data-item"><strong>${escapeHtml(lbl)}</strong><span>${escapeHtml(val)}</span></div>`;
    })
    .join('');

  const futureHtml = TRANSPARENCY_DATA.futureObtainableData
    .map((x) => {
      const lbl = state.lang === 'bm' ? x.labelBm : x.labelEn;
      const val = state.lang === 'bm' ? x.valueBm : x.valueEn;
      return `<div class="data-item future"><strong>${escapeHtml(lbl)}</strong><span>${escapeHtml(val)}</span></div>`;
    })
    .join('');

  const assumptionsHtml = TRANSPARENCY_DATA.pilotAssumptions
    .map((x) => {
      const lbl = state.lang === 'bm' ? x.labelBm : x.labelEn;
      const val = state.lang === 'bm' ? x.valueBm : x.valueEn;
      return `<div class="data-item assumption"><strong>${escapeHtml(lbl)}</strong><span>${escapeHtml(val)}</span></div>`;
    })
    .join('');

  const panel = document.getElementById('panel-corridor');
  panel.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(c.heading)}</h2>
      <p class="section-sub">${escapeHtml(c.sub)}</p>
    </div>

    <div class="card">
      <h3 class="card-title">🗺️ ${escapeHtml(c.routeTitle)}</h3>
      ${buildElevationSvg(state.lang)}
      <div class="route-strip">${stopsHtml}</div>
    </div>

    <div class="grid-two-equal" style="margin-top:1.2rem;">
      <div class="card">
        <h3 class="card-title">💰 ${escapeHtml(c.pricesTitle)}</h3>
        <p class="mini-note" style="margin-bottom:0.75rem;">${escapeHtml(c.pricesNote)}</p>
        ${pricesHtml}
      </div>

      <div class="card">
        <h3 class="card-title">📊 ${escapeHtml(c.verifiedTitle)}</h3>
        ${verifiedHtml}
        <h3 class="card-title" style="margin-top:1rem;">🏛️ ${escapeHtml(c.futureTitle)}</h3>
        ${futureHtml}
        <h3 class="card-title" style="margin-top:1rem;">🧪 ${escapeHtml(c.assumptionsTitle)}</h3>
        ${assumptionsHtml}
      </div>
    </div>
  `;
}

function renderAll() {
  updateChrome();
  renderBuyerPanel();
  renderFarmerPanel();
  renderDriverPanel();
  renderCorridorPanel();
}

function bindGlobalEvents() {
  document.getElementById('btn-lang-bm').addEventListener('click', () => {
    state.lang = 'bm';
    state.lastOrderText = '';
    persistState();
    renderAll();
  });
  document.getElementById('btn-lang-en').addEventListener('click', () => {
    state.lang = 'en';
    state.lastOrderText = '';
    persistState();
    renderAll();
  });

  document.getElementById('btn-font-sm').addEventListener('click', () => {
    state.fontScale = 0.92;
    persistState();
    updateChrome();
  });
  document.getElementById('btn-font-md').addEventListener('click', () => {
    state.fontScale = 1;
    persistState();
    updateChrome();
  });
  document.getElementById('btn-font-lg').addEventListener('click', () => {
    state.fontScale = 1.18;
    persistState();
    updateChrome();
  });

  document.getElementById('btn-reset-demo').addEventListener('click', () => {
    if (confirm('Reset demo data for ALL users? / Set semula untuk SEMUA pengguna?')) resetDemoState();
  });

  document.querySelectorAll('.role-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      persistState();
      updateChrome();
    });
  });
}

bindGlobalEvents();
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-order]');
  if (btn) answerOrder(btn.dataset.order, btn.dataset.to);
});
renderAll();

// Redraw after remote changes, but never while someone is typing.
const typing = () => document.activeElement?.matches('input, select, textarea');
let stale = false;
const refresh = () => { stale = typing(); if (!stale) renderAll(); };
document.addEventListener('focusout', () => setTimeout(() => stale && refresh(), 200));
startSync(state, refresh, () => showToast('Sync failed / Gagal segerak'));
