/**
 * Allegro P&L Engine — единственный источник правды для всех расчётов.
 *
 * Используется одновременно:
 *   - index.html (веб-калькулятор, PWA)
 *   - extension/  (расширение Chrome: панель на карточке Allegro / Alibaba)
 *
 * Дублировать формулы в двух местах НЕЛЬЗЯ — разъедутся тихо и незаметно.
 *
 * Все ставки собраны в RATES с датой и источником. При обновлении тарифов
 * правим ТОЛЬКО RATES и поднимаем RATES.updated.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PnLEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ══════════════════════════════════════════════════════════════════
  //  СТАВКИ И ТАРИФЫ
  // ══════════════════════════════════════════════════════════════════

  var RATES = {
    updated: '2026-08-25',
    notes: {
      smart: 'Allegro Smart! — тиры по стоимости заказа, в силе со 2 марта 2026. ' +
             'Источник: profiro.pl + upselli.pl (совпадают по крайним точкам 0,79–11,89 zł ' +
             'и порогу бесплатной доставки 49,90 zł). ФИНАЛЬНО СВЕРИТЬ в панели продавца — ' +
             'официальная таблица доступна только после логина.',
      commissions: 'Комиссии Allegro — на 2026 не менялись (cashless.pl, изменения 02/2026).',
      zus: 'ZUS 2026. Zdrowotna с 2026 считается от 100% минималки (правило 75% истекло). ' +
           'Минималка 2026 = 4806 zł.',
      duty: 'Ставки пошлин — справочные. ВСЕГДА сверять конкретный 10-значный код ' +
            'в ISZTAR4 / TARIC. Для нестандартного товара использовать dutyRateOverride.'
    }
  };

  // ── Пошлины ЕС по HS-коду ──────────────────────────────────────────
  // verified: true  — ставка подтверждена источником
  // verified: false — унаследовано, требует сверки в ISZTAR4
  var CUSTOMS_DUTIES = {
    '9503': { name: 'Zabawki (Игрушки)',            rate: 0,    verified: true,
              note: 'Деревянные игрушки — 0%. У части подсубпозиций (напр. пластик) ставка ненулевая.' },
    '9504': { name: 'Gry (Игры)',                   rate: 0,    verified: false },
    '9403': { name: 'Meble (Мебель)',               rate: 2.7,  verified: true,
              note: 'Деревянная мебель обычно 2,7%. Диапазон по группе 0–5,6%.' },
    '9401': { name: 'Meble do siedzenia (Сиденья)', rate: 0,    verified: false,
              note: 'Диапазон 0–2,7% в зависимости от материала. Сверить.' },
    '4421': { name: 'Wyroby z drewna (Изделия из дерева)', rate: 0, verified: false },
    '6402': { name: 'Obuwie (Обувь)',               rate: 17,   verified: false },
    '6110': { name: 'Odzież dziana',                rate: 12,   verified: false },
    '6204': { name: 'Odzież damska',                rate: 12,   verified: false },
    '8471': { name: 'Komputery',                    rate: 0,    verified: false },
    '8517': { name: 'Telefony',                     rate: 0,    verified: false },
    '4202': { name: 'Torby (Сумки)',                rate: 9.7,  verified: false },
    'custom': { name: '— ввести ставку вручную —',  rate: 0,    verified: true,
                note: 'Ставку берём из ISZTAR4 и вводим в поле dutyRateOverride.' }
  };

  // ── Комиссии Allegro (netto, % от цены brutto) ─────────────────────
  var ALLEGRO_COMMISSIONS = {
    zabawki:              { name: 'Zabawki',              rate: 11.5, max: null },
    zabawki_lego:         { name: 'LEGO',                 rate: 5,    max: null },
    zabawki_klocki:       { name: 'Klocki',               rate: 8,    max: null },
    zabawki_lalki:        { name: 'Lalki i akcesoria',    rate: 9,    max: null },
    elektronika:          { name: 'Elektronika',          rate: 8,    max: 250 },
    elektronika_laptopy:  { name: 'Laptopy/Komputery',    rate: 2.5,  max: null },
    elektronika_telefony: { name: 'Smartfony',            rate: 4.5,  max: null },
    odziez:               { name: 'Odzież',               rate: 12,   max: null },
    dom_ogrod:            { name: 'Dom i Ogród',          rate: 9,    max: 250 },
    sport:                { name: 'Sport',                rate: 10,   max: 250 },
    supermarket:          { name: 'Supermarket',          rate: 10.5, max: null },
    supermarket_karmy:    { name: 'Karmy dla zwierząt',   rate: 6,    max: null },
    zdrowie:              { name: 'Zdrowie',              rate: 10.5, max: null },
    zdrowie_leki:         { name: 'Leki bez recepty',     rate: 1,    max: null },
    motoryzacja:          { name: 'Motoryzacja',          rate: 7,    max: 50 },
    inne:                 { name: 'Inne/Pozostałe',       rate: 17,   max: null }
  };

  var MIN_ALLEGRO_FEE = 0.25;

  // ── Allegro Smart! — доплата продавца, тиры по стоимости заказа ────
  // В силе со 2 марта 2026. До этого была плоская ставка (модель изменилась
  // структурно, не только численно).
  var SMART_THRESHOLDS = [44.99, 64.99, 99.99, 149.99, Infinity];

  var SMART_TIERS = {
    ad_automat:  { name: 'Allegro Delivery — automat/punkt (One Box, ORLEN, DHL BOX, DPD Pickup)',
                   costs: [0.99, 1.99, 3.69, 6.19, 7.99] },
    ad_kurier:   { name: 'Allegro Delivery — kurier (One Kurier, DPD, DHL)',
                   costs: [1.79, 3.69, 5.59, 8.99, 11.29] },
    other_automat: { name: 'Poza Allegro Delivery — automat/punkt (InPost Paczkomat, Pocztex)',
                   costs: [1.59, 3.19, 5.19, 7.89, 9.99] },
    other_kurier: { name: 'Poza Allegro Delivery — kurier (InPost, DPD, Pocztex)',
                   costs: [1.99, 3.99, 6.09, 9.49, 11.89] },
    list:        { name: 'List polecony / MiniPrzesyłka',
                   costs: [0.79, 1.69, 2.49, 3.69, 4.49] }
  };

  // Заказы ниже первого порога: доплаты продавца нет.
  var SMART_MIN_ORDER = 30.00;

  // Старые ключи из сохранённых товаров (localStorage) → новые группы.
  // При неоднозначности мапим на БОЛЕЕ ДОРОГОЙ вариант: калькулятор,
  // который занижает расход, опаснее того, который завышает.
  var LEGACY_METHOD_MAP = {
    one_box:    'ad_automat',
    one_punkt:  'ad_automat',
    paczkomat:  'other_automat',  // InPost Paczkomat — вне Allegro Delivery
    kurier:     'other_kurier',   // Kurier InPost — вне Allegro Delivery
    kurier_dpd: 'ad_kurier',      // DPD входит в Allegro Delivery
    minikurier: 'other_kurier'
  };

  // ── Доставка ВНЕ Smart! (продавец платит полностью, brutto) ────────
  var DELIVERY_COSTS = {
    ad_automat:    { name: 'Allegro Delivery — automat/punkt', cost: 10.49, maxWeight: 25, verified: true },
    ad_kurier:     { name: 'Allegro Delivery — kurier',        cost: 15.99, maxWeight: 30, verified: false },
    other_automat: { name: 'InPost Paczkomat / Pocztex',       cost: 10.95, maxWeight: 25, verified: false },
    other_kurier:  { name: 'Kurier InPost / DPD / Pocztex',    cost: 14.99, maxWeight: 30, verified: false },
    list:          { name: 'List polecony / MiniPrzesyłka',    cost: 12.99, maxWeight: 10, verified: false }
  };

  // ── ZUS 2026 ───────────────────────────────────────────────────────
  // Zdrowotna: с 2026 база = 100% минималки (правило 75% истекло).
  // Минималка 2026 = 4806 zł → 9% × 4806 = 432,54 zł.
  var MIN_HEALTH = 432.54;

  // Składki społeczne (без zdrowotnej), 2026
  var ZUS_SOCIAL_RATES = {
    ulga:          { name: 'Ulga na start (1-6 мес)',      social: 0 },
    preferencyjny: { name: 'Preferencyjny (7-30 мес)',     social: 456.18 },
    maly:          { name: 'Mały ZUS Plus (do 36 mies)',   social: 700 },
    duzy:          { name: 'Duży ZUS (с 31 мес)',          social: 1926.76 }
  };

  // Zdrowotna для ryczałt — по годовому przychodowi, 2026
  var RYCZALT_HEALTH_RATES = {
    '60k':   498.35,
    '300k':  830.58,
    '300k+': 1495.04
  };

  // Лимит вычета zdrowotnej для liniowego: 14 100 zł/год = 1175 zł/мес (2026)
  var HEALTH_DEDUCTION_LIMIT_MONTHLY = 1175;

  // Skala podatkowa 2026 — без изменений против 2025
  var KWOTA_WOLNA = 30000;
  var SKALA_THRESHOLD = 120000;

  var SUBSCRIPTION_COSTS = {
    none:          { name: 'Bez abonamentu',        monthly: 0 },
    podstawowy:    { name: 'Podstawowy (49zł)',     monthly: 49 },
    profesjonalny: { name: 'Profesjonalny (199zł)', monthly: 199 }
  };

  var VAT_RATE = 0.23;
  var ZUS_EMPLOYER_RATE = 0.20;

  // ══════════════════════════════════════════════════════════════════
  //  ХЕЛПЕРЫ
  // ══════════════════════════════════════════════════════════════════

  /** Нормализует ключ способа доставки (поддержка старых сохранений). */
  function normalizeMethod(method) {
    if (SMART_TIERS[method]) return method;
    return LEGACY_METHOD_MAP[method] || 'other_automat';
  }

  /** Доплата продавца в Smart! — зависит от стоимости заказа (с 02.03.2026). */
  function getSmartPrice(salePriceBrutto, deliveryMethod) {
    var key = normalizeMethod(deliveryMethod);
    var tier = SMART_TIERS[key];
    if (salePriceBrutto < SMART_MIN_ORDER) return 0;
    for (var i = 0; i < SMART_THRESHOLDS.length; i++) {
      if (salePriceBrutto <= SMART_THRESHOLDS[i]) return tier.costs[i];
    }
    return tier.costs[tier.costs.length - 1];
  }

  /** Стоимость доставки вне Smart!. */
  function getDeliveryCost(deliveryMethod) {
    var key = normalizeMethod(deliveryMethod);
    return (DELIVERY_COSTS[key] || DELIVERY_COSTS.other_automat).cost;
  }

  /** Ставка пошлины в % — override имеет приоритет над таблицей. */
  function getDutyRate(purchase) {
    if (purchase.dutyRateOverride !== undefined &&
        purchase.dutyRateOverride !== null &&
        purchase.dutyRateOverride !== '') {
      var v = parseFloat(purchase.dutyRateOverride);
      if (!isNaN(v)) return v;
    }
    var entry = CUSTOMS_DUTIES[purchase.hsCode];
    return entry ? entry.rate : 0;
  }

  /** Рекомендуемый габарит посылки InPost. */
  function suggestParcelSize(length, width, height) {
    var dims = [length, width, height].sort(function (a, b) { return a - b; });
    if (dims[2] <= 64 && dims[1] <= 38 && dims[0] <= 8) return 'A';
    if (dims[2] <= 64 && dims[1] <= 38 && dims[0] <= 19) return 'B';
    if (dims[2] <= 64 && dims[1] <= 38 && dims[0] <= 41) return 'C';
    return 'OVERSIZE';
  }

  /** Затраты на сотрудников (месяц). */
  function calcEmployeesCost(employees, businessForm) {
    var totalSalaries = employees.count * employees.avgSalaryBrutto;
    var totalZus = totalSalaries * ZUS_EMPLOYER_RATE;

    if (businessForm === 'SpZoo' && employees.ownerOnPayroll) {
      totalSalaries += employees.ownerSalaryBrutto;
      totalZus += employees.ownerSalaryBrutto * ZUS_EMPLOYER_RATE;
    }

    return {
      salaries: totalSalaries,
      zusEmployer: totalZus,
      total: totalSalaries + totalZus,
      headcount: employees.count + (businessForm === 'SpZoo' && employees.ownerOnPayroll ? 1 : 0)
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  ОСНОВНОЙ РАСЧЁТ
  // ══════════════════════════════════════════════════════════════════

  /**
   * @param {Object} input
   * @param {Object} input.business  форма бизнеса, налогообложение, VAT, ZUS, регион импорта
   * @param {Object} input.purchase  закупка: цена, партия, доставка партии, HS-код, брокер
   * @param {Object} input.allegro   категория, Smart!, способ доставки, абонемент
   * @param {Object} input.sales     цена продажи, продаж в месяц
   * @param {Object} input.costs     упаковка, склад, фулфилмент, реклама, возвраты, фикс. расходы
   * @param {Object} input.employees сотрудники
   * @param {Object} input.exchangeRates курсы валют к PLN
   * @param {Object} [input.employeesCost] предрассчитанные затраты на персонал
   */
  function calculate(input) {
    var business = input.business;
    var purchase = input.purchase;
    var allegro = input.allegro;
    var sales = input.sales;
    var costs = input.costs;
    var exchangeRates = input.exchangeRates;
    var employeesCost = input.employeesCost ||
      calcEmployeesCost(input.employees, business.businessForm);

    var purchaseRate = exchangeRates[business.currency] || 1;
    var deliveryRate = exchangeRates[purchase.deliveryCurrency] || 1;
    var isNonEU = String(business.importRegion || '').indexOf('nonEU') === 0;

    // ── ЗАКУПКА ──────────────────────────────────────────────────────
    var purchaseNetto, inputVatAmount;
    if (isNonEU) {
      // Вне ЕС: цена поставщика всегда без VAT
      purchaseNetto = purchase.unitPrice;
      inputVatAmount = 0;
    } else if (purchase.priceWithVat) {
      purchaseNetto = purchase.unitPrice / (1 + VAT_RATE);
      inputVatAmount = purchase.unitPrice - purchaseNetto;
    } else {
      purchaseNetto = purchase.unitPrice;
      inputVatAmount = purchaseNetto * VAT_RATE;
    }

    var purchaseNettoPLN = purchaseNetto * purchaseRate;
    var inputVatPLN = inputVatAmount * purchaseRate;

    // ── ДОСТАВКА ПАРТИИ ──────────────────────────────────────────────
    var batchDeliveryPLN = purchase.batchDelivery * deliveryRate;
    var deliveryPerUnit = batchDeliveryPLN / purchase.batchSize;

    // ── ТАМОЖНЯ ──────────────────────────────────────────────────────
    var cifValue = purchaseNettoPLN + deliveryPerUnit;
    var dutyRate = isNonEU ? getDutyRate(purchase) / 100 : 0;
    var dutyAmount = cifValue * dutyRate;
    var importVatBase = cifValue + dutyAmount;
    var importVatAmount = isNonEU ? importVatBase * VAT_RATE : 0;
    var brokerPerUnit = isNonEU ? purchase.brokerFee / purchase.batchSize : 0;

    // ── СЕБЕСТОИМОСТЬ ────────────────────────────────────────────────
    // Для VAT-плательщика импортный и входной VAT нейтральны (вычитаются)
    var effectiveImportVat = business.isVatPayer ? 0 : importVatAmount;
    var effectiveInputVat = business.isVatPayer ? 0 : inputVatPLN;

    var costPurchase = purchaseNettoPLN + effectiveInputVat;
    var costLogistics = deliveryPerUnit + brokerPerUnit;
    var costDuty = dutyAmount + effectiveImportVat;
    var costPackaging = costs.packaging + costs.storage + costs.fulfillment;

    // Буфер на непредвиденное: брак, инспекция, страховка, мелкие сборы.
    // Один процент вместо четырёх полей — проще, но цифра остаётся честной.
    var bufferRate = (costs.bufferPercent || 0) / 100;
    var costBase = costPurchase + costLogistics + costDuty + costPackaging;
    var costBuffer = costBase * bufferRate;
    var costPerUnit = costBase + costBuffer;

    // ── ПРОДАЖА ──────────────────────────────────────────────────────
    var salePriceBrutto = sales.salePrice;
    var outputVat = business.isVatPayer ? salePriceBrutto * VAT_RATE / (1 + VAT_RATE) : 0;
    var salePriceNetto = salePriceBrutto - outputVat;

    // ── ALLEGRO ──────────────────────────────────────────────────────
    var commission = ALLEGRO_COMMISSIONS[allegro.category] || ALLEGRO_COMMISSIONS.inne;
    var allegroFeeNetto = Math.max(salePriceBrutto * (commission.rate / 100), MIN_ALLEGRO_FEE);
    if (commission.max && allegroFeeNetto > commission.max) allegroFeeNetto = commission.max;
    var allegroFeeVat = allegroFeeNetto * VAT_RATE;
    var allegroFeeEffective = business.isVatPayer ? allegroFeeNetto : (allegroFeeNetto + allegroFeeVat);

    // Allegro Pay — с марта 2025 бесплатно для продавцов
    var allegroPayFeeVat = 0;

    var subscription = SUBSCRIPTION_COSTS[allegro.allegroSubscription] || SUBSCRIPTION_COSTS.none;
    var subscriptionPerUnit = subscription.monthly / sales.monthlySales;
    var allegroTotal = allegroFeeEffective + subscriptionPerUnit;

    // ── ДОСТАВКА ПОКУПАТЕЛЮ ──────────────────────────────────────────
    var deliveryCostNetto = allegro.useAllegroSmart
      ? getSmartPrice(salePriceBrutto, allegro.deliveryMethod)
      : getDeliveryCost(allegro.deliveryMethod);
    var deliveryCostVat = deliveryCostNetto * VAT_RATE;
    var deliveryCostEffective = business.isVatPayer ? deliveryCostNetto : (deliveryCostNetto + deliveryCostVat);

    // ── РЕКЛАМА ──────────────────────────────────────────────────────
    var advertisingCost = costs.advertisingType === 'fixed'
      ? costs.advertisingFixed
      : salePriceNetto * (costs.advertisingPercent / 100);

    // ── ВОЗВРАТЫ ─────────────────────────────────────────────────────
    var returnCost = (costPerUnit + deliveryCostEffective * 2) * (costs.returnRate / 100);
    var logisticsToCustomer = deliveryCostEffective + returnCost;

    // ── ОПЕРАЦИОННАЯ ПРИБЫЛЬ (юнит, без фикс. расходов) ─────────────
    var profitOperational = salePriceNetto - costPerUnit - allegroTotal -
                            logisticsToCustomer - advertisingCost;

    // ── ZUS ВЛАДЕЛЬЦА (только JDG) ──────────────────────────────────
    var zusType = business.zusType === 'pelny' ? 'duzy' : business.zusType;
    var zusSocial = business.businessForm === 'JDG'
      ? ((ZUS_SOCIAL_RATES[zusType] || {}).social || 0)
      : 0;

    var monthlyProfitPreZus = profitOperational * sales.monthlySales -
                              employeesCost.total - costs.fixedMonthly - zusSocial;

    var zusHealth = 0;
    if (business.businessForm === 'JDG') {
      if (business.taxRegime === 'ryczalt') {
        zusHealth = RYCZALT_HEALTH_RATES[business.ryczaltRevenueThreshold] || RYCZALT_HEALTH_RATES['60k'];
      } else if (business.taxRegime === 'liniowy') {
        zusHealth = Math.max(Math.max(0, monthlyProfitPreZus) * 0.049, MIN_HEALTH);
      } else {
        zusHealth = Math.max(Math.max(0, monthlyProfitPreZus) * 0.09, MIN_HEALTH);
      }
    }

    var zusOwnerTotal = zusSocial + zusHealth;

    // ── ФИКСИРОВАННЫЕ РАСХОДЫ (МЕСЯЦ) ───────────────────────────────
    var fixedZusOwner = business.businessForm === 'JDG' ? zusOwnerTotal : 0;
    var fixedEmployees = employeesCost.total;
    var fixedOther = costs.fixedMonthly;
    var fixedTotal = fixedZusOwner + fixedEmployees + fixedOther;
    var fixedPerUnit = fixedTotal / sales.monthlySales;

    // ── ПРИБЫЛЬ ДО НАЛОГОВ ──────────────────────────────────────────
    var profitBeforeTax = profitOperational - fixedPerUnit;
    var monthlyProfitBeforeTax = profitBeforeTax * sales.monthlySales;

    // ── НАЛОГ ───────────────────────────────────────────────────────
    var incomeTax = 0;
    var taxDescription = '';
    var effectiveTaxRate = 0;

    if (business.businessForm === 'JDG') {
      var zusHealthPerUnit = zusHealth / sales.monthlySales;

      if (business.taxRegime === 'ryczalt') {
        // Ryczałt считается от przychodu, не от dochodu.
        // Отчислить можно: składki społeczne + 50% zdrowotnej.
        var przychodRyczalt = business.isVatPayer ? salePriceNetto : salePriceBrutto;
        var monthlyPrzychod = przychodRyczalt * sales.monthlySales;
        var deductionRyczalt = zusSocial + (zusHealth * 0.5);
        var baseRyczalt = Math.max(0, monthlyPrzychod - deductionRyczalt);
        incomeTax = (baseRyczalt * 0.03) / sales.monthlySales;
        taxDescription = 'Ryczałt 3%';
        effectiveTaxRate = 3;

      } else if (business.taxRegime === 'liniowy') {
        // profitBeforeTax уже содержит вычет ВСЕЙ zdrowotnej.
        // Возвращаем в базу ту часть, которую вычитать нельзя (сверх лимита).
        var healthDeductible = Math.min(zusHealth, HEALTH_DEDUCTION_LIMIT_MONTHLY);
        var excessHealth = zusHealth - healthDeductible;
        var taxBaseAdjustment = excessHealth / sales.monthlySales;
        var adjustedProfitBeforeTax = profitBeforeTax + taxBaseAdjustment;
        incomeTax = Math.max(0, adjustedProfitBeforeTax * 0.19);
        taxDescription = 'Liniowy 19%';
        effectiveTaxRate = 19;

      } else if (business.taxRegime === 'skala') {
        // Na skali zdrowotnej odliczyć nie można (Polski Ład) —
        // возвращаем её в базу целиком.
        var skalaTaxBase = profitBeforeTax + zusHealthPerUnit;
        var monthlySkalaBase = skalaTaxBase * sales.monthlySales;
        var yearlyProfit = monthlySkalaBase * 12;
        var yearlyTax = 0;

        if (yearlyProfit <= KWOTA_WOLNA) {
          yearlyTax = 0;
          effectiveTaxRate = 0;
          taxDescription = 'Skala 0%';
        } else if (yearlyProfit <= SKALA_THRESHOLD) {
          yearlyTax = (yearlyProfit - KWOTA_WOLNA) * 0.12;
          effectiveTaxRate = yearlyProfit > 0 ? (yearlyTax / yearlyProfit) * 100 : 0;
          taxDescription = 'Skala ~' + effectiveTaxRate.toFixed(0) + '%';
        } else {
          yearlyTax = (SKALA_THRESHOLD - KWOTA_WOLNA) * 0.12 +
                      (yearlyProfit - SKALA_THRESHOLD) * 0.32;
          effectiveTaxRate = yearlyProfit > 0 ? (yearlyTax / yearlyProfit) * 100 : 0;
          taxDescription = 'Skala ~' + effectiveTaxRate.toFixed(0) + '%';
        }

        incomeTax = Math.max(0, skalaTaxBase * (effectiveTaxRate / 100));
      }
    } else {
      var citRate = parseInt(business.citRate, 10) / 100;
      incomeTax = Math.max(0, profitBeforeTax * citRate);
      taxDescription = 'CIT ' + business.citRate + '%';
      effectiveTaxRate = parseInt(business.citRate, 10);
    }

    // ── ПОСЛЕ НАЛОГОВ ───────────────────────────────────────────────
    var profitAfterTax = profitBeforeTax - incomeTax;
    var dividendTax = business.businessForm === 'SpZoo' ? Math.max(0, profitAfterTax * 0.19) : 0;
    var profitNet = profitAfterTax - dividendTax;

    // ── VAT К УПЛАТЕ ────────────────────────────────────────────────
    var vatToPay = 0;
    if (business.isVatPayer) {
      var packagingVat = (costs.packagingWithVat !== false && costs.packaging > 0)
        ? costs.packaging * VAT_RATE / (1 + VAT_RATE) : 0;
      var storageVat = (costs.storageWithVat !== false && costs.storage > 0)
        ? costs.storage * VAT_RATE / (1 + VAT_RATE) : 0;
      var fulfillmentVat = (costs.fulfillmentWithVat !== false && costs.fulfillment > 0)
        ? costs.fulfillment * VAT_RATE / (1 + VAT_RATE) : 0;
      var advertisingVatAmount = (costs.advertisingWithVat !== false && advertisingCost > 0)
        ? (costs.advertisingType === 'percent'
            ? advertisingCost * VAT_RATE
            : advertisingCost * VAT_RATE / (1 + VAT_RATE))
        : 0;
      var fixedVat = (costs.fixedWithVat === true && costs.fixedMonthly > 0)
        ? (costs.fixedMonthly / sales.monthlySales) * VAT_RATE / (1 + VAT_RATE) : 0;

      var costsVat = packagingVat + storageVat + fulfillmentVat + advertisingVatAmount + fixedVat;

      var vatInput = isNonEU
        ? importVatAmount + allegroFeeVat + allegroPayFeeVat + deliveryCostVat + costsVat
        : inputVatPLN + allegroFeeVat + allegroPayFeeVat + deliveryCostVat + costsVat;
      vatToPay = outputVat - vatInput;
    }

    // ── KPI ─────────────────────────────────────────────────────────
    var marginPercent = salePriceNetto > 0 ? (profitNet / salePriceNetto * 100) : 0;
    var markup = costPerUnit > 0 ? ((salePriceNetto - costPerUnit) / costPerUnit * 100) : 0;
    var roi = costPerUnit > 0 ? (profitNet / costPerUnit * 100) : 0;

    // ── БЕЗУБЫТОЧНОСТЬ ──────────────────────────────────────────────
    var breakEvenUnits;
    if (business.taxRegime === 'ryczalt' && business.businessForm === 'JDG') {
      var ryczaltBase = business.isVatPayer ? salePriceNetto : salePriceBrutto;
      var marginAfterRyczalt = profitOperational - (ryczaltBase * 0.03);
      breakEvenUnits = marginAfterRyczalt > 0 ? Math.ceil(fixedTotal / marginAfterRyczalt) : Infinity;
    } else {
      breakEvenUnits = profitOperational > 0 ? Math.ceil(fixedTotal / profitOperational) : Infinity;
    }

    // ── ДЕНЬГИ НА ПАРТИЮ ────────────────────────────────────────────
    // Сколько реально нужно вынуть из кармана, чтобы привезти партию.
    // Для VAT-плательщика импортный VAT возвращается, но заплатить его
    // всё равно надо (если не оформлен art. 33a) — считаем оба варианта.
    var batchGoods = purchaseNettoPLN * purchase.batchSize;
    var batchFreight = batchDeliveryPLN;
    var batchDuty = dutyAmount * purchase.batchSize;
    var batchBroker = purchase.brokerFee || 0;
    var batchImportVat = importVatAmount * purchase.batchSize;
    var batchCashNoVat = batchGoods + batchFreight + batchDuty + batchBroker;

    var batch = {
      size: purchase.batchSize,
      goods: batchGoods,
      freight: batchFreight,
      duty: batchDuty,
      broker: batchBroker,
      importVat: batchImportVat,
      // Деньги на старте без учёта VAT (art. 33a оформлен либо не VAT-плательщик)
      cashNeeded: batchCashNoVat,
      // Деньги на старте, если VAT платится на таможне живыми деньгами
      cashNeededWithVat: batchCashNoVat + batchImportVat,
      landedCostTotal: costPerUnit * purchase.batchSize
    };

    // ── МЕСЯЧНЫЕ ИТОГИ ──────────────────────────────────────────────
    var monthly = {
      revenueBrutto: salePriceBrutto * sales.monthlySales,
      outputVat: outputVat * sales.monthlySales,
      revenueNetto: salePriceNetto * sales.monthlySales,

      costPurchase: costPurchase * sales.monthlySales,
      costLogistics: costLogistics * sales.monthlySales,
      costDuty: costDuty * sales.monthlySales,
      costPackaging: costPackaging * sales.monthlySales,
      costBuffer: costBuffer * sales.monthlySales,
      costTotal: costPerUnit * sales.monthlySales,

      allegroFee: allegroFeeEffective * sales.monthlySales,
      subscriptionFee: subscription.monthly,
      allegroTotal: allegroTotal * sales.monthlySales,

      deliveryCost: deliveryCostEffective * sales.monthlySales,
      returnCost: returnCost * sales.monthlySales,
      logisticsTotal: logisticsToCustomer * sales.monthlySales,

      advertisingCost: advertisingCost * sales.monthlySales,
      profitOperational: profitOperational * sales.monthlySales,

      fixedZusOwner: fixedZusOwner,
      zusSocial: business.businessForm === 'JDG' ? zusSocial : 0,
      zusHealth: business.businessForm === 'JDG' ? zusHealth : 0,
      fixedEmployees: fixedEmployees,
      fixedOther: fixedOther,
      fixedTotal: fixedTotal,

      profitBeforeTax: monthlyProfitBeforeTax,
      incomeTax: incomeTax * sales.monthlySales,
      profitAfterTax: profitAfterTax * sales.monthlySales,
      dividendTax: dividendTax * sales.monthlySales,
      profitNet: profitNet * sales.monthlySales,
      vatToPay: vatToPay * sales.monthlySales
    };

    return {
      purchaseNettoPLN: purchaseNettoPLN,
      inputVatPLN: inputVatPLN,
      deliveryPerUnit: deliveryPerUnit,
      cifValue: cifValue,
      dutyAmount: dutyAmount,
      importVatAmount: importVatAmount,
      brokerPerUnit: brokerPerUnit,

      costPerUnit: costPerUnit,
      costPurchase: costPurchase,
      costLogistics: costLogistics,
      costDuty: costDuty,
      costPackaging: costPackaging,
      costBuffer: costBuffer,

      salePriceBrutto: salePriceBrutto,
      salePriceNetto: salePriceNetto,
      outputVat: outputVat,

      allegroFeeEffective: allegroFeeEffective,
      allegroFeeNetto: allegroFeeNetto,
      subscriptionPerUnit: subscriptionPerUnit,
      allegroTotal: allegroTotal,

      deliveryCostEffective: deliveryCostEffective,
      deliveryCostNetto: deliveryCostNetto,
      returnCost: returnCost,
      logisticsToCustomer: logisticsToCustomer,
      advertisingCost: advertisingCost,

      profitOperational: profitOperational,
      zusOwnerTotal: zusOwnerTotal,
      zusSocial: zusSocial,
      zusHealth: zusHealth,
      fixedTotal: fixedTotal,
      fixedPerUnit: fixedPerUnit,

      profitBeforeTax: profitBeforeTax,
      incomeTax: incomeTax,
      taxDescription: taxDescription,
      effectiveTaxRate: effectiveTaxRate,
      profitAfterTax: profitAfterTax,
      dividendTax: dividendTax,
      profitNet: profitNet,
      vatToPay: vatToPay,

      marginPercent: marginPercent,
      markup: markup,
      roi: roi,
      breakEvenUnits: breakEvenUnits,

      batch: batch,
      monthly: monthly,

      allegroFeePercent: commission.rate,
      dutyRatePercent: dutyRate * 100,
      isNonEU: isNonEU
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  ПУБЛИЧНОЕ API
  // ══════════════════════════════════════════════════════════════════

  return {
    RATES: RATES,
    CUSTOMS_DUTIES: CUSTOMS_DUTIES,
    ALLEGRO_COMMISSIONS: ALLEGRO_COMMISSIONS,
    SMART_TIERS: SMART_TIERS,
    SMART_THRESHOLDS: SMART_THRESHOLDS,
    DELIVERY_COSTS: DELIVERY_COSTS,
    ZUS_SOCIAL_RATES: ZUS_SOCIAL_RATES,
    RYCZALT_HEALTH_RATES: RYCZALT_HEALTH_RATES,
    SUBSCRIPTION_COSTS: SUBSCRIPTION_COSTS,
    MIN_HEALTH: MIN_HEALTH,
    HEALTH_DEDUCTION_LIMIT_MONTHLY: HEALTH_DEDUCTION_LIMIT_MONTHLY,
    KWOTA_WOLNA: KWOTA_WOLNA,
    SKALA_THRESHOLD: SKALA_THRESHOLD,
    VAT_RATE: VAT_RATE,

    normalizeMethod: normalizeMethod,
    getSmartPrice: getSmartPrice,
    getDeliveryCost: getDeliveryCost,
    getDutyRate: getDutyRate,
    suggestParcelSize: suggestParcelSize,
    calcEmployeesCost: calcEmployeesCost,
    calculate: calculate
  };
});
