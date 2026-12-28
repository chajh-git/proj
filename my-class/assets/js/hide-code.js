/* ═══════════════════════════════════════════════════════════════
   숨김 버전 공통 규칙 — 갤러리(?view=hide)와 admin '코드 대조표'가 함께 사용
   · 화면 표시만 바꾸는 기능입니다. 보안(암호화) 기능이 아닙니다.
   · 아래 규칙을 바꾸면 학생들의 코드와 숨김 주소가 모두 바뀝니다.
═══════════════════════════════════════════════════════════════ */
"use strict";
(function () {
  /* 학교 폴더명 → 주소에 쓰는 별칭 (?g=). 새 학교는 여기에 추가.
     목록에 없는 학교는 4자리 별칭이 자동으로 만들어짐 */
  const SCHOOL_ALIAS = {
    "school-dd": "K7",
  };

  const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";   // I, L, O 제외
  const DIGITS  = "23456789";                  // 0, 1 제외
  const CHARS   = LETTERS + DIGITS;

  /* 문자열이 같으면 항상 같은 결과 */
  function scramble(text, length, minEach) {
    let h = 2166136261;
    for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    let x = (h >>> 0) || 1;
    const next = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
    for (let i = 0; i < 8; i++) next();
    for (;;) {
      let out = "";
      for (let i = 0; i < length; i++) out += CHARS[next() % CHARS.length];
      const digits = [...out].filter(c => DIGITS.includes(c)).length;
      if (digits >= minEach && length - digits >= minEach) return out;
    }
  }

  /* 학생 코드: 학교 + 학번 (학번이 없는 파일은 파일명) */
  const code  = s => scramble(`${s.school}|${s.id || s.file}`, 6, 2);
  const alias = school => SCHOOL_ALIAS[school] || scramble(`school|${school}`, 4, 1);

  /* 별칭 → 학교 폴더명. 모르는 별칭이면 null */
  const schoolOf = (g, schools) =>
    [...Object.keys(SCHOOL_ALIAS), ...(schools || [])].find(sc => alias(sc) === String(g).toUpperCase()) || null;

  /* 한 학교의 반 목록(["11","12"]) → 버튼 글자.
     한 학년이면 '1반, 2반', 여러 학년이면 'A반, B반' */
  function classLabels(classes) {
    const oneGrade = new Set(classes.map(c => c[0])).size <= 1;
    return new Map(classes.map((c, i) => [c, oneGrade ? `${c[1]}반` : `${String.fromCharCode(65 + i)}반`]));
  }

  window.HideCode = { code, alias, schoolOf, classLabels };
})();
