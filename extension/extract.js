/**
 * Извлечение данных со страниц Allegro и Alibaba.
 *
 * Принцип: пытаемся достать автоматом, но НИКОГДА не притворяемся, что знаем
 * то, чего не нашли. Каждое поле помечено источником (auto / manual), панель
 * показывает пользователю, где цифра надёжная, а где его догадка.
 */
(function (root) {
  'use strict';

  // ── Утилиты ──────────────────────────────────────────────────────

  /** "1 234,56" / "1,234.56" → 1234.56 */
  function parseNum(str) {
    if (str === null || str === undefined) return null;
    var s = String(str)
      .replace(/[  \s]/g, '')
      .replace(/[^\d.,-]/g, '');
    if (!s) return null;
    var lastComma = s.lastIndexOf(',');
    var lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
    var n = parseFloat(s);
    return isNaN(n) ? null : n;
  }

  function textOf(el) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function meta(prop) {
    var el = document.querySelector('meta[property="' + prop + '"], meta[name="' + prop + '"]');
    return el ? el.getAttribute('content') : null;
  }

  /** Все JSON-LD объекты со страницы, развёрнутые из @graph. */
  function jsonLdObjects() {
    var out = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach(function (s) {
      try {
        var data = JSON.parse(s.textContent);
        var arr = Array.isArray(data) ? data : [data];
        arr.forEach(function (o) {
          if (o && o['@graph'] && Array.isArray(o['@graph'])) out.push.apply(out, o['@graph']);
          else if (o) out.push(o);
        });
      } catch (e) { /* битый JSON-LD — не наша проблема */ }
    });
    return out;
  }

  function findLd(type) {
    return jsonLdObjects().find(function (o) {
      var t = o['@type'];
      return t === type || (Array.isArray(t) && t.indexOf(type) !== -1);
    });
  }

  // ── Категория Allegro → ключ комиссии ────────────────────────────
  var CATEGORY_RULES = [
    [/lego/i,                                  'zabawki_lego'],
    [/klock/i,                                 'zabawki_klocki'],
    [/lalk/i,                                  'zabawki_lalki'],
    [/zabawk|dziecko|dziecięc/i,               'zabawki'],
    [/laptop|komputer/i,                       'elektronika_laptopy'],
    [/smartfon|telefon/i,                      'elektronika_telefony'],
    [/elektronik|rtv|agd|foto/i,               'elektronika'],
    [/odzież|moda|ubrani/i,                    'odziez'],
    [/dom i ogród|ogród|dom|meble|wyposażenie/i, 'dom_ogrod'],
    [/sport|turystyk|rower/i,                  'sport'],
    [/karm|zwierz/i,                           'supermarket_karmy'],
    [/supermarket|spożyw/i,                    'supermarket'],
    [/lek|apteka/i,                            'zdrowie_leki'],
    [/zdrowi|uroda/i,                          'zdrowie'],
    [/motoryzacj|części|auto/i,                'motoryzacja']
  ];

  function guessCategory(breadcrumbs) {
    var hay = (breadcrumbs || []).join(' / ');
    for (var i = 0; i < CATEGORY_RULES.length; i++) {
      if (CATEGORY_RULES[i][0].test(hay)) return CATEGORY_RULES[i][1];
    }
    return 'inne';
  }

  // ══════════════════════════════════════════════════════════════════
  //  ALLEGRO
  // ══════════════════════════════════════════════════════════════════

  function isAllegroOffer() {
    return /allegro\.pl/.test(location.hostname) &&
           /\/oferta\/|\/produkt\//.test(location.pathname);
  }

  function extractAllegro() {
    var product = findLd('Product') || {};
    var offers = product.offers || {};
    if (Array.isArray(offers)) offers = offers[0] || {};

    // Цена: JSON-LD → og:price → видимый текст
    var price = parseNum(offers.price) ||
                parseNum(meta('product:price:amount')) ||
                parseNum(meta('og:price:amount'));

    if (price === null) {
      var priceEl = document.querySelector('[aria-label*="cena"], [data-role="price"]');
      price = parseNum(textOf(priceEl));
    }

    // Хлебные крошки
    var breadcrumbs = [];
    var bc = findLd('BreadcrumbList');
    if (bc && Array.isArray(bc.itemListElement)) {
      breadcrumbs = bc.itemListElement
        .map(function (x) { return (x.item && x.item.name) || x.name; })
        .filter(Boolean);
    }
    if (!breadcrumbs.length) {
      document.querySelectorAll('nav a, [class*="breadcrumb"] a').forEach(function (a) {
        var t = textOf(a);
        if (t && t.length < 60) breadcrumbs.push(t);
      });
      breadcrumbs = breadcrumbs.slice(0, 8);
    }

    var image = (Array.isArray(product.image) ? product.image[0] : product.image) ||
                meta('og:image');

    var title = product.name || meta('og:title') || textOf(document.querySelector('h1'));

    // Цены конкурентов — из блоков «Podobne oferty» / «od innych sprzedających»
    var competitors = extractCompetitorPrices();

    // Спрос — оценка, не факт
    var bodyText = document.body.innerText || '';
    var soldMatch = bodyText.match(/(\d[\d\s ]*)\s*(?:osob[ay]?|osób)\s+kupi/i);
    var ratingsMatch = bodyText.match(/(\d[\d\s ]*)\s*ocen/i);
    var reviewsCount = product.aggregateRating ? parseNum(product.aggregateRating.reviewCount) : null;

    return {
      site: 'allegro',
      url: location.href,
      title: title || '',
      image: image || '',
      price: price,
      currency: offers.priceCurrency || 'PLN',
      breadcrumbs: breadcrumbs,
      category: guessCategory(breadcrumbs),
      competitors: competitors,
      demand: {
        soldRecently: soldMatch ? parseNum(soldMatch[1]) : null,
        ratings: ratingsMatch ? parseNum(ratingsMatch[1]) : (reviewsCount || null),
        note: 'Оценка по данным карточки, не факт продаж'
      },
      dims: extractAllegroDims(),
      capturedAt: Date.now()
    };
  }

  /** Цены из блоков похожих предложений. Возвращает {min, max, list}. */
  function extractCompetitorPrices() {
    var headings = Array.prototype.slice.call(
      document.querySelectorAll('h1, h2, h3, h4, [role="heading"]')
    ).filter(function (h) {
      return /podobne oferty|innych sprzedaj|porównaj .* ofert/i.test(textOf(h));
    });

    var prices = [];
    headings.forEach(function (h) {
      var scope = h.closest('section, div[class]') || h.parentElement;
      if (!scope) return;
      var raw = scope.innerText || '';
      var m = raw.match(/\d[\d\s ]*,\d{2}\s*zł/g) || [];
      m.forEach(function (s) {
        var v = parseNum(s);
        if (v && v > 1) prices.push(v);
      });
    });

    prices = prices.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });

    return {
      list: prices,
      min: prices.length ? prices[0] : null,
      max: prices.length ? prices[prices.length - 1] : null
    };
  }

  /** Габариты и вес из таблицы параметров, если продавец их заполнил. */
  function extractAllegroDims() {
    var out = { weightKg: null, length: null, width: null, height: null, source: 'none' };
    var rows = document.querySelectorAll('tr, li, div');
    var seen = 0;

    Array.prototype.slice.call(rows).some(function (row) {
      var t = textOf(row);
      if (!t || t.length > 120) return false;

      var w = t.match(/waga[^:]*[:\s]\s*([\d.,]+)\s*(kg|g)\b/i);
      if (w && out.weightKg === null) {
        var val = parseNum(w[1]);
        out.weightKg = w[2].toLowerCase() === 'g' ? val / 1000 : val;
        out.source = 'allegro';
        seen++;
      }

      var d = t.match(/(\d+[.,]?\d*)\s*[x×]\s*(\d+[.,]?\d*)\s*[x×]\s*(\d+[.,]?\d*)\s*(cm|mm)?/i);
      if (d && out.length === null) {
        var k = (d[4] || 'cm').toLowerCase() === 'mm' ? 0.1 : 1;
        out.length = parseNum(d[1]) * k;
        out.width = parseNum(d[2]) * k;
        out.height = parseNum(d[3]) * k;
        out.source = 'allegro';
        seen++;
      }
      return seen >= 2;
    });

    return out;
  }

  // ══════════════════════════════════════════════════════════════════
  //  ALIBABA
  // ══════════════════════════════════════════════════════════════════

  function isAlibabaProduct() {
    return /alibaba\.com/.test(location.hostname) &&
           /\/product-detail\/|\/p-detail\/|_\d{10,}\.html/.test(location.pathname);
  }

  /**
   * Ступени цены. На странице они выглядят как
   *   5,80 $   |  5,60 $   |  4,60 $
   *   600-2 999 рул.  |  3 000-9 999 рул.  |  ≥10 000 рул.
   * Разметка нестабильная, поэтому идём по тексту.
   */
  function extractAlibabaTiers() {
    var text = (document.body.innerText || '').replace(/ /g, ' ');

    // Цены вида "5,80 $" / "$5.80" / "US$ 5.80"
    var priceRe = /(?:US\s*\$|\$)\s*([\d.,]+)|([\d.,]+)\s*\$/g;

    // Ступень количества — это ЛИБО диапазон «600-2 999», ЛИБО «≥10 000».
    // Одиночное «600 рул.» — это строка «Мин. заказ», её брать нельзя:
    // она ломает спаривание, притягивая к себе все цены.
    var UNIT = '(?:шт|pieces?|pcs|рул|rolls?|sets?|szt|units?|pairs?)';
    var rangeRe = new RegExp('([\\d][\\d\\s  ]*)\\s*[-–—]\\s*([\\d][\\d\\s  ]*)\\s*' + UNIT, 'gi');
    var minRe = new RegExp('(?:≥|>=)\\s*([\\d][\\d\\s  ]*)\\s*' + UNIT, 'gi');

    var prices = [];
    var m;
    while ((m = priceRe.exec(text)) !== null) {
      var v = parseNum(m[1] || m[2]);
      if (v !== null && v > 0 && v < 100000) prices.push({ value: v, at: m.index });
    }

    var qtys = [];
    while ((m = rangeRe.exec(text)) !== null) {
      var from = parseNum(m[1]);
      var to = parseNum(m[2]);
      if (from !== null && from > 0) qtys.push({ from: from, to: to, at: m.index });
    }
    while ((m = minRe.exec(text)) !== null) {
      var f = parseNum(m[1]);
      if (f !== null && f > 0) qtys.push({ from: f, to: null, at: m.index });
    }
    qtys.sort(function (a, b) { return a.at - b.at; });

    // Спаривание цены с количеством.
    // Alibaba рисует ступени колонками: сначала подряд идут все цены,
    // потом подряд все диапазоны. Поэтому «ближайшее количество после цены»
    // даёт неверный результат — все цены цепляются к первому диапазону.
    // Если счётчики совпали, пары берём по порядку; иначе — по близости.
    var tiers = [];
    prices = prices.slice(0, 6);
    qtys = qtys.slice(0, 6);

    if (prices.length && prices.length === qtys.length) {
      prices.forEach(function (p, i) {
        tiers.push({ price: p.value, minQty: qtys[i].from, maxQty: qtys[i].to });
      });
    } else {
      prices.forEach(function (p) {
        var q = qtys.find(function (x) { return x.at > p.at && x.at - p.at < 400; });
        tiers.push({ price: p.value, minQty: q ? q.from : null, maxQty: q ? q.to : null });
      });
    }

    // Чистим дубли по цене
    var seen = {};
    tiers = tiers.filter(function (t) {
      var k = t.price + '/' + t.minQty;
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });

    return tiers;
  }

  function extractAlibaba() {
    var tiers = extractAlibabaTiers();
    var text = (document.body.innerText || '').replace(/ /g, ' ');

    var moqMatch = text.match(/(?:мин\.?\s*заказ|min\.?\s*order|minimum order)[:\s]*([\d][\d\s]*)/i);
    var moq = moqMatch ? parseNum(moqMatch[1]) : (tiers.length ? tiers[0].minQty : null);

    var supplier = null;
    var supEl = document.querySelector('a[href*="company"], [class*="company-name"], [class*="supplier"]');
    if (supEl) supplier = textOf(supEl).slice(0, 80);

    var verified = /verified|проверенн/i.test(text);
    // без \b — он ASCII-only и не срабатывает после кириллицы («2 год»)
    var yearsMatch = text.match(/(\d+)\s*(?:лет|года|год|years?|yrs?)/i);

    return {
      site: 'alibaba',
      url: location.href,
      title: (findLd('Product') || {}).name || meta('og:title') ||
             textOf(document.querySelector('h1')),
      image: meta('og:image') || '',
      tiers: tiers,
      moq: moq,
      currency: 'USD',
      supplier: {
        name: supplier,
        verified: verified,
        years: yearsMatch ? parseNum(yearsMatch[1]) : null
      },
      capturedAt: Date.now()
    };
  }

  root.PnLExtract = {
    parseNum: parseNum,
    isAllegroOffer: isAllegroOffer,
    isAlibabaProduct: isAlibabaProduct,
    extractAllegro: extractAllegro,
    extractAlibaba: extractAlibaba,
    guessCategory: guessCategory
  };
})(typeof self !== 'undefined' ? self : this);
