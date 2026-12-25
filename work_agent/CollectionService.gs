/** 취합 시트 생성, 보호, 공유 */
var INPUT_TAB = '입력';
var CHECK_TAB = '제출확인';
var STATES = ['미입력', '제출', '해당 없음'];
var STUDENT_ROWS = 500;

function sheetUrl_(fileId) {
  return 'https://docs.google.com/spreadsheets/d/' + fileId + '/edit';
}

function getCollection_(id) {
  var c = findBy_('취합', '취합ID', id);
  if (!c) throw new Error('취합을 찾을 수 없습니다.');
  return c;
}

function roster_() {
  var staff = readAll_('교직원').filter(function (p) { return p['사용여부'] !== 'N'; });
  var byId = {};
  staff.forEach(function (p) { byId[p['교직원ID']] = p; });
  var classes = readAll_('학급').map(function (c) {
    return { name: c['학급'], teacher: byId[c['담임ID']] || null };
  });
  return { staff: staff, classes: classes };
}

function yearFolder_() {
  var root = DriveApp.getFolderById(getSettings_()['저장폴더ID']);
  var t = today_();
  var year = Number(t.slice(0, 4)) - (Number(t.slice(5, 7)) < 3 ? 1 : 0);
  var name = year + '학년도';
  var found = root.getFoldersByName(name);
  return found.hasNext() ? found.next() : root.createFolder(name);
}

function visibleHeaders_(unit, columns) {
  var names = columns.map(function (c) { return c.name; });
  return unit === 'student' ? names.concat(['비고']) : names.concat(['제출상태', '비고']);
}

function listRule_(options) {
  return SpreadsheetApp.newDataValidation().requireValueInList(options, true).setAllowInvalid(false).build();
}

function applyColumnRule_(sheet, col, column, rows) {
  if (rows < 1) return;
  var range = sheet.getRange(2, col, rows, 1);
  if (column.type === 'number') {
    range.setDataValidation(SpreadsheetApp.newDataValidation()
      .requireNumberBetween(-1e12, 1e12).setAllowInvalid(false).build());
  } else if (column.type === 'date') {
    range.setNumberFormat('yyyy-mm-dd')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).build());
  } else {
    range.setNumberFormat('@');
    if (column.type === 'choice') range.setDataValidation(listRule_(column.options));
  }
}

function protect_(range, label) {
  var p = range.protect().setDescription(label);
  p.removeEditors(p.getEditors());
  if (p.canDomainEdit()) p.setDomainEdit(false);
}

function buildSheet_(ss, unit, columns, roster) {
  var headers = visibleHeaders_(unit, columns);
  var records = unit === 'class'
    ? roster.classes.map(function (c) { return { '학급': c.name, '담임': c.teacher ? c.teacher['이름'] : '' }; })
    : unit === 'staff'
      ? roster.staff.map(function (p) { return { '부서': p['부서'], '이름': p['이름'] }; })
      : [];
  var rows = unit === 'student' ? STUDENT_ROWS : records.length;

  var sheet = ss.getSheets()[0];
  sheet.clear();
  sheet.setName(INPUT_TAB);
  if (sheet.getMaxRows() < rows + 1) sheet.insertRowsAfter(sheet.getMaxRows(), rows + 1 - sheet.getMaxRows());
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  sheet.getRange(1, 1, 1, headers.length).setNumberFormat('@').setValues([headers.map(safe_)]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  columns.forEach(function (column, i) { applyColumnRule_(sheet, i + 1, column, rows); });
  sheet.getRange(2, headers.length, rows, 1).setNumberFormat('@'); // 비고

  if (unit === 'student') {
    sheet.getRange(2, headers.indexOf('학급') + 1, rows, 1)
      .setDataValidation(listRule_(roster.classes.map(function (c) { return c.name; })));
  } else {
    var values = records.map(function (r) {
      return headers.map(function (h) { return h === '제출상태' ? '미입력' : safe_(r[h] || ''); });
    });
    sheet.getRange(2, 1, rows, headers.length).setValues(values);
    sheet.getRange(2, headers.indexOf('제출상태') + 1, rows, 1).setDataValidation(listRule_(STATES));
  }

  sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) { p.remove(); });
  protect_(sheet.getRange(1, 1, 1, headers.length), '머리글');
  if (unit !== 'student') {
    columns.forEach(function (c, i) {
      if (c.key) protect_(sheet.getRange(1, i + 1, rows + 1, 1), '명단 열');
    });
  } else {
    buildCheckTab_(ss, roster);
  }
}

function buildCheckTab_(ss, roster) {
  var old = ss.getSheetByName(CHECK_TAB);
  if (old) ss.deleteSheet(old);
  var sheet = ss.insertSheet(CHECK_TAB);
  var values = [['학급', '담임', '제출상태', '비고']].concat(roster.classes.map(function (c) {
    return [safe_(c.name), safe_(c.teacher ? c.teacher['이름'] : ''), '미입력', ''];
  }));
  sheet.getRange(1, 1, values.length, 4).setNumberFormat('@').setValues(values);
  sheet.setFrozenRows(1);
  sheet.getRange(2, 3, roster.classes.length, 1).setDataValidation(listRule_(STATES));
  protect_(sheet.getRange(1, 1, 1, 4), '머리글');
  protect_(sheet.getRange(1, 1, values.length, 2), '명단 열');
}

/** 생성중 → 완료. 중간에 실패하면 같은 함수를 다시 불러 이어서 만든다. */
function apiCreateCollection(id) {
  return withLock_(function () {
    var c = getCollection_(id);
    if (c['상태'] === '완료') return collectionView_(c);
    if (c['상태'] !== '생성중') throw new Error('취소한 취합입니다.');
    var roster = roster_();
    if (c['단위'] === 'staff' ? !roster.staff.length : !roster.classes.length) {
      throw new Error('설정에서 ' + (c['단위'] === 'staff' ? '교직원' : '학급') + ' 명단을 먼저 입력하세요.');
    }
    var ss;
    if (c['파일ID']) {
      ss = SpreadsheetApp.openById(c['파일ID']);
    } else {
      ss = SpreadsheetApp.create(getNotice_(c['공문ID'])['접수일'] + ' ' + c['이름']);
      c = update_('취합', id, { '파일ID': ss.getId() });
      var file = DriveApp.getFileById(ss.getId());
      file.moveTo(yearFolder_());
    }
    ss.setSpreadsheetTimeZone('Asia/Seoul');
    buildSheet_(ss, c['단위'], json_(c['열정의'], []), roster);
    DriveApp.getFileById(ss.getId()).setShareableByEditors(false);
    c = update_('취합', id, { '상태': '완료' });
    log_('취합 시트 생성', c['공문ID'], c['이름']);
    return collectionView_(c);
  });
}

/** 실패한 취합은 파일을 지우지 않고 '취소'로 표시한다. */
function apiCancelCollection(id) {
  return withLock_(function () {
    var c = update_('취합', id, { '상태': '취소' });
    log_('취합 취소', c['공문ID'], c['이름']);
    return true;
  });
}

function shareTargets_(c) {
  var roster = roster_();
  var people = [], noTeacher = [];
  if (c['단위'] === 'staff') {
    people = roster.staff;
  } else {
    roster.classes.forEach(function (cls) {
      if (cls.teacher) people.push(cls.teacher);
      else noTeacher.push(cls.name);
    });
  }
  var emails = [], targets = [], missing = [], seen = {};
  people.forEach(function (p) {
    var email = p['이메일'];
    if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) missing.push(p['이름']);
    else if (!seen[email]) {
      seen[email] = true;
      emails.push(email);
      targets.push(p['이름'] + ' <' + email + '>');
    }
  });
  noTeacher.forEach(function (name) { missing.push(name + ' (담임 미지정)'); });
  return { emails: emails, targets: targets, missing: missing };
}

function apiSharePreview(id) {
  var t = shareTargets_(getCollection_(id));
  return { targets: t.targets, missing: t.missing };
}

/** 화면에서 대상 목록을 확인한 뒤에만 부른다. */
function apiShare(id) {
  return withLock_(function () {
    var c = getCollection_(id);
    if (c['상태'] !== '완료') throw new Error('시트 생성을 먼저 마치세요.');
    var file = DriveApp.getFileById(c['파일ID']);
    var shared = 0, failed = [];
    shareTargets_(c).emails.forEach(function (email) {
      try { file.addEditor(email); shared++; } catch (e) { failed.push(email); }
    });
    log_('시트 공유', c['공문ID'], c['이름'] + ': ' + shared + '명' + (failed.length ? ', 실패 ' + failed.join(', ') : ''));
    var notice = getNotice_(c['공문ID']);
    if (shared && notice['상태'] === '검토') apiSetStatus(notice['공문ID'], '진행');
    return { shared: shared, failed: failed };
  });
}

/** 정정 시 열 변경 계획. 검사만 하고 시트는 바꾸지 않는다. */
function planColumns_(record, requested) {
  var unit = record['단위'];
  var all = json_(record['열정의'], []);
  var active = all.filter(function (c) { return !c.hidden; });
  var next = normalizeColumns_(unit, requested);
  var names = function (list) { return list.map(function (c) { return c.name; }); };
  var added = next.filter(function (c) { return names(active).indexOf(c.name) < 0; });
  var removed = active.filter(function (c) { return !c.key && names(next).indexOf(c.name) < 0; });
  // 기존 열의 유형은 바꾸지 않는다 (입력값 보존).
  var merged = next.map(function (c) {
    var old = all.filter(function (o) { return o.name === c.name; })[0];
    return old ? { name: old.name, type: old.type, options: old.options, key: old.key } : c;
  });
  var hidden = all.filter(function (c) { return names(next).indexOf(c.name) < 0; })
    .map(function (c) { return { name: c.name, type: c.type, options: c.options, hidden: true }; });
  return {
    record: record, name: record['이름'], added: names(added), removed: names(removed),
    columns: merged.concat(hidden),
    changed: names(merged).join('\n') !== names(active).join('\n')
  };
}

/** 열 추가는 기존 값을 두고 끼워 넣고, 삭제는 숨김 처리한다. */
function applyColumns_(plan) {
  var record = plan.record;
  if (record['상태'] === '완료') {
    var sheet = SpreadsheetApp.openById(record['파일ID']).getSheetByName(INPUT_TAB);
    var headers = function () { return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(cellText_); };
    plan.added.forEach(function (name) {
      var at = headers().indexOf(name);
      if (at >= 0) { sheet.showColumns(at + 1); return; }
      var column = plan.columns.filter(function (c) { return c.name === name; })[0];
      var h = headers();
      var before = h.indexOf('제출상태') >= 0 ? h.indexOf('제출상태') : h.indexOf('비고');
      sheet.insertColumnBefore(before + 1);
      var rows = record['단위'] === 'student' ? STUDENT_ROWS : sheet.getLastRow() - 1;
      sheet.getRange(2, before + 1, rows, 1).clearDataValidations();
      sheet.getRange(1, before + 1).setNumberFormat('@').setValue(safe_(name)).setFontWeight('bold');
      applyColumnRule_(sheet, before + 1, column, rows);
    });
    plan.removed.forEach(function (name) {
      var at = headers().indexOf(name);
      if (at >= 0) sheet.hideColumns(at + 1);
    });
  }
  update_('취합', record['취합ID'], { '열정의': JSON.stringify(plan.columns) });
}
