/* 2026 연말정산 카드 소득공제 시뮬레이터 : 조세특례제한법 제126조의2 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  function earnedIncomeDeduction(gross) {
    var d;
    if (gross <= 5000000) d = gross * 0.7;
    else if (gross <= 15000000) d = 3500000 + (gross - 5000000) * 0.4;
    else if (gross <= 45000000) d = 7500000 + (gross - 15000000) * 0.15;
    else if (gross <= 100000000) d = 12000000 + (gross - 45000000) * 0.05;
    else d = 14750000 + (gross - 100000000) * 0.02;
    return Math.min(d, 20000000);
  }

  function marginalRate(taxBase) {
    if (taxBase <= 14000000) return 0.06;
    if (taxBase <= 50000000) return 0.15;
    if (taxBase <= 88000000) return 0.24;
    if (taxBase <= 150000000) return 0.35;
    if (taxBase <= 300000000) return 0.38;
    if (taxBase <= 500000000) return 0.40;
    if (taxBase <= 1000000000) return 0.42;
    return 0.45;
  }

  function calc() {
    var G = Dang.value($('gross')) * 10000;
    var C = Dang.value($('credit')) * 10000;
    var D = (Dang.value($('debit')) + Dang.value($('cash'))) * 10000; // 직불·현금영수증 30%
    var T = Dang.value($('market')) * 10000;   // 전통시장 40%
    var P = Dang.value($('transit')) * 10000;  // 대중교통 40%
    var CU = Dang.value($('culture')) * 10000; // 문화체육 30%
    var children = Number($('children').value || 0);

    var lowIncome = G <= 70000000;
    var minUse = G * 0.25;

    // 총급여 7천만 원 초과면 문화체육 우대 없음 → 신용카드 사용분으로 취급
    var culture = lowIncome ? CU : 0;
    var creditSpend = lowIncome ? C : C + CU;

    var totalSpend = creditSpend + D + T + P + culture;

    // 공제율별 금액
    var base = creditSpend * 0.15 + D * 0.30 + culture * 0.30 + T * 0.40 + P * 0.40;

    // 최저사용금액 차감 (낮은 공제율부터)
    var rem = minUse;
    var t15 = Math.min(rem, creditSpend); rem -= t15;
    var t30 = Math.min(rem, D + culture); rem -= t30;
    var t40 = Math.min(rem, T + P); rem -= t40;
    var thresholdDeduction = t15 * 0.15 + t30 * 0.30 + t40 * 0.40;

    var rawDeduction = Math.max(0, base - thresholdDeduction);

    // 기본 한도
    var limit;
    if (lowIncome) limit = children >= 2 ? 4000000 : (children === 1 ? 3500000 : 3000000);
    else limit = children >= 2 ? 3000000 : (children === 1 ? 2750000 : 2500000);

    // 추가 한도 (전통시장·대중교통, 7천만 원 이하는 문화체육 포함)
    var extraCap = T * 0.40 + P * 0.40 + culture * 0.30;
    var extraLimit = lowIncome ? 3000000 : 2000000;
    var extraAllowed = Math.min(extraCap, extraLimit);

    var deduction = rawDeduction;
    var extraUsed = 0;
    if (deduction > limit) {
      extraUsed = Math.min(deduction - limit, extraAllowed);
      deduction = limit + extraUsed;
    }

    // 예상 절세액 (한계세율 × 1.1 지방소득세)
    var taxBaseEstimate = Math.max(0, G - earnedIncomeDeduction(G) - 1500000 - G * 0.0475 - G * 0.0407);
    var rate = marginalRate(taxBaseEstimate);
    var saving = deduction * rate * 1.1;

    // 표시
    $('resDeduction').innerHTML = Dang.num(deduction) + '<small>원</small>';
    if (totalSpend < minUse) {
      $('resDeductionNote').textContent = '최저사용금액 미달 — 공제 0원';
    } else if (rawDeduction > limit) {
      $('resDeductionNote').textContent = '기본 한도 ' + Dang.won(limit) + ' + 추가 한도 ' + Dang.won(extraUsed) + ' 적용';
    } else {
      $('resDeductionNote').textContent = '한도 여유 ' + Dang.won(Math.max(0, limit - deduction));
    }

    $('rowTotalSpend').textContent = Dang.won(totalSpend);
    $('rowMinUse').textContent = Dang.won(minUse);
    $('rowOver').textContent = totalSpend >= minUse
      ? Dang.won(totalSpend - minUse)
      : '미달 ' + Dang.won(minUse - totalSpend);
    $('rowRaw').textContent = Dang.won(rawDeduction);
    $('rowLimit').textContent = Dang.won(limit);
    $('rowExtra').textContent = Dang.won(extraUsed);
    $('rowFinal').textContent = Dang.won(deduction);
    $('rowSaving').textContent = Dang.won(saving);

    $('chipPass').textContent = totalSpend >= minUse
      ? '최저사용금액 통과'
      : '문턱까지 ' + Dang.won(minUse - totalSpend);
    $('chipRate').textContent = '추정 한계세율 ' + Dang.pct(rate, 0);
    $('chipLimit').textContent = lowIncome ? '총급여 7천만 원 이하 기준' : '총급여 7천만 원 초과 기준';

    // 남은 금액 안내
    $('tipRest').textContent = totalSpend < minUse
      ? '아직 ' + Dang.won(minUse - totalSpend) + '를 더 써야 공제가 시작됩니다. 이 구간에서는 신용카드든 체크카드든 공제 효과가 같습니다.'
      : (rawDeduction >= limit
        ? '이미 기본 한도를 채웠습니다. 추가 공제는 전통시장·대중교통(7천만 원 이하는 문화체육 포함)에서만 늘어납니다.'
        : '문턱을 넘었습니다. 지금부터는 공제율이 두 배인 체크카드·현금영수증(30%)이 신용카드(15%)보다 유리합니다.');
  }

  document.addEventListener('DOMContentLoaded', function () {
    Dang.bindCommaInputs(document);
    Dang.autoCalc(calc, document.querySelector('.calc-layout'));
  });
})();
