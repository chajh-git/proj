/** 메시지 서식과 치환 */
function dueLabel_(dateText) {
  var p = dateText.split('-');
  var day = '일월화수목금토'[new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay()];
  return Number(p[1]) + '월 ' + Number(p[2]) + '일(' + day + ')';
}

function defaultMessages_(collections) {
  var settings = getSettings_();
  var targets = [];
  function add(t) { if (targets.indexOf(t) < 0) targets.push(t); }
  collections.forEach(function (c) {
    add(c.unit === 'staff' ? 'all_staff' : 'homeroom');
    if (c.unit === 'student') add('student');
  });
  if (!targets.length) add('all_staff');
  return targets.map(function (t) {
    var key = t === 'student' ? '서식_학생안내' : '서식_안내';
    return { target: t, body: settings[key] || DEFAULT_SETTINGS[key] };
  });
}

function addMessage_(noticeId, kind, target, body) {
  var id = Utilities.getUuid();
  insert_('메시지', {
    '메시지ID': id, '공문ID': noticeId, '종류': kind,
    '대상': TARGETS.indexOf(target) >= 0 ? target : 'all_staff', '본문': body, '복사시각': ''
  });
  return id;
}

/** 자리표시자를 채운다. 채우지 못한 것이 있으면 blocked 에 이유를 담는다. */
function render_(body, notice, target) {
  var links = readAll_('취합').filter(function (c) {
    return c['공문ID'] === notice['공문ID'] && c['상태'] === '완료';
  });
  var student = target === 'student';
  var text = body;
  function fill(key, value) { if (value) text = text.split('{' + key + '}').join(value); }
  fill('제목', notice['제목']);
  fill('할일', json_(notice['할일'], []).map(function (t) { return '- ' + t.text; }).join('\n') ||
    json_(notice['요약'], []).join('\n') || notice['제목']);
  fill('교내기한', notice['교내기한'] && dueLabel_(notice['교내기한']));
  if (!student) {
    fill('링크', links.length === 1 ? sheetUrl_(links[0]['파일ID']) : links.map(function (c) {
      return c['이름'] + ': ' + sheetUrl_(c['파일ID']);
    }).join('\n'));
    // 링크가 없는 공문의 기본 서식에 남는 {링크} 줄은 지운다.
    var expects = notice['분류'].indexOf('취합') >= 0;
    if (!expects) text = text.replace(/\n?\{링크\}/g, '');
  }
  var blocked = '';
  var left = text.match(/\{[^{}\n]{1,20}\}/g);
  if (student && links.some(function (c) { return text.indexOf(c['파일ID']) >= 0; })) {
    blocked = '학생 안내에는 취합 시트 링크를 넣을 수 없습니다.';
  } else if (student && left && left.indexOf('{링크}') >= 0) {
    blocked = '학생 안내에는 링크를 넣지 않습니다. 본문에서 {링크}를 지우세요.';
  } else if (left) {
    blocked = '채우지 못한 자리표시자가 있습니다: ' + left.join(' ') +
      (left.indexOf('{교내기한}') >= 0 ? ' (교내기한을 입력하세요)' : '');
  }
  return { text: text, blocked: blocked };
}

function messageView_(m, notice) {
  var r = render_(m['본문'], notice, m['대상']);
  return {
    id: m['메시지ID'], kind: m['종류'], target: m['대상'], body: m['본문'],
    copiedAt: m['복사시각'], text: r.text, blocked: r.blocked
  };
}

function messagesFor_(noticeId) {
  var notice = getNotice_(noticeId);
  return readAll_('메시지').filter(function (m) { return m['공문ID'] === noticeId; })
    .map(function (m) { return messageView_(m, notice); });
}

function apiSaveMessage(id, body) {
  return withLock_(function () {
    if (!clean_(body)) throw new Error('본문이 비어 있습니다.');
    var m = update_('메시지', id, { '본문': body });
    return messageView_(m, getNotice_(m['공문ID']));
  });
}

function apiMarkCopied(id) {
  return withLock_(function () {
    update_('메시지', id, { '복사시각': now_() });
    return true;
  });
}

/** 독촉 서식에 현재 미제출 대상을 채워 새 메시지를 만든다. */
function apiCreateReminder(collectionId) {
  var status = apiStatus(collectionId);
  if (!status.missing.length) throw new Error('미제출 대상이 없습니다.');
  return withLock_(function () {
    var c = getCollection_(collectionId);
    var notice = getNotice_(c['공문ID']);
    var body = (getSettings_()['서식_독촉'] || DEFAULT_SETTINGS['서식_독촉'])
      .split('{대상목록}').join(status.missing.join(', '))
      .split('{링크}').join(sheetUrl_(c['파일ID']));
    var id = addMessage_(c['공문ID'], '독촉', c['단위'] === 'staff' ? 'all_staff' : 'homeroom', body);
    return messageView_(findBy_('메시지', '메시지ID', id), notice);
  });
}
