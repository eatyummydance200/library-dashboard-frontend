import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
try {
  const { default: WorkHoursPage, HoursCard, summarize, fmt, checkPrior } = await server.ssrLoadModule("/src/WorkHours.tsx");
  const today = "2026-12-10";
  // 가상 데이터. 12/7~12/11 하루 9시간(주 45시간), 오늘은 12/10
  const nat = {
    staff_id: 1, name: "김가", work_type: "national", period_start: "2026-09-01", period_end: "2027-02-12", prior_minutes: 5280,
    days: [
      { day: "2026-08-31", minutes: 600 },
      { day: "2026-11-30", minutes: 240 },
      ...["07", "08", "09", "10", "11"].map((d) => ({ day: `2026-12-${d}`, minutes: 540 })),
      { day: "2027-02-13", minutes: 600 },
    ],
  };
  const service4 = { ...nat, staff_id: 2, name: "이나", work_type: "service4", period_end: "2026-12-31", prior_minutes: 0 };
  const untyped = { ...nat, staff_id: 3, name: "박다", work_type: null };

  // 완료 = 조정 + 오늘 이전, 예정 = 오늘부터(오늘 포함). 기간 밖 날은 빼고, 월 합계에는 조정을 넣지 않는다
  assert.deepEqual(summarize(nat, today), {
    prior: 88, done: 88 + 4 + 27, plan: 18,
    months: { "2026-11": { done: 4, plan: 0 }, "2026-12": { done: 27, plan: 18 } },
  });
  assert.equal(fmt(3.5), "3.5");
  assert.equal(fmt(202), "202");
  assert.equal(fmt(327.5), "327.5");
  assert.equal(checkPrior("88", false), "");
  assert.equal(checkPrior("0.5", false), "");
  assert.equal(checkPrior("", false), "");
  assert.equal(checkPrior("500", false), "");
  assert.equal(checkPrior("", true), "숫자로 입력해 주세요.");
  assert.equal(checkPrior("501", false), "0~500시간 사이로 입력해 주세요.");
  assert.equal(checkPrior("-1", false), "0~500시간 사이로 입력해 주세요.");
  assert.equal(checkPrior("3.25", false), "30분(0.5시간) 단위로 입력해 주세요.");

  // 시간표 탭 카드: 행 전체가 #hours/{id} 링크, 완료 / 유형 총 한도, 화살표 없음
  const card = (data, error) => renderToStaticMarkup(createElement(HoursCard, { resource: { data, error, refresh: async () => {} }, today }));
  const over = { ...nat, staff_id: 4, name: "최라", prior_minutes: 30000, days: [] };
  const html = card({ staff: [nat, { ...service4, work_type: "service6", days: [] }, untyped, over] });
  assert.match(html, /학기당 근무 시간/);
  assert.match(html, /<a class="list-row-main hours-link" href="#hours\/1"/);
  assert.match(html, /list-row-title">김가<\/span><span class="list-row-sub">국가근로<\/span>/);
  assert.match(html, /hours-num"><b>119h<\/b> \/ 400h<\/span>/);
  assert.match(html, /봉사장학 6개월[\s\S]*<b>0h<\/b> \/ 480h/);
  assert.match(html, /list-row-sub">근로 유형 미지정<\/span><\/span><span class="hours-num">–<\/span>/);
  assert.match(html, /hours-num is-over"><b>500h<\/b> \/ 400h/);
  assert.doesNotMatch(html, /tds-chevron/);
  assert.match(card(undefined), /불러오는 중/);
  assert.match(card({ staff: [] }), /재직 중인 근무자가 없어요/);

  const page = (person, role = "admin", staffId = person.staff_id) => renderToStaticMarkup(createElement(WorkHoursPage, {
    user: { id: 1, role }, staffId, resource: { data: { staff: [person] }, refresh: async () => {} }, today, onBack: () => {},
  }));
  const admin = page(nat);
  // 제목 두 줄: 파란 유형 + "OOO님의 근무 기록이에요"
  assert.match(admin, /page-top-upper">국가근로장학생<\/div><h1 class="page-top-title">김가님의 근무 기록이에요<\/h1>/);
  assert.match(admin, /<strong aria-live="polite">2026년 12월<\/strong>/);
  assert.doesNotMatch(admin, /이번 달로/);
  // 칸: 날짜 + 시간만. 하루 8시간 초과는 빨강, 오늘은 예정
  assert.match(admin, /class="hours-day is-done is-bad"[^>]*><span class="hours-date">9<\/span><span class="hours-h">9h<\/span>/);
  assert.match(admin, /class="hours-day is-plan is-bad is-today" role="img" aria-label="12월 10일\(목\) 오늘, 예정 9시간"/);
  // 국가근로 주 40시간 초과는 빨강, "/40h" 표기 없음
  assert.match(admin, /class="hours-wk is-over" role="img" aria-label="주 합계 45시간">45h</);
  assert.doesNotMatch(admin, /\/40h|최대 40h/);
  // 공휴일·휴관일 표시 없음, 범례는 완료·예정만
  assert.doesNotMatch(admin, /쉬는 날/);
  assert.match(admin, /hours-legend"><span><i class="hours-dot d"><\/i>완료<\/span><span><i class="hours-dot p"><\/i>예정<\/span><\/div>/);
  // 막대: 학기 + 보고 있는 달, 구간 끝 누적 숫자
  assert.match(admin, /<h3>학기<\/h3><div class="hours-chart" role="img" aria-label="학기 최대 400시간 중 완료 119시간\(조정 88시간 포함\), 예정 포함 137시간"/);
  assert.match(admin, />88h<[\s\S]*>119h<[\s\S]*>137h</);
  assert.match(admin, /<h3>12월<\/h3><div class="hours-chart" role="img" aria-label="12월 최대 80시간 중 완료 27시간, 예정 포함 45시간"/);
  assert.match(admin, /국가근로 근무 기준[\s\S]*<dt>주<\/dt><dd>40시간<\/dd>[\s\S]*<dt>학기<\/dt><dd>400시간<\/dd>/);
  // 조정은 관리자만 버튼(팝업), 나머지는 같은 자리에 글자만
  assert.match(admin, /class="hours-adj-btn" aria-haspopup="dialog"[^>]*><b>88<\/b><span>시간<\/span><\/button>/);
  const worker = page(nat, "worker");
  assert.doesNotMatch(worker, /aria-haspopup/);
  assert.match(worker, /hours-adj-text"><b>88<\/b><span>시간<\/span>/);
  assert.doesNotMatch(page(nat, "viewer"), /hours-adj-btn/);

  // 봉사장학: "근로 기간", 주 한도 "제한 없음", 주 합계 빨강 없음
  const service = page(service4);
  assert.match(service, /page-top-upper">봉사장학생\(4개월\)</);
  assert.match(service, /<h3>근로 기간<\/h3>/);
  assert.match(service, /<dt>주<\/dt><dd class="is-none">제한 없음<\/dd>/);
  assert.match(service, /<dt>근로 기간<\/dt><dd>320시간<\/dd>/);
  assert.match(service, /aria-label="주 합계 45시간"/);
  assert.doesNotMatch(service, /hours-wk is-over/);

  // 미지정: 막대·기준 카드 대신 안내, 달력은 그대로(주 합계 빨강 없음)
  const none = page(untyped);
  assert.match(none, /page-top-upper">근로 유형 미지정</);
  assert.match(none, /근로 유형이 정해지지 않았어요. 인적관리에서 정하면 한도와 학기 합계가 보여요./);
  assert.doesNotMatch(none, /hours-chart|근무 기준|최대 근무 시간|hours-adj/);
  assert.match(none, /hours-grid[\s\S]*aria-label="주 합계 45시간"/);
  assert.doesNotMatch(none, /hours-wk is-over/);
  assert.match(page(nat, "admin", 99), /근무자를 찾을 수 없어요/);
  console.log("PASS: work-hours summary (today = plan, period, prior), fmt, prior check, hours card rows/links/untyped/over, record page title, calendar cells, week over 40h national only, charts, rules, admin-only prior button, untyped notice");
} finally {
  await server.close();
}
