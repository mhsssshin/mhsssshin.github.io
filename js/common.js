/* 댕동 계산기 — 공통 유틸 */
(function () {
  'use strict';

  var Dang = {};

  Dang.won = function (n) {
    if (n === null || n === undefined || isNaN(n)) return '0원';
    n = Math.round(n);
    var sign = n < 0 ? '-' : '';
    return sign + Math.abs(n).toLocaleString('ko-KR') + '원';
  };

  Dang.num = function (n) {
    if (n === null || n === undefined || isNaN(n)) return '0';
    return Math.round(n).toLocaleString('ko-KR');
  };

  Dang.manwon = function (n) {
    return Dang.num(n / 10000) + '만 원';
  };

  Dang.pct = function (n, digits) {
    digits = digits === undefined ? 2 : digits;
    return (n * 100).toFixed(digits).replace(/\.?0+$/, '') + '%';
  };

  /** 숫자만 남기고 정수로 */
  Dang.parseInt = function (value) {
    if (value === null || value === undefined) return 0;
    var v = String(value).replace(/[^\d.-]/g, '');
    var n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  };

  /** 입력창 콤마 포맷 */
  Dang.bindCommaInputs = function (root) {
    var inputs = (root || document).querySelectorAll('input[data-comma]');
    Array.prototype.forEach.call(inputs, function (el) {
      var format = function () {
        var raw = el.value.replace(/[^\d]/g, '');
        if (raw === '') { el.value = ''; return; }
        el.value = Number(raw).toLocaleString('ko-KR');
      };
      el.addEventListener('input', format);
      format();
    });
  };

  /** null-safe 파싱: 콤마 제거 */
  Dang.value = function (el) {
    if (!el) return 0;
    return Dang.parseInt(el.value);
  };

  window.Dang = Dang;

  // 입력값이 바뀌면 자동 계산
  Dang.autoCalc = function (fn, container) {
    var root = container || document;
    var fields = root.querySelectorAll('input, select');
    Array.prototype.forEach.call(fields, function (el) {
      el.addEventListener('input', fn);
      el.addEventListener('change', fn);
    });
    fn();
  };
})();
