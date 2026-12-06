/*!
 * tax.js — 2026년 귀속 연말정산 계산 엔진 (2027년 1~2월 정산 기준)
 * 외부 라이브러리 없음. 모든 금액은 원(정수) 단위로 계산한다.
 * 근거: 소득세법 §47(근로소득공제) §50(기본공제) §55(세율) §59(근로소득세액공제)
 *       §59의2(자녀세액공제) §59의3(연금계좌) 조특법 §30(중소기업 감면)
 *       §95의2(월세액) §126의2(신용카드 등)
 * 화면에는 "추정"임을 밝히고, 원천징수영수증 값이 있으면 그 값을 우선한다.
 */
(function () {
  'use strict';

  var W = 10000; // 만원 → 원

  function n(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function won(man) { return Math.round(n(man) * W); } // 만원 입력 → 원
  function floorWon(v) { return Math.floor(n(v)); }

  /* ---------------------------------------------------------------- 세율 */
  // 2026년 귀속 기본세율 (소득세법 §55, 2023년 이후 구간 유지)
  var BRACKETS = [
    { upTo: 14000000, rate: 0.06, prog: 0 },
    { upTo: 50000000, rate: 0.15, prog: 1260000 },
    { upTo: 88000000, rate: 0.24, prog: 5760000 },
    { upTo: 150000000, rate: 0.35, prog: 15440000 },
    { upTo: 300000000, rate: 0.38, prog: 19940000 },
    { upTo: 500000000, rate: 0.40, prog: 25940000 },
    { upTo: 1000000000, rate: 0.42, prog: 35940000 },
    { upTo: Infinity, rate: 0.45, prog: 65940000 }
  ];

  function incomeTax(taxable) {
    if (taxable <= 0) return 0;
    for (var i = 0; i < BRACKETS.length; i++) {
      if (taxable <= BRACKETS[i].upTo) {
        return Math.max(0, Math.round(taxable * BRACKETS[i].rate - BRACKETS[i].prog));
      }
    }
    return 0;
  }

  function marginalRate(taxable) {
    for (var i = 0; i < BRACKETS.length; i++) {
      if (taxable <= BRACKETS[i].upTo) return BRACKETS[i].rate;
    }
    return 0.45;
  }

  /* ------------------------------------------------------- 근로소득공제 */
  function earnedDeduction(gross) {
    if (gross <= 0) return 0;
    var d;
    if (gross <= 5000000) d = gross * 0.70;
    else if (gross <= 15000000) d = 3500000 + (gross - 5000000) * 0.40;
    else if (gross <= 45000000) d = 7500000 + (gross - 15000000) * 0.15;
    else if (gross <= 100000000) d = 12000000 + (gross - 45000000) * 0.05;
    else d = 14750000 + (gross - 100000000) * 0.02;
    return Math.round(Math.min(d, 20000000)); // 한도 2,000만원
  }

  /* --------------------------------------------------------- 4대보험 추정 */
  // 2026년 근로자 부담: 국민연금 4.75%(기준소득월액 상한 659만원),
  // 건강보험 3.595%, 장기요양 건강보험료의 13.14%, 고용보험 0.9%
  var PENSION_CAP_MONTH = 6590000;
  function socialInsurance(gross) {
    var monthly = gross / 12;
    var pensionBase = Math.min(monthly, PENSION_CAP_MONTH) * 12;
    var pension = Math.round(pensionBase * 0.0475);
    var health = Math.round(gross * 0.03595);
    var ltc = Math.round(health * 0.1314);
    var employ = Math.round(gross * 0.009);
    return {
      pension: pension,
      health: health,
      ltc: ltc,
      employ: employ,
      total: pension + health + ltc + employ
    };
  }

  /* --------------------------------------------------- 신용카드 등 소득공제 */
  // 2026년 사용분: 기본한도 300/250만원 + 자녀 1명당 50/25만원(최대 2명)
  // 공제율 신용 15%, 체크·현금 30%, 전통시장·대중교통 40%
  // 25% 문턱은 신용카드 사용분부터 채워진다.
  function cardLimit(gross, children) {
    var kids = Math.min(clamp(children, 0, 5), 2);
    if (gross <= 70000000) return { base: 3000000 + 500000 * kids, extra: 3000000 };
    return { base: 2500000 + 250000 * kids, extra: 2000000 };
  }

  function cardBreakdown(gross, credit, debit, trad, children) {
    var threshold = Math.round(gross * 0.25);
    var usedByCredit = Math.min(credit, threshold);
    var rest = threshold - usedByCredit;

    var creditOver = Math.max(0, credit - threshold);
    var debitOver = Math.max(0, debit - rest);
    var rest2 = Math.max(0, rest - debit);
    var tradOver = Math.max(0, trad - rest2);

    var creditDed = Math.round(creditOver * 0.15);
    var debitDed = Math.round(debitOver * 0.30);
    var tradDed = Math.round(tradOver * 0.40);
    var raw = creditDed + debitDed + tradDed;

    var lim = cardLimit(gross, children);
    var over = Math.max(0, raw - lim.base);
    var extraAdd = Math.min(over, tradDed, lim.extra);
    var limit = lim.base + extraAdd;
    var ded = Math.min(raw, limit);

    return {
      threshold: threshold,
      totalUsed: credit + debit + trad,
      remainingToThreshold: Math.max(0, threshold - (credit + debit + trad)),
      creditOver: creditOver,
      debitOver: debitOver,
      tradOver: tradOver,
      creditDed: creditDed,
      debitDed: debitDed,
      tradDed: tradDed,
      raw: raw,
      baseLimit: lim.base,
      extraLimit: lim.extra,
      limit: limit,
      deduction: ded,
      atLimit: raw >= limit && limit > 0
    };
  }

  /* --------------------------------------------------- 근로소득세액공제 */
  function earnedTaxCredit(grossTax, gross) {
    if (grossTax <= 0) return 0;
    var base = grossTax <= 1300000
      ? grossTax * 0.55
      : 715000 + (grossTax - 1300000) * 0.30;
    var limit;
    if (gross <= 33000000) limit = 740000;
    else if (gross <= 70000000) limit = Math.max(660000, 740000 - (gross - 33000000) * 0.008);
    else if (gross <= 120000000) limit = Math.max(500000, 660000 - (gross - 70000000) * 0.5);
    else limit = Math.max(200000, 500000 - (gross - 120000000) * 0.5);
    return Math.round(Math.min(base, limit));
  }

  /* --------------------------------------------------------- 자녀세액공제 */
  // 2026년 귀속 대상: 9세 이상 (소득세법 §59의2 부칙)
  function childCredit(children) {
    var c = clamp(children, 0, 10);
    if (c <= 0) return 0;
    if (c === 1) return 250000;
    if (c === 2) return 550000;
    return 550000 + (c - 2) * 400000;
  }

  /* ------------------------------------------------------- 연금계좌 공제 */
  function pensionPlan(gross, pensionSavings, irp) {
    var ps = Math.min(Math.max(0, pensionSavings), 6000000); // 연금저축 단독 600만
    var room = Math.max(0, 9000000 - ps);                      // 합산 900만
    var irpBase = Math.min(Math.max(0, irp), room);
    var deductible = ps + irpBase;
    var rate = gross <= 55000000 ? 0.15 : 0.12;
    return {
      savingsBase: ps,
      irpBase: irpBase,
      deductible: deductible,
      rate: rate,
      credit: Math.round(deductible * rate),
      room: Math.max(0, 9000000 - deductible),
      potentialCredit: Math.round(Math.max(0, 9000000 - deductible) * rate)
    };
  }

  /* --------------------------------------------------------- 월세 세액공제 */
  function rentPlan(gross, rent) {
    if (rent <= 0) return { eligible: gross <= 80000000, base: 0, rate: 0, credit: 0, maxCredit: gross <= 80000000 ? (gross <= 55000000 ? 1700000 : 1500000) : 0 };
    if (gross > 80000000) return { eligible: false, base: 0, rate: 0, credit: 0, maxCredit: 0 };
    var rate = gross <= 55000000 ? 0.17 : 0.15;
    var base = Math.min(rent, 10000000);
    return { eligible: true, base: base, rate: rate, credit: Math.round(base * rate), maxCredit: Math.round(10000000 * rate) };
  }

  /* ------------------------------------------------------- 중소기업 감면 */
  function smePlan(grossTax, sme) {
    if (sme === 'youth') return { rate: 0.90, cut: Math.min(Math.round(grossTax * 0.9), 2000000), label: '청년 90%·5년' };
    if (sme === 'other') return { rate: 0.70, cut: Math.min(Math.round(grossTax * 0.7), 2000000), label: '70%·3년' };
    return { rate: 0, cut: 0, label: '' };
  }

  /* --------------------------------------- 간이세액표 표준 특별공제 (추정) */
  // 소득세법 시행령 별표2 비고 1: 원천징수 간이세액표가 가정하는
  // "특별소득공제 및 특별세액공제 중 일부"(건강보험·보장성보험·의료비·교육비) 금액.
  function standardDeduction(gross, family) {
    var f = clamp(family, 1, 6);
    var B = f <= 1 ? 3100000 : (f === 2 ? 3600000 : 5000000);
    var rate = f <= 2 ? 0.04 : 0.07;
    var p;
    if (gross <= 30000000) {
      p = B + gross * rate;
    } else if (gross <= 45000000) {
      p = B + gross * rate - (gross - 30000000) * 0.05;
      if (f >= 3) p += Math.max(0, gross - 40000000) * 0.04;
    } else if (gross <= 70000000) {
      p = B + gross * (f === 1 ? 0.015 : (f === 2 ? 0.02 : 0.05));
    } else {
      p = B + gross * (f === 1 ? 0.005 : (f === 2 ? 0.01 : 0.03));
    }
    return Math.round(Math.max(0, p));
  }

  /* ---------------------------------------------- 간이세액표 원천징수 추정 */
  // 소득세법 시행령 별표2 (2026.2.27. 개정, 2026.3.1. 시행) — 100% 원천징수 기준
  function withholdingTax(gross, dependents, children) {
    var T = window.TaxWithholding;
    if (!T || !T.length || gross <= 0) return null;
    var monthlyC = gross / 12 / 1000; // 천원
    if (monthlyC < T[0][0] || monthlyC >= 10000) return null; // 표 범위 밖
    var lo = 0, hi = T.length - 1, idx = 0;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (T[mid][0] <= monthlyC) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    var fam = Math.min(6, 1 + clamp(dependents, 0, 5)); // 본인 포함
    var monthly = T[idx][fam] || 0;
    var c = clamp(children, 0, 10);
    var adj = c >= 3 ? (45830 + (c - 2) * 33330) : (c === 2 ? 45830 : (c === 1 ? 20830 : 0));
    monthly = Math.max(0, monthly - adj);
    return monthly * 12;
  }

  /* ------------------------------------------------------------ 기본 계산 */
  function basicTax(gross, dependents, children, sme) {
    var earned = earnedDeduction(gross);
    var labor = Math.max(0, gross - earned);
    var social = socialInsurance(gross);
    var personal = 1500000 * (1 + clamp(dependents, 0, 10));
    var stdDed = standardDeduction(gross, 1 + dependents);
    var taxable = Math.max(0, labor - personal - social.pension - stdDed);
    var grossTax = incomeTax(taxable);
    var smeP = smePlan(grossTax, sme);
    var credit = earnedTaxCredit(grossTax, gross) + childCredit(children);
    var finalTax = Math.max(0, grossTax - smeP.cut - credit);
    return {
      earned: earned, labor: labor, social: social, personal: personal,
      taxable: taxable, grossTax: grossTax, sme: smeP, credit: credit, finalTax: finalTax
    };
  }

  /* -------------------------------------------------------------- 메인 */
  function calc(input) {
    input = input || {};

    var gross = Math.max(0, won(input.gross));
    var dependents = clamp(Math.round(n(input.dependents)), 0, 10);
    var children = clamp(Math.round(n(input.children)), 0, Math.min(dependents, 10));
    var credit = Math.max(0, won(input.cardCredit));
    var debit = Math.max(0, won(input.cardDebit));
    var trad = Math.max(0, won(input.cardTrad));
    var rent = Math.max(0, won(input.rent));
    var pensionSavings = Math.max(0, won(input.pension));
    var irp = Math.max(0, won(input.irp));
    var housing = Math.max(0, won(input.housing));
    var smeKey = input.sme === 'youth' || input.sme === 'other' ? input.sme : 'none';

    var earned = earnedDeduction(gross);
    var labor = Math.max(0, gross - earned);
    var social = socialInsurance(gross);
    var personal = 1500000 * (1 + dependents);
    var stdDed = standardDeduction(gross, 1 + dependents);

    var card = cardBreakdown(gross, credit, debit, trad, children);
    var housingDed = Math.min(housing, 3000000) * 0.4; // 주택청약 40%, 300만 한도
    var housingDeduction = Math.round(housingDed);

    var taxableRaw = labor - personal - social.pension - stdDed - card.deduction - housingDeduction;
    var taxable = Math.max(0, Math.round(taxableRaw));
    var grossTax = incomeTax(taxable);

    var sme = smePlan(grossTax, smeKey);
    var afterSme = Math.max(0, grossTax - sme.cut);

    var eCredit = earnedTaxCredit(grossTax, gross);
    var cCredit = childCredit(children);
    var pPlan = pensionPlan(gross, pensionSavings, irp);
    var rPlan = rentPlan(gross, rent);

    var creditSum = eCredit + cCredit + pPlan.credit + rPlan.credit;
    var finalTax = Math.max(0, afterSme - creditSum);

    var base = basicTax(gross, dependents, children, smeKey);
    var prepaidGiven = Math.max(0, n(input.prepaid));
    var tablePrepaid = withholdingTax(gross, dependents, children);
    var prepaidAuto = tablePrepaid != null ? tablePrepaid : base.finalTax;
    var prepaid = prepaidGiven > 0 ? Math.round(prepaidGiven) : prepaidAuto;

    // 소득세와 지방소득세를 같은 기준(각각의 10%)으로 따로 구해 합계를 맞춘다.
    // 화면의 기납부 세액·결정 세액은 소득세+지방소득세 합계로 표기하므로,
    // (기납부 합계) - (결정 합계) 가 예상 환급액과 1원까지 일치한다.
    var localPrepaid = Math.round(prepaid * 0.1);
    var localFinal = Math.round(finalTax * 0.1);
    var prepaidTotal = prepaid + localPrepaid;   // 기납부 소득세 + 지방소득세
    var finalTotal = finalTax + localFinal;      // 결정 소득세 + 지방소득세
    var incomeDiff = prepaid - finalTax;         // + 환급 / - 추가납부 (소득세)
    var localDiff = localPrepaid - localFinal;   // 지방소득세 차액
    var totalDiff = prepaidTotal - finalTotal;   // = incomeDiff + localDiff

    var mRate = marginalRate(taxable);

    /* ---------- 팩트: 카드 구조 바꿨을 때 ---------- */
    var cardAlt = null;
    if (credit > 0) {
      var creditFill = Math.min(credit, card.threshold);
      var altCredit = creditFill;
      var altDebit = debit + (credit - creditFill);
      cardAlt = cardBreakdown(gross, altCredit, altDebit, trad, children);
    }
    var cardGainDed = cardAlt ? Math.max(0, cardAlt.deduction - card.deduction) : 0;
    var cardGainTax = Math.round(cardGainDed * mRate);

    /* ---------- 팩트: 연금 추가납입 ---------- */
    var pensionExtraTax = Math.min(pPlan.potentialCredit, finalTax);

    /* ---------- 팩트: 월세 ---------- */
    var rentMissing = (!rPlan.eligible || rent === 0) ? rPlan.maxCredit : 0;

    /* ---------- 팩트: 중소기업 ---------- */
    var smeMissing = (smeKey === 'none') ? 2000000 : 0;

    /* ---------- 실제 절세 총액 ---------- */
    var savedByInputs = Math.max(0, totalDiff);

    var model = {
      year: 2026,
      input: {
        gross: gross, dependents: dependents, children: children,
        cardCredit: credit, cardDebit: debit, cardTrad: trad,
        rent: rent, pension: pensionSavings, irp: irp, housing: housing,
        sme: smeKey, prepaidGiven: prepaidGiven
      },
      gross: gross,
      earned: earned,
      labor: labor,
      social: social,
      standardDeduction: stdDed,
      personal: personal,
      card: card,
      housingDeduction: housingDeduction,
      taxable: taxable,
      grossTax: grossTax,
      sme: sme,
      afterSme: afterSme,
      credits: {
        earned: eCredit,
        child: cCredit,
        pension: pPlan.credit,
        rent: rPlan.credit,
        total: creditSum
      },
      pension: pPlan,
      rentPlan: rPlan,
      finalTax: finalTax,
      prepaid: prepaid,
      prepaidAuto: prepaidAuto,
      prepaidEstimated: !(prepaidGiven > 0),
      prepaidFromTable: tablePrepaid != null,
      localPrepaid: localPrepaid,
      localFinal: localFinal,
      prepaidTotal: prepaidTotal,
      finalTotal: finalTotal,
      incomeDiff: incomeDiff,
      localDiff: localDiff,
      totalDiff: totalDiff,
      marginal: mRate,
      effective: gross > 0 ? finalTax / gross : 0,
      cardAlt: cardAlt,
      cardGainDed: cardGainDed,
      cardGainTax: cardGainTax,
      pensionExtraTax: pensionExtraTax,
      rentMissing: rentMissing,
      smeMissing: smeMissing,
      savedByInputs: savedByInputs,
      basic: base
    };

    return model;
  }

  /* ------------------------------------------------------ 표시용 유틸 */
  function comma(v) {
    var x = Math.round(n(v));
    var s = String(Math.abs(x));
    s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (x < 0 ? '-' : '') + s;
  }
  function man(v) {
    return Math.round(n(v) / 1000) / 10; // 원 → 만원(소수1)
  }

  window.TaxCore = {
    calc: calc,
    incomeTax: incomeTax,
    earnedDeduction: earnedDeduction,
    socialInsurance: socialInsurance,
    standardDeduction: standardDeduction,
    cardBreakdown: cardBreakdown,
    earnedTaxCredit: earnedTaxCredit,
    childCredit: childCredit,
    pensionPlan: pensionPlan,
    withholdingTax: withholdingTax,
    rentPlan: rentPlan,
    marginalRate: marginalRate,
    comma: comma,
    man: man
  };
})();
