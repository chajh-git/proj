/** 공문 저장, JSON 검증, 상태, 정정, 기한 */
var CATEGORIES = ['열람', '안내', '취합', '외부제출'];
var UNITS = ['class', 'staff', 'student'];
var TYPES = ['text', 'number', 'date', 'choice'];
var TARGETS = ['homeroom', 'department', 'all_staff', 'student'];
var SYSTEM_COLUMNS = ['제출상태', '비고'];
var KEY_COLUMNS = { 'class': ['학급', '담임'], staff: ['부서', '이름'], student: ['학급', '번호', '이름'] };
var NEXT_STATUS = { '검토': ['진행'], '진행': ['마감'], '마감': ['완료', '진행'], '완료': [], '취소': [] };

function isDate_(text) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** 외부기한에서 근무일 gap 일 전 (주말 제외). */
function minusWorkdays_(dateText, gap) {
  var p = dateText.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  var left = gap;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

function apiDefaultInternalDue(externalDue) {
  if (!isDate_(externalDue)) return '';
  return minusWorkdays_(externalDue, Number(getSettings_()['교내기한간격'] || 1));
}

function storedPrompt_() {
  return getSettings_()['지시문'] || DEFAULT_PROMPT;
}

function apiGetPrompt() {
  return storedPrompt_() + '\n\n' + MESSAGE_RULE;
}

/** 코드블록 표시와 앞뒤 설명문을 빼고 첫 번째 JSON 객체를 찾는다. */
function extractJson_(raw) {
  var text = String(raw || '').replace(/^\s*```[a-zA-Z]*\s*$/gm, '');
  for (var start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    var depth = 0, inString = false;
    for (var i = start; i < text.length; i++) {
      var ch = text[i];
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          var obj = JSON.parse(text.slice(start, i + 1));
          if (obj && typeof obj.title !== 'undefined') return obj;
        } catch (e) { /* 다음 후보 */ }
        break;
      }
    }
  }
  return null;
}

function list_(value) {
  return (Array.isArray(value) ? value : []).map(clean_).filter(Boolean);
}

/** 정의하지 않은 키는 버리고 화면용 초안을 만든다. */
function apiParseAiJson(raw) {
  var obj = extractJson_(raw);
  if (!obj) return { ok: false, error: 'JSON을 읽지 못했습니다. 원문은 그대로 두었습니다. 고쳐서 다시 적용하거나 직접 입력하세요.' };
  var warnings = [];
  if (!clean_(obj.title)) warnings.push('제목(title)이 비어 있습니다.');
  var due = clean_(obj.external_due);
  if (due === 'YYYY-MM-DD') due = '';
  if (due && !isDate_(due)) {
    warnings.push('외부기한 "' + due + '"은(는) 올바른 날짜가 아닙니다. 다시 입력하세요.');
    due = '';
  }
  var collections = (Array.isArray(obj.collections) ? obj.collections : []).filter(function (c) {
    return c && (clean_(c.name) || (c.columns && c.columns.length));
  }).map(function (c) {
    var unit = UNITS.indexOf(c.unit) >= 0 ? c.unit : '';
    if (!unit) warnings.push('취합 단위를 다시 선택하세요: ' + clean_(c.name));
    var columns = (Array.isArray(c.columns) ? c.columns : []).filter(Boolean).map(function (col) {
      var type = TYPES.indexOf(col.type) >= 0 ? col.type : '';
      if (!type) warnings.push('열 유형을 다시 선택하세요: ' + clean_(col.name));
      return { name: clean_(col.name), type: type, options: list_(col.options) };
    });
    return { name: clean_(c.name), unit: unit, columns: columns };
  });
  var messages = (Array.isArray(obj.messages) ? obj.messages : []).filter(function (m) {
    return m && clean_(m.body);
  }).map(function (m) {
    return { target: TARGETS.indexOf(m.target) >= 0 ? m.target : 'all_staff', body: clean_(m.body) };
  });
  var ev = obj.evidence || {};
  return {
    ok: true,
    warnings: warnings,
    draft: {
      docNumber: clean_(obj.doc_number), title: clean_(obj.title), sender: clean_(obj.sender),
      summary: list_(obj.summary), audience: clean_(obj.audience), tasks: list_(obj.tasks),
      externalDue: due, internalDue: due ? apiDefaultInternalDue(due) : '',
      collections: collections, messages: messages,
      evidence: { due: clean_(ev.due), audience: clean_(ev.audience) }
    }
  };
}

function findDuplicate_(docNumber, exceptId) {
  if (!docNumber) return null;
  return readAll_('공문').filter(function (n) {
    return n['문서번호'] === docNumber && n['공문ID'] !== exceptId && n['상태'] !== '취소';
  })[0] || null;
}

function apiCheckDocNumber(docNumber, exceptId) {
  var dup = findDuplicate_(clean_(docNumber), exceptId);
  return dup ? dup['제목'] : '';
}

/** 열 이름 검사. 명단 열(학급·이름 등)은 앞에 보충하고 고정 유형으로 둔다. */
function normalizeColumns_(unit, columns) {
  if (UNITS.indexOf(unit) < 0) throw new Error('취합 단위를 선택하세요.');
  var keys = KEY_COLUMNS[unit], seen = {};
  var out = (columns || []).map(function (c) {
    var name = clean_(c.name);
    if (!name) throw new Error('이름이 빈 열이 있습니다.');
    if (SYSTEM_COLUMNS.indexOf(name) >= 0) throw new Error('"' + name + '" 열은 자동으로 추가되므로 쓸 수 없습니다.');
    if (seen[name]) throw new Error('열 이름이 중복되었습니다: ' + name);
    if (/주민\s*(등록)?\s*번호/.test(name)) throw new Error('주민등록번호 열은 만들 수 없습니다.');
    seen[name] = true;
    if (keys.indexOf(name) >= 0) return { name: name, type: 'text', options: [], key: true };
    if (TYPES.indexOf(c.type) < 0) throw new Error('열 유형을 선택하세요: ' + name);
    var options = list_(c.options);
    if (c.type === 'choice' && !options.length) throw new Error('선택 목록의 항목을 입력하세요: ' + name);
    return { name: name, type: c.type, options: options };
  });
  var missing = keys.filter(function (k) { return !seen[k]; })
    .map(function (k) { return { name: k, type: 'text', options: [], key: true }; });
  out = missing.concat(out);
  if (out.every(function (c) { return c.key; })) throw new Error('입력받을 열을 하나 이상 추가하세요.');
  return out;
}

function validateDates_(externalDue, internalDue) {
  if (externalDue && !isDate_(externalDue)) throw new Error('외부기한 날짜가 올바르지 않습니다.');
  if (internalDue && !isDate_(internalDue)) throw new Error('교내기한 날짜가 올바르지 않습니다.');
}

function validateCategories_(cats) {
  if (!cats.length) throw new Error('분류를 선택하세요.');
  cats.forEach(function (c) { if (CATEGORIES.indexOf(c) < 0) throw new Error('알 수 없는 분류: ' + c); });
  if (cats.indexOf('열람') >= 0 && cats.length > 1) throw new Error('열람은 단독으로만 선택합니다.');
}

/** 확인 화면에서 저장. 같은 requestId 로 다시 부르면 기존 건을 돌려준다. */
function apiSaveNotice(input, requestId) {
  return withLock_(function () {
    var cache = CacheService.getScriptCache();
    var done = requestId && cache.get('notice_' + requestId);
    if (done) return { id: done };

    var cats = input.categories || [];
    validateCategories_(cats);
    var title = clean_(input.title);
    if (!title) throw new Error('제목을 입력하세요.');
    validateDates_(input.externalDue, input.internalDue);
    var readOnly = cats[0] === '열람';
    // 아무것도 만들기 전에 모든 취합 정의를 검사한다.
    var collections = (cats.indexOf('취합') >= 0 ? input.collections || [] : []).map(function (c) {
      return { name: clean_(c.name) || title, unit: c.unit, columns: normalizeColumns_(c.unit, c.columns) };
    });
    if (cats.indexOf('취합') >= 0 && !collections.length) throw new Error('취합을 하나 이상 추가하세요.');
    var dup = findDuplicate_(clean_(input.docNumber));
    if (dup && !input.allowDuplicate) return { duplicate: dup['제목'] };

    var id = Utilities.getUuid();
    insert_('공문', {
      '공문ID': id, '문서번호': input.docNumber, '제목': title, '발신처': input.sender, '접수일': today_(),
      '분류': cats.join(','), '대상': input.audience,
      '요약': JSON.stringify(list_(input.summary)),
      '할일': JSON.stringify(list_(input.tasks).map(function (t) { return { text: t, done: false }; })),
      '외부기한': input.externalDue, '교내기한': input.internalDue,
      '상태': readOnly ? '완료' : '검토', '생성일': now_(), '수정일': now_()
    });
    collections.forEach(function (c, i) {
      insert_('취합', {
        '취합ID': Utilities.getUuid(), '공문ID': id, '이름': c.name, '단위': c.unit, '파일ID': '',
        '열정의': JSON.stringify(c.columns), '상태': '생성중', '요청ID': requestId + '_' + i
      });
    });
    if (!readOnly) {
      var messages = (input.messages || []).filter(function (m) { return clean_(m.body); });
      if (!messages.length) messages = defaultMessages_(collections);
      messages.forEach(function (m) { addMessage_(id, '안내', m.target, m.body); });
    }
    log_('공문 저장', id, title);
    if (input.inboxFileId) {
      try { apiArchiveInbox(input.inboxFileId); } catch (e) { log_('접수함 정리 실패', id, e.message); }
    }
    if (requestId) cache.put('notice_' + requestId, id, 21600);
    return { id: id };
  });
}

function noticeView_(n) {
  return {
    id: n['공문ID'], docNumber: n['문서번호'], title: n['제목'], sender: n['발신처'], received: n['접수일'],
    categories: n['분류'] ? n['분류'].split(',') : [], audience: n['대상'],
    summary: json_(n['요약'], []), tasks: json_(n['할일'], []),
    externalDue: n['외부기한'], internalDue: n['교내기한'], status: n['상태'],
    nextStatuses: NEXT_STATUS[n['상태']] || []
  };
}

function getNotice_(id) {
  var n = findBy_('공문', '공문ID', id);
  if (!n) throw new Error('공문을 찾을 수 없습니다.');
  return n;
}

function collectionView_(c) {
  return {
    id: c['취합ID'], name: c['이름'], unit: c['단위'], status: c['상태'],
    columns: json_(c['열정의'], []), url: c['파일ID'] ? sheetUrl_(c['파일ID']) : ''
  };
}

function apiGetNotice(id) {
  var view = noticeView_(getNotice_(id));
  view.collections = readAll_('취합').filter(function (c) { return c['공문ID'] === id; }).map(collectionView_);
  view.messages = messagesFor_(id);
  view.history = readAll_('이력').filter(function (h) { return h['대상ID'] === id; }).map(function (h) {
    return { at: h['시각'], action: h['작업'], detail: h['변경내용'] };
  }).reverse();
  return view;
}

/** 대시보드: 진행 중 공문, 가까운 교내기한 순 */
function apiDashboard() {
  var collections = readAll_('취합');
  return {
    today: today_(),
    notices: readAll_('공문').filter(function (n) {
      return ['검토', '진행', '마감'].indexOf(n['상태']) >= 0;
    }).map(function (n) {
      var view = noticeView_(n);
      view.collectionIds = collections.filter(function (c) {
        return c['공문ID'] === view.id && c['상태'] === '완료';
      }).map(function (c) { return c['취합ID']; });
      return view;
    }).sort(function (a, b) {
      return (a.internalDue || a.externalDue || '9999').localeCompare(b.internalDue || b.externalDue || '9999');
    })
  };
}

function apiSearch(query) {
  var text = clean_(query.text).toLowerCase(), year = clean_(query.year), status = clean_(query.status);
  return readAll_('공문').filter(function (n) {
    return (!text || (n['제목'] + ' ' + n['문서번호']).toLowerCase().indexOf(text) >= 0) &&
      (!year || n['접수일'].indexOf(year) === 0) &&
      (!status || n['상태'] === status);
  }).map(noticeView_).reverse();
}

/** 지난 건 복제: 기한과 문서번호를 비운 초안 */
function apiCloneDraft(id) {
  var n = noticeView_(getNotice_(id));
  return {
    categories: n.categories,
    draft: {
      docNumber: '', title: n.title, sender: n.sender, summary: n.summary, audience: n.audience,
      tasks: n.tasks.map(function (t) { return t.text; }), externalDue: '', internalDue: '',
      collections: readAll_('취합').filter(function (c) { return c['공문ID'] === id && c['상태'] !== '취소'; })
        .map(function (c) {
          return { name: c['이름'], unit: c['단위'], columns: json_(c['열정의'], []).filter(function (x) { return !x.hidden; }) };
        }),
      messages: [], evidence: { due: '', audience: '' }
    }
  };
}

function apiSetStatus(id, status) {
  return withLock_(function () {
    var current = getNotice_(id)['상태'];
    var allowed = status === '취소' ? current !== '취소' : (NEXT_STATUS[current] || []).indexOf(status) >= 0;
    if (!allowed) throw new Error('"' + current + '"에서 "' + status + '"(으)로 바꿀 수 없습니다.');
    update_('공문', id, { '상태': status, '수정일': now_() });
    log_('상태 변경', id, current + ' → ' + status);
    return apiGetNotice(id);
  });
}

function apiSetTask(id, index, done) {
  return withLock_(function () {
    var tasks = json_(getNotice_(id)['할일'], []);
    if (tasks[index]) tasks[index].done = !!done;
    update_('공문', id, { '할일': JSON.stringify(tasks), '수정일': now_() });
    return true;
  });
}

/** 정정·연장: 기존 건을 수정하고 전후를 남긴 뒤 정정 메시지를 만든다. */
function apiAmendNotice(id, input) {
  return withLock_(function () {
    var before = noticeView_(getNotice_(id));
    if (before.status === '취소') throw new Error('취소한 공문은 정정할 수 없습니다.');
    var title = clean_(input.title);
    if (!title) throw new Error('제목을 입력하세요.');
    validateDates_(input.externalDue, input.internalDue);

    var changes = [];
    function diff(label, a, b) {
      a = clean_(a); b = clean_(b);
      if (a !== b) changes.push(label + ': ' + (a || '없음') + ' → ' + (b || '없음'));
    }
    diff('제목', before.title, title);
    diff('대상', before.audience, input.audience);
    diff('외부기한', before.externalDue, input.externalDue);
    diff('교내기한', before.internalDue, input.internalDue);
    var oldTasks = before.tasks.map(function (t) { return t.text; });
    var newTasks = list_(input.tasks);
    diff('할 일', oldTasks.join(' / '), newTasks.join(' / '));
    diff('요약', before.summary.join(' / '), list_(input.summary).join(' / '));

    var plans = (input.collections || []).map(function (c) {
      var record = findBy_('취합', '취합ID', c.id);
      if (!record || record['공문ID'] !== id) throw new Error('취합을 찾을 수 없습니다.');
      return planColumns_(record, c.columns);
    }).filter(function (p) { return p.changed; });
    plans.forEach(function (p) {
      applyColumns_(p);
      if (p.added.length) changes.push(p.name + ' 열 추가: ' + p.added.join(', '));
      if (p.removed.length) changes.push(p.name + ' 열 삭제: ' + p.removed.join(', '));
      if (!p.added.length && !p.removed.length) changes.push(p.name + ' 열 순서 변경');
    });
    if (!changes.length) throw new Error('바뀐 내용이 없습니다.');

    update_('공문', id, {
      '제목': title, '대상': input.audience, '외부기한': input.externalDue, '교내기한': input.internalDue,
      '요약': JSON.stringify(list_(input.summary)),
      '할일': JSON.stringify(newTasks.map(function (t) {
        var old = before.tasks.filter(function (o) { return o.text === t; })[0];
        return { text: t, done: old ? old.done : false };
      })),
      '수정일': now_()
    });
    log_('정정', id, changes.join('\n'));
    // 메시지에는 요약·열 순서 변경을 빼고 알린다 (이력에는 모두 남는다).
    var brief = changes.filter(function (c) { return c.indexOf('요약:') !== 0 && !/열 순서 변경$/.test(c); });
    if (!brief.length) brief = ['안내 내용이 일부 수정되었습니다.'];
    var body = (getSettings_()['서식_정정'] || DEFAULT_SETTINGS['서식_정정']).split('{변경내용}').join(brief.join('\n'));
    addMessage_(id, '정정', 'all_staff', body);
    return apiGetNotice(id);
  });
}
