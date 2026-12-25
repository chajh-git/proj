/** 시트 읽기·쓰기, 잠금, 수식 무력화 */
var lockDepth_ = 0;

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (lockDepth_ === 0) lock.waitLock(30000);
  lockDepth_++;
  try {
    return fn();
  } finally {
    lockDepth_--;
    if (lockDepth_ === 0) {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }
}

/** '=', '+', '-', '@' 로 시작하는 문자열은 글자로 저장한다. */
function safe_(value) {
  if (typeof value !== 'string') return value;
  return /^[=+\-@']/.test(value) ? "'" + value : value;
}

function clean_(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function db_() {
  var id = PropertiesService.getScriptProperties().getProperty('DB_ID');
  if (!id) throw new Error('초기 설정이 필요합니다.');
  return SpreadsheetApp.openById(id);
}

function sheet_(name) {
  var sheet = db_().getSheetByName(name);
  if (!sheet) throw new Error('관리 파일에 탭이 없습니다: ' + name);
  return sheet;
}

function cellText_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Seoul', 'yyyy-MM-dd');
  return String(value);
}

function readAll_(name) {
  var sheet = sheet_(name), headers = TABS[name], last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, headers.length).getValues().map(function (row, i) {
    var record = { _row: i + 2 };
    headers.forEach(function (h, c) { record[h] = cellText_(row[c]); });
    return record;
  });
}

function findBy_(name, key, value) {
  return readAll_(name).filter(function (r) { return r[key] === value; })[0] || null;
}

function writeRows_(sheet, start, headers, records) {
  if (!records.length) return;
  var need = start + records.length - 1 - sheet.getMaxRows();
  if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need);
  var values = records.map(function (r) {
    return headers.map(function (h) { return safe_(clean_(r[h])); });
  });
  sheet.getRange(start, 1, records.length, headers.length).setNumberFormat('@').setValues(values);
}

function insert_(name, record) {
  var sheet = sheet_(name);
  writeRows_(sheet, sheet.getLastRow() + 1, TABS[name], [record]);
}

/** ID 열(첫 열)로 행을 다시 찾아 갱신한다. 행 번호는 식별자로 쓰지 않는다. */
function update_(name, id, changes) {
  var key = TABS[name][0];
  var record = findBy_(name, key, id);
  if (!record) throw new Error('대상을 찾을 수 없습니다.');
  Object.keys(changes).forEach(function (k) { record[k] = changes[k]; });
  writeRows_(sheet_(name), record._row, TABS[name], [record]);
  return record;
}

function replaceAll_(name, records) {
  var sheet = sheet_(name), last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, TABS[name].length).clearContent();
  writeRows_(sheet, 2, TABS[name], records);
}

function getSettings_() {
  var out = {};
  readAll_('설정').forEach(function (r) { out[r['키']] = r['값']; });
  return out;
}

function setSetting_(key, value) {
  if (findBy_('설정', '키', key)) update_('설정', key, { '값': value });
  else insert_('설정', { '키': key, '값': value });
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}

function today_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function log_(action, targetId, detail) {
  insert_('이력', { '시각': now_(), '작업': action, '대상ID': targetId, '변경내용': String(detail || '').slice(0, 40000) });
}

function json_(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch (e) { return fallback; }
}
