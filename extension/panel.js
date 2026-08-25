/**
 * UI: кнопка на Allegro и панель расчёта на Alibaba.
 * Вся математика — в engine.js, здесь только сборка входных данных и отрисовка.
 */
(function (root) {
  'use strict';

  var fmtPLN = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 });
  var fmtPLN2 = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 2 });
  var fmtUSD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var fmtUSD2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
  var fmtInt = new Intl.NumberFormat('pl-PL');

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ══════════════════════════════════════════════════════════════════
  //  КНОПКА НА ALLEGRO
  // ══════════════════════════════════════════════════════════════════

  function mountAllegroButton(onCapture) {
    if (document.getElementById('wdt-btn')) return;
    var btn = el('button', '', '<span>📊</span><span id="wdt-btn-label">Взять в расчёт</span>');
    btn.id = 'wdt-btn';
    btn.type = 'button';

    btn.addEventListener('click', function () {
      var data = onCapture();
      var label = document.getElementById('wdt-btn-label');
      if (data && data.price) {
        btn.classList.add('wdt-saved');
        label.textContent = 'Готово — открой Alibaba';
        setTimeout(function () {
          btn.classList.remove('wdt-saved');
          label.textContent = 'Взять в расчёт';
        }, 3500);
      } else {
        label.textContent = 'Не нашёл цену на странице';
        setTimeout(function () { label.textContent = 'Взять в расчёт'; }, 3500);
      }
    });

    document.body.appendChild(btn);
  }

  // ══════════════════════════════════════════════════════════════════
  //  ПАНЕЛЬ НА ALIBABA
  // ══════════════════════════════════════════════════════════════════

  function createPanel() {
    var wrap = el('div');
    wrap.id = 'wdt-panel';

    var head = el('div', 'wdt-head');
    var toggle = el('button', 'wdt-icon-btn', '⟩');
    toggle.title = 'Свернуть';
    var title = el('h2', '', 'Woodito · расчёт импорта');
    var gear = el('button', 'wdt-icon-btn', '⚙');
    gear.title = 'Настройки';
    gear.addEventListener('click', function () {
      if (chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    });
    toggle.addEventListener('click', function () {
      wrap.classList.toggle('wdt-collapsed');
      toggle.textContent = wrap.classList.contains('wdt-collapsed') ? '⟨' : '⟩';
    });
    head.appendChild(toggle);
    head.appendChild(title);
    head.appendChild(gear);

    var body = el('div', 'wdt-body');
    wrap.appendChild(head);
    wrap.appendChild(body);
    document.body.appendChild(wrap);

    return { root: wrap, body: body };
  }

  // ── Расчёт одной ступени ─────────────────────────────────────────

  function computeTier(tier, qty, state) {
    var s = state.settings;
    var rates = state.rates;
    var p = state.packing;

    var unitsPerCarton = p.unitsPerCarton > 0 ? p.unitsPerCarton : 1;
    var cartons = qty / unitsPerCarton;
    var volumeM3 = cartons * (p.cartonVolumeM3 || 0);
    var weightKg = cartons * (p.cartonWeightKg || 0);

    var freight = PnLConfig.calcFreight(volumeM3, weightKg, s.freight);
    var usdRate = rates.USD || 1;
    var batchDeliveryUsd = freight.priceUsd + ((s.freight.portToWarehousePln || 0) / usdRate);

    var result = PnLEngine.calculate({
      business: Object.assign({}, s.business, { currency: 'USD' }),
      purchase: {
        unitPrice: tier.price,
        batchSize: qty,
        batchDelivery: batchDeliveryUsd,
        deliveryCurrency: 'USD',
        brokerFee: s.freight.brokerFeePln || 0,
        hsCode: state.hsCode,
        dutyRateOverride: state.dutyRate,
        priceWithVat: false,
        length: 0, width: 0, height: 0
      },
      allegro: Object.assign({}, s.allegro, { category: state.category }),
      sales: { salePrice: state.salePrice, monthlySales: s.sales.monthlySales },
      costs: s.costs,
      employees: { count: 0, avgSalaryBrutto: 0, ownerOnPayroll: false, ownerSalaryBrutto: 0 },
      exchangeRates: rates
    });

    var marginOper = result.salePriceNetto > 0
      ? (result.profitOperational / result.salePriceNetto * 100)
      : 0;

    var cash = s.business.art33a ? result.batch.cashNeeded : result.batch.cashNeededWithVat;
    var batchProfit = result.profitOperational * qty;

    return {
      tier: tier, qty: qty, volumeM3: volumeM3, weightKg: weightKg,
      freight: freight, r: result, marginOper: marginOper,
      cash: cash,
      batchProfit: batchProfit,
      perZloty: cash > 0 ? batchProfit / cash : 0
    };
  }

  function marginClass(m, target) {
    if (m >= target) return 'wdt-good';
    if (m >= target * 0.5) return 'wdt-mid';
    return 'wdt-bad';
  }

  // ── Отрисовка ────────────────────────────────────────────────────

  function render(panel, state, handlers) {
    var body = panel.body;
    body.innerHTML = '';

    // ── Нет товара с Allegro ──
    if (!state.allegro || !state.allegro.price) {
      body.appendChild(el('div', 'wdt-empty',
        '<b>Сначала выбери товар на Allegro</b>' +
        'Открой карточку товара на allegro.pl и нажми кнопку ' +
        '«📊 Взять в расчёт» в правом нижнем углу. Потом возвращайся сюда.'));
      return;
    }

    // ── Карточка товара с Allegro ──
    var a = state.allegro;
    var prodCard = el('div', 'wdt-card');
    prodCard.appendChild(el('h3', '', 'Товар на Allegro'));
    var prod = el('div', 'wdt-prod');
    prod.innerHTML =
      (a.image ? '<img src="' + esc(a.image) + '" alt="">' : '') +
      '<div>' +
        '<div class="wdt-prod-name">' + esc(a.title) + '</div>' +
        '<div class="wdt-prod-price">' + fmtPLN2.format(a.price) + '</div>' +
        '<div class="wdt-prod-sub">' +
          (a.competitors && a.competitors.min
            ? 'конкуренты: ' + fmtPLN2.format(a.competitors.min) + ' – ' + fmtPLN2.format(a.competitors.max)
            : 'цены конкурентов не найдены') +
          (a.demand && a.demand.ratings ? ' · ' + fmtInt.format(a.demand.ratings) + ' оценок' : '') +
        '</div>' +
      '</div>';
    prodCard.appendChild(prod);

    // Выбор цены, по которой считаем
    var priceRow = el('div', 'wdt-field');
    priceRow.style.marginTop = '10px';
    priceRow.innerHTML = '<label>Считать по цене продажи, zł</label>';
    var priceInput = el('input');
    priceInput.type = 'number';
    priceInput.step = '0.01';
    priceInput.value = state.salePrice;
    priceInput.addEventListener('input', function () {
      state.salePrice = parseFloat(this.value) || 0;
      handlers.onChange();
    });
    priceRow.appendChild(priceInput);
    if (a.competitors && a.competitors.min && a.competitors.min < a.price) {
      var hint = el('div', 'wdt-hint wdt-warn');
      hint.innerHTML = '<button class="wdt-link" id="wdt-use-min">мин. конкурент ' +
        fmtPLN2.format(a.competitors.min) + '</button>';
      priceRow.appendChild(hint);
    }
    prodCard.appendChild(priceRow);
    body.appendChild(prodCard);

    if (document.getElementById('wdt-use-min')) {
      document.getElementById('wdt-use-min').addEventListener('click', function () {
        state.salePrice = a.competitors.min;
        handlers.onChange();
      });
    }

    // ── Упаковка ──
    var packCard = el('div', 'wdt-card');
    packCard.appendChild(el('h3', '', 'Упаковка'));
    var grid = el('div', 'wdt-grid');

    function numField(label, key, step, placeholder) {
      var f = el('div', 'wdt-field');
      f.innerHTML = '<label>' + label + '</label>';
      var i = el('input');
      i.type = 'number';
      i.step = step;
      i.placeholder = placeholder || '';
      i.value = state.packing[key] || '';
      i.addEventListener('input', function () {
        state.packing[key] = parseFloat(this.value) || 0;
        handlers.onChange();
      });
      f.appendChild(i);
      return f;
    }

    grid.appendChild(numField('шт в коробке', 'unitsPerCarton', '1', '1'));
    grid.appendChild(numField('объём коробки, м³', 'cartonVolumeM3', '0.001', '0.10'));
    grid.appendChild(numField('вес коробки, кг', 'cartonWeightKg', '0.1', '12'));

    var dutyField = el('div', 'wdt-field');
    dutyField.innerHTML = '<label>пошлина, %</label>';
    var dutyInput = el('input');
    dutyInput.type = 'number';
    dutyInput.step = '0.1';
    dutyInput.value = state.dutyRate;
    dutyInput.addEventListener('input', function () {
      state.dutyRate = parseFloat(this.value) || 0;
      handlers.onChange();
    });
    dutyField.appendChild(dutyInput);
    grid.appendChild(dutyField);

    packCard.appendChild(grid);
    body.appendChild(packCard);

    if (!state.packing.cartonVolumeM3) {
      body.appendChild(el('div', 'wdt-verdict wdt-v-mid', 'Заполни объём коробки'));
      return;
    }

    // ── Расчёт по ступеням ──
    var tiers = (state.alibaba && state.alibaba.tiers) || [];
    if (!tiers.length) {
      body.appendChild(el('div', 'wdt-verdict wdt-v-mid', 'Цены на странице не найдены'));
      tiers = [{ price: state.manualPrice || 0, minQty: state.manualQty || 0 }];
    }

    var rows = tiers
      .filter(function (t) { return t.price > 0; })
      .map(function (t) {
        var qty = t.minQty || state.alibaba.moq || 0;
        return qty > 0 ? computeTier(t, qty, state) : null;
      })
      .filter(Boolean);

    if (!rows.length) {
      body.appendChild(el('div', 'wdt-verdict wdt-v-mid', 'Нет данных о количестве — не могу посчитать партию'));
      return;
    }

    var target = state.settings.targetMargin;

    // Выбираем НЕ максимальную маржу, а минимальную партию, которая проходит
    // по порогу. Максимум маржи почти всегда на самой большой ступени — но там
    // деньги и склад, а не прибыль. Связывающее ограничение — оборотка.
    rows.sort(function (a, b) { return a.qty - b.qty; });
    var best = rows.filter(function (x) { return x.marginOper >= target; })[0] ||
               rows.reduce(function (acc, x) { return x.marginOper > acc.marginOper ? x : acc; }, rows[0]);

    // ── Цифры ──
    var stats = el('div', 'wdt-stats');
    function stat(value, label, cls) {
      var d = el('div', 'wdt-stat');
      d.innerHTML = '<div class="wdt-stat-val' + (cls ? ' ' + cls : '') + '">' + value + '</div>' +
                    '<div class="wdt-stat-lbl">' + label + '</div>';
      stats.appendChild(d);
    }
    stat(best.marginOper.toFixed(0) + '%', 'маржа', marginClass(best.marginOper, target));
    stat(fmtPLN.format(best.cash), 'вложения');
    stat(fmtPLN2.format(best.perZloty), 'на 1 zł');
    stat(fmtInt.format(best.qty) + ' шт', 'партия');
    body.appendChild(stats);

    // ── Таблица по ступеням ──
    var tierCard = el('div', 'wdt-card');
    tierCard.appendChild(el('h3', '', 'Ступени цены поставщика'));
    var table = el('table', 'wdt-tiers');
    table.innerHTML =
      '<thead><tr><th>Партия</th><th>Себест.</th><th>Маржа</th><th>На 1 zł</th><th>Вложения</th></tr></thead>';
    var tbody = el('tbody');
    rows.forEach(function (row) {
      var tr = el('tr', row === best ? 'wdt-best' : '');
      tr.innerHTML =
        '<td class="wdt-qty">' + fmtInt.format(row.qty) + ' шт' +
          '<small>' + fmtUSD2.format(row.tier.price) + '/шт · ' +
          row.volumeM3.toFixed(1) + ' м³</small></td>' +
        '<td>' + fmtPLN2.format(row.r.costPerUnit) + '</td>' +
        '<td class="' + marginClass(row.marginOper, target) + '">' + row.marginOper.toFixed(0) + '%</td>' +
        '<td>' + fmtPLN2.format(row.perZloty) + '</td>' +
        '<td>' + fmtPLN.format(row.cash) + '</td>';
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tierCard.appendChild(table);
    body.appendChild(tierCard);

    // ── Разбор лучшей ступени ──
    var r = best.r;
    var detail = el('div', 'wdt-card');
    detail.appendChild(el('h3', '', 'Себестоимость единицы · партия ' + fmtInt.format(best.qty) + ' шт'));
    var rowsHtml = '';
    function line(label, value, cls) {
      rowsHtml += '<div class="wdt-row' + (cls ? ' ' + cls : '') + '">' +
        '<span class="wdt-row-label">' + label + '</span><span>' + value + '</span></div>';
    }
    line('Товар', fmtPLN2.format(r.purchaseNettoPLN));
    line('Фрахт + порт→склад', fmtPLN2.format(r.deliveryPerUnit));
    line('Пошлина ' + r.dutyRatePercent.toFixed(1) + '%', fmtPLN2.format(r.dutyAmount));
    line('Брокер', fmtPLN2.format(r.brokerPerUnit));
    if (r.costPackaging) line('Упаковка / склад', fmtPLN2.format(r.costPackaging));
    if (r.costBuffer) line('Буфер ' + state.settings.costs.bufferPercent + '%', fmtPLN2.format(r.costBuffer));
    line('Себестоимость', fmtPLN2.format(r.costPerUnit), 'wdt-total');
    detail.appendChild(el('div', 'wdt-rows', rowsHtml));

    rowsHtml = '';
    line('Цена продажи', fmtPLN2.format(r.salePriceBrutto));
    line('Комиссия Allegro ' + r.allegroFeePercent + '%', '−' + fmtPLN2.format(r.allegroFeeEffective));
    line('Доставка покупателю', '−' + fmtPLN2.format(r.deliveryCostEffective));
    if (r.advertisingCost) line('Реклама', '−' + fmtPLN2.format(r.advertisingCost));
    if (r.returnCost) line('Возвраты', '−' + fmtPLN2.format(r.returnCost));
    line('Прибыль с товара', fmtPLN2.format(r.profitOperational), 'wdt-total');
    line('После ZUS и фикс. расходов', fmtPLN2.format(r.profitNet));
    line('Прибыль с партии', fmtPLN.format(best.batchProfit), 'wdt-total');
    var sep = el('div', 'wdt-rows', rowsHtml);
    sep.style.marginTop = '10px';
    detail.appendChild(sep);
    body.appendChild(detail);

    // ── Логистика ──
    var frCard = el('div', 'wdt-card');
    frCard.appendChild(el('h3', '', 'Логистика · ' + best.volumeM3.toFixed(1) + ' м³'));
    best.freight.options.forEach(function (o) {
      var line = el('div', 'wdt-freight-opt' + (o.mode === best.freight.mode ? ' wdt-chosen' : ''));
      line.innerHTML = '<span>' + esc(o.label) +
        (o.fill !== undefined ? ' · заполнен на ' + o.fill + '%' : '') + '</span>' +
        '<span>' + fmtUSD.format(o.priceUsd) + '</span>';
      frCard.appendChild(line);
    });
    // Плоская ставка $/м³ верна только на малых объёмах: реальные LCL-тарифы
    // растут с объёмом, и примерно с 15–20 м³ контейнер обычно выходит дешевле.
    // Если модель выбрала сборный груз на большом объёме — предупреждаем, а не врём.
    if (best.freight.mode === 'lcl' && best.volumeM3 > 20) {
      frCard.appendChild(el('div', 'wdt-hint wdt-warn',
        'Ставка LCL достоверна до ~20 м³'));
    }
    body.appendChild(frCard);

    body.appendChild(el('div', 'wdt-foot',
      'Курс NBP: 1 USD = ' + (state.rates.USD || 0).toFixed(4) + ' zł'));
  }

  root.PnLPanel = {
    mountAllegroButton: mountAllegroButton,
    createPanel: createPanel,
    render: render,
    computeTier: computeTier
  };
})(typeof self !== 'undefined' ? self : this);
