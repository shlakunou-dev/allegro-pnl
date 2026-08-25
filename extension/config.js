/**
 * Настройки расчёта: фрахт, профиль бизнеса, дефолты.
 * Хранятся в chrome.storage.sync, редактируются на options.html.
 */
(function (root) {
  'use strict';

  // ── Фрахт Китай → Гданьск ────────────────────────────────────────
  // Порядок цифр на 08.2026 (SINO Shipping / DocShipper, кросс-чек Drewry WCI).
  // ОБНОВЛЯТЬ раз в 1-2 недели по котировкам своего форвардера — бесплатного
  // API с реальными ставками не существует ни у кого.
  var DEFAULT_FREIGHT = {
    lclPerCbm: 35,          // $/м³, сборный груз
    lclMinCbm: 1,           // минимальный объём к оплате
    fcl20Price: 3300,       // $ за 20' (диапазон рынка 2970–3630)
    fcl20Cbm: 28,           // полезный объём
    fcl40Price: 5400,       // $ за 40HQ (диапазон рынка 4860–5940)
    fcl40Cbm: 68,
    airPerKg: 5.30,         // $/кг
    airVolumetricDivisor: 6000, // см³ на кг
    portToWarehousePln: 800,    // порт → склад, PLN за партию
    brokerFeePln: 500           // агенция целна, PLN за декларацию
  };

  // ── Профиль бизнеса ──────────────────────────────────────────────
  var DEFAULT_BUSINESS = {
    businessForm: 'JDG',
    taxRegime: 'ryczalt',
    ryczaltRevenueThreshold: '300k',
    zusType: 'duzy',
    isVatPayer: true,
    citRate: '19',
    importRegion: 'nonEU',
    currency: 'USD',
    art33a: true            // VAT не платится живыми деньгами на таможне
  };

  // ── Прочие расходы на единицу ────────────────────────────────────
  var DEFAULT_COSTS = {
    packaging: 0,
    storage: 0,
    fulfillment: 0,
    returnRate: 5,
    advertisingType: 'percent',
    advertisingPercent: 10,
    advertisingFixed: 0,
    fixedMonthly: 0,
    bufferPercent: 6,       // брак, инспекция, страховка, мелкие сборы
    packagingWithVat: true,
    storageWithVat: true,
    fulfillmentWithVat: true,
    advertisingWithVat: true,
    fixedWithVat: false
  };

  var DEFAULT_SALES = {
    monthlySales: 50        // план продаж, влияет на разнос фикс. расходов
  };

  var DEFAULT_ALLEGRO = {
    category: 'inne',
    useAllegroSmart: true,
    deliveryMethod: 'ad_kurier',
    allegroSubscription: 'none'
  };

  // Порог маржи для вердикта
  var DEFAULT_TARGET_MARGIN = 30;

  var DEFAULTS = {
    freight: DEFAULT_FREIGHT,
    business: DEFAULT_BUSINESS,
    costs: DEFAULT_COSTS,
    sales: DEFAULT_SALES,
    allegro: DEFAULT_ALLEGRO,
    targetMargin: DEFAULT_TARGET_MARGIN
  };

  function deepMerge(base, override) {
    var out = {};
    Object.keys(base).forEach(function (k) {
      var b = base[k], o = override ? override[k] : undefined;
      if (b && typeof b === 'object' && !Array.isArray(b)) {
        out[k] = deepMerge(b, o || {});
      } else {
        out[k] = (o === undefined || o === null || o === '') ? b : o;
      }
    });
    if (override) {
      Object.keys(override).forEach(function (k) {
        if (!(k in out)) out[k] = override[k];
      });
    }
    return out;
  }

  function load() {
    return new Promise(function (resolve) {
      if (typeof chrome === 'undefined' || !chrome.storage) return resolve(DEFAULTS);
      chrome.storage.sync.get('settings', function (res) {
        resolve(deepMerge(DEFAULTS, (res && res.settings) || {}));
      });
    });
  }

  function save(settings) {
    return new Promise(function (resolve) {
      chrome.storage.sync.set({ settings: settings }, resolve);
    });
  }

  // ── Курсы валют ──────────────────────────────────────────────────
  // NBP — официальный курс, тот же источник, что в веб-калькуляторе.
  var FALLBACK_RATES = { USD: 3.69, EUR: 4.30, CNY: 0.52, PLN: 1 };

  function loadRates() {
    return new Promise(function (resolve) {
      if (typeof chrome === 'undefined' || !chrome.storage) return resolve(FALLBACK_RATES);
      chrome.storage.local.get('rates', function (res) {
        var cached = res && res.rates;
        var fresh = cached && (Date.now() - cached.ts < 12 * 3600 * 1000);
        if (fresh) return resolve(cached.values);

        fetch('https://api.nbp.pl/api/exchangerates/tables/A/?format=json')
          .then(function (r) { return r.json(); })
          .then(function (data) {
            var t = data[0].rates;
            function mid(code) {
              var row = t.find(function (x) { return x.code === code; });
              return row ? row.mid : FALLBACK_RATES[code];
            }
            var values = { USD: mid('USD'), EUR: mid('EUR'), CNY: mid('CNY'), PLN: 1 };
            chrome.storage.local.set({ rates: { ts: Date.now(), values: values } });
            resolve(values);
          })
          .catch(function () {
            resolve((cached && cached.values) || FALLBACK_RATES);
          });
      });
    });
  }

  // ── Расчёт фрахта: сборный vs контейнер ──────────────────────────
  /**
   * @param {number} volumeM3 объём всей партии, м³
   * @param {number} weightKg вес всей партии, кг (для авиа)
   * @param {Object} f настройки фрахта
   * @returns {{mode:string, label:string, priceUsd:number, options:Array}}
   */
  function calcFreight(volumeM3, weightKg, f) {
    var options = [];

    if (volumeM3 > 0) {
      var lclCbm = Math.max(volumeM3, f.lclMinCbm);
      options.push({
        mode: 'lcl',
        label: 'Сборный груз (LCL), ' + volumeM3.toFixed(1) + ' м³',
        priceUsd: lclCbm * f.lclPerCbm,
        transit: '26–35 дней'
      });

      var n20 = Math.ceil(volumeM3 / f.fcl20Cbm);
      options.push({
        mode: 'fcl20',
        label: n20 + '× контейнер 20′',
        priceUsd: n20 * f.fcl20Price,
        transit: '25–31 день',
        fill: Math.round(volumeM3 / (n20 * f.fcl20Cbm) * 100)
      });

      var n40 = Math.ceil(volumeM3 / f.fcl40Cbm);
      options.push({
        mode: 'fcl40',
        label: n40 + '× контейнер 40HQ',
        priceUsd: n40 * f.fcl40Price,
        transit: '25–31 день',
        fill: Math.round(volumeM3 / (n40 * f.fcl40Cbm) * 100)
      });
    }

    if (weightKg > 0 || volumeM3 > 0) {
      var volWeight = (volumeM3 * 1e6) / f.airVolumetricDivisor; // см³ → кг
      var chargeable = Math.max(weightKg || 0, volWeight);
      options.push({
        mode: 'air',
        label: 'Авиа, ' + Math.round(chargeable) + ' кг тарифных',
        priceUsd: chargeable * f.airPerKg,
        transit: '5–7 дней'
      });
    }

    options.sort(function (a, b) { return a.priceUsd - b.priceUsd; });
    var best = options[0] || { mode: 'none', label: '—', priceUsd: 0 };

    return { mode: best.mode, label: best.label, priceUsd: best.priceUsd, options: options };
  }

  root.PnLConfig = {
    DEFAULTS: DEFAULTS,
    load: load,
    save: save,
    loadRates: loadRates,
    calcFreight: calcFreight,
    deepMerge: deepMerge
  };
})(typeof self !== 'undefined' ? self : this);
