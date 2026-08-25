/**
 * Точка входа. Решает, на какой мы странице, и запускает нужный сценарий.
 *
 *   Allegro  → кнопка «Взять в расчёт», запоминает товар
 *   Alibaba  → панель с расчётом экономики импорта
 */
(function () {
  'use strict';

  var STORE_KEY = 'allegroProduct';
  var PACKING_KEY = 'packingByUrl';

  function saveProduct(data) {
    chrome.storage.local.set({ allegroProduct: data });
  }

  function loadProduct() {
    return new Promise(function (resolve) {
      chrome.storage.local.get(STORE_KEY, function (res) { resolve(res[STORE_KEY] || null); });
    });
  }

  /** Данные упаковки помним по URL товара — чтобы не вводить заново. */
  function loadPacking(url) {
    return new Promise(function (resolve) {
      chrome.storage.local.get(PACKING_KEY, function (res) {
        var all = res[PACKING_KEY] || {};
        resolve(all[url] || { unitsPerCarton: 1, cartonVolumeM3: 0, cartonWeightKg: 0 });
      });
    });
  }

  function savePacking(url, packing) {
    chrome.storage.local.get(PACKING_KEY, function (res) {
      var all = res[PACKING_KEY] || {};
      all[url] = packing;
      var keys = Object.keys(all);
      if (keys.length > 200) delete all[keys[0]];
      chrome.storage.local.set({ packingByUrl: all });
    });
  }

  // ── Allegro ──────────────────────────────────────────────────────

  function runAllegro() {
    PnLPanel.mountAllegroButton(function () {
      var data = PnLExtract.extractAllegro();
      if (data && data.price) saveProduct(data);
      return data;
    });
  }

  // ── Alibaba ──────────────────────────────────────────────────────

  function runAlibaba() {
    Promise.all([PnLConfig.load(), PnLConfig.loadRates(), loadProduct(), loadPacking(location.href)])
      .then(function (out) {
        var settings = out[0], rates = out[1], allegro = out[2], packing = out[3];
        var alibaba = PnLExtract.extractAlibaba();

        var state = {
          settings: settings,
          rates: rates,
          allegro: allegro,
          alibaba: alibaba,
          packing: packing,
          salePrice: allegro ? (allegro.price || 0) : 0,
          category: allegro ? allegro.category : settings.allegro.category,
          hsCode: 'custom',
          dutyRate: 0
        };

        var panel = PnLPanel.createPanel();
        var handlers = {
          onChange: function () {
            savePacking(location.href, state.packing);
            PnLPanel.render(panel, state, handlers);
          }
        };
        PnLPanel.render(panel, state, handlers);

        // Alibaba дорисовывает цены асинхронно — пробуем ещё раз,
        // но не затираем то, что пользователь уже ввёл.
        var tries = 0;
        var timer = setInterval(function () {
          tries++;
          var fresh = PnLExtract.extractAlibaba();
          var gotMore = fresh.tiers.length > state.alibaba.tiers.length;
          if (gotMore) {
            state.alibaba = fresh;
            PnLPanel.render(panel, state, handlers);
          }
          if (tries >= 6 || gotMore) clearInterval(timer);
        }, 1500);
      });
  }

  // ── Роутинг + SPA-навигация ──────────────────────────────────────

  var currentUrl = '';

  function route() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;

    var btn = document.getElementById('wdt-btn');
    var panel = document.getElementById('wdt-panel');

    if (PnLExtract.isAllegroOffer()) {
      if (panel) panel.remove();
      runAllegro();
    } else if (PnLExtract.isAlibabaProduct()) {
      if (btn) btn.remove();
      if (panel) panel.remove();
      runAlibaba();
    } else {
      if (btn) btn.remove();
      if (panel) panel.remove();
    }
  }

  route();
  setInterval(route, 1200);
})();
