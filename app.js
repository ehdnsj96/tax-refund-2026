/*!
 * app.js — 2026 연말정산 환급 시뮬레이터 UI
 */
(function () {
  'use strict';

  /* ============================================================
     결제 설정
     ============================================================ */
  var PAYMENT_CONFIG = {
    priceLabel: '3,900원',
    priceKRW: 3900,
    bank: { name: '신한은행', number: '110-436-650893', holder: '김*민' },
    contactUrl: 'https://open.kakao.com/o/sQfxNc0i',
    // 열람 코드 원문은 저장하지 않는다. SHA-256 값만 둔다.
    unlockCodeHash: '688a6bb351251a48e6e4d2208a15ff1ea20beff427b7007c764f95ffcd9eff90',
    orderPrefix: 'TAX'
  };

  var T = window.TaxCore;
  var C = window.TaxContent;
  var LS = { input: 'tax2026.input', unlock: 'tax2026.unlocked', order: 'tax2026.order' };

  var state = { model: null, unlocked: false };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function numOf(el) {
    var v = (el.value || '').replace(/[^\d]/g, '');
    return v ? parseInt(v, 10) : 0;
  }
  function fmtInput(el) {
    var raw = (el.value || '').replace(/[^\d]/g, '');
    if (!raw) { el.value = ''; return 0; }
    raw = String(parseInt(raw, 10));
    el.value = raw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parseInt(raw, 10);
  }
  function won(v) { return T.comma(v) + '원'; }
  function manLabel(v) { return T.comma(Math.round(v / 10000)) + '만원'; }

  /* ---------------------------------------------------------- 숫자 묶음
     '5,\n500만원'처럼 쉼표·단위 앞에서 숫자가 두 줄로 찢어지는 것을 막는다.
     텍스트 노드에서 숫자+단위 토큰만 <span class="nowrap">로 감싼다. */
  var NUM_TOKEN = /\d[\d,]*(?:\.\d+)?(?:\s?[~～〜-]\s?\d[\d,]*(?:\.\d+)?)?(?:\s?(?:억원|만원|백만|개월|시간|만|억|원|명|세|년|월|주|일|개|회|차|호|층|㎡|%|점|pt|초|분))?/g;
  function keepNumbers(root) {
    if (!root || !root.ownerDocument) return;
    var doc = root.ownerDocument;
    var nodes = [];
    var dispCache = new Map();
    function isBoxLayout(el) {
      if (dispCache.has(el)) return dispCache.get(el);
      var dsp = '';
      try { dsp = getComputedStyle(el).display || ''; } catch (e) { dsp = ''; }
      var hit = dsp.indexOf('flex') !== -1 || dsp.indexOf('grid') !== -1;
      dispCache.set(el, hit);
      return hit;
    }
    var walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var n;
    while ((n = walker.nextNode())) {
      var p = n.parentNode;
      if (!p || p.nodeType !== 1) continue;
      var tag = p.nodeName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'OPTION') continue;
      if (p.classList && p.classList.contains('nowrap')) continue;
      // flex/grid 컨테이너 안에서는 span이 별도 아이템이 돼 레이아웃이 틀어지므로 건너뛴다
      if (isBoxLayout(p)) continue;
      nodes.push(n);
    }
    nodes.forEach(function (node) {
      var text = node.nodeValue;
      if (!text || !/\d/.test(text)) return;
      NUM_TOKEN.lastIndex = 0;
      if (!NUM_TOKEN.test(text)) return;
      var frag = doc.createDocumentFragment();
      var last = 0, m;
      NUM_TOKEN.lastIndex = 0;
      while ((m = NUM_TOKEN.exec(text))) {
        if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
        var span = doc.createElement('span');
        span.className = 'nowrap';
        span.textContent = m[0];
        frag.appendChild(span);
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  /* ---------------------------------------------------------- 토스트 */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2800);
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(okMsg); } catch (e) { toast('복사에 실패했습니다'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }).catch(fallback);
    } else fallback();
  }

  /* ---------------------------------------------------------- 저장 */
  function saveInput(obj) {
    try { localStorage.setItem(LS.input, JSON.stringify(obj)); } catch (e) { }
  }
  function loadInput() {
    try { return JSON.parse(localStorage.getItem(LS.input) || 'null'); } catch (e) { return null; }
  }
  function setUnlocked(v) {
    state.unlocked = v;
    try { v ? localStorage.setItem(LS.unlock, '1') : localStorage.removeItem(LS.unlock); } catch (e) { }
  }

  /* ---------------------------------------------------------- 디데이 */
  function daysLeft() {
    var now = new Date();
    var kst = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + 9 * 3600000);
    var end = new Date(kst.getFullYear(), 11, 31);
    var today = new Date(kst.getFullYear(), kst.getMonth(), kst.getDate());
    return Math.round((end - today) / 86400000);
  }
  function dday() {
    var d = daysLeft();
    if (d < 0) return '마감';
    if (d === 0) return 'D-DAY';
    return 'D-' + d;
  }

  /* ---------------------------------------------------------- 세그먼트 */
  function bindSeg(selector, hiddenId, attr, cast) {
    var btns = document.querySelectorAll(selector);
    Array.prototype.forEach.call(btns, function (b) {
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(btns, function (x) {
          x.classList.remove('is-active');
          x.setAttribute('aria-checked', 'false');
        });
        b.classList.add('is-active');
        b.setAttribute('aria-checked', 'true');
        var raw = b.getAttribute(attr);
        $(hiddenId).value = cast ? cast(raw) : raw;
      });
    });
  }

  /* ---------------------------------------------------------- 폼 초기화 */
  function initForm() {
    bindSeg('[data-dep]', 'dependents', 'data-dep', function (v) { return v; });
    bindSeg('[data-kid]', 'children', 'data-kid', function (v) { return v; });
    bindSeg('[data-sme]', 'sme', 'data-sme');

    var ids = ['gross', 'prepaid', 'cardCredit', 'cardDebit', 'cardTrad', 'rent', 'pension', 'irp', 'housing'];
    ids.forEach(function (id) {
      var el = $(id);
      el.addEventListener('input', function () {
        var v = fmtInput(el);
        if (id === 'gross') syncQuick(v);
      });
      el.addEventListener('blur', function () { fmtInput(el); });
    });

    document.querySelectorAll('.quick').forEach(function (q) {
      q.addEventListener('click', function () {
        $('gross').value = Number(q.getAttribute('data-v')).toLocaleString('en-US');
        syncQuick(Number(q.getAttribute('data-v')));
      });
    });

    $('dday-chip').textContent = dday();

    var saved = loadInput();
    if (saved) {
      Object.keys(saved).forEach(function (k) { if ($(k)) $(k).value = saved[k]; });
      if (saved.dependents != null) selectSeg('[data-dep]', saved.dependents);
      if (saved.children != null) selectSeg('[data-kid]', saved.children);
      if (saved.sme) selectSeg('[data-sme]', saved.sme);
      syncQuick(numOf($('gross')));
    }

    try { state.unlocked = localStorage.getItem(LS.unlock) === '1'; } catch (e) { }
  }

  function selectSeg(selector, value) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), function (b) {
      var on = String(b.getAttribute(selector === '[data-dep]' ? 'data-dep' : selector === '[data-kid]' ? 'data-kid' : 'data-sme')) === String(value);
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function syncQuick(v) {
    document.querySelectorAll('.quick').forEach(function (q) {
      q.classList.toggle('is-on', Number(q.getAttribute('data-v')) === v);
    });
  }

  /* ---------------------------------------------------------- 입력 수집 */
  function collect() {
    var gross = numOf($('gross'));
    var dependents = parseInt($('dependents').value, 10) || 0;
    var children = parseInt($('children').value, 10) || 0;
    if (children > dependents) dependents = children;

    return {
      gross: gross,
      prepaid: numOf($('prepaid')),
      dependents: dependents,
      children: children,
      cardCredit: numOf($('cardCredit')),
      cardDebit: numOf($('cardDebit')),
      cardTrad: numOf($('cardTrad')),
      rent: numOf($('rent')),
      pension: numOf($('pension')),
      irp: numOf($('irp')),
      housing: numOf($('housing')),
      sme: $('sme').value || 'none'
    };
  }

  /* ---------------------------------------------------------- 제출 */
  function onSubmit(e) {
    e.preventDefault();
    var input = collect();
    var err = $('form-error');
    if (!input.gross) {
      err.textContent = '총급여를 입력해 주세요. 급여명세서의 과세 대상 급여 합계입니다.';
      err.hidden = false;
      $('gross').focus();
      return;
    }
    if (input.gross < 100) {
      err.textContent = '총급여는 100만원 이상으로 입력해 주세요. (단위: 만원)';
      err.hidden = false;
      $('gross').focus();
      return;
    }
    if (input.gross > 200000) {
      err.textContent = '총급여는 20억원 이하로 입력해 주세요.';
      err.hidden = false;
      return;
    }
    err.hidden = true;

    saveInput({
      gross: $('gross').value, prepaid: $('prepaid').value,
      cardCredit: $('cardCredit').value, cardDebit: $('cardDebit').value,
      cardTrad: $('cardTrad').value, rent: $('rent').value,
      pension: $('pension').value, irp: $('irp').value, housing: $('housing').value,
      dependents: input.dependents, children: input.children, sme: input.sme
    });

    state.model = T.calc(input);
    $('form-view').hidden = true;
    $('result-view').hidden = false;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  /* ---------------------------------------------------------- 결과 */
  function render() {
    var m = state.model;
    if (!m) return;
    $('result-body').innerHTML = renderHero(m) + renderBombs(m) + renderBreakdown(m) + renderPaywall(m);
    keepNumbers($('result-body'));
    bindResultEvents(m);
    toggleSticky();
  }

  function renderHero(m) {
    var refund = m.incomeDiff >= 0;
    var amount = Math.abs(m.totalDiff);
    // 환급일 때는 아래 영수증 블록이 소득세·지방소득세 내역을 그대로 보여 주므로
    // 같은 숫자를 두 번 찍지 않는다.
    var sub = refund ? '' : '2월 급여에서 추가로 원천징수되는 금액입니다.';

    return '<div class="result-hero ' + (refund ? '' : 'is-pay') + ' reveal">' +
      '<p class="rh-kicker">2026년 귀속 · 연말정산 시뮬레이션</p>' +
      '<p class="rh-label">' + (refund ? '예상 환급액' : '예상 추가 납부액') + '</p>' +
      '<p class="rh-amount">' + T.comma(amount) + '<span class="won">원</span></p>' +
      (sub ? '<p class="rh-sub">' + sub + '</p>' : '') +
      '<div class="rh-calc">' +
      '<div class="rh-row">' +
      '<span class="rh-row-lbl">기납부 세액</span>' +
      '<b class="rh-row-val">' + won(m.prepaidTotal) + '</b>' +
      '<i class="rh-row-sub">소득세 ' + won(m.prepaid) + ' + 지방소득세 ' + won(m.localPrepaid) + '</i>' +
      '</div>' +
      '<div class="rh-row">' +
      '<span class="rh-row-lbl">결정 세액</span>' +
      '<b class="rh-row-val">' + won(m.finalTotal) + '</b>' +
      '<i class="rh-row-sub">소득세 ' + won(m.finalTax) + ' + 지방소득세 ' + won(m.localFinal) + '</i>' +
      '</div>' +
      '<div class="rh-row is-total">' +
      '<span class="rh-row-lbl">' + (refund ? '차액 = 환급' : '차액 = 추가 납부') + '</span>' +
      '<b class="rh-row-val">' + won(amount) + '</b>' +
      '<i class="rh-row-sub">기납부 합계 − 결정 합계</i>' +
      '</div>' +
      '</div>' +
      '<p class="rh-note">' + (m.prepaidEstimated
        ? '기납부세액은 <b>2026년 간이세액표(100% 원천징수)</b> 기준 자동 추정값입니다. 80%·120%를 선택했거나 상여가 몰려 있으면 실제와 다르니, 원천징수영수증의 기납부세액을 넣으면 ±1만원까지 맞습니다. 결정세액에는 보장성보험·의료비·교육비 표준공제가 포함돼 있습니다.'
        : '입력하신 기납부세액을 기준으로 계산했습니다.') + ' 지방소득세는 소득세의 10%로 계산했습니다.</p>' +
      '<span class="rh-dday">' + ddayLine() + '</span>' +
      '</div>';
  }

  function ddayLine() {
    var d = daysLeft();
    if (d > 0) return '12월 31일까지 <b>' + d + '일</b> 남음';
    if (d === 0) return '<b>오늘 자정 마감</b>';
    return '2026년 귀속 <b>마감</b>';
  }

  function renderBombs(m) {
    var list = [];

    if (m.pensionExtraTax > 0 && m.pension.room > 0) {
      list.push({
        score: m.pensionExtraTax * 1.2,
        tag: '연금계좌',
        text: '연금계좌에 <b>' + manLabel(m.pension.room) + '</b>을 더 넣으면 세금이 <b>' + won(m.pensionExtraTax) + '</b> 줄어듭니다. 12월 31일이 지나면 이 칸은 2026년 기준으로 영구히 닫힙니다.'
      });
    }
    if (m.cardGainTax > 0) {
      list.push({
        score: m.cardGainTax * 1.4,
        tag: '카드',
        text: '총급여 25%를 넘긴 <b>' + manLabel(m.card.creditOver) + '</b>을 계속 신용카드로만 긁으셨네요. 그 돈을 체크카드로 돌렸다면 <b>' + won(m.cardGainTax) + '</b>을 더 돌려받았습니다.'
      });
    }
    if (m.input.rent === 0 && m.rentMissing > 0) {
      list.push({
        score: m.rentMissing * 0.9,
        tag: '월세',
        text: '월세를 내고 계신데 이 칸을 0으로 두셨다면, <b>최대 ' + won(m.rentMissing) + '</b>을 그냥 버리는 중입니다. 월세 세액공제는 신청하지 않으면 0원입니다.'
      });
    } else if (m.rentPlan.credit > 0) {
      list.push({
        score: m.rentPlan.credit * 0.75,
        tag: '월세',
        text: '월세 <b>' + manLabel(m.rentPlan.base) + '</b>으로 세액공제 <b>' + won(m.rentPlan.credit) + '</b>을 챙겼습니다. 임대차계약서·등본·이체 내역을 1월 제출분에 빠뜨리면 이 돈은 사라집니다.'
      });
    }
    if (m.input.sme === 'none' && m.grossTax > 1000000) {
      list.push({
        score: m.smeMissing * 0.28,
        tag: '중소기업',
        text: '중소기업에 다니는데 감면신청서를 아직 안 냈다면, 산출세액의 90%·<b>최대 200만원</b>이 날아갑니다. 회사에 감면신청서를 내야 적용됩니다.'
      });
    }
    if (m.credits.child > 0) {
      list.push({
        score: m.credits.child * 0.5,
        tag: '자녀',
        text: '자녀 ' + m.input.children + '명 세액공제 <b>' + won(m.credits.child) + '</b>이 반영됐습니다. 2026년 귀속 대상은 9세 이상 — 8세 이하 자녀는 기본공제만 됩니다.'
      });
    }

    if (!list.length) {
      list.push({
        score: 1,
        tag: '점검',
        text: '입력값 기준으로는 큰 누락이 보이지 않습니다. 다만 이 계산에는 <b>의료비·교육비·기부금·보장성보험료</b>가 빠져 있어, 실제 환급액은 더 클 수 있습니다.'
      });
    }

    list.sort(function (a, b) { return b.score - a.score; });
    var top = list.slice(0, 2);

    var html = top.map(function (b, i) {
      return '<div class="bomb reveal" style="animation-delay:' + (i * 60) + 'ms">' +
        '<p class="bomb-tag">팩트 ' + (i + 1) + ' · ' + b.tag + '</p>' +
        '<p>' + b.text + '</p></div>';
    }).join('');

    html += '<p class="bomb-extra">이 계산은 <b>카드·월세·연금·중소기업·자녀·청약</b>에, 간이세액표가 가정하는 표준공제(건강보험·보장성보험·의료비·교육비)를 더해 계산했습니다. 실제 의료비·교육비·기부금이 이보다 많으면 환급액은 더 늘어납니다.</p>';
    return html;
  }

  function bdRow(label, value, opts) {
    opts = opts || {};
    return '<div class="bd-row ' + (opts.sum ? 'is-sum' : '') + ' ' + (opts.neg ? 'is-neg' : '') + '">' +
      '<span>' + label + '</span><b>' + (opts.minus && value > 0 ? '-' : '') + T.comma(value) + '원</b></div>';
  }

  function renderBreakdown(m) {
    var rows = '';
    rows += '<p class="bd-head">소득과 소득공제</p>';
    rows += bdRow('총급여', m.gross);
    rows += bdRow('근로소득공제', m.earned, { minus: true });
    rows += bdRow('근로소득금액', m.labor);
    rows += bdRow('기본공제 (' + (1 + m.input.dependents) + '명 × 150만원)', m.personal, { minus: true });
    rows += bdRow('국민연금 보험료', m.social.pension, { minus: true });
    rows += bdRow('건강보험·보장성보험·의료비 등 표준공제', m.standardDeduction, { minus: true });
    rows += bdRow('신용카드 등 소득공제', m.card.deduction, { minus: true });
    if (m.housingDeduction > 0) rows += bdRow('주택청약 소득공제', m.housingDeduction, { minus: true });
    rows += bdRow('과세표준', m.taxable, { sum: true });

    rows += '<p class="bd-head">세액</p>';
    rows += bdRow('산출세액 (기본세율 ' + Math.round(m.marginal * 100) + '% 구간)', m.grossTax);
    if (m.sme.cut > 0) rows += bdRow('중소기업 소득세 감면', m.sme.cut, { minus: true });
    rows += bdRow('근로소득세액공제', m.credits.earned, { minus: true });
    if (m.credits.child > 0) rows += bdRow('자녀세액공제', m.credits.child, { minus: true });
    if (m.credits.pension > 0) rows += bdRow('연금계좌 세액공제 (' + Math.round(m.pension.rate * 100) + '%)', m.credits.pension, { minus: true });
    if (m.credits.rent > 0) rows += bdRow('월세 세액공제 (' + Math.round(m.rentPlan.rate * 100) + '%)', m.credits.rent, { minus: true });
    rows += bdRow('결정세액 (소득세)', m.finalTax);

    rows += bdRow('지방소득세 (소득세의 10%)', m.localFinal, { minus: true });
    rows += bdRow('결정세액 합계 (소득세+지방소득세)', m.finalTotal, { sum: true });

    rows += '<p class="bd-head">정산</p>';
    rows += bdRow('기납부세액 (소득세+지방소득세)' + (m.prepaidEstimated ? ' 추정' : ''), m.prepaidTotal);
    rows += bdRow(m.incomeDiff >= 0 ? '소득세 환급' : '소득세 추가 납부', Math.abs(m.incomeDiff));
    rows += bdRow(m.localDiff >= 0 ? '지방소득세 환급' : '지방소득세 추가 납부', Math.abs(m.localDiff));
    rows += bdRow('총 ' + (m.totalDiff >= 0 ? '환급' : '추가 납부'), Math.abs(m.totalDiff), { sum: true });

    return '<details class="breakdown reveal">' +
      '<summary><span>계산 과정 보기</span><span>7단계 전체</span></summary>' +
      '<div class="bd-body">' + rows +
      '<p class="bd-foot">2026년 귀속 기준. 국민연금은 2026년 요율 4.75%로 추정했습니다. 건강보험료는 실제 납부액 대신 <b>간이세액표가 쓰는 표준공제</b>(건강보험 + 보장성보험·의료비·교육비 추정치)로 계산했습니다. 실제 지출이 이보다 적으면 환급액은 줄고, 많으면 늘어납니다.</p>' +
      '</div></details>';
  }

  /* ---------------------------------------------------------- 유료 5장 */
  // 미리보기는 첫 문단 하나를 통째로 blur 처리한다.
  // 글자를 잘라 보여 주지 않으므로 문장이 중간에서 끊겨 보이지 않는다.
  function previewOf(body) {
    var mm = body.match(/<p\b[^>]*>[\s\S]*?<\/p>/);
    if (mm && mm[0].length > 40) return mm[0];

    // 문단이 없을 때만 블록 경계에서 자른다.
    var limit = 640;
    if (body.length <= limit) return body;
    var cut = body.slice(0, limit);
    var re = /<\/(p|li|div|h4|table|ul|ol)>/g, m2, end = -1;
    while ((m2 = re.exec(cut))) end = m2.index + m2[0].length;
    if (end > 0) cut = cut.slice(0, end);
    var voidTags = ['br', 'img', 'input', 'meta', 'link', 'hr'];
    var stack = [];
    cut.replace(/<(\/?)([a-z0-9]+)[^>]*>/gi, function (all, slash, tag) {
      tag = tag.toLowerCase();
      if (slash) { if (stack[stack.length - 1] === tag) stack.pop(); }
      else if (voidTags.indexOf(tag) < 0) stack.push(tag);
      return all;
    });
    while (stack.length) cut += '</' + stack.pop() + '>';
    return cut;
  }

  function paidCard(it, i) {
    return '<article class="paid-card reveal" style="animation-delay:' + (i * 50) + 'ms">' +
      '<div class="paid-head">' +
      '<span class="pg-num">' + it.num + '</span>' +
      '<h3>' + it.title + '</h3>' +
      '<span class="paid-lock" aria-label="잠김">🔒</span>' +
      '</div>' +
      '<div class="paid-hook">' + it.hook + '</div>' +
      '<div class="paid-blur" aria-hidden="true">' + previewOf(it.body) + '</div>' +
      '<div class="paid-foot">' +
      '<span class="paid-open-lbl">여기서 끊겼습니다</span>' +
      '<button type="button" class="paid-open-cta" onclick="window.__openPay()">잠금 해제</button>' +
      '</div>' +
      '</article>';
  }

  function renderPaywall(m) {
    var cards = C.cards(m);
    if (state.unlocked) {
      return '<div class="unlocked-badge">열람 코드 확인 완료 · 5장 전체가 열렸습니다</div>' +
        cards.map(function (it) {
          return '<section class="section reveal">' +
            '<div class="section-head"><span class="num">' + it.num + '</span><h3>' + it.title + '</h3><span class="tag">유료</span></div>' +
            '<div class="sec-body">' + it.body + '</div></section>';
        }).join('') +
        '<button type="button" class="btn-secondary print-btn" onclick="window.print()">리포트 PDF로 저장하기</button>' +
        '<p class="mini" style="text-align:center;margin-top:12px">2026년 귀속 기준 · 다음 연말정산(2027년 귀속)에는 수치가 바뀝니다.</p>';
    }

    return '<div class="paywall">' +
      '<div class="paywall-head">' +
      '<p class="paywall-kicker">D-25 리포트 · 5장 잠김</p>' +
      '<h2 class="paywall-title">내 숫자로 계산한<br>막판 절세 5장</h2>' +
      '<p class="paywall-note">위 문장은 <b>당신이 입력한 값으로 실제 계산된 결과</b>입니다. 이어지는 추가 납입액·카드 비율·서류 목록까지 5장은 잠겨 있습니다.</p>' +
      '</div>' +
      cards.map(paidCard).join('') +
      '<div class="paywall-foot">' +
      '<p class="mini">1회 결제 · 열람 코드로 영구 열람 · 커피 한 잔 값</p>' +
      '</div></div>';
  }

  function bindResultEvents(m) { /* 현재 결과 화면은 인라인 핸들러만 사용 */ }

  /* ---------------------------------------------------------- 고정 CTA */
  function toggleSticky() {
    var el = $('sticky-cta');
    if (!el) return;
    var show = !$('result-view').hidden && !state.unlocked;
    el.classList.toggle('is-on', show);
    // 하단 고정 CTA가 있을 때만 본문 아래 여백을 넓혀 둔다 (폼 화면의 빈 공간 방지)
    document.body.classList.toggle('has-sticky-cta', show);
  }

  function buildSticky() {
    var bar = document.createElement('div');
    bar.className = 'sticky-cta';
    bar.id = 'sticky-cta';
    bar.innerHTML = '<div class="inner">' +
      '<div class="price-tag">잠긴 5장<b>' + PAYMENT_CONFIG.priceLabel + '</b></div>' +
      '<button type="button" class="btn-primary" onclick="window.__openPay()">전체 5장 한 번에 열기</button>' +
      '</div>';
    document.body.appendChild(bar);
  }

  /* ---------------------------------------------------------- 결제 모달 */
  function openPay() {
    var modal = $('pay-modal');
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if ($('order-id').textContent === '—') $('order-id').textContent = orderId();
    $('pay-title').innerHTML = '내 숫자로 계산한<br>막판 절세 5장';
  }
  function closePay() {
    $('pay-modal').hidden = true;
    document.body.style.overflow = '';
  }
  window.__openPay = openPay;

  function orderId() {
    var saved = null;
    try { saved = localStorage.getItem(LS.order); } catch (e) { }
    if (saved) return saved;
    var d = new Date();
    function p(x) { return ('0' + x).slice(-2); }
    var rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
    var id = PAYMENT_CONFIG.orderPrefix + '-' + String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) + '-' + rnd;
    try { localStorage.setItem(LS.order, id); } catch (e) { }
    return id;
  }

  function requestText() {
    var payer = ($('payer-name').value || '').trim() || '(입금자명 미입력)';
    var m = state.model;
    var lines = [
      '[연말정산 리포트] 결제 확인 요청',
      '주문번호: ' + $('order-id').textContent,
      '입금자명: ' + payer,
      '상품: 2026 연말정산 환급 리포트 5장 (' + PAYMENT_CONFIG.priceLabel + ')',
      '계좌: ' + PAYMENT_CONFIG.bank.name + ' ' + PAYMENT_CONFIG.bank.number
    ];
    if (m) {
      lines.push('총급여: ' + T.comma(m.gross / 10000) + '만원');
      lines.push('예상 환급액: ' + won(Math.abs(m.totalDiff)) + (m.totalDiff >= 0 ? '' : ' (추가 납부)'));
    }
    return lines.join('\n');
  }

  /* ---------------------------------------------------------- SHA-256 */
  function sha256Hex(str) {
    if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
      var buf = new TextEncoder().encode(str);
      return window.crypto.subtle.digest('SHA-256', buf).then(function (h) {
        return Array.prototype.map.call(new Uint8Array(h), function (b) {
          return ('0' + b.toString(16)).slice(-2);
        }).join('');
      }).catch(function () { return sha256Fallback(str); });
    }
    return Promise.resolve(sha256Fallback(str));
  }

  function sha256Fallback(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var maxWord = Math.pow(2, 32), result = '', words = [], asciiBitLength = ascii.length * 8;
    var hash = [], k = [], primeCounter = 0, isComposite = {}, i, j, candidate;
    for (candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (i = 0; i < ascii.length; i++) {
      j = ascii.charCodeAt(i);
      if (j >> 8) return '';
      words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), oldHash = hash.slice(0, 8);
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        var temp1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) {
      for (j = 3; j + 1; j--) {
        var b = (hash[i] >> (j * 8)) & 255;
        result += ((b < 16) ? 0 : '') + b.toString(16);
      }
    }
    return result;
  }

  function tryUnlock() {
    var raw = ($('unlock-code').value || '');
    var code = raw.replace(/\s/g, '').toUpperCase();
    var msg = $('code-msg');
    if (!code) { msg.textContent = '열람 코드를 입력해 주세요.'; return; }
    sha256Hex(code).then(function (hex) {
      if (hex && hex === PAYMENT_CONFIG.unlockCodeHash) {
        setUnlocked(true);
        closePay();
        $('unlock-code').value = '';
        msg.textContent = '결제 확인 후 받은 코드를 입력해 주세요.';
        msg.style.color = '';
        render();
        toast('5장 전체가 열렸습니다');
      } else {
        msg.textContent = '코드가 맞지 않습니다. 결제 확인 후 받은 코드를 확인해 주세요.';
        msg.style.color = '#ff9aa0';
      }
    });
  }

  /* ---------------------------------------------------------- 공유 */
  function appUrl() { return location.origin + location.pathname; }
  function shareText() {
    var m = state.model;
    var base = C.share.text;
    if (m) {
      base = '2026년 연말정산 예상 ' + (m.totalDiff >= 0 ? '환급액 ' : '추가 납부액 ') + won(Math.abs(m.totalDiff)) + '.\n' + C.share.text;
    }
    return base;
  }
  function openShare() {
    $('share-preview').textContent = shareText() + '\n' + appUrl();
    $('share-modal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  /* ---------------------------------------------------------- 이벤트 */
  function bindEvents() {
    $('tax-form').addEventListener('submit', onSubmit);
    $('back-btn').addEventListener('click', function () {
      $('result-view').hidden = true;
      $('form-view').hidden = false;
      toggleSticky();
      window.scrollTo({ top: 0 });
    });
    toggleSticky();
    $('share-btn').addEventListener('click', openShare);
    $('share-close').addEventListener('click', function () {
      $('share-modal').hidden = true;
      document.body.style.overflow = '';
    });
    $('share-modal').addEventListener('click', function (e) {
      if (e.target === $('share-modal')) { $('share-modal').hidden = true; document.body.style.overflow = ''; }
    });
    $('share-api').addEventListener('click', function () {
      var data = { title: C.share.title, text: shareText(), url: appUrl() };
      if (navigator.share) {
        navigator.share(data).then(function () { $('share-modal').hidden = true; document.body.style.overflow = ''; }).catch(function () { });
      } else copyText(shareText() + ' ' + appUrl(), '공유 문구를 복사했습니다');
    });
    $('copy-link').addEventListener('click', function () { copyText(appUrl(), '링크를 복사했습니다'); });

    $('pay-close').addEventListener('click', closePay);
    $('pay-modal').addEventListener('click', function (e) { if (e.target === $('pay-modal')) closePay(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('pay-modal').hidden) closePay();
    });

    $('copy-account').addEventListener('click', function () {
      copyText(PAYMENT_CONFIG.bank.name + ' ' + PAYMENT_CONFIG.bank.number, '계좌번호를 복사했습니다');
    });

    // 아코디언
    Array.prototype.forEach.call(document.querySelectorAll('.acc-head'), function (h) {
      h.addEventListener('click', function () {
        var open = h.getAttribute('aria-expanded') === 'true';
        h.setAttribute('aria-expanded', open ? 'false' : 'true');
        h.parentNode.querySelector('.acc-body').hidden = open;
      });
    });

    $('copy-request').addEventListener('click', function () {
      if (!$('payer-name').value.trim()) { toast('입금자명을 먼저 입력해 주세요'); $('payer-name').focus(); return; }
      copyText(requestText(), '확인 요청 내용을 복사했습니다');
      $('contact-link').setAttribute('href', PAYMENT_CONFIG.contactUrl);
    });
    $('contact-link').setAttribute('href', PAYMENT_CONFIG.contactUrl);

    $('unlock-btn').addEventListener('click', tryUnlock);
    $('unlock-code').addEventListener('keydown', function (e) { if (e.key === 'Enter') tryUnlock(); });

    $('bank-number').textContent = PAYMENT_CONFIG.bank.number;
  }

  /* ---------------------------------------------------------- 시작 */
  function boot() {
    initForm();
    buildSticky();
    bindEvents();
    $('dday-chip').textContent = dday();
    keepNumbers(document.body);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 테스트용 — UI 상태를 건드리지 않고 계산 결과만 돌려준다 */
  window.__tax = {
    calc: function (input) { return T.calc(input); },
    cards: function (input) { return C.cards(T.calc(input)); },
    render: function (input) {
      state.model = T.calc(input);
      $('form-view').hidden = true;
      $('result-view').hidden = false;
      render();
      return $('result-body').innerHTML.length;
    }
  };
})();
