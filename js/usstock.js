/* 미국주식 양도소득세 계산기 */
(function () {
  'use strict';

  var BASIC_DEDUCTION = 2500000; // 국내·해외주식 통산 연 250만 원
  var RATE_INCOME = 0.20;        // 양도소득세 20%
  var RATE_LOCAL = 0.02;         // 지방소득세 2%

  var $ = function (id) { return document.getElementById(id); };

  function won(n) { return Dang.won(n); }

  var mode = 'krw';

  function setMode(next) {
    mode = next;
    var isKrw = mode === 'krw';
    $('krwFields').style.display = isKrw ? '' : 'none';
    $('usdFields').style.display = isKrw ? 'none' : '';
    $('btnKrw').classList.toggle('on', isKrw);
    $('btnUsd').classList.toggle('on', !isKrw);
    calc();
  }

  function calc() {
    var gainKrw;
    if (mode === 'krw') {
      gainKrw = Dang.value($('gainKrw')) * 10000; // 만원 단위 입력
    } else {
      var gainUsd = Dang.value($('gainUsd'));
      var fx = Dang.value($('fxRate'));
      gainKrw = gainUsd * fx;
    }
    var expense = Dang.value($('expense')) * 10000;

    var netGain = gainKrw - expense;
    var taxBase = Math.max(0, netGain - BASIC_DEDUCTION);
    var incomeTax = taxBase * RATE_INCOME;
    var localTax = taxBase * RATE_LOCAL;
    var totalTax = incomeTax + localTax;
    var effective = gainKrw > 0 ? totalTax / gainKrw : 0;
    var usedDeduction = Math.min(Math.max(netGain, 0), BASIC_DEDUCTION);

    $('resTax').innerHTML = Dang.num(totalTax) + '<small>원</small>';
    $('resTaxNote').textContent = taxBase > 0
      ? '과세표준 ' + won(taxBase) + ' × 22%'
      : (netGain <= 0 ? '양도차익이 없어 낼 세금이 없습니다.' : '기본공제 250만 원 안이라 낼 세금이 없습니다.');

    $('rowGain').textContent = won(gainKrw);
    $('rowExpense').textContent = expense > 0 ? '-' + won(expense) : won(0);
    $('rowNetGain').textContent = won(netGain);
    $('rowBasic').textContent = usedDeduction > 0 ? '-' + won(usedDeduction) : won(0);
    $('rowTaxBase').textContent = won(taxBase);
    $('rowIncomeTax').textContent = won(incomeTax);
    $('rowLocalTax').textContent = won(localTax);
    $('rowTotal').textContent = won(totalTax);

    $('chipEffective').textContent = '실효세율 ' + Dang.pct(effective, 2);
    $('chipDeduction').textContent = usedDeduction >= BASIC_DEDUCTION
      ? '기본공제 250만 원 소진'
      : '기본공제 ' + Dang.manwon(BASIC_DEDUCTION - usedDeduction) + ' 남음';

    var rest = BASIC_DEDUCTION - usedDeduction;
    $('tipRest').textContent = rest > 0
      ? '아직 기본공제 ' + won(rest) + '가 남아 있습니다. 이 금액까지는 차익이 있어도 세금이 0원입니다.'
      : '기본공제 250만 원을 모두 사용했습니다. 남은 차익에는 22%가 적용됩니다.';
  }

  document.addEventListener('DOMContentLoaded', function () {
    Dang.bindCommaInputs(document);
    $('btnKrw').addEventListener('click', function () { setMode('krw'); });
    $('btnUsd').addEventListener('click', function () { setMode('usd'); });
    $('fxRate').value = '1,450';
    Dang.autoCalc(calc, document.querySelector('.calc-layout'));
  });
})();
