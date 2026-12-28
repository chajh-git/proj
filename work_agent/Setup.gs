var DB_NAME = '공문처리도우미_관리';
var ROOT_FOLDER_NAME = '공문처리도우미';

var TABS = {
  '설정': ['키', '값'],
  '교직원': ['교직원ID', '이름', '부서', '이메일', '담임학급', '사용여부'],
  '학급': ['학급', '담임ID'],
  '공문': ['공문ID', '문서번호', '제목', '발신처', '접수일', '분류', '대상', '요약', '할일', '외부기한', '교내기한', '상태', '생성일', '수정일'],
  '취합': ['취합ID', '공문ID', '이름', '단위', '파일ID', '열정의', '상태', '요청ID'],
  '메시지': ['메시지ID', '공문ID', '종류', '대상', '본문', '복사시각'],
  '이력': ['시각', '작업', '대상ID', '변경내용']
};

var DEFAULT_PROMPT = [
  '첨부한 공문을 분석해 아래 JSON 하나만 출력해. 설명은 쓰지 마.',
  '공문에 없는 값은 빈 문자열이나 빈 배열로 두고 추측하지 마.',
  '메시지에서 기한은 {교내기한}, 시트 주소는 {링크}로 써.',
  '| 로 나열한 항목은 그중 하나만 골라.',
  '',
  '{',
  '  "version": 1,',
  '  "doc_number": "",',
  '  "title": "",',
  '  "sender": "",',
  '  "summary": ["", "", ""],',
  '  "audience": "",',
  '  "tasks": [""],',
  '  "external_due": "YYYY-MM-DD",',
  '  "collections": [',
  '    {',
  '      "name": "",',
  '      "unit": "class | staff | student",',
  '      "columns": [',
  '        {"name": "", "type": "text | number | date | choice", "options": []}',
  '      ]',
  '    }',
  '  ],',
  '  "messages": [',
  '    {"target": "homeroom | department | all_staff | student", "body": ""}',
  '  ],',
  '  "evidence": {"due": "", "audience": ""}',
  '}'
].join('\n');

/** 설정의 지시문을 고쳤더라도 항상 덧붙는다. */
var MESSAGE_RULE = '메시지(messages)는 핵심(할 일, 대상, 기한, 제출 방법, 꼭 지킬 조건)을 빠뜨리지 않는 선에서 최대한 짧게 써. ' +
  '인사말, 배경 설명, 공문 문장 옮겨 쓰기는 넣지 말고, 한 항목은 한 줄로 써.';

var DEFAULT_SETTINGS = {
  '교내기한간격': '1',
  '지시문': DEFAULT_PROMPT,
  '서식_안내': '[안내] {제목}\n\n{할일}\n\n기한: {교내기한}까지\n{링크}',
  '서식_학생안내': '[안내] {제목}\n\n{할일}\n\n기한: {교내기한}까지',
  '서식_독촉': '[제출 요청] {제목}\n\n아직 제출하지 않으신 분: {대상목록}\n{교내기한}까지 입력 부탁드립니다.\n{링크}',
  '서식_정정': '[정정 안내] {제목}\n\n{변경내용}\n\n기한: {교내기한}까지\n{링크}'
};

function apiInit() {
  return withLock_(function () {
    var props = PropertiesService.getScriptProperties();
    var dbId = props.getProperty('DB_ID');
    var ss;
    if (dbId) {
      ss = SpreadsheetApp.openById(dbId);
    } else {
      ss = SpreadsheetApp.create(DB_NAME);
      ss.setSpreadsheetTimeZone('Asia/Seoul');
      props.setProperty('DB_ID', ss.getId());
    }
    Object.keys(TABS).forEach(function (name) {
      if (ss.getSheetByName(name)) return;
      var sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, sheet.getMaxRows(), TABS[name].length).setNumberFormat('@');
      sheet.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]);
      sheet.setFrozenRows(1);
    });
    var blank = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1');
    if (blank) ss.deleteSheet(blank);

    var settings = getSettings_();
    Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
      if (!settings[key]) setSetting_(key, DEFAULT_SETTINGS[key]);
    });
    if (!settings['저장폴더ID']) {
      var folder = DriveApp.createFolder(ROOT_FOLDER_NAME);
      setSetting_('저장폴더ID', folder.getId());
      DriveApp.getFileById(ss.getId()).moveTo(folder);
    }
    ensureInbox_();
    return true;
  });
}

function apiGetSettings() {
  var s = getSettings_();
  var staff = readAll_('교직원');
  var names = {};
  staff.forEach(function (p) { names[p['교직원ID']] = p['이름']; });
  return {
    settings: s,
    staff: staff.map(function (p) {
      return [p['이름'], p['부서'], p['이메일'], p['담임학급'], p['사용여부']];
    }),
    classes: readAll_('학급').map(function (c) { return [c['학급'], names[c['담임ID']] || '']; })
  };
}

/** staff: [이름, 부서, 이메일, 담임학급, 사용여부], classes: [학급, 담임이름] */
function apiSaveSettings(input) {
  return withLock_(function () {
    var gap = Number(input.settings['교내기한간격']);
    if (!(gap >= 0 && gap <= 30 && Math.floor(gap) === gap)) throw new Error('교내기한 간격은 0~30의 정수로 입력하세요.');
    Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
      if (input.settings[key] !== undefined) setSetting_(key, String(input.settings[key]));
    });
    if (input.settings['저장폴더ID']) {
      DriveApp.getFolderById(input.settings['저장폴더ID']); // 잘못된 ID면 오류
      setSetting_('저장폴더ID', input.settings['저장폴더ID']);
    }

    var oldIds = {};
    readAll_('교직원').forEach(function (p) { oldIds[p['이름'] + '|' + p['부서']] = p['교직원ID']; });
    var staff = (input.staff || []).filter(function (r) { return clean_(r[0]); }).map(function (r) {
      var name = clean_(r[0]), dept = clean_(r[1]);
      return {
        '교직원ID': oldIds[name + '|' + dept] || Utilities.getUuid(),
        '이름': name, '부서': dept, '이메일': clean_(r[2]), '담임학급': clean_(r[3]),
        '사용여부': clean_(r[4]) === 'N' ? 'N' : 'Y'
      };
    });
    replaceAll_('교직원', staff);

    var classRows = (input.classes || []).filter(function (r) { return clean_(r[0]); });
    if (!classRows.length) {
      classRows = staff.filter(function (p) { return p['담임학급']; })
        .map(function (p) { return [p['담임학급'], p['이름']]; });
    }
    var seen = {};
    replaceAll_('학급', classRows.map(function (r) {
      var cls = clean_(r[0]), teacher = clean_(r[1]);
      if (seen[cls]) throw new Error('학급이 중복되었습니다: ' + cls);
      seen[cls] = true;
      var matches = staff.filter(function (p) { return p['이름'] === teacher; });
      var match = matches.filter(function (p) { return p['담임학급'] === cls; })[0] || matches[0];
      if (teacher && !match) throw new Error('교직원 명단에 없는 담임입니다: ' + teacher);
      return { '학급': cls, '담임ID': match ? match['교직원ID'] : '' };
    }));
    log_('설정 저장', '', '교직원 ' + staff.length + '명');
    return apiGetSettings();
  });
}
