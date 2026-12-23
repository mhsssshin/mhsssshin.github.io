// 읽기 도구: 글자 크기·어두운 화면(저장), 읽은 위치 진행 막대, 이어 읽기
(function () {
  var KEY = 'lh-read', root = document.documentElement;
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  var s = load();
  document.querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-act');
      if (act === 'dark') { s.dark = !s.dark; root.classList.toggle('dark', s.dark); }
      else {
        var fs = s.fs || 18; fs = Math.max(15, Math.min(24, fs + (act === 'fs+' ? 1 : -1)));
        s.fs = fs; root.style.setProperty('--fs', fs + 'px');
      }
      save(s);
    });
  });
  var bar = document.querySelector('.progress span');
  function prog() {
    var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
    if (bar) bar.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + '%';
  }
  window.addEventListener('scroll', prog, { passive: true }); prog();
  var page = document.body.getAttribute('data-page');
  if (page && page !== 'full') { s.last = page; save(s); }
  var r = document.querySelector('.resume');
  if (r && s.last) { var a = r.querySelector('a'); a.href = s.last + '.html'; r.hidden = false; }
  // 전체 페이지: 지금 읽는 장을 차례에 표시
  var side = document.querySelector('.side');
  if (side && 'IntersectionObserver' in window) {
    var links = {}; side.querySelectorAll('a[href^="#"]').forEach(function (l) { links[l.getAttribute('href').slice(1)] = l; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting && links[e.target.id]) {
          side.querySelectorAll('a.on').forEach(function (x) { x.classList.remove('on'); });
          links[e.target.id].classList.add('on');
        }
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    document.querySelectorAll('article.chapter[id]').forEach(function (c) { io.observe(c); });
  }
})();

// 잠긴 화: 비밀번호 → PBKDF2 → AES-GCM으로 브라우저에서 푼다. 키는 이 브라우저에 저장.
(function () {
  var m = document.querySelector('meta[name="lh-lock"]');
  if (!m || !window.crypto || !crypto.subtle) return;
  var p = m.content.split(';'), id = p[0], salt = b64(p[1]), iter = +p[2], check = p[3];
  var SK = 'lh-key:' + id + ':' + p[1], root = document.documentElement;
  function b64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function ub64(buf) { var u = new Uint8Array(buf), s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
  function dec(key, ct) {
    var u = b64(ct);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12))
      .then(function (b) { return new TextDecoder().decode(b); });
  }
  function derive(pw) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, base,
        { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
  }
  function openAll(key) {
    return dec(key, check).then(function () {
      var els = Array.prototype.slice.call(document.querySelectorAll('.locked[data-ct]'));
      return Promise.all(els.map(function (el) {
        return dec(key, el.getAttribute('data-ct')).then(function (h) {
          var d = document.createElement('div'); d.className = 'unlocked'; d.innerHTML = h; el.replaceWith(d);
        });
      }));
    }).then(function () {
      root.classList.add('is-open');
      if (location.hash) { var t = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (t) t.scrollIntoView(); }
      return key;
    });
  }
  var saved = null; try { saved = localStorage.getItem(SK); } catch (e) {}
  if (saved) {
    crypto.subtle.importKey('raw', b64(saved), 'AES-GCM', true, ['decrypt']).then(openAll)
      .catch(function () { try { localStorage.removeItem(SK); } catch (e) {} });
  }
  document.querySelectorAll('form.unlock').forEach(function (f) {
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = f.parentNode.querySelector('.lock-msg'), btn = f.querySelector('button');
      btn.disabled = true; msg.textContent = '여는 중…';
      derive(f.pw.value).then(function (key) {
        return openAll(key).then(function () {
          return crypto.subtle.exportKey('raw', key).then(function (raw) { try { localStorage.setItem(SK, ub64(raw)); } catch (e) {} });
        });
      }).catch(function () { msg.textContent = '비밀번호가 맞지 않습니다.'; btn.disabled = false; f.pw.select(); });
    });
  });
})();
