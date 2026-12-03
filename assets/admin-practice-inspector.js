/* ═══════════════════════════════════════════════════════════════════════
   VLXT ADMIN PRACTICE INSPECTOR
   Dùng chung cho tai-khoan-hoc-sinh.html & index.html
   - Đọc tiến độ & kết quả luyện tập từ Firebase RTDB (profiles/<key>/practiceProgress)
   - Hiển thị Modal soi từng câu (MC / Đúng-Sai / Trả lời ngắn), lọc Đúng/Sai/Chưa làm,
     chọn xem giữa bản đang làm dở và lịch sử các lần nộp, render KaTeX, Zero AI Glow.
   ═══════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var RTDB_ROOT = 'https://edu-portal-live-default-rtdb.firebaseio.com';
  var _modalEl = null;
  var _state = {
    entry: null,
    sdt: '',
    studentName: '',
    studentClass: '',
    lessonName: '',
    versionKey: 'latest',
    filterMode: 'all',
    showProfileLink: false
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeLessonKey(key) {
    return String(key || '').trim().replace(/[.#$\[\]\/]+/g, '_');
  }

  function candidateProfileKeys(sdt) {
    var raw = String(sdt || '').trim();
    var low = raw.toLowerCase();
    var out = [];
    var add = function (k) { if (k && out.indexOf(k) === -1) out.push(k); };
    if (!raw) return out;
    if (low.indexOf('@') > -1) {
      add(low.replace(/[.#$\[\]\/\s]+/g, '_'));
      add(low);
      return out;
    }
    var digits = raw.replace(/\D/g, '');
    var noZero = digits.replace(/^0+/, '');
    if (digits) add(digits);
    if (noZero) {
      add('0' + noZero);
      add(noZero);
    }
    add(low);
    return out;
  }

  function fmtTime(v) {
    if (!v) return '—';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtScore10(sc) {
    var n = Number(sc);
    if (isNaN(n)) return '0';
    return n.toFixed(2).replace(/\.?0+$/, '');
  }

  function mergeLessonEntries(a, b) {
    if (!a) return b;
    if (!b) return a;
    var histMap = {};
    var addH = function (h) {
      if (!h || !h.submittedAt) return;
      var k = String(h.submittedAt) + '_' + String(h.attemptNo || '') + '_' + String(h.correctCount || '');
      if (!histMap[k] || (Array.isArray(h.items) && (!histMap[k].items || !histMap[k].items.length))) {
        histMap[k] = h;
      }
    };
    (Array.isArray(a.history) ? a.history : []).forEach(addH);
    (Array.isArray(b.history) ? b.history : []).forEach(addH);
    var history = Object.keys(histMap).map(function (k) { return histMap[k]; })
      .sort(function (x, y) { return Number(y.submittedAt || 0) - Number(x.submittedAt || 0); });

    var latest = null;
    if (a.latestSubmission && b.latestSubmission) {
      latest = Number(a.latestSubmission.submittedAt || 0) >= Number(b.latestSubmission.submittedAt || 0)
        ? a.latestSubmission : b.latestSubmission;
    } else {
      latest = a.latestSubmission || b.latestSubmission || history[0] || null;
    }

    var draft = null;
    if (a.draft && b.draft) {
      draft = Number(a.draft.updatedAt || 0) >= Number(b.draft.updatedAt || 0) ? a.draft : b.draft;
    } else {
      draft = a.draft || b.draft || null;
    }

    var newest = Number(a.updatedAt || 0) >= Number(b.updatedAt || 0) ? a : b;
    return Object.assign({}, newest, {
      draft: draft,
      latestSubmission: latest,
      history: history,
      attemptsCount: Math.max(Number(a.attemptsCount || 0), Number(b.attemptsCount || 0), history.length),
      bestScore10: Math.max(Number(a.bestScore10 || 0), Number(b.bestScore10 || 0)),
      bestCorrectCount: Math.max(Number(a.bestCorrectCount || 0), Number(b.bestCorrectCount || 0)),
      updatedAt: Math.max(Number(a.updatedAt || 0), Number(b.updatedAt || 0))
    });
  }

  function fetchStudentPracticeAll(sdt) {
    var keys = candidateProfileKeys(sdt);
    if (!keys.length || typeof fetch !== 'function') return Promise.resolve([]);
    return Promise.all(keys.map(function (pk) {
      return fetch(RTDB_ROOT + '/profiles/' + encodeURIComponent(pk) + '/practiceProgress.json')
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .catch(function () { return null; });
    })).then(function (nodes) {
      var byLesson = {};
      (nodes || []).forEach(function (node) {
        if (!node || typeof node !== 'object' || !node.lessons || typeof node.lessons !== 'object') return;
        Object.keys(node.lessons).forEach(function (sk) {
          var raw = node.lessons[sk];
          if (!raw || typeof raw !== 'object') return;
          var keyNorm = sanitizeLessonKey(raw.safeKey || raw.lessonKey || sk);
          byLesson[keyNorm] = mergeLessonEntries(byLesson[keyNorm], Object.assign({ safeKey: keyNorm }, raw));
        });
      });
      return Object.keys(byLesson).map(function (k) { return byLesson[k]; })
        .sort(function (a, b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0); });
    });
  }

  function fetchStudentPracticeLesson(sdt, lessonKey) {
    var keys = candidateProfileKeys(sdt);
    var safe = sanitizeLessonKey(lessonKey);
    if (!keys.length || !safe || typeof fetch !== 'function') return Promise.resolve(null);
    return Promise.all(keys.map(function (pk) {
      return fetch(RTDB_ROOT + '/profiles/' + encodeURIComponent(pk) + '/practiceProgress/lessons/' + encodeURIComponent(safe) + '.json')
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .catch(function () { return null; });
    })).then(function (nodes) {
      var merged = null;
      (nodes || []).forEach(function (n) {
        if (n && typeof n === 'object') merged = mergeLessonEntries(merged, Object.assign({ safeKey: safe }, n));
      });
      if (merged) return merged;
      return fetchStudentPracticeAll(sdt).then(function (list) {
        return list.find(function (x) {
          return sanitizeLessonKey(x.lessonKey || x.safeKey) === safe;
        }) || null;
      });
    });
  }

  function ensureModalDom() {
    if (_modalEl && document.body.contains(_modalEl)) return _modalEl;
    if (!document.getElementById('vlxt-api-style')) {
      var st = document.createElement('style');
      st.id = 'vlxt-api-style';
      st.textContent = [
        '#vlxt-admin-practice-modal{position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,.58);display:none;align-items:center;justify-content:center;padding:16px}',
        '#vlxt-admin-practice-modal .vpi-dialog{background:var(--bg,var(--bg-card,#fff));color:var(--black,var(--text-main,#0f172a));border:1.5px solid var(--border,#e2e8f0);border-radius:16px;width:760px;max-width:96vw;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 12px 36px rgba(15,23,42,.24)}',
        '.vpi-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border,#e2e8f0);background:var(--bg2,var(--bg-card-sub,#f8fafc))}',
        '.vpi-title{font-size:16px;font-weight:800;line-height:1.35}',
        '.vpi-sub{font-size:12.5px;color:var(--gray,var(--text-sub,#64748b));margin-top:4px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
        '.vpi-head-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}',
        '.vpi-profile-link{padding:6px 11px;border-radius:8px;background:#0284c7;color:#fff;text-decoration:none;font-size:12px;font-weight:700;display:inline-flex;align-items:center;gap:5px}',
        '.vpi-close{width:32px;height:32px;border-radius:8px;border:1px solid var(--border,#cbd5e1);background:transparent;color:inherit;font-size:18px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}',
        '.vpi-toolbar{padding:12px 20px;border-bottom:1px solid var(--border,#e2e8f0);display:flex;flex-direction:column;gap:10px}',
        '.vpi-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
        '.vpi-select{padding:7px 11px;border:1.5px solid var(--border,#cbd5e1);border-radius:8px;background:var(--bg,var(--bg-card,#fff));color:inherit;font-size:12.5px;font-weight:600;max-width:100%;font-family:inherit}',
        '.vpi-kpis{display:flex;gap:8px;flex-wrap:wrap}',
        '.vpi-kpi{padding:4px 10px;border-radius:8px;font-size:12px;font-weight:700;border:1px solid var(--border,#e2e8f0);background:var(--bg2,var(--bg-card-sub,#f8fafc))}',
        '.vpi-kpi.ok{color:#15803d;border-color:rgba(22,163,74,.35);background:rgba(22,163,74,.08)}',
        '.vpi-kpi.bad{color:#dc2626;border-color:rgba(220,38,38,.35);background:rgba(220,38,38,.08)}',
        '.vpi-kpi.info{color:#0284c7;border-color:rgba(2,132,199,.35);background:rgba(2,132,199,.08)}',
        '.vpi-filters{display:flex;gap:6px;flex-wrap:wrap}',
        '.vpi-fbtn{padding:6px 12px;border-radius:999px;border:1.5px solid var(--border,#cbd5e1);background:transparent;color:inherit;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit}',
        '.vpi-fbtn.active{background:#0284c7;color:#fff;border-color:#0284c7}',
        '.vpi-body{padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}',
        '.vpi-qcard{border:1.5px solid var(--border,#e2e8f0);border-radius:12px;padding:12px 14px;background:var(--bg,var(--bg-card,#fff))}',
        '.vpi-qcard.is-wrong{border-color:rgba(220,38,38,.45);background:rgba(220,38,38,.03)}',
        '.vpi-qcard.is-correct{border-color:rgba(22,163,74,.35)}',
        '.vpi-qhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}',
        '.vpi-qnum{font-size:13px;font-weight:800}',
        '.vpi-badge{font-size:11.5px;font-weight:700;padding:2px 9px;border-radius:999px}',
        '.vpi-badge.ok{background:rgba(22,163,74,.14);color:#15803d}',
        '.vpi-badge.bad{background:rgba(220,38,38,.12);color:#dc2626}',
        '.vpi-badge.wait{background:rgba(100,116,139,.14);color:#64748b}',
        '.vpi-qtext{font-size:13.5px;line-height:1.5;margin-bottom:8px}',
        '.vpi-ans-row{display:flex;gap:8px;flex-wrap:wrap;font-size:12.5px}',
        '.vpi-ans-pill{padding:5px 10px;border-radius:8px;border:1px solid var(--border,#e2e8f0);background:var(--bg2,var(--bg-card-sub,#f8fafc));line-height:1.4}',
        '.vpi-ans-pill.ok{border-color:rgba(22,163,74,.4);background:rgba(22,163,74,.08);color:#15803d}',
        '.vpi-ans-pill.bad{border-color:rgba(220,38,38,.4);background:rgba(220,38,38,.08);color:#dc2626}',
        '.vpi-tf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px;margin-top:4px}',
        '.vpi-tf-chip{padding:6px 9px;border-radius:8px;border:1px solid var(--border,#e2e8f0);font-size:12px;line-height:1.4}'
      ].join('');
      document.head.appendChild(st);
    }

    var el = document.createElement('div');
    el.id = 'vlxt-admin-practice-modal';
    el.innerHTML = [
      '<div class="vpi-dialog" role="dialog" aria-modal="true" aria-labelledby="vpi-modal-title">',
      '  <div class="vpi-head">',
      '    <div style="min-width:0">',
      '      <div class="vpi-title" id="vpi-modal-title">Chi tiết luyện tập</div>',
      '      <div class="vpi-sub" id="vpi-modal-sub"></div>',
      '    </div>',
      '    <div class="vpi-head-actions">',
      '      <a id="vpi-profile-link" class="vpi-profile-link" href="#" style="display:none"><i class="fa-solid fa-user"></i> Mở hồ sơ HS</a>',
      '      <button type="button" class="vpi-close" id="vpi-close-btn" aria-label="Đóng">&times;</button>',
      '    </div>',
      '  </div>',
      '  <div class="vpi-toolbar" id="vpi-toolbar"></div>',
      '  <div class="vpi-body" id="vpi-body"></div>',
      '</div>'
    ].join('');
    document.body.appendChild(el);

    el.addEventListener('click', function (e) {
      if (e.target === el) closePracticeInspectorModal();
    });
    document.getElementById('vpi-close-btn').addEventListener('click', closePracticeInspectorModal);
    _modalEl = el;
    return el;
  }

  function closePracticeInspectorModal() {
    if (_modalEl) _modalEl.style.display = 'none';
  }

  function buildVersionOptions(entry) {
    var opts = [];
    if (!entry) return opts;
    if (entry.draft && Number(entry.draft.updatedAt || 0) > 0) {
      opts.push({
        key: 'draft',
        label: '📝 Đang làm dở · ' + (entry.draft.answeredCount || 0) + '/' + (entry.totalQuestions || entry.draft.totalQuestions || 0) + ' câu (' + fmtTime(entry.draft.updatedAt) + ')',
        data: entry.draft,
        isDraft: true
      });
    }
    var hist = Array.isArray(entry.history) && entry.history.length
      ? entry.history.slice()
      : (entry.latestSubmission ? [entry.latestSubmission] : []);
    hist.forEach(function (h, idx) {
      var att = h.attemptNo || (hist.length - idx);
      var total = h.totalQuestions || entry.totalQuestions || 0;
      opts.push({
        key: 'sub_' + idx,
        label: (h.passed ? '✅' : '📘') + ' Lần ' + att + (idx === 0 ? ' (mới nhất)' : '') + ' · ' + (h.correctCount || 0) + '/' + total + ' (' + fmtScore10(h.score10) + '/10) · ' + fmtTime(h.submittedAt),
        data: h,
        isDraft: false
      });
    });
    return opts;
  }

  function renderInspectorModalBody() {
    var toolbarEl = document.getElementById('vpi-toolbar');
    var bodyEl = document.getElementById('vpi-body');
    var entry = _state.entry;
    if (!toolbarEl || !bodyEl) return;

    if (!entry) {
      toolbarEl.innerHTML = '';
      bodyEl.innerHTML = '<div style="padding:28px;text-align:center;color:var(--gray2,#64748b)">Chưa có dữ liệu chi tiết từng câu của bài luyện tập này trên Firebase.</div>';
      return;
    }

    var versions = buildVersionOptions(entry);
    if (!versions.length) {
      toolbarEl.innerHTML = '';
      bodyEl.innerHTML = '<div style="padding:28px;text-align:center;color:var(--gray2,#64748b)">Bài học chưa có lượt làm bài nào.</div>';
      return;
    }

    var activeVer = versions.find(function (v) { return v.key === _state.versionKey; }) || versions[0];
    _state.versionKey = activeVer.key;
    var snap = activeVer.data || {};
    var items = Array.isArray(snap.items) ? snap.items : [];
    var totalQ = Number(snap.totalQuestions || entry.totalQuestions || items.length || 0);
    var answeredCnt = Number(snap.answeredCount || 0);
    var correctCnt = Number(snap.correctCount || 0);
    var wrongCnt = items.length
      ? items.filter(function (x) { return x.status === 'wrong'; }).length
      : Number(snap.wrongCount !== undefined ? snap.wrongCount : Math.max(0, answeredCnt - correctCnt));
    var unansCnt = items.length
      ? items.filter(function (x) { return x.status === 'unanswered' || x.status === 'partial'; }).length
      : Number(snap.unansweredCount !== undefined ? snap.unansweredCount : Math.max(0, totalQ - answeredCnt));

    toolbarEl.innerHTML = [
      '<div class="vpi-row">',
      '  <select class="vpi-select" id="vpi-ver-select">',
      versions.map(function (v) {
        return '<option value="' + esc(v.key) + '"' + (v.key === activeVer.key ? ' selected' : '') + '>' + esc(v.label) + '</option>';
      }).join(''),
      '  </select>',
      '  <div class="vpi-kpis">',
      '    <span class="vpi-kpi info">Đã làm: ' + answeredCnt + '/' + totalQ + '</span>',
      '    <span class="vpi-kpi ok">Đúng: ' + correctCnt + '</span>',
      '    <span class="vpi-kpi bad">Sai: ' + wrongCnt + '</span>',
      (unansCnt ? ('<span class="vpi-kpi">Chưa làm: ' + unansCnt + '</span>') : ''),
      (!activeVer.isDraft ? ('<span class="vpi-kpi">Điểm: ' + fmtScore10(snap.score10) + '/10</span>') : ''),
      '  </div>',
      '</div>',
      '<div class="vpi-filters">',
      [
        { id: 'all', label: 'Tất cả (' + items.length + ')' },
        { id: 'wrong', label: 'Chỉ câu sai (' + items.filter(function (x) { return x.status === 'wrong'; }).length + ')' },
        { id: 'correct', label: 'Chỉ câu đúng (' + items.filter(function (x) { return x.status === 'correct'; }).length + ')' },
        { id: 'unanswered', label: 'Chưa làm (' + items.filter(function (x) { return x.status === 'unanswered' || x.status === 'partial'; }).length + ')' }
      ].map(function (f) {
        return '<button type="button" class="vpi-fbtn' + (_state.filterMode === f.id ? ' active' : '') + '" data-vpi-filter="' + f.id + '">' + esc(f.label) + '</button>';
      }).join(''),
      '</div>'
    ].join('');

    var selEl = document.getElementById('vpi-ver-select');
    if (selEl) {
      selEl.addEventListener('change', function () {
        _state.versionKey = selEl.value;
        renderInspectorModalBody();
      });
    }
    toolbarEl.querySelectorAll('.vpi-fbtn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        _state.filterMode = btn.getAttribute('data-vpi-filter') || 'all';
        renderInspectorModalBody();
      });
    });

    if (!items.length) {
      var wNums = Array.isArray(snap.wrongQuestionNumbers) ? snap.wrongQuestionNumbers : [];
      bodyEl.innerHTML = '<div style="padding:18px;border:1px solid var(--border,#e2e8f0);border-radius:10px;font-size:13px">' +
        '<div><b>Tóm tắt lượt nộp cũ:</b> Đúng ' + correctCnt + '/' + totalQ + ' câu (' + fmtScore10(snap.score10) + '/10).</div>' +
        '<div style="margin-top:6px;color:#dc2626"><b>Các câu sai:</b> ' + (wNums.length ? ('Câu ' + wNums.join(', ')) : 'Không sai câu nào') + '</div>' +
        '</div>';
      return;
    }

    var filtered = items.filter(function (it) {
      if (_state.filterMode === 'wrong') return it.status === 'wrong';
      if (_state.filterMode === 'correct') return it.status === 'correct';
      if (_state.filterMode === 'unanswered') return it.status === 'unanswered' || it.status === 'partial';
      return true;
    });

    if (!filtered.length) {
      bodyEl.innerHTML = '<div style="padding:24px;text-align:center;color:var(--gray2,#64748b)">Không có câu hỏi nào trong mục lọc này.</div>';
      return;
    }

    bodyEl.innerHTML = filtered.map(function (it) {
      var stCls = it.status === 'wrong' ? ' is-wrong' : (it.status === 'correct' ? ' is-correct' : '');
      var badgeHtml = it.status === 'correct'
        ? '<span class="vpi-badge ok">✓ Đúng</span>'
        : (it.status === 'wrong'
          ? '<span class="vpi-badge bad">✗ Sai</span>'
          : (it.status === 'partial'
            ? '<span class="vpi-badge wait">Đang chọn dở</span>'
            : '<span class="vpi-badge wait">— Chưa làm</span>'));

      var ansHtml = '';
      if (it.type === 'tf') {
        var letters = ['A', 'B', 'C', 'D'].filter(function (L) {
          return (it.subTexts && it.subTexts[L]) || (it.userAnswer && it.userAnswer[L]);
        });
        ansHtml = '<div class="vpi-tf-grid">' + letters.map(function (L, li) {
          var posLabel = ['a)', 'b)', 'c)', 'd)'][li] || (L.toLowerCase() + ')');
          var uVal = (it.userAnswer && it.userAnswer[L]) || '—';
          var pos = { A: 0, B: 1, C: 2, D: 3 }[L];
          var cVal = (it.correctAnswer && it.correctAnswer[pos]) || '—';
          var subOk = it.subResults ? it.subResults[L] : null;
          var chipStyle = subOk === true
            ? 'border-color:rgba(22,163,74,.45);background:rgba(22,163,74,.07)'
            : (subOk === false ? 'border-color:rgba(220,38,38,.45);background:rgba(220,38,38,.07)' : '');
          var subTxt = (it.subTexts && it.subTexts[L]) ? (' ' + esc(it.subTexts[L])) : '';
          return '<div class="vpi-tf-chip" style="' + chipStyle + '"><b>' + posLabel + '</b>' + subTxt +
            '<div style="margin-top:4px;font-weight:700">HS: ' + esc(uVal) + ' · Đáp án: ' + esc(cVal) + '</div></div>';
        }).join('') + '</div>';
      } else if (it.type === 'short') {
        var uShort = it.userAnswer ? esc(it.userAnswer) : '<i>Chưa nhập</i>';
        ansHtml = '<div class="vpi-ans-row">' +
          '<span class="vpi-ans-pill ' + (it.status === 'correct' ? 'ok' : (it.status === 'wrong' ? 'bad' : '')) + '">HS nhập: <b>' + uShort + '</b></span>' +
          '<span class="vpi-ans-pill ok">Đáp án đúng: <b>' + esc(it.correctAnswer || '—') + '</b></span>' +
          '</div>';
      } else {
        var uMc = it.userAnswer ? (esc(it.userAnswer) + (it.userAnswerText ? ('. ' + esc(it.userAnswerText)) : '')) : '<i>Chưa chọn</i>';
        var cMc = it.correctAnswer ? (esc(it.correctAnswer) + (it.correctAnswerText ? ('. ' + esc(it.correctAnswerText)) : '')) : '—';
        ansHtml = '<div class="vpi-ans-row">' +
          '<span class="vpi-ans-pill ' + (it.status === 'correct' ? 'ok' : (it.status === 'wrong' ? 'bad' : '')) + '">HS chọn: <b>' + uMc + '</b></span>' +
          '<span class="vpi-ans-pill ok">Đáp án đúng: <b>' + cMc + '</b></span>' +
          '</div>';
      }

      return '<div class="vpi-qcard' + stCls + '">' +
        '<div class="vpi-qhead"><span class="vpi-qnum">Câu ' + esc(it.num) + '</span>' + badgeHtml + '</div>' +
        '<div class="vpi-qtext">' + esc(it.q || '') + '</div>' +
        ansHtml +
        '</div>';
    }).join('');

    if (typeof root.renderMathInElement === 'function') {
      try {
        root.renderMathInElement(bodyEl, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false },
            { left: '\\[', right: '\\]', display: true }
          ],
          throwOnError: false
        });
      } catch (e) {}
    }
  }

  function openPracticeInspectorModal(opts) {
    var modal = ensureModalDom();
    var o = opts || {};
    _state.sdt = String(o.sdt || '');
    _state.studentName = String(o.studentName || 'Học sinh');
    _state.studentClass = String(o.studentClass || '');
    _state.entry = o.entry || null;
    _state.lessonName = String(o.lessonName || (o.entry && o.entry.lessonName) || o.lessonKey || 'Bài luyện tập');
    _state.filterMode = o.initialFilter || 'all';
    _state.showProfileLink = Boolean(o.showProfileLink && _state.sdt);

    var titleEl = document.getElementById('vpi-modal-title');
    var subEl = document.getElementById('vpi-modal-sub');
    var profLink = document.getElementById('vpi-profile-link');
    if (titleEl) titleEl.textContent = _state.lessonName;
    if (subEl) {
      var parts = [_state.studentName];
      if (_state.studentClass) parts.push('Lớp ' + _state.studentClass);
      if (_state.sdt) parts.push(_state.sdt);
      if (_state.entry && _state.entry.courseName) parts.push(_state.entry.courseName);
      subEl.innerHTML = parts.map(function (p) { return '<span>' + esc(p) + '</span>'; }).join('<span>·</span>');
    }
    if (profLink) {
      if (_state.showProfileLink) {
        var lessonParam = o.lessonKey || (_state.entry && _state.entry.lessonKey) || '';
        profLink.href = 'tai-khoan-hoc-sinh.html?sdt=' + encodeURIComponent(_state.sdt) +
          (lessonParam ? ('&practiceLesson=' + encodeURIComponent(lessonParam)) : '');
        profLink.style.display = 'inline-flex';
      } else {
        profLink.style.display = 'none';
      }
    }

    modal.style.display = 'flex';

    if (_state.entry) {
      _state.versionKey = (_state.entry.draft && Number(_state.entry.draft.updatedAt || 0) > Number((_state.entry.latestSubmission && _state.entry.latestSubmission.submittedAt) || 0))
        ? 'draft' : 'sub_0';
      renderInspectorModalBody();
      return;
    }

    document.getElementById('vpi-toolbar').innerHTML = '';
    document.getElementById('vpi-body').innerHTML = '<div style="padding:28px;text-align:center;color:var(--gray2,#64748b)"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải chi tiết bài làm...</div>';

    fetchStudentPracticeLesson(_state.sdt, o.lessonKey).then(function (entry) {
      _state.entry = entry;
      if (entry && entry.lessonName && titleEl) titleEl.textContent = entry.lessonName;
      _state.versionKey = (entry && entry.draft && Number(entry.draft.updatedAt || 0) > Number((entry.latestSubmission && entry.latestSubmission.submittedAt) || 0))
        ? 'draft' : 'sub_0';
      renderInspectorModalBody();
    }).catch(function () {
      _state.entry = null;
      renderInspectorModalBody();
    });
  }

  root.VlxtAdminPractice = {
    candidateProfileKeys: candidateProfileKeys,
    sanitizeLessonKey: sanitizeLessonKey,
    fetchStudentPracticeAll: fetchStudentPracticeAll,
    fetchStudentPracticeLesson: fetchStudentPracticeLesson,
    openModal: openPracticeInspectorModal,
    closeModal: closePracticeInspectorModal
  };
})(typeof window !== 'undefined' ? window : globalThis);
