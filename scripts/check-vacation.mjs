import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { readFileSync } from "node:fs";

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
try {
  const rules = await server.ssrLoadModule("/src/vacationRules.ts");
  const { termWeeks, dayState, blockedReason, warnings, warningText, warningsOn, vacationSummary, pickVacation, longDay } = rules;
  const { monthWeeks, monthRange, monthDates, monthDefaultDay, monthLabel, termOf, displayOf, autoNotes, noteLine, cellNote, rangeWarnings, blockedOn, NOTE_LIMIT, shortName } = rules;
  const { VacationBoard, VacationEmpty } = await server.ssrLoadModule("/src/Vacation.tsx");
  const { MonthBoard, NoteEditor } = await server.ssrLoadModule("/src/ScheduleMonth.tsx");
  const { default: Schedule, SemesterBoard, DayTrack, ShiftEditor, copyNotice, useShiftDrag } = await server.ssrLoadModule("/src/Schedule.tsx");
  const { NoticeContext } = await server.ssrLoadModule("/src/ui.tsx");
  const { readSubHash, subHashOf } = await server.ssrLoadModule("/src/App.tsx");
  const { default: More } = await server.ssrLoadModule("/src/More.tsx");
  const { TermsView, termSub, shiftCountNotice, SEASONS, defaultSeason, parseTermName } = await server.ssrLoadModule("/src/Terms.tsx");

  // 가상 데이터: 2026 겨울방학, 국가근로 2/12까지, 휴일 12/25·1/1
  const term = { id: 2, name: "2026 겨울방학", kind: "vacation", start_date: "2026-12-22", end_date: "2027-02-26", national_end_date: "2027-02-12", display_start: 540, display_end: 1020 };
  const semester = { id: 1, name: "2026 2학기", kind: "semester", start_date: "2026-09-01", end_date: "2026-12-21", national_end_date: null, display_start: 540, display_end: 1320 };
  const summerTerm = () => ({ ...term, id: 3, name: "2027 여름방학", start_date: "2027-06-21", end_date: "2027-08-27", national_end_date: null });
  const holidays = [{ id: 1, day: "2026-12-25", name: "성탄절" }, { id: 2, day: "2027-01-01", name: "신정" }];
  const staff = [
    { id: 1, name: "김가", phone: "", active: 1, work_type: "national" },
    { id: 2, name: "이나", phone: "", active: 1, work_type: "service4" },
    { id: 3, name: "박다", phone: "", active: 1, work_type: "service6" },
    { id: 4, name: "최라", phone: "", active: 1, work_type: null },
  ];
  let id = 1;
  const shift = (staff_id, day, start, end, role = "general") => ({ id: id++, staff_id, day, start, end, role });

  // termWeeks: 10주, 1주차는 12/21(월) 주, 마지막은 2/22 주
  const weeks = termWeeks(term);
  assert.equal(weeks.length, 10);
  assert.deepEqual(weeks[0], { index: 1, monday: "2026-12-21", dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"] });
  assert.equal(weeks[9].monday, "2027-02-22");

  // dayState: 기간 밖, 휴일, 종료일 당일 open, 다음 날부터 national-ended, 종료일 없으면 없음
  assert.deepEqual(dayState("2026-12-21", term, holidays), { kind: "out" });
  assert.deepEqual(dayState("2026-12-25", term, holidays), { kind: "holiday", name: "성탄절" });
  assert.deepEqual(dayState("2027-02-12", term, holidays), { kind: "open" });
  assert.deepEqual(dayState("2027-02-15", term, holidays), { kind: "national-ended" });
  assert.deepEqual(dayState("2027-02-15", { ...term, national_end_date: null }, holidays), { kind: "open" });
  assert.equal(longDay("2026-12-22"), "12월 22일(화)");

  // 넣을 수 없는 날: 휴일은 누구나, 종료 후는 국가근로만(서버 문구와 같다)
  assert.equal(blockedReason(staff[0], "2027-02-15", term, holidays), "국가근로 종료일(2027-02-12) 이후에는 국가근로 학생을 배정할 수 없습니다.");
  assert.equal(blockedReason(staff[0], "2027-02-12", term, holidays), null);
  assert.equal(blockedReason(staff[2], "2027-02-15", term, holidays), null);
  assert.equal(blockedReason(staff[2], "2026-12-25", term, holidays), "휴일(성탄절)에는 근무를 넣을 수 없습니다.");

  // 경고
  const work = [
    { staff_id: 1, name: "김가", work_type: "national", period_start: "2026-09-01", period_end: "2027-02-12", prior_minutes: 5280, days: [{ day: "2026-11-30", minutes: 240 }, { day: "2026-12-22", minutes: 480 }] },
    { staff_id: 2, name: "이나", work_type: "service4", period_start: "2026-09-01", period_end: "2026-12-31", prior_minutes: 0, days: [] },
    { staff_id: 3, name: "박다", work_type: "service6", period_start: "2026-09-01", period_end: "2027-02-28", prior_minutes: 24000, days: [{ day: "2026-10-01", minutes: 240 }] },
    { staff_id: 4, name: "최라", work_type: null, period_start: "2026-09-01", period_end: "2027-02-28", prior_minutes: 0, days: [] },
  ];
  const crowd = [1, 2, 3, 4].map((person) => shift(person, "2027-01-05", 600, 630));
  const long = shift(1, "2027-01-06", 540, 1050); // 8.5시간
  const week41 = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"].map((day) => shift(1, day, 540, 1020)).concat(shift(1, "2027-01-15", 540, 1080));
  const service45 = ["2027-01-18", "2027-01-19", "2027-01-20", "2027-01-21", "2027-01-22"].map((day) => shift(3, day, 540, 1080));
  const onHoliday = shift(2, "2026-12-25", 540, 720);
  const ended = shift(1, "2027-02-15", 540, 720);
  const afterPeriod = shift(2, "2027-01-04", 540, 720);
  const all = [...crowd, long, ...week41, ...service45, onHoliday, ended, afterPeriod];
  const list = warnings(all, term, holidays, staff, work);
  const kinds = (kind) => list.filter((warning) => warning.kind === kind);
  // 인원 경고는 없다(사용자 결정): 같은 시간 4명이어도 경고 없음
  assert.ok(!list.some((warning) => warning.kind === "crowd"));
  assert.deepEqual(warnings(crowd, term, holidays, staff, work).map((warning) => warning.kind), ["period-ended"]); // 근로 기간 종료만 남는다
  assert.deepEqual(kinds("national-day").map((warning) => [warning.date, warning.minutes]), [["2027-01-06", 510], ["2027-01-15", 540]]);
  assert.deepEqual(kinds("national-week"), [{ kind: "national-week", date: "2027-01-11", staff_id: 1, minutes: 2460 }]);
  assert.ok(!list.some((warning) => warning.staff_id === 3 && warning.kind.startsWith("national"))); // 봉사장학 주 45시간은 경고 없음
  assert.deepEqual(kinds("holiday").map((warning) => [warning.date, warning.staff_id, warning.name]), [["2026-12-25", 2, "성탄절"]]);
  assert.deepEqual(kinds("national-ended").map((warning) => [warning.date, warning.staff_id]), [["2027-02-15", 1]]);
  assert.deepEqual(kinds("period-ended").map((warning) => [warning.date, warning.staff_id]), [["2027-01-04", 2], ["2027-01-05", 2]]);
  // 하루 최소 2명 경고는 없다(사용자 결정): 1명뿐인 날도 경고 없음
  assert.deepEqual(warnings([shift(3, "2027-01-26", 540, 600)], term, holidays, staff, work), []);
  // 기간 밖(12/21) 근무는 기간 경고에서 빠진다
  assert.deepEqual(warnings([1, 2, 3, 4].map((person) => shift(person, "2026-12-21", 600, 630)), term, holidays, staff, work), []);
  const name = (who) => staff.find((person) => person.id === who).name;
  assert.equal(warningText(kinds("national-day")[0], name), "김가 하루 8.5시간 (국가근로 8시간까지)");
  assert.equal(warningText(kinds("national-week")[0], name), "김가 이번 주 41시간 (국가근로 40시간까지)");
  assert.equal(warningText(kinds("holiday")[0], name), "휴일(성탄절)에 이나 근무가 있어요. 지워 주세요.");
  assert.equal(warningText(kinds("period-ended")[0], name), "이나 근로 기간 종료(12.31) 후 근무예요");
  assert.deepEqual(warningsOn(list, "2027-01-13").map((warning) => warning.kind), ["national-week"]);

  // 잔여: 최대 − (조정 + 근로 기간 시작 ~ 방학 시작 전일). 방학 배정은 기간 안 shifts만. 미지정은 계산하지 않는다
  const summary = vacationSummary(work, [shift(1, "2026-12-22", 540, 1020), shift(1, "2026-12-23", 540, 720), shift(1, "2026-12-21", 540, 720), shift(3, "2027-02-26", 540, 600)], term);
  assert.deepEqual(summary[0], { staff_id: 1, name: "김가", work_type: "national", period_start: "2026-09-01", period_end: "2027-02-12", limit: 400, before: 308, assigned: 11, after: 297 });
  assert.deepEqual([summary[2].limit, summary[2].before, summary[2].assigned, summary[2].after], [480, 76, 1, 75]);
  assert.deepEqual([summary[3].limit, summary[3].before, summary[3].after], [null, null, null]);
  const negative = vacationSummary([{ ...work[0], prior_minutes: 24000 }], [shift(1, "2026-12-22", 540, 720)], term)[0];
  assert.deepEqual([negative.before, negative.after], [-4, -7]);

  // 기본 방학: 오늘이 속한 방학 → 다가오는 방학 → 가장 최근 방학
  const summer = { ...term, id: 3, name: "2027 여름방학", start_date: "2027-06-21", end_date: "2027-08-27" };
  assert.equal(pickVacation([semester, term, summer], "2026-12-22").id, 2);
  assert.equal(pickVacation([semester, term, summer], "2027-03-02").id, 3);
  assert.equal(pickVacation([semester, term, summer], "2027-09-01").id, 3);
  assert.equal(pickVacation([semester], "2026-12-22"), null);

  // 확정표 붙여넣기 알림
  assert.equal(copyNotice({ ok: true, count: 10, skipped: 0, holiday_skipped: 2, national_skipped: 1 }), "10개 확정 근무를 주간표에 붙여넣었어요. 휴일 2개, 국가근로 종료 후 1개는 건너뛰었어요.");
  assert.equal(copyNotice({ ok: true, count: 3, skipped: 1 }), "3개 확정 근무를 주간표에 붙여넣었어요. 퇴직한 근무자의 근무 1개는 제외했어요.");

  // 주간표 휴일: 회색 칸 + "휴무(이름)", 빈 칸 추가 없음
  const weekly = renderToStaticMarkup(createElement(DayTrack, { date: "2026-12-25", shifts: [], staff, changed: new Set(), holiday: "성탄절", onAdd: () => {} }));
  assert.match(weekly, /class="sch-day is-holiday" aria-label="2026-12-25 금요일 · 휴무\(성탄절\)"/);
  assert.match(weekly, /sch-empty">휴무\(성탄절\)</);
  assert.doesNotMatch(weekly, /can-add/);
  assert.match(renderToStaticMarkup(createElement(DayTrack, { date: "2026-12-24", shifts: [], staff, changed: new Set(), onAdd: () => {} })), /sch-track can-add/);

  // ---------- 월간: 달 범위 ----------
  const dec = monthWeeks("2026-12");
  assert.equal(dec.length, 5);
  assert.deepEqual(dec[0], ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  assert.deepEqual(dec[4], ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.deepEqual(monthRange("2026-12"), { from: "2026-11-30", to: "2027-01-01" });
  // 1일이 토요일인 달은 앞 주(그 달 평일 없음)를 뺀다
  assert.equal(monthWeeks("2026-08")[0][0], "2026-08-03");
  assert.deepEqual(monthRange("2026-08"), { from: "2026-08-03", to: "2026-09-04" });
  assert.equal(monthDates("2026-12").length, 23);
  assert.equal(monthDefaultDay("2026-12", "2026-12-23"), "2026-12-23");
  assert.equal(monthDefaultDay("2026-12", "2026-12-26"), "2026-12-28"); // 토요일이면 다음 평일
  assert.equal(monthDefaultDay("2027-01", "2027-01-31"), "2027-01-29"); // 남은 평일이 없으면 마지막 평일
  assert.equal(monthDefaultDay("2027-01", "2026-12-23"), "2027-01-01"); // 다른 달은 첫 평일
  assert.equal(monthLabel("2027-01"), "2027년 1월");
  // 기간 이름: 연도 + 학기(1학기/2학기) 또는 방학(여름방학/겨울방학)
  assert.deepEqual(SEASONS, { semester: ["1학기", "2학기"], vacation: ["여름방학", "겨울방학"] });
  assert.equal(defaultSeason("vacation", "2026-12-23"), "겨울방학");
  assert.equal(defaultSeason("vacation", "2027-06-01"), "여름방학");
  assert.equal(defaultSeason("semester", "2027-03-02"), "1학기");
  assert.equal(defaultSeason("semester", "2026-09-01"), "2학기");
  assert.deepEqual(parseTermName("2026 2학기"), { year: 2026, season: "2학기" });
  assert.deepEqual(parseTermName("2026 겨울방학"), { year: 2026, season: "겨울방학" });
  assert.equal(parseTermName("2026 가을학기"), null);
  // 시간표 칸·블록 이름: 성을 빼고 두 글자
  assert.equal(shortName("이나래"), "나래");
  assert.equal(shortName("남궁민수"), "민수");
  assert.equal(shortName("김가"), "김가");
  assert.equal(shortName("Alex"), "Alex");

  // ---------- 자동 일정·기간 밖 날짜 ----------
  const both = [semester, term];
  assert.deepEqual(autoNotes("2026-12-22", both, holidays), ["2026 겨울방학 시작"]);
  assert.deepEqual(autoNotes("2026-12-21", both, holidays), ["2026 2학기 끝"]);
  assert.deepEqual(autoNotes("2026-12-25", both, holidays), ["성탄절"]);
  assert.deepEqual(autoNotes("2027-02-12", both, holidays), []); // 국가근로 종료일 당일은 일정 없음
  assert.deepEqual(autoNotes("2027-02-15", both, holidays), ["국가근로 종료"]);
  assert.deepEqual(autoNotes("2027-02-26", both, holidays), ["국가근로 종료", "2026 겨울방학 끝"]);
  assert.deepEqual(autoNotes("2027-03-02", both, holidays), []); // 기간 밖
  assert.deepEqual(autoNotes("2027-03-01", both, [{ id: 9, day: "2027-03-01", name: "삼일절" }]), ["삼일절"]); // 기간 밖 휴일
  // 시작일·종료일이 주말이면 첫·마지막 평일에 단다
  const weekendTerm = { ...summerTerm(), start_date: "2027-06-19", end_date: "2027-08-29" };
  assert.deepEqual(autoNotes("2027-06-21", [weekendTerm], []), ["2027 여름방학 시작"]);
  assert.deepEqual(autoNotes("2027-08-27", [weekendTerm], []), ["2027 여름방학 끝"]);
  // 한 줄 결합: 자동 일정 뒤에 관리자 일정
  assert.equal(noteLine("2027-02-26", both, holidays, "서가 점검"), "국가근로 종료 · 2026 겨울방학 끝 · 서가 점검");
  assert.equal(noteLine("2027-03-02", both, holidays, " 서가 점검 "), "서가 점검");
  assert.equal(noteLine("2027-03-02", [], [], null), "");
  // 칸에는 기간 이름의 연도만 빼고 보여준다(관리자 일정의 연도는 그대로)
  assert.equal(cellNote("국가근로 종료 · 2026 겨울방학 끝 · 서가 점검"), "국가근로 종료 · 겨울방학 끝 · 서가 점검");
  assert.equal(cellNote("2026 2학기 끝"), "2학기 끝");
  assert.equal(cellNote("2026 신간 정리"), "2026 신간 정리");
  assert.equal(NOTE_LIMIT, 20);
  assert.equal(termOf("2027-03-02", both), null);
  assert.equal(termOf("2026-12-21", both).id, 1);
  assert.deepEqual(displayOf("2026-12-22", both), [540, 1020]);
  assert.deepEqual(displayOf("2027-03-02", both), [540, 1320]); // 기간 밖은 09~22시
  assert.deepEqual(displayOf("2027-03-02", []), [540, 1320]);
  assert.equal(blockedOn(staff[0], "2027-02-15", both, holidays), "국가근로 종료일(2027-02-12) 이후에는 국가근로 학생을 배정할 수 없습니다.");
  assert.equal(blockedOn(staff[0], "2027-03-02", both, holidays), null);
  assert.equal(blockedOn(staff[2], "2027-03-01", both, [{ id: 9, day: "2027-03-01", name: "삼일절" }]), "휴일(삼일절)에는 근무를 넣을 수 없습니다.");

  // 범위 경고: 학기·방학 경계에 걸친 주 40시간은 한 번만, 기간 밖 날짜도 휴일 근무를 센다(인원 경고는 없음)
  const border = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"].map((day) => shift(1, day, 540, 1140)); // 10시간씩 4일
  const outCrowd = [1, 2, 3, 4].map((person) => shift(person, "2027-03-02", 600, 630));
  const outHoliday = shift(3, "2027-03-01", 540, 600);
  const ranged = rangeWarnings([...border, ...outCrowd, outHoliday], "2026-12-21", "2027-03-05", both, [...holidays, { id: 9, day: "2027-03-01", name: "삼일절" }], staff, work);
  assert.deepEqual(ranged.filter((warning) => warning.kind === "national-week"), []); // 딱 40시간은 경고 없음
  const borderWeek = rangeWarnings([...border, shift(1, "2026-12-24", 1140, 1200)], "2026-12-21", "2026-12-25", both, holidays, staff, work);
  assert.equal(borderWeek.filter((warning) => warning.kind === "national-week").length, 1);
  assert.equal(borderWeek.filter((warning) => warning.kind === "national-day").length, 4);
  assert.deepEqual(ranged.filter((warning) => warning.kind === "crowd"), []);
  assert.deepEqual(ranged.filter((warning) => warning.kind === "holiday").map((warning) => warning.date), ["2027-03-01"]);
  assert.deepEqual(rangeWarnings([shift(3, "2027-03-02", 540, 600)], "2027-03-01", "2027-03-05", [], [], staff), []);

  // ---------- 월간 시간표 화면 ----------
  const monthShifts = [
    shift(1, "2026-12-21", 540, 720, "desk"), shift(1, "2026-12-22", 540, 720), shift(2, "2026-12-22", 780, 1020),
    shift(3, "2026-12-24", 540, 600), shift(2, "2026-12-25", 540, 720),
  ];
  const notes = [{ day: "2026-12-24", text: "서가 점검" }];
  const month = (role, { selected = "2026-12-22", monthKey = "2026-12", termList = both, data = { from: "2026-11-30", to: "2027-01-01", staff, shifts: monthShifts, holidays, notes }, today = "2026-12-22" } = {}) =>
    renderToStaticMarkup(createElement(MonthBoard, {
      user: { id: 1, username: "serial", role }, month: monthKey, selected, today,
      range: { data, refresh: async () => {} }, terms: { data: { terms: termList }, refresh: async () => {} }, work: { data: { staff: work }, refresh: async () => {} },
      onMonth() {}, onSelect() {}, onMode() {}, onPage() {}, onTerms() {},
    }));
  const monthAdmin = month("admin");
  assert.match(monthAdmin, /<h1 class="page-top-title">시간표<\/h1>/);
  // 학기·방학은 세그먼트가 아니라 [월간|주간] 옆 작은 버튼으로 여는 하위 페이지
  assert.doesNotMatch(monthAdmin, /aria-label="시간표 화면"/);
  assert.match(monthAdmin, /aria-label="시간표 보기">[\s\S]*?<\/div><span class="sch-actions-break" aria-hidden="true"><\/span><button type="button" class="btn small sch-page-link">학기<\/button><button type="button" class="btn small sch-page-link">방학<\/button>/);
  assert.match(month("viewer"), /<span class="sch-actions-break" aria-hidden="true"><\/span><button type="button" class="btn small sch-page-link">학기<\/button><button type="button" class="btn small sch-page-link">방학<\/button>/);
  assert.match(monthAdmin, /aria-label="시간표 보기"><button type="button" aria-pressed="true">월간<\/button><button type="button" aria-pressed="false">주간<\/button>/);
  assert.match(monthAdmin, /aria-label="이전 달"[\s\S]*?<strong class="sch-title" aria-live="polite">2026년 12월<\/strong>[\s\S]*?aria-label="다음 달"/);
  assert.doesNotMatch(monthAdmin, /이번 달로/);
  assert.match(month("admin", { today: "2027-01-04" }), /이번 달로/);
  assert.match(monthAdmin, /admin-menu[\s\S]*근무 추가[\s\S]*일정 추가[\s\S]*기간·휴일 관리/);
  assert.match(monthAdmin, /page-top-lower">날짜를 누르면 오른쪽에서 그날을 고쳐요\. 빈 곳을 누르면 근무 추가, 근무를 누르면 수정, 위·아래 끝을 끌면 길이, 블록을 끌면 시간을 바꿔요\.</);
  // 인원 수 표시 없음(칸의 "N명", 패널의 "N명 · M시간"), "비고"·"고른 날" 문구 없음
  assert.doesNotMatch(monthAdmin, /\d명|비고|고른 날|메모/);
  assert.match(monthAdmin, /강조할 근무자 선택 \(여러 명\)/);
  // 다른 달 날짜는 흐리게(내용 없음, 누를 수 없음)
  assert.match(monthAdmin, /<span class="vac-cell is-outside" aria-hidden="true"><span class="vac-cell-top"><strong>11\.30<\/strong><\/span><\/span>/);
  assert.match(monthAdmin, /<span class="vac-cell is-outside" aria-hidden="true"><span class="vac-cell-top"><strong>1\.01<\/strong>/);
  // 학기 날짜(12/21)는 회색이 아니고 근무·일정이 보인다. 기간 밖 회색 처리 없음
  assert.match(monthAdmin, /<button type="button" class="vac-cell is-past" aria-pressed="false" aria-label="12월 21일\(월\) · 2026 2학기 끝 · 근무 김가"><span class="vac-cell-top"><strong>21<\/strong><span class="vac-note" title="2026 2학기 끝" aria-hidden="true">2학기 끝<\/span><\/span><span class="vac-names" aria-hidden="true"><span class="vac-name">김가<\/span><\/span><\/button>/);
  assert.match(monthAdmin, /class="vac-cell is-selected is-today" aria-pressed="true" aria-label="12월 22일\(화\) 오늘 · 2026 겨울방학 시작 · 근무 김가, 이나"[\s\S]*?vac-note" title="2026 겨울방학 시작"[^>]*>겨울방학 시작<\/span><\/span><span class="vac-names" aria-hidden="true"><span class="vac-name">김가<\/span><span class="vac-name">이나<\/span>/);
  assert.match(monthAdmin, /aria-label="12월 24일\(목\) · 서가 점검 · 근무 박다"[\s\S]*?class="vac-note" title="서가 점검"/);
  // 휴일: 회색 + 휴일 이름 일정, 남은 근무는 경고(칸에는 인원 대신 경고 수만)
  assert.match(monthAdmin, /class="vac-cell is-closed is-warn" aria-pressed="false" aria-label="12월 25일\(금\) · 성탄절 · 근무 이나 · 경고 1개"><span class="vac-cell-top"><strong>25<\/strong><span class="vac-tag" aria-hidden="true">경고 1<\/span><span class="vac-note" title="성탄절"/);
  // 지난 날(회색 블록)은 오늘 전까지만: 12/1~21 평일 15일
  assert.equal((monthAdmin.match(/class="vac-cell[^"]* is-past"/g) ?? []).length, 15);
  assert.doesNotMatch(monthAdmin, /is-today[^"]* is-past/);
  assert.equal((monthAdmin.match(/class="vac-tag"/g) ?? []).length, 1);
  assert.equal((monthAdmin.match(/is-closed/g) ?? []).length, 1);
  // 하루 패널: 기간 이름만(고른 날 문구 없음), 근무 시간 합·인원 없음, 그날 기간의 표시 시간대(방학 9~17시 = 16칸), 일정 전체, 관리자 일정 추가
  assert.match(monthAdmin, /<div class="vac-day-head"><span class="vac-day-upper">2026 겨울방학<\/span><h2 id="month-day-title">12월 22일\(화\)<\/h2><\/div>/);
  assert.doesNotMatch(monthAdmin, /근무 \d+(\.\d)?시간/);
  assert.match(monthAdmin, /list-row vac-note-row[\s\S]*?list-row-title">일정<\/span><span class="list-row-sub">2026 겨울방학 시작<\/span>[\s\S]*?class="text-btn">일정 추가<\/button>/);
  assert.match(monthAdmin, /sch-board is-single vac-board" style="--slots:16"/);
  assert.match(monthAdmin, /sch-track can-add/);
  assert.match(monthAdmin, /aria-label="김가 · 09:00–12:00 · 대기 · 근무 수정"/);
  // 하루 패널도 주간표처럼 끌어서 옮기기(is-movable)·위아래 끝 길이 조절(sch-handle)이 된다
  assert.match(monthAdmin, /class="sch-block is-standby is-editable is-movable"[^>]*aria-label="김가 · 09:00–12:00 · 대기 · 근무 수정"><strong>김가<\/strong><small>09:00–12:00<\/small><span class="sch-handle start" aria-hidden="true"><\/span><span class="sch-handle end" aria-hidden="true"><\/span><\/button>/);
  assert.match(monthAdmin, /class="btn primary large">근무 추가</);
  // 방학 페이지의 두 표는 월간 화면에 없다
  assert.doesNotMatch(monthAdmin, /vac-table|근로학생별 방학 시간|근로 유형별 근로 기준/);
  // 학기 날짜를 고르면 학기 표시 시간대(9~22시 = 26칸)
  assert.match(month("admin", { selected: "2026-12-21" }), /<span class="vac-day-upper">2026 2학기<\/span>[\s\S]*?--slots:26/);
  // 일정이 있는 날: 일정 행에 표시, "일정 수정"(관리 메뉴도)
  const memoDay = month("admin", { selected: "2026-12-24" });
  assert.match(memoDay, /list-row-sub">서가 점검<\/span>[\s\S]*?class="text-btn">일정 수정<\/button>/);
  assert.match(memoDay, /admin-menu[\s\S]*>일정 수정<\/button>[\s\S]*기간·휴일 관리/);
  // 휴일을 고르면 남은 근무는 규칙 위반 + 경고, 추가 없음
  const monthHoliday = month("admin", { selected: "2026-12-25" });
  assert.match(monthHoliday, /list-row-sub">성탄절</);
  // 휴일에 남은 근무는 수정·삭제만(끌기 없음)
  assert.match(monthHoliday, /sch-block is-standby is-changed is-editable"[^>]*aria-label="이나 · 09:00–12:00 · 대기 · 규칙 위반 · 근무 수정"><strong>이나<\/strong><small>09:00–12:00<\/small><\/button>/);
  assert.match(monthHoliday, /<ul class="vac-warn" aria-label="경고"><li>휴일\(성탄절\)에 이나 근무가 있어요. 지워 주세요.<\/li><\/ul>/);
  assert.doesNotMatch(monthHoliday, /can-add|btn primary large/);
  assert.match(month("admin", { selected: "2026-12-25", data: { from: "2026-11-30", to: "2027-01-01", staff, shifts: [], holidays, notes } }), /<div class="vac-closed"><strong>근무 없음<\/strong><span>성탄절<\/span><\/div>/);
  // 보기 전용: 편집·일정 추가·관리 메뉴 없음, 이름표·일정은 보인다
  const monthViewer = month("viewer");
  assert.doesNotMatch(monthViewer, /can-add|근무 추가|관리 메뉴|is-editable|is-movable|sch-handle|일정 추가|일정 수정|기간·휴일 관리|page-top-lower/);
  assert.match(monthViewer, /vac-name">김가</);
  assert.match(monthViewer, /list-row-title">일정</);
  // 2월: 국가근로 종료 후 날짜는 테두리 + 매일 일정, 긴 일정은 title에 전체(칸에서는 말줄임)
  const feb = month("admin", { monthKey: "2027-02", selected: "2027-02-26", today: "2027-02-26", data: { from: "2027-02-01", to: "2027-02-26", staff, shifts: [], holidays: [], notes: [{ day: "2027-02-26", text: "서가 점검" }] } });
  assert.match(feb, /class="vac-cell is-past" aria-pressed="false" aria-label="2월 12일\(금\)"/);
  assert.match(feb, /class="vac-cell is-ended is-past" aria-pressed="false" aria-label="2월 15일\(월\) · 국가근로 종료"[\s\S]*?class="vac-note" title="국가근로 종료"/);
  assert.match(feb, /class="vac-note" title="국가근로 종료 · 2026 겨울방학 끝 · 서가 점검" aria-hidden="true">국가근로 종료 · 겨울방학 끝 · 서가 점검<\/span>/);
  assert.match(feb, /list-row-sub">국가근로 종료 · 2026 겨울방학 끝 · 서가 점검</);
  // 등록된 기간이 없어도 달력이 동작한다: 회색 없음, 09~22시, 일정 없음
  const bare = month("admin", { monthKey: "2027-03", selected: "2027-03-02", today: "2027-03-02", termList: [], data: { from: "2027-03-01", to: "2027-04-02", staff, shifts: [shift(3, "2027-03-02", 540, 600)], holidays: [] } });
  assert.doesNotMatch(bare, /is-closed|vac-note"/);
  assert.match(bare, /<div class="vac-day-head"><h2 id="month-day-title">3월 2일\(화\)<\/h2>/); // 기간 밖 날짜는 위 줄 없음
  assert.doesNotMatch(bare, /vac-day-upper/);
  assert.match(bare, /list-row-sub">없음</);
  assert.match(bare, /--slots:26/);
  assert.match(bare, /aria-label="박다 · 09:00–10:00 · 대기 · 근무 수정"/);

  // 근무 추가 창: 주간과 같이 날짜 칸 하나만(주차별 날짜 버튼 없음). 국가근로 종료 뒤에는 국가근로 학생만 막고, 휴일은 저장할 때 막는다
  const adding = (day, vacation) => renderToStaticMarkup(createElement(ShiftEditor, {
    week: { week: day, staff, shifts: [] }, draft: { day, start: 540, end: 600 }, vacation, onClose() {}, onSaved: async () => {},
  }));
  const dateField = (markup) => markup.match(/<label[^>]*>날짜[\s\S]*?<\/label>/)?.[0];
  const monthRules = { blocked: (person, day) => blockedOn(person, day, both, holidays), from: 540, to: 1020 };
  const monthAdd = adding("2026-12-22", monthRules);
  assert.match(dateField(monthAdd), /<input type="date" required="" name="day" value="2026-12-22"\/>/);
  assert.equal(dateField(monthAdd), dateField(adding("2026-12-22")));
  assert.doesNotMatch(monthAdd, /type="checkbox"|\d주|여러 날/);
  assert.doesNotMatch(monthAdd, /disabled=""/);
  assert.equal((adding("2027-02-15", monthRules).match(/<option[^>]*disabled=""[^>]*>[^<]*\(국가근로 종료\)/g) ?? []).length, staff.filter((person) => person.active && person.work_type === "national").length);
  assert.doesNotMatch(adding("2026-12-25", monthRules), /disabled=""/);

  // 일정 편집 창: 20자 제한, 글자 수, 있으면 삭제
  const noteEdit = renderToStaticMarkup(createElement(NoteEditor, { day: "2026-12-24", text: "서가 점검", onClose() {}, onSaved: async () => {} }));
  assert.match(noteEdit, /<h2 id="[^"]+">12월 24일\(목\) 일정 수정<\/h2>/);
  assert.match(noteEdit, />일정<input/);
  assert.match(noteEdit, /5\/20자 · 날짜 칸에는 휴일·기간 일정 뒤에 한 줄로 보여요\./);
  assert.doesNotMatch(noteEdit, /비고|메모/);
  assert.match(noteEdit, /<input required="" maxLength="20"[^>]*name="text" value="서가 점검"\/>/);
  assert.match(noteEdit, /5\/20자/);
  assert.match(noteEdit, />삭제</);
  const noteNew = renderToStaticMarkup(createElement(NoteEditor, { day: "2026-12-23", text: null, onClose() {}, onSaved: async () => {} }));
  assert.match(noteNew, /0\/20자/);
  assert.match(noteNew, /12월 23일\(수\) 일정 추가<\/h2>/);
  assert.doesNotMatch(noteNew, />삭제</);

  // ---------- 주간 시간표: 확정표 보기는 빠지고, 관리 메뉴에 확정표대로 채우기 ----------
  const weekPage = (role) => renderToStaticMarkup(createElement(Schedule, { user: { id: 1, username: "serial", role } }));
  const weeklyAdmin = weekPage("admin");
  assert.match(weeklyAdmin, /aria-label="시간표 보기"><button type="button" aria-pressed="false">월간<\/button><button type="button" aria-pressed="true">주간<\/button>/);
  assert.doesNotMatch(weeklyAdmin, /aria-label="시간표 화면"/);
  assert.match(weeklyAdmin, /aria-label="시간표 보기">[\s\S]*?<\/div><span class="sch-actions-break" aria-hidden="true"><\/span><button type="button" class="btn small sch-page-link">학기<\/button><button type="button" class="btn small sch-page-link">방학<\/button>/);
  assert.match(weeklyAdmin, /주간표에 근무 추가[\s\S]*확정표대로 채우기[\s\S]*기간·휴일 관리/);
  assert.doesNotMatch(weeklyAdmin, />확정표<\/button>|확정표에 근무 추가|이번 주 근무 시간|학기당 근무 시간/);
  assert.doesNotMatch(weekPage("viewer"), /관리 메뉴|확정표대로 채우기/);

  // ---------- 학기: 확정표 + 확정표 기준 주당 근무 시간(조정값) + 학기당 근무 시간 ----------
  const table = { saved: true, staff, shifts: [{ id: 1, staff_id: 1, weekday: 1, start: 540, end: 720, role: "desk" }, { id: 2, staff_id: 2, weekday: 3, start: 780, end: 900, role: "general" }] };
  const semesterPage = (role, data = table) => renderToStaticMarkup(createElement(SemesterBoard, {
    user: { id: 1, username: "serial", role }, week: "2026-12-21", today: "2026-12-22",
    table: { data, refresh: async () => {} },
    hours: { data: { overrides: [{ staff_id: 3, total_minutes: 600, desk_minutes: 300, opens: 1, closes: 2 }] }, refresh: async () => {} },
    work: { data: { staff: work }, refresh: async () => {} },
    current: { data: { week: "2026-12-21", staff, shifts: [] }, refresh: async () => {} },
    onTerms() {}, onBack() {},
  }));
  const semAdmin = semesterPage("admin");
  // 시간표 탭의 하위 페이지: 뒤로가기(시간표) + 자기 제목
  assert.match(semAdmin, /<section class="view schedule-workspace" aria-label="학기"><button type="button" class="hours-back"><svg[\s\S]*?<\/svg>시간표<\/button><header class="page-top"><div class="page-top-text"><h1 class="page-top-title">학기<\/h1><p class="page-top-lower">매주 기본이 되는 확정표예요\./);
  assert.doesNotMatch(semAdmin, /aria-label="시간표 화면"|aria-pressed|sch-page-link|sch-actions-break/);
  assert.doesNotMatch(semAdmin, /aria-label="시간표 보기"/);
  assert.match(semAdmin, /<strong class="sch-title">확정표<\/strong>/);
  assert.match(semAdmin, /aria-label="김가 · 09:00–12:00 · 데스크 · 확정 근무 수정"/);
  assert.match(semAdmin, /sch-track can-add/);
  assert.match(semAdmin, /확정표에 근무 추가[\s\S]*기간·휴일 관리/);
  assert.match(semAdmin, /<h2 id="sch-hours-title">확정표 기준 주당 근무 시간<\/h2>/);
  assert.match(semAdmin, /김가<\/span><span class="list-row-sub">데스크 3시간 · 대기 0시간 · 오픈 1회 · 마감 0회<\/span>/);
  assert.match(semAdmin, /박다<span class="sch-adjusted"><span class="tds-badge c-grey">조정됨<\/span><\/span><\/span><span class="list-row-sub">데스크 5시간 · 대기 5시간 · 오픈 1회 · 마감 2회/);
  assert.match(semAdmin, /학기당 근무 시간[\s\S]*href="#hours\/1"/);
  const semViewer = semesterPage("viewer");
  assert.doesNotMatch(semViewer, /can-add|관리 메뉴|is-editable/);
  assert.match(semesterPage("admin", { saved: false, staff, shifts: [] }), /관리 메뉴에서 확정표에 근무를 추가하거나 이번 주 주간표를 확정표로 저장해 주세요[\s\S]*확정된 근무 시간표를 먼저 저장해 주세요/);
  assert.match(semesterPage("viewer", { saved: false, staff, shifts: [] }), /아직 확정표가 없어요/);

  // ---------- 방학: 근로학생별 방학 시간 | 근로 유형별 근로 기준 ----------
  const rangeShifts = [shift(1, "2026-12-22", 540, 720), shift(2, "2026-12-22", 780, 1020), shift(3, "2026-12-21", 540, 720), shift(2, "2026-12-25", 540, 720), shift(3, "2027-02-15", 540, 720)];
  const range = { data: { from: "2026-12-22", to: "2027-02-26", staff, shifts: rangeShifts, holidays }, refresh: async () => {} };
  const boardWork = work.map((person) => person.staff_id === 2 ? { ...person, prior_minutes: 19500 } : person); // 이나: 잔여 -5h
  const board = (role, terms = [semester, term]) => renderToStaticMarkup(createElement(VacationBoard, {
    user: { id: 1, username: "serial", role }, term, terms, range, work: { data: { staff: boardWork }, refresh: async () => {} },
    onChoose() {}, onTerms() {}, onBack() {},
  }));
  const admin = board("admin");
  assert.match(admin, /aria-label="방학"><button type="button" class="hours-back"><svg[\s\S]*?<\/svg>시간표<\/button><header class="page-top"><div class="page-top-text"><h1 class="page-top-title">방학<\/h1><p class="page-top-lower">2026 겨울방학 · 12월 22일\(화\) ~ 2월 26일\(금\) · 10주 · 휴일 2일<\/p>/);
  assert.doesNotMatch(admin, /aria-label="시간표 화면"|aria-pressed/);
  assert.match(admin, /admin-menu[\s\S]*기간·휴일 관리/);
  assert.doesNotMatch(admin, /vac-cal|vac-day-title|근무 추가|다른 방학 보기/);
  assert.match(board("admin", [semester, term, summerTerm()]), /aria-label="다른 방학 보기"/);
  assert.match(admin, /<div class="vac-row"><section class="tds-card sch-card vac-summary"[\s\S]*근로학생별 방학 시간[\s\S]*<section class="tds-card sch-card vac-rules"[\s\S]*근로 유형별 근로 기준/);
  assert.match(admin, /<th scope="col" class="is-num">12\.21 기준 잔여<\/th>/);
  assert.match(admin, /<th scope="row">김가<\/th><td>국가근로<\/td><td>~ 2\.12<\/td><td class="is-num">400h<\/td><td class="is-num">308h<\/td><td class="is-num">3h<\/td><td class="is-num is-strong">305h<\/td>/);
  assert.match(admin, /<th scope="row">이나<\/th><td>봉사장학 4개월<\/td><td>~ 12\.31<\/td><td class="is-num">320h<\/td><td class="is-num">-5h<\/td><td class="is-num">7h<\/td><td class="is-num is-strong is-over">-12h<\/td>/);
  assert.match(admin, /<th scope="row">박다<\/th>[\s\S]*?class="is-num is-strong">73h</);
  assert.match(admin, /<th scope="row">최라<\/th><td>미지정<\/td>[\s\S]*?<td class="is-num">–<\/td>/);
  assert.match(admin, /<th scope="col">국가근로<\/th><th scope="col">봉사장학 6개월<\/th><th scope="col">봉사장학 4개월<\/th>/);
  assert.match(admin, /<th scope="row">근로 기간<\/th><td>9\.01 ~ 2\.12<\/td><td>9\.01 ~ 2\.28<\/td><td>9\.01 ~ 12\.31<\/td>/);
  assert.match(admin, /<th scope="row">하루<\/th><td>8시간<\/td><td>8시간<\/td><td>8시간<\/td>/);
  assert.match(admin, /<th scope="row">한 주<\/th><td>40시간<\/td><td class="is-none">제한 없음<\/td><td class="is-none">제한 없음<\/td>/);
  assert.match(admin, /<th scope="row">한 달<\/th><td>80시간<\/td><td>100시간<\/td><td>100시간<\/td>/);
  assert.match(admin, /<th scope="row">총 근로시간<\/th><td>400시간<\/td><td>480시간<\/td><td>320시간<\/td>/);
  assert.doesNotMatch(admin, /제약/);
  assert.doesNotMatch(board("viewer"), /관리 메뉴|기간·휴일 관리/);
  const empty = (role) => renderToStaticMarkup(createElement(VacationEmpty, { user: { id: 1, role }, terms: { data: { terms: [semester] }, refresh: async () => {} } }));
  assert.match(empty("admin"), /class="hours-back"><svg[\s\S]*?<\/svg>시간표<\/button><header class="page-top"><div class="page-top-text"><h1 class="page-top-title">방학<\/h1>[\s\S]*기간·휴일 관리에서 방학을 등록해 주세요/);
  assert.doesNotMatch(empty("admin"), /aria-label="시간표 화면"/);
  assert.match(empty("viewer"), /등록된 방학이 없어요/);

  // 기간·휴일 관리
  assert.equal(termSub(term), "12.22 ~ 2.26 · 국가근로 ~2.12 · 09:00–17:00");
  assert.equal(shiftCountNotice(2), "이 날 근무 2개가 있어요. 시간표에서 지워 주세요.");
  const terms = (role, data = { terms: [semester, term] }, backLabel) => renderToStaticMarkup(createElement(TermsView, {
    user: { id: 1, role }, terms: { data, refresh: async () => {} }, holidays: { data: { holidays }, refresh: async () => {} }, backLabel, onBack() {},
  }));
  const manage = terms("admin");
  // 돌아갈 곳: 연 페이지 이름(기본 시간표)
  assert.match(manage, /class="hours-back"><svg[\s\S]*?<\/svg>시간표<\/button>/);
  assert.match(terms("admin", undefined, "방학"), /class="hours-back"><svg[\s\S]*?<\/svg>방학<\/button>/);
  assert.match(manage, /2026 겨울방학 <span class="tds-badge c-blue">방학<\/span>[\s\S]*12\.22 ~ 2\.26 · 국가근로 ~2\.12 · 09:00–17:00/);
  assert.match(manage, /2026 2학기 <span class="tds-badge c-grey">학기<\/span>/);
  assert.match(manage, />기간 추가<[\s\S]*>휴일 추가</);
  assert.match(manage, /성탄절<\/span><span class="list-row-sub">12월 25일\(금\)/);
  assert.match(terms("admin", { terms: [] }), /등록된 기간이 없어요/);
  assert.doesNotMatch(terms("viewer"), /기간 추가|휴일 추가/);

  // ---------- 학기·방학: 시간표 탭의 하위 페이지와 주소 ----------
  assert.deepEqual(readSubHash(""), null);
  assert.deepEqual(readSubHash("#manual/2-1"), null);
  assert.deepEqual(readSubHash("#hours/3"), null);
  assert.deepEqual(readSubHash("#week"), { mode: "week", page: null, terms: false });
  assert.deepEqual(readSubHash("#semester"), { page: "semester", terms: false });
  assert.deepEqual(readSubHash("#vacation"), { page: "vacation", terms: false });
  assert.deepEqual(readSubHash("#terms"), { page: null, terms: true });
  assert.equal(subHashOf("month", null, false), "");
  assert.equal(subHashOf("week", null, false), "#week");
  assert.equal(subHashOf("week", "semester", false), "#semester"); // 주간을 고른 채로 학기를 열어도 학기 주소
  assert.equal(subHashOf("month", "vacation", false), "#vacation");
  assert.equal(subHashOf("month", "vacation", true), "#terms"); // 방학 위에서 연 기간·휴일 관리
  // 주소 → 화면 → 주소가 그대로 돌아온다(새로고침해도 같은 화면)
  for (const hash of ["", "#week", "#semester", "#vacation", "#terms"]) {
    const state = readSubHash(hash) ?? { page: null, terms: false };
    assert.equal(subHashOf(state.mode ?? "month", state.page, state.terms), hash);
  }
  // 사이드 메뉴·모바일 "전체"에는 학기·방학 항목이 없다(시간표 탭 안에서 연다)
  const moreScreen = renderToStaticMarkup(createElement(More, { user: { id: 1, username: "serial", role: "admin" }, open() {}, dialog() {}, logout: async () => {} }));
  assert.doesNotMatch(moreScreen, />학기<|>방학</);
  const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(appSource, /const primary = \[\n  \["dashboard", "홈", "home"\],\n  \["schedule", "시간표", "calendar"\],\n  \["issues", "이슈", "message"\],\n  \["monthly", "월간 업무", "archive"\],\n\] as const;/);
  assert.doesNotMatch(appSource, /\["(semester|vacation)", /);

  // ---------- 하루 패널 조작: 빈 곳 클릭 → 그 시각으로 근무 추가 ----------
  // 방학 날(09~17시 = 16칸) 트랙 높이 400px에서 100px 지점 → 4칸째 = 11:00, 1시간
  const drafts = [];
  const tree = DayTrack({ date: "2026-12-22", shifts: [], staff, changed: new Set(), from: 540, to: 1020, mixed: true, onAdd: (draft) => drafts.push(draft) });
  const trackDiv = tree.props.children[1];
  trackDiv.props.onClick({ target: { closest: () => null }, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 400 }) }, clientY: 100 });
  trackDiv.props.onClick({ target: { closest: () => null }, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 400 }) }, clientY: 399 }); // 마지막 칸은 끝 시각까지만
  trackDiv.props.onClick({ target: { closest: () => ({}) }, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 400 }) }, clientY: 100 }); // 블록 위 클릭은 추가 아님
  assert.deepEqual(drafts, [{ day: "2026-12-22", start: 660, end: 720 }, { day: "2026-12-22", start: 990, end: 1020 }]);

  // ---------- 끌기 공용 훅(useShiftDrag): 주간표·하루 패널이 같이 쓴다 ----------
  const originalFetch = globalThis.fetch;
  const listeners = new Map();
  globalThis.window = {
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== fn)),
    dispatchEvent() {},
  };
  const fire = (type, event = {}) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ preventDefault() {}, ...event }); };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    let requests = [];
    let reply = () => new Response("{}", { status: 200 });
    globalThis.fetch = async (url, init) => { requests.push({ url, method: init.method, body: init.body && JSON.parse(init.body) }); return reply(); };
    const notices = [];
    let refreshed = 0;
    // 방학 날 하루 패널 설정과 같다: 09~17시, 표시 시간대 밖으로 못 나감, 국가근로 종료 후·휴일 검사
    const panelShifts = [shift(1, "2026-12-22", 540, 720), shift(1, "2026-12-22", 840, 960), shift(2, "2026-12-22", 780, 1020)];
    const hook = (options) => {
      let captured;
      function Probe() { captured = useShiftDrag(options); return null; }
      renderToStaticMarkup(createElement(NoticeContext.Provider, { value: (text) => notices.push(text) }, createElement(Probe)));
      return captured;
    };
    const panel = (extra = {}) => hook({
      shifts: panelShifts, refresh: async () => { refreshed++; }, dates: ["2026-12-22"], from: 540, to: 1020,
      bounds: (entry) => [Math.min(540, entry.start), Math.max(1020, entry.end)],
      check: (entry, next) => blockedOn(staff.find((person) => person.id === entry.staff_id), next.day, both, holidays),
      touch: true, dayName: longDay, ...extra,
    });
    // 트랙: 위 0, 높이 400px(16칸 = 칸당 25px)
    const rect = { top: 0, height: 400, left: 0, right: 300 };
    const board = { querySelectorAll: () => [{ getBoundingClientRect: () => rect }] };
    const block = { closest: (selector) => (selector === ".sch-board" ? board : null) };
    const press = (pointerType, x = 50, y = 60) => ({ button: 0, pointerType, clientX: x, clientY: y, target: { closest: () => null }, currentTarget: block });

    // 블록 끌기(마우스): 3칸(75px) 아래로 → 10:30–13:30, 길이 그대로. 저장 후 다시 읽고 되돌리기 알림
    let drag = panel();
    drag.startMove(press("mouse"), panelShifts[0]);
    fire("pointermove", { clientX: 52, clientY: 135 });
    fire("pointerup");
    assert.equal(drag.dragged.current, true); // 끈 직후의 클릭(수정 창·근무 추가)은 막는다
    await settle(); await settle();
    assert.equal(drag.dragged.current, false);
    assert.deepEqual(requests.map(({ url, method, body }) => [url.replace(/^.*\/api/, ""), method, body]), [["/shifts/" + panelShifts[0].id, "PUT", { staff_id: 1, day: "2026-12-22", start: 630, end: 810, role: "general" }]]);
    assert.equal(refreshed, 1);
    assert.deepEqual(notices, ["근무를 12월 22일(화) 10:30–13:30로 옮겼어요."]);

    // 6px 안쪽 움직임은 끌기가 아니라 클릭: 저장 없음
    requests = []; notices.length = 0;
    drag = panel();
    drag.startMove(press("mouse"), panelShifts[0]);
    fire("pointermove", { clientX: 52, clientY: 63 });
    fire("pointerup");
    await settle();
    assert.deepEqual([requests.length, notices.length], [0, 0]);

    // 표시 시간대(09~17시)를 넘지 못한다: 14:00–16:00을 아래로 크게 끌면 15:00–17:00, 위로 크게 끌면 09:00–11:00
    drag = panel();
    drag.startMove(press("mouse"), panelShifts[1]);
    fire("pointermove", { clientX: 50, clientY: 900 });
    fire("pointerup");
    await settle(); await settle();
    drag = panel();
    drag.startMove(press("mouse"), panelShifts[2]);
    fire("pointermove", { clientX: 50, clientY: -900 });
    fire("pointerup");
    await settle(); await settle();
    assert.deepEqual(requests.map(({ body }) => [body.start, body.end]), [[900, 1020], [540, 780]]);
    requests = []; notices.length = 0;

    // 같은 사람 근무와 겹치면 저장하지 않는다(서버 요청 없음)
    drag = panel();
    drag.startMove(press("mouse"), panelShifts[0]);
    fire("pointermove", { clientX: 50, clientY: 160 }); // 4칸 아래 → 11:00–14:00, 14:00 근무와 맞닿음(겹침 아님)
    fire("pointermove", { clientX: 50, clientY: 185 }); // 5칸 → 11:30–14:30, 겹침
    fire("pointerup");
    await settle();
    assert.deepEqual(requests, []);
    assert.deepEqual(notices, ["같은 사람의 근무와 겹쳐서 옮길 수 없어요."]);
    notices.length = 0;

    // 서버 오류는 문구 그대로 알리고 위치는 되돌린다
    reply = () => new Response(JSON.stringify({ error: "근무 시간은 30분 단위여야 합니다." }), { status: 400 });
    drag = panel();
    drag.startMove(press("mouse"), panelShifts[2]);
    fire("pointermove", { clientX: 50, clientY: 10 });
    fire("pointerup");
    await settle(); await settle();
    assert.deepEqual(notices, ["근무 시간은 30분 단위여야 합니다."]);
    reply = () => new Response("{}", { status: 200 });
    requests = []; notices.length = 0;

    // 국가근로 종료 후 날짜: 클라이언트에서 서버와 같은 문구로 막는다
    const ended = shift(1, "2027-02-15", 540, 600);
    drag = hook({ shifts: [ended], refresh: async () => {}, dates: ["2027-02-15"], from: 540, to: 1020, check: (entry, next) => blockedOn(staff[0], next.day, both, holidays), touch: true, dayName: longDay });
    drag.startMove(press("mouse"), ended);
    fire("pointermove", { clientX: 50, clientY: 110 });
    fire("pointerup");
    await settle();
    assert.deepEqual(requests, []);
    assert.deepEqual(notices, ["국가근로 종료일(2027-02-12) 이후에는 국가근로 학생을 배정할 수 없습니다."]);
    notices.length = 0;

    // 아래 끝 끌기: 길이 조절(30분 단위). 같은 사람의 다음 근무(14:00) 앞까지만
    const handleListeners = new Map();
    const handle = {
      closest: () => ({ getBoundingClientRect: () => rect }),
      setPointerCapture() {},
      addEventListener: (type, fn) => handleListeners.set(type, fn),
      removeEventListener: (type) => handleListeners.delete(type),
    };
    const grab = { preventDefault() {}, stopPropagation() {}, currentTarget: handle, pointerId: 1 };
    drag = panel();
    drag.startResize(grab, panelShifts[0], "end");
    handleListeners.get("pointermove")({ clientY: 160 }); // 160px = 6.4칸 → 6칸 → 끝 12:00
    handleListeners.get("pointermove")({ clientY: 230 }); // 9.2칸 → 9칸 = 13:30
    handleListeners.get("pointerup")();
    await settle(); await settle();
    assert.deepEqual(requests.map(({ body }) => [body.start, body.end]), [[540, 810]]);
    assert.deepEqual(notices, ["근무 시간을 09:00–13:30로 바꿨어요."]);
    requests = []; notices.length = 0;
    drag = panel();
    drag.startResize(grab, panelShifts[0], "end");
    handleListeners.get("pointermove")({ clientY: 390 }); // 16:30까지 끌어도 다음 근무 14:00에서 멈춘다
    handleListeners.get("pointerup")();
    await settle(); await settle();
    assert.deepEqual(requests.map(({ body }) => [body.start, body.end]), [[540, 840]]);
    requests = []; notices.length = 0;
    // 다른 사람 근무는 표시 시간대 끝(17:00)까지만 늘어난다
    drag = panel();
    drag.startResize(grab, panelShifts[2], "start");
    handleListeners.get("pointermove")({ clientY: -200 });
    handleListeners.get("pointerup")();
    await settle(); await settle();
    assert.deepEqual(requests.map(({ body }) => [body.start, body.end]), [[540, 1020]]);
    requests = []; notices.length = 0;

    // 터치: 주간표(touch 없음)는 스크롤에 양보하고 아무것도 하지 않는다
    listeners.clear();
    hook({ shifts: panelShifts, refresh: async () => {}, dates: ["2026-12-22"] }).startMove(press("touch"), panelShifts[0]);
    assert.equal(listeners.size, 0);
    // 하루 패널: 길게 누르기 전에 움직이면 스크롤로 보고 그만둔다
    drag = panel();
    drag.startMove(press("touch"), panelShifts[0]);
    fire("pointermove", { clientX: 50, clientY: 120 });
    assert.deepEqual((listeners.get("pointermove") ?? []).length, 0);
    fire("pointerup");
    await settle();
    assert.deepEqual(requests, []);
    // 길게 누른 뒤 끌면 옮긴다(들린 동안 화면 스크롤은 막는다)
    drag = panel();
    drag.startMove(press("touch"), panelShifts[0]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(drag.dragged.current, true);
    let prevented = false;
    fire("touchmove", { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    fire("pointermove", { clientX: 50, clientY: 110 }); // 2칸 아래 → 10:00–13:00
    fire("pointerup");
    await settle(); await settle();
    assert.deepEqual(requests.map(({ body }) => [body.start, body.end]), [[600, 780]]);
    assert.equal((listeners.get("touchmove") ?? []).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.window;
  }

  console.log("PASS: term weeks, day state, blocked reasons, warnings (no crowd, national day/week, holiday, national ended, period ended, no min-2), summary, default vacation, copy notice, weekly holiday track, month range/default day, auto notes (holiday, start/end, weekend start, national ended), note line join/ellipsis, out-of-term days, range warnings, month board (admin/viewer, memo, holiday, no terms), note editor, weekly page (no page segment), semester page, vacation page, terms screen (back label), semester·vacation sub-pages (buttons, back link, hash, not in side menu/more), day panel click-add, shared drag (move, click threshold, bounds, overlap, server error, national-ended, resize, touch long-press)");
} finally {
  await server.close();
}
