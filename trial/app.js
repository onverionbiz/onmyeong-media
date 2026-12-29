/* 운·명 공개 화면 — API 클라이언트 골격 (C안 Phase 2, 2026-12-29)
 *
 * - 엔진·원고·말맛 DB 없음. 화면 조립과 API 호출만 한다.
 * - 공개 화면은 처음부터 v2(최신) 결과만 받는다 → 호출 대상은 POST /api/report/full (Phase 5에서 핸들러 연결).
 *   구세대 무료 체험·도구 API 는 부르지 않는다(구세대는 저장만, 2026-12-29 대표 지시).
 * - 지금 서버는 /api/report/full 에 유효한 입력이면 503 NOT_OPEN 을 돌려준다 → 최소 오류 처리만.
 * - API 주소: 기본 같은 오리진 `/api/*` (onverion.com 연결 뒤 Pages+Worker 같은 오리진).
 *   `?api=same` → 같은 오리진 강제 · `?api=https://...` 또는 window.UM_API_BASE → 그 주소(스테이징 미리보기·검증용).
 * - Turnstile sitekey: 지금은 스테이징 전용 Cloudflare 공개 테스트 키(1x00000000000000000000AA).
 *   R3 공개 전환 때 prod sitekey(0x4AAAAAAHHK7CvPayC9itq8)로 교체한다.
 */
(function () {
  'use strict';

  var STAGING_API = 'https://onverion-api-staging.onverion-biz.workers.dev';
  var TS_SITEKEY = '1x00000000000000000000AA'; // 스테이징 테스트 sitekey (R3에서 prod 키로 교체)
  var TS_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  var REPORT_MODE = 'full'; // v2 유료 리포트 엔드포인트 자리 (Phase 5 연결)

  function $(id) { return document.getElementById(id); }

  function apiBase() {
    var q = '';
    try { q = new URLSearchParams(location.search).get('api') || ''; } catch (e) {}
    if (q === 'same') return '';
    if (q) return q.replace(/\/+$/, '');
    if (window.UM_API_BASE != null) return String(window.UM_API_BASE).replace(/\/+$/, '');
    if (/(^|\.)onverion\.com$/i.test(location.hostname)) return '';
    return /^https?:$/.test(location.protocol) ? STAGING_API : '';
  }

  /* ---------- API ---------- */
  function apiCall(method, path, body) {
    var url = apiBase() + path;
    var opt = { method: method, headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' };
    if (body !== undefined) {
      opt.headers['content-type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    return fetch(url, opt).then(function (res) {
      var ra = res.headers.get('retry-after');
      return res.text().then(function (txt) {
        var j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
        var err = j && j.error ? j.error : null;
        return {
          status: res.status,
          ok: !!(res.ok && j && j.ok === true),
          code: err && err.code ? String(err.code) : '',
          message: err && err.message ? String(err.message) : '',
          retryAfter: ra ? parseInt(ra, 10) || 0 : 0,
          data: j && j.ok === true ? j.data : null
        };
      });
    }).catch(function () {
      return { status: 0, ok: false, code: 'NETWORK', message: '', retryAfter: 0, data: null };
    });
  }

  function errText(r) {
    if (r.status === 0) return '서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.';
    switch (r.code) {
      case 'INVALID_INPUT': return r.message || '입력값을 확인해 주세요.';
      case 'TURNSTILE_FAILED': return '사람 확인에 실패했어요. 다시 시도해 주세요.';
      case 'RATE_LIMITED': return '잠시 뒤에 다시 시도해 주세요.' + (r.retryAfter ? ' (' + r.retryAfter + '초 뒤)' : '');
      case 'NOT_OPEN': return '아직 결과를 열지 않았어요. 곧 열려요.';
      case 'NOT_IMPLEMENTED': return '아직 결과를 만들 준비 중이에요.';
      case 'NOT_CONFIGURED': return '지금은 볼 수 없어요. 잠시 뒤에 다시 시도해 주세요.';
      case 'PAYLOAD_TOO_LARGE': return '요청이 너무 커요.';
      case 'NOT_FOUND': return '없는 주소예요.';
      case 'METHOD_NOT_ALLOWED': return '요청을 확인해 주세요.';
      default: return r.message || '잠시 문제가 있었어요. 다시 시도해 주세요.';
    }
  }

  /* ---------- Turnstile (explicit render · 스테이징 테스트 키) ---------- */
  var ts = { script: null, widget: null, token: '', waiters: [], err: false };

  function loadTurnstile() {
    if (window.turnstile && window.turnstile.render) return Promise.resolve(window.turnstile);
    if (ts.script) return ts.script;
    ts.script = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = TS_SRC; s.async = true; s.defer = true;
      s.onload = function () {
        if (window.turnstile && window.turnstile.render) resolve(window.turnstile);
        else reject(new Error('turnstile'));
      };
      s.onerror = function () { reject(new Error('turnstile')); };
      document.head.appendChild(s);
    });
    return ts.script;
  }

  function flushTS() {
    var w = ts.waiters.splice(0);
    for (var i = 0; i < w.length; i++) w[i](ts.err ? '' : ts.token);
  }

  function ensureTurnstile() {
    var box = $('ts');
    if (!box || ts.widget !== null) return;
    loadTurnstile().then(function (T) {
      if (ts.widget !== null) return;
      try {
        ts.widget = T.render(box, {
          sitekey: TS_SITEKEY,
          action: 'report',
          language: 'ko',
          callback: function (t) { ts.token = t; ts.err = false; flushTS(); },
          'expired-callback': function () { ts.token = ''; },
          'error-callback': function () { ts.err = true; ts.token = ''; flushTS(); },
          'timeout-callback': function () { ts.err = true; ts.token = ''; flushTS(); }
        });
      } catch (e) { ts.err = true; flushTS(); }
    }).catch(function () { ts.err = true; flushTS(); });
  }

  function freshToken(timeoutMs) {
    ensureTurnstile();
    if (ts.token) return Promise.resolve(ts.token);
    if (ts.widget !== null && window.turnstile && window.turnstile.reset) {
      try { window.turnstile.reset(ts.widget); } catch (e) {}
    }
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(''); } }, timeoutMs || 8000);
      ts.waiters.push(function (t) { if (!done) { done = true; clearTimeout(timer); resolve(t || ''); } });
    });
  }

  /* ---------- 화면: 대문 → 첫 장면 → 입력 ---------- */
  var st = { who: 'my', topic: 'year', cal: 'solar', sex: '', love: '', job: '', timeNone: false, busy: false };

  function setErr(msg) { var e = $('fErr'); if (e) e.textContent = msg || ''; }

  function stopVideos() {
    var vs = document.querySelectorAll('#scene video');
    for (var i = 0; i < vs.length; i++) { vs[i].classList.remove('on', 'plain', 'was'); try { vs[i].pause(); } catch (e) {} }
  }

  function showVideo(id, loop, onFail) {
    var vs = document.querySelectorAll('#scene video');
    for (var i = 0; i < vs.length; i++) {
      if (vs[i].id === id) { vs[i].classList.remove('was', 'plain'); vs[i].classList.add('on'); }
      else { vs[i].classList.remove('on', 'plain', 'was'); try { vs[i].pause(); } catch (e) {} }
    }
    var v = $(id);
    if (!v) { if (onFail) onFail(); return null; }
    if (loop) { v.loop = true; v.muted = true; }
    try { if (v.currentTime) v.currentTime = 0; } catch (e) {}
    var fail = function () { if (onFail) onFail(); };
    try {
      var p = v.play();
      if (p && p.catch) p.catch(function () {
        try { v.muted = true; var p2 = v.play(); if (p2 && p2.catch) p2.catch(fail); } catch (e) { fail(); }
      });
    } catch (e) { fail(); }
    return v;
  }

  function syncFront() {
    var entered = $('gate').classList.contains('go');
    var gbg = $('gbg'), cat = $('cat'), f = $('mainGate');
    if (gbg) gbg.hidden = entered;
    if (cat) cat.hidden = entered;
    if (f) f.style.display = entered ? 'none' : 'block';
    document.body.classList.toggle('um-front', !entered);
  }

  function toGate() {
    st.busy = false;
    if (ts.widget !== null && window.turnstile && window.turnstile.remove) { try { window.turnstile.remove(ts.widget); } catch (e) {} }
    ts.widget = null; ts.token = ''; ts.err = false;
    $('gate').classList.remove('go');
    $('scene').hidden = true;
    $('ask').hidden = true;
    $('ask').innerHTML = '';
    $('ask').style.maxHeight = '';
    $('ask').style.overflowY = '';
    $('open').hidden = true;
    $('skip').hidden = true;
    $('back').hidden = true;
    $('say').innerHTML = '';
    stopVideos();
    syncFront();
    var f = $('mainGate'); if (f) f.style.display = 'block';
  }

  function enter(who) {
    st.who = who === 'un' ? 'un' : 'my';
    st.busy = false;
    $('wrap').classList.toggle('un', st.who === 'un');
    $('gate').classList.add('go');
    syncFront();
    var scene = $('scene'), ask = $('ask');
    scene.hidden = false; scene.className = 'intro';
    ask.hidden = true;
    $('say').innerHTML = '';
    $('mute').hidden = true;
    $('open').hidden = true;
    $('skip').hidden = false;
    $('back').hidden = false;
    var v = null, moved = false;
    function next() {
      if (moved) return; moved = true;
      if (v) { v.onended = null; try { v.pause(); } catch (e) {} }
      $('shade').onclick = null;
      $('skip').onclick = null;
      showForm();
    }
    v = showVideo(st.who === 'un' ? 'un' : 'my', false, next);
    if (v) { v.onended = next; v.addEventListener('error', next, { once: true }); }
    $('shade').onclick = next;
    $('skip').onclick = next;
    // 영상이 늦게 오거나 자동재생이 막히면 입력 화면으로 바로 넘어간다
    setTimeout(function () { if (!moved && (!v || v.paused || v.readyState < 2)) next(); }, 4000);
  }

  var SEX_LABELS = [['F', '여자'], ['M', '남자']];
  var TOPICS = [['year', '2027 신년운세'], ['re', '재회'], ['gu', '궁합'], ['money', '돈']];
  var LOVES = [['solo', '혼자'], ['some', '마음 가는 사람'], ['pair', '만나는 사람'], ['ex', '헤어진'], ['wed', '결혼']];
  var JOBS = [['biz', '사업·장사'], ['work', '직장인'], ['free', '프리랜서'], ['invest', '투자'], ['ready', '구직 중']];
  // 주제 → /api/report/full mode · context 매핑 (Phase 5에서 확정)
  var LOVE_STATUS = { solo: 'solo', some: 'some', pair: 'dating', ex: 'reunion', wed: 'married' };
  var JOB_STATUS = { biz: 'business', work: 'employed', free: 'unknown', invest: 'unknown', ready: 'seeking' };

  function optBtns(list, attr, cur) {
    return list.map(function (o) {
      return '<button type="button" class="opt" data-' + attr + '="' + o[0] + '" aria-pressed="' + (cur === o[0] ? 'true' : 'false') + '">' + o[1] + '</button>';
    }).join('');
  }

  function extraHtml() {
    if (st.topic === 'year') return '<p class="sub">지금 연애는?</p><div class="two">' + optBtns(LOVES, 'love', st.love) + '</div>';
    if (st.topic === 'money') return '<p class="sub">지금 일은?</p><div class="two">' + optBtns(JOBS, 'job', st.job) + '</div>';
    return '';
  }

  function showForm() {
    var scene = $('scene'), ask = $('ask');
    scene.hidden = false; scene.className = 'asking';
    showVideo('stare', true);
    $('skip').hidden = true;
    $('mute').hidden = true;
    $('back').hidden = false;
    $('open').hidden = true;
    ask.hidden = false;
    ask.style.maxHeight = 'calc(100% - 56px)';
    ask.style.overflowY = 'auto';
    ask.style.webkitOverflowScrolling = 'touch';
    ask.innerHTML =
      '<p class="sub">태어난 날부터 볼게.</p>' +
      '<h1>어떤 걸 볼까?</h1>' +
      '<div class="two" id="fTopic">' + optBtns(TOPICS, 'topic', st.topic) + '</div>' +
      '<div class="row" style="margin-top:8px">' +
        '<button type="button" class="opt" style="flex:none" id="fCal" aria-label="양력 음력 윤달 바꾸기">' + (st.cal === 'solar' ? '양력' : st.cal === 'lunar' ? '음력' : '윤달') + '</button>' +
        '<input id="fBirth" inputmode="numeric" maxlength="10" placeholder="19950515" aria-label="생년월일 여덟 자리">' +
      '</div>' +
      '<div class="row" style="margin-top:8px">' +
        '<input id="fTime" inputmode="numeric" maxlength="5" placeholder="예) 1430" aria-label="태어난 시각 네 자리">' +
        '<button type="button" class="opt" style="flex:none" id="fTimeNone" aria-pressed="false">몰라</button>' +
      '</div>' +
      '<div class="two" id="fSex" style="margin-top:8px">' + optBtns(SEX_LABELS, 'sex', st.sex) + '</div>' +
      '<div id="fExtra" style="margin-top:8px">' + extraHtml() + '</div>' +
      '<div class="row" style="margin-top:8px"><input id="fName" maxlength="20" placeholder="이름이나 별명 (선택)" aria-label="이름이나 별명"></div>' +
      '<div class="row" style="margin-top:8px"><textarea id="fWorry" maxlength="200" placeholder="제일 걸리는 것 한 줄 (선택)" aria-label="제일 걸리는 것"></textarea></div>' +
      '<div class="row" style="margin-top:10px"><div id="ts"></div></div>' +
      '<div class="row" style="margin-top:10px"><button type="button" class="next" id="fGo" style="flex:1;min-height:52px">사주 보기</button></div>' +
      '<p class="err" id="fErr" role="alert"></p>' +
      '<div id="out" hidden></div>';
    bindForm();
    ensureTurnstile();
  }

  function bindForm() {
    var ask = $('ask');
    ask.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      if (b.dataset.topic) { st.topic = b.dataset.topic; syncPressed('#fTopic', 'topic', st.topic); $('fExtra').innerHTML = extraHtml(); return; }
      if (b.id === 'fCal') {
        st.cal = st.cal === 'solar' ? 'lunar' : st.cal === 'lunar' ? 'leap' : 'solar';
        b.textContent = st.cal === 'solar' ? '양력' : st.cal === 'lunar' ? '음력' : '윤달';
        return;
      }
      if (b.id === 'fTimeNone') {
        st.timeNone = !st.timeNone;
        b.setAttribute('aria-pressed', st.timeNone ? 'true' : 'false');
        $('fTime').disabled = st.timeNone;
        return;
      }
      if (b.dataset.sex) { st.sex = b.dataset.sex; syncPressed('#fSex', 'sex', st.sex); return; }
      if (b.dataset.love) { st.love = b.dataset.love; syncPressed('#fExtra', 'love', st.love); return; }
      if (b.dataset.job) { st.job = b.dataset.job; syncPressed('#fExtra', 'job', st.job); return; }
      if (b.id === 'fGo') { submit(); }
    };
  }

  function syncPressed(sel, attr, cur) {
    var root = $(sel.replace('#', ''));
    if (!root) return;
    var bs = root.querySelectorAll('button[data-' + attr + ']');
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', bs[i].dataset[attr] === cur ? 'true' : 'false');
  }

  function readInput() {
    var b = ($('fBirth').value || '').replace(/\D/g, '');
    if (b.length !== 8) return { err: '여덟 자리로 적어 줘. 1995년 5월 15일이면 19950515.' };
    var y = +b.slice(0, 4), m = +b.slice(4, 6), d = +b.slice(6, 8);
    if (y < 1900 || y > 2008) return { err: '태어난 해를 다시 봐 줘. (1900~2008)' };
    if (m < 1 || m > 12) return { err: '태어난 달을 다시 봐 줘.' };
    var dayMax = st.cal === 'solar' ? new Date(y, m, 0).getDate() : 30;
    if (d < 1 || d > dayMax) return { err: '없는 날짜야. 다시 적어 줘.' };
    var birth = { year: y, month: m, day: d, calendar: st.cal, gender: st.sex };
    if (!birth.gender) return { err: '여자·남자를 골라 줘.' };
    if (!st.timeNone) {
      var t = ($('fTime').value || '').replace(/\D/g, '');
      if (t.length === 3) t = '0' + t;
      if (t.length !== 0) {
        var hh = +t.slice(0, 2), mi = +t.slice(2);
        if (t.length !== 4 || hh > 23 || mi > 59) return { err: '네 자리로 적어 줘. 오후 2시 30분이면 1430.' };
        birth.hour = hh; birth.minute = mi;
      }
    }
    var name = ($('fName').value || '').trim();
    var worry = ($('fWorry').value || '').trim();
    if (name.length > 20) return { err: '이름은 20자까지 들어갈 수 있어요.' };
    if (worry.length > 200) return { err: '고민은 200자까지 들어갈 수 있어요.' };
    if (st.topic === 'year' && !st.love) return { err: '지금 연애를 골라 줘.' };
    if (st.topic === 'money' && !st.job) return { err: '지금 일을 골라 줘.' };

    var mode = st.topic === 'year' ? REPORT_MODE : st.topic === 'money' ? 'career' : 'relation';
    var payload = {
      birth: birth,
      partner: null,
      mode: mode,
      context: {
        loveStatus: st.topic === 'year' ? (LOVE_STATUS[st.love] || 'unknown') : 'unknown',
        jobStatus: st.topic === 'money' ? (JOB_STATUS[st.job] || 'unknown') : 'unknown'
      },
      concern: worry,
      accessTime: null,
      entitlement: null, // Phase 5: 결제 후 서버가 발급한 이용권 토큰 자리
      turnstileToken: ''
    };
    return { payload: payload, name: name };
  }

  function submit() {
    if (st.busy) return;
    setErr('');
    var got = readInput();
    if (got.err) { setErr(got.err); return; }
    var go = $('fGo');
    st.busy = true; go.disabled = true; go.textContent = '보는 중…';
    freshToken(8000).then(function (token) {
      got.payload.turnstileToken = token || '';
      return apiCall('POST', '/api/report/full', got.payload);
    }).then(function (r) {
      st.busy = false;
      if ($('fGo')) { $('fGo').disabled = false; $('fGo').textContent = '사주 보기'; }
      if (ts.widget !== null && window.turnstile && window.turnstile.reset) { ts.token = ''; try { window.turnstile.reset(ts.widget); } catch (e) {} }
      if (r.ok) { showResult(r.data); } else { setErr(errText(r)); }
    });
  }

  function showResult(data) {
    // Phase 5에서 v2 리포트(장·문단) 화면을 여기에 연결한다. 지금은 응답이 와도 최소 표시만.
    var box = $('out');
    if (!box) return;
    var title = (data && (data.title || (data.report && data.report.title))) || '결과가 도착했어요.';
    box.hidden = false;
    box.textContent = String(title);
  }

  /* ---------- 도구 메뉴(구세대 도구 호출 없음 · 화면만) ---------- */
  function toolPanel(kind) {
    var T = $('tool');
    if (!T) return;
    T.hidden = false;
    var box = T.querySelector('.tool-msg');
    if (!box) {
      box = document.createElement('p');
      box.className = 'tool-msg';
      box.style.cssText = 'margin:0;padding:40px 24px;text-align:center;color:#ece8e2;font:17px/1.75 "Gowun Batang",serif';
      T.appendChild(box);
    }
    box.textContent = '「' + (kind || '도구') + '」은 준비 중이에요. 지금은 사주 풀이만 볼 수 있어.';
  }

  function init() {
    var wrap = $('wrap'), gate = $('gate'), bUn = $('bUn'), bMy = $('bMy');
    if (!wrap || !gate) return;

    syncFront();
    try { new MutationObserver(syncFront).observe(gate, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}

    if (bMy) bMy.addEventListener('click', function () { enter('my'); });
    if (bUn) bUn.addEventListener('click', function () { enter('un'); });

    var cat = $('cat');
    if (cat) cat.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-k]') : null;
      if (b) toolPanel(b.dataset.k);
    });
    var toolX = $('toolX');
    if (toolX) toolX.addEventListener('click', function () { $('tool').hidden = true; });

    var back = $('back');
    if (back) back.addEventListener('click', function () { toGate(); });
    var again = $('again');
    if (again) again.addEventListener('click', function () { toGate(); });

    // 검증·다음 단계에서 쓰는 자리
    window.UM = {
      apiBase: apiBase,
      health: function () { return apiCall('GET', '/api/health'); },
      report: function (payload) { return apiCall('POST', '/api/report/full', payload); },
      enter: enter,
      toGate: toGate,
      state: st
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
