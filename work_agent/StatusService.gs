/** 미제출 확인, 제출용 표 */

/** 머리글 이름으로 읽는다. 시트에서 열 순서가 바뀌어도 동작한다. */
function readTab_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('취합 시트에 "' + name + '" 탭이 없습니다.');
  var last = sheet.getLastRow(), width = sheet.getLastColumn();
  var range = sheet.getRange(1, 1, Math.max(last, 1), width);
  var shown = range.getDisplayValues(), raw = range.getValues();
  var headers = shown[0];
  return shown.slice(1).map(function (row, r) {
    var record = { text: {}, raw: {} };
    headers.forEach(function (h, c) {
      record.text[h] = clean_(row[c]);
      record.raw[h] = raw[r + 1][c];
    });
    return record;
  });
}

function stateOf_(row) {
  return STATES.indexOf(row.text['제출상태']) >= 0 ? row.text['제출상태'] : '미입력';
}

function apiStatus(id) {
  var c = getCollection_(id);
  if (c['상태'] !== '완료') throw new Error('시트 생성이 끝나지 않았습니다.');
  var unit = c['단위'];
  var rows = readTab_(SpreadsheetApp.openById(c['파일ID']), unit === 'student' ? CHECK_TAB : INPUT_TAB);
  var out = { name: c['이름'], submitted: [], none: [], missing: [] };
  rows.forEach(function (row) {
    var who = unit === 'staff' ? row.text['이름'] : row.text['학급'];
    if (!who) return;
    var extra = unit === 'staff' ? row.text['부서'] : row.text['담임'];
    var label = extra ? who + '(' + extra + ')' : who;
    var state = stateOf_(row);
    out[state === '제출' ? 'submitted' : state === '해당 없음' ? 'none' : 'missing'].push(label);
  });
  return out;
}

/** 붙여 넣을 때 수식으로 실행되지 않게 한다. */
function tsvCell_(value) {
  var text = String(value).replace(/[\t\r\n]+/g, ' ');
  return /^\s*[=+\-@]/.test(text) && isNaN(Number(text)) ? "'" + text : text;
}

/** 제출용 표: 붙임 서식의 열 순서, 합계와 인원수 */
function apiSubmitTable(id) {
  var c = getCollection_(id);
  if (c['상태'] !== '완료') throw new Error('시트 생성이 끝나지 않았습니다.');
  var unit = c['단위'];
  var columns = json_(c['열정의'], []).filter(function (x) { return !x.hidden; });
  var ss = SpreadsheetApp.openById(c['파일ID']);
  var rows = readTab_(ss, INPUT_TAB);
  var warnings = [];
  if (unit === 'student') {
    var states = {};
    readTab_(ss, CHECK_TAB).forEach(function (r) { states[r.text['학급']] = stateOf_(r); });
    rows = rows.filter(function (r) {
      return columns.some(function (x) { return r.text[x.name]; }) && states[r.text['학급']] !== '해당 없음';
    });
    var pending = rows.filter(function (r) { return states[r.text['학급']] !== '제출'; }).length;
    if (pending) warnings.push('제출 확인이 안 된 학급의 학생 ' + pending + '명이 표에 포함되어 있습니다.');
  } else {
    var missing = rows.filter(function (r) { return stateOf_(r) === '미입력'; }).length;
    if (missing) warnings.push('미입력 ' + missing + '건은 표에서 빠졌습니다.');
    rows = rows.filter(function (r) { return stateOf_(r) === '제출'; });
  }
  var header = columns.map(function (x) { return x.name; });
  var body = rows.map(function (r) {
    return columns.map(function (x) {
      return x.type === 'number' && typeof r.raw[x.name] === 'number' ? r.raw[x.name] : r.text[x.name] || '';
    });
  });
  var hasSum = false;
  var totals = columns.map(function (x, i) {
    if (x.type !== 'number') return '';
    hasSum = true;
    return Math.round(body.reduce(function (sum, row) { return sum + (Number(row[i]) || 0); }, 0) * 1e6) / 1e6;
  });
  if (hasSum && totals[0] === '') totals[0] = '합계';
  var table = [header].concat(body, hasSum ? [totals] : []);
  return {
    header: header, rows: body, totals: hasSum ? totals : null, count: body.length, warnings: warnings,
    tsv: table.map(function (row) { return row.map(tsvCell_).join('\t'); }).join('\n')
  };
}
