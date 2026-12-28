/* ═══════════════════════════════════════════════════════════════
   코드 대조표 — 숨김 버전의 6자리 코드 ↔ 학번, 숨김 갤러리 주소
   (규칙: ../assets/js/hide-code.js)
═══════════════════════════════════════════════════════════════ */
"use strict";
(function () {
  const { $, esc } = A;
  let rows = [];

  function filtered() {
    const q = $("cd-q").value.trim().toUpperCase();
    return q ? rows.filter(r => r.join(" ").toUpperCase().includes(q)) : rows;
  }
  function renderTable() {
    const list = filtered();
    $("cd-out").innerHTML = list.length
      ? `<div class="tbl-wrap maxh" style="max-height:560px"><table class="tbl"><thead><tr><th>학교</th><th>학번</th><th>이름</th><th>코드</th><th>제목</th></tr></thead><tbody>${
          list.map(r => `<tr><td>${esc(r[0])}</td><td class="mono">${esc(r[1])}</td><td>${esc(r[2])}</td><td class="mono"><b>${esc(r[3])}</b></td><td>${esc(r[4])}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">${rows.length ? "검색 결과가 없습니다." : "등록된 학생 작품이 없습니다."}</div>`;
  }

  async function show() {
    const year = A.year, Y = await A.loadYear(year);
    if (year !== A.year) return;
    $("cd-y").textContent = `${year}학년도`;
    if (A.isLegacy(year)) {
      rows = []; $("cd-links").innerHTML = "";
      $("cd-out").innerHTML = `<div class="empty">${esc(year)}학년도 갤러리에는 숨김 버전이 없습니다.</div>`;
      return;
    }
    const base = A.publicUrl(`${year}/${A.PAGE}/`) + "?view=hide";
    const links = [["전체 (모든 학교)", base], ...Y.schools.map(sc => [`${A.schoolLabel(sc)} 학교`, `${base}&g=${HideCode.alias(sc)}`])];
    $("cd-links").innerHTML = `<div class="tbl-wrap"><table class="tbl"><tbody>${links.map(([n, u]) =>
      `<tr><td>${esc(n)}</td><td class="mono" style="word-break:break-all"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></td>
       <td><button class="sm" type="button" data-url="${esc(u)}">복사</button></td></tr>`).join("")}</tbody></table></div>`;
    rows = Y.students
      .map(s => [A.schoolLabel(s.school), s.id || "-", s.name, HideCode.code(s), s.title])
      .sort((a, b) => A.cmp(a[0], b[0]) || A.cmp(a[1], b[1]));
    renderTable();
  }

  function csv() {
    const cell = v => { let t = String(v); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
    const text = [["학교", "학번", "이름", "코드", "제목"], ...filtered()].map(r => r.map(cell).join(",")).join("\r\n");
    A.download(`codes_${A.year}.csv`, "\ufeff" + text, "text/csv;charset=utf-8");
  }

  A.registerTab({
    id: "codes", icon: "🔑", title: "코드 대조표",
    init(p) {
      p.innerHTML = `<div class="pane-head"><h2>코드 대조표 <span id="cd-y" class="tag"></span></h2></div>
      <div class="panel"><h2>숨김 갤러리 주소</h2><div id="cd-links"></div></div>
      <div class="panel"><h2>학번 ↔ 코드</h2>
        <div class="row" style="gap:8px;margin-bottom:10px"><input id="cd-q" type="text" placeholder="학번·코드·제목 검색" style="max-width:240px" aria-label="검색"><button id="cd-csv" class="sm" type="button">CSV 저장</button></div>
        <div id="cd-out"></div></div>`;
      $("cd-q").addEventListener("input", renderTable);
      $("cd-csv").addEventListener("click", csv);
      p.addEventListener("click", e => { const b = e.target.closest("[data-url]"); if (b) A.copy(b.dataset.url); });
    },
    show,
  });
})();
