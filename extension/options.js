(function () {
  'use strict';

  var FREIGHT = ['lclPerCbm', 'fcl20Price', 'fcl20Cbm', 'fcl40Price', 'fcl40Cbm',
                 'airPerKg', 'portToWarehousePln', 'brokerFeePln'];
  var BUSINESS_SEL = ['businessForm', 'taxRegime', 'ryczaltRevenueThreshold', 'zusType'];
  var BUSINESS_CHK = ['isVatPayer', 'art33a'];
  var ALLEGRO_SEL = ['deliveryMethod', 'allegroSubscription'];
  var COSTS_NUM = ['bufferPercent', 'advertisingPercent', 'returnRate', 'packaging', 'storage', 'fixedMonthly'];

  function $(id) { return document.getElementById(id); }

  // Способы доставки берём из движка, чтобы список не разъезжался с расчётом
  var sel = $('deliveryMethod');
  Object.keys(PnLEngine.SMART_TIERS).forEach(function (k) {
    var o = document.createElement('option');
    o.value = k;
    o.textContent = PnLEngine.SMART_TIERS[k].name;
    sel.appendChild(o);
  });

  PnLConfig.load().then(function (s) {
    FREIGHT.forEach(function (k) { $(k).value = s.freight[k]; });
    BUSINESS_SEL.forEach(function (k) { $(k).value = s.business[k]; });
    BUSINESS_CHK.forEach(function (k) { $(k).checked = !!s.business[k]; });
    ALLEGRO_SEL.forEach(function (k) { $(k).value = s.allegro[k]; });
    COSTS_NUM.forEach(function (k) { $(k).value = s.costs[k]; });
    $('useAllegroSmart').checked = !!s.allegro.useAllegroSmart;
    $('monthlySales').value = s.sales.monthlySales;
    $('targetMargin').value = s.targetMargin;
  });

  $('save').addEventListener('click', function () {
    PnLConfig.load().then(function (s) {
      FREIGHT.forEach(function (k) { s.freight[k] = parseFloat($(k).value) || 0; });
      BUSINESS_SEL.forEach(function (k) { s.business[k] = $(k).value; });
      BUSINESS_CHK.forEach(function (k) { s.business[k] = $(k).checked; });
      ALLEGRO_SEL.forEach(function (k) { s.allegro[k] = $(k).value; });
      COSTS_NUM.forEach(function (k) { s.costs[k] = parseFloat($(k).value) || 0; });
      s.allegro.useAllegroSmart = $('useAllegroSmart').checked;
      s.sales.monthlySales = parseFloat($('monthlySales').value) || 1;
      s.targetMargin = parseFloat($('targetMargin').value) || 30;

      PnLConfig.save(s).then(function () {
        var badge = $('saved');
        badge.classList.add('show');
        setTimeout(function () { badge.classList.remove('show'); }, 1600);
      });
    });
  });
})();
