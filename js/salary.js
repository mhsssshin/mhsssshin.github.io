/* 2026 연봉 실수령액 계산기 */
(function () {
  'use strict';

  // 2026년 기준 요율
  var RATE = {
    pension: 0.0475,          // 국민연금 근로자 부담 4.75% (총 9.5%)
    health: 0.03595,          // 건강보험 근로자 부담 3.595% (총 7.19%)
    careOfHealth: 0.1314,     // 장기요양 = 건강보험료 × 13.14%
    employment: 0.009,        // 고용보험(실업급여) 근로자 0.9%
    localTax: 0.1             // 지방소득세 = 소득세 × 10%
  };
  var PENSION_MIN = 410000;   // 2026.7~2027.6 기준소득월액 하한
  var PENSION_MAX = 6590000;  // 상한

  var $ = function (id) { return document.getElementById(id); };

  function floorTo(n, unit) { return Math.floor(n / unit) * unit; }

  function pensionBase(monthlyTaxable) {
    if (monthlyTaxable <= 0) return 0;
    var base = floorTo(monthlyTaxable, 1000);
    if (base < PENSION_MIN) base = PENSION_MIN;
    if (base > PENSION_MAX) base = PENSION_MAX;
    return base;
  }

  // 근로소득공제 (소득세법 제47조)
  function earnedIncomeDeduction(gross) {
    var d;
    if (gross <= 5000000) d = gross * 0.7;
    else if (gross <= 15000000) d = 3500000 + (gross - 5000000) * 0.4;
    else if (gross <= 45000000) d = 7500000 + (gross - 15000000) * 0.15;
    else if (gross <= 100000000) d = 12000000 + (gross - 45000000) * 0.05;
    else d = 14750000 + (gross - 100000000) * 0.02;
    return Math.min(d, 20000000);
  }

  // 종합소득 기본세율 (2026년)
  function basicTax(taxBase) {
    if (taxBase <= 0) return 0;
    if (taxBase <= 14000000) return taxBase * 0.06;
    if (taxBase <= 50000000) return 840000 + (taxBase - 14000000) * 0.15;
    if (taxBase <= 88000000) return 6240000 + (taxBase - 50000000) * 0.24;
    if (taxBase <= 150000000) return 15360000 + (taxBase - 88000000) * 0.35;
    if (taxBase <= 300000000) return 37060000 + (taxBase - 150000000) * 0.38;
    if (taxBase <= 500000000) return 94060000 + (taxBase - 300000000) * 0.40;
    if (taxBase <= 1000000000) return 174060000 + (taxBase - 500000000) * 0.42;
    return 384060000 + (taxBase - 1000000000) * 0.45;
  }

  // 근로소득세액공제
  function earnedTaxCredit(computed, gross) {
    var credit = computed <= 1300000
      ? computed * 0.55
      : 715000 + (computed - 1300000) * 0.30;
    var cap = gross <= 33000000 ? 740000 : (gross <= 70000000 ? 660000 : 500000);
    return Math.min(credit, cap);
  }

  function calc() {
    var salaryMan = Dang.value($('salary'));
    var nonTaxMan = Dang.value($('nonTax'));
    var dependents = Math.max(1, Dang.value($('dependents')));

    var annualGross = salaryMan * 10000;
    var annualNonTax = Math.min(nonTaxMan * 10000 * 12, annualGross);
    var annualTaxable = Math.max(0, annualGross - annualNonTax);

    var monthlyGross = annualGross / 12;
    var monthlyTaxable = annualTaxable / 12;

    // 4대보험 (월)
    var pBase = pensionBase(monthlyTaxable);
    var pension = floorTo(pBase * RATE.pension, 10);
    var health = Math.floor(monthlyTaxable * RATE.health);
    if (health > 0 && health < 10080) health = 10080;         // 직장가입자 하한
    if (health > 4591740) health = 4591740;                    // 상한(노사 합산 9,183,480의 절반)
    var care = Math.floor(health * RATE.careOfHealth);
    var employment = Math.floor(monthlyTaxable * RATE.employment);
    var insuranceMonthly = pension + health + care + employment;

    // 소득세 (연)
    var earnedDed = earnedIncomeDeduction(annualTaxable);
    var earnedIncome = Math.max(0, annualTaxable - earnedDed);
    var personalDed = 1500000 * dependents;
    var pensionAnnual = pension * 12;
    var healthAnnual = (health + care) * 12;
    var taxBase = Math.max(0, earnedIncome - personalDed - pensionAnnual - healthAnnual);

    var computedTax = basicTax(taxBase);
    var credit = earnedTaxCredit(computedTax, annualTaxable);
    var standardCredit = 70000;                                  // 표준세액공제
    var incomeTaxAnnual = Math.max(0, computedTax - credit - standardCredit);
    var localTaxAnnual = incomeTaxAnnual * RATE.localTax;

    var incomeTaxMonthly = Math.floor(incomeTaxAnnual / 12);
    var localTaxMonthly = Math.floor(localTaxAnnual / 12);

    var totalDeduction = insuranceMonthly + incomeTaxMonthly + localTaxMonthly;
    var netMonthly = Math.max(0, monthlyGross - totalDeduction);
    var netAnnual = netMonthly * 12;
    var deductionRate = monthlyGross > 0 ? totalDeduction / monthlyGross : 0;

    // 표시
    $('resNetMonthly').innerHTML = Dang.num(netMonthly) + '<small>원</small>';
    $('resNetAnnual').textContent = Dang.won(netAnnual);

    $('rowPension').textContent = '-' + Dang.won(pension);
    $('rowHealth').textContent = '-' + Dang.won(health);
    $('rowCare').textContent = '-' + Dang.won(care);
    $('rowEmployment').textContent = '-' + Dang.won(employment);
    $('rowIncomeTax').textContent = '-' + Dang.won(incomeTaxMonthly);
    $('rowLocalTax').textContent = '-' + Dang.won(localTaxMonthly);
    $('rowInsurance').textContent = '-' + Dang.won(insuranceMonthly);
    $('rowTotalDeduction').textContent = '-' + Dang.won(totalDeduction);
    $('rowTaxableMonthly').textContent = Dang.won(monthlyTaxable);
    $('rowNonTaxMonthly').textContent = Dang.won((monthlyGross - monthlyTaxable));

    $('chipRate').textContent = '월 공제율 ' + Dang.pct(deductionRate, 1);
    $('chipTaxBase').textContent = '연 과세표준 ' + Dang.manwon(taxBase);
    $('chipTaxAnnual').textContent = '연 소득세 ' + Dang.manwon(incomeTaxAnnual + localTaxAnnual);

    $('detailTaxBase').textContent = Dang.won(taxBase);
    $('detailComputed').textContent = Dang.won(computedTax);
    $('detailCredit').textContent = '-' + Dang.won(credit + standardCredit);
  }

  document.addEventListener('DOMContentLoaded', function () {
    Dang.bindCommaInputs(document);
    Dang.autoCalc(calc, document.querySelector('.calc-layout'));
  });
})();
