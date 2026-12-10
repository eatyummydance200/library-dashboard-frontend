import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
try {
  const {
    SlipCard, SlipList, applyDraft, draftSlip, emptyDraft, nextId, pendingOf, putDraft, removeDraft, reverseDraft, slipDraft, staleDraft,
  } = await server.ssrLoadModule("/src/Slips.tsx");
  const staff = [{ id: 1, name: "이서연", active: 1 }, { id: 2, name: "정하늘", active: 1 }, { id: 3, name: "박준호", active: 0 }];
  const base = [
    { id: 11, staff_id: 1, day: "2026-12-10", start: 840, end: 1080, role: "desk" },
    { id: 12, staff_id: 3, day: "2026-12-10", start: 600, end: 840, role: "general" },
    { id: 13, staff_id: 2, day: "2026-12-08", start: 540, end: 720, role: "desk" },
  ];
  const kinds = (slip) => slip.lines.map((line) => `${line.day}:${line.kind}`);
  const count = (draft) => draftSlip(draft).lines.length;

  // 같은 날 시간만 옮기면 변경 1줄
  let draft = putDraft(emptyDraft, base, { ...base[1], start: 720, end: 960 });
  assert.deepEqual(draftSlip(draft), { lines: [
    { day: "2026-12-10", kind: "change", shift_id: 12, staff_id: 3, before: { start: 600, end: 840, role: "general" }, after: { start: 720, end: 960, role: "general" } },
  ] });
  // 화면에는 초안 값이 보이고, 원래 길이로 되돌리면 0줄
  assert.deepEqual(applyDraft(base, draft).find((shift) => shift.id === 12), { ...base[1], start: 720, end: 960 });
  assert.equal(count(putDraft(draft, base, base[1])), 0);
  // 다른 요일로 옮기면 한 전표에 원래 날짜 취소 + 새 날짜 추가
  assert.deepEqual(kinds(draftSlip(putDraft(emptyDraft, base, { ...base[0], day: "2026-12-11" }))), ["2026-12-10:cancel", "2026-12-11:add"]);
  // 근무자를 바꾸면 같은 날 취소 + 추가
  const swapped = draftSlip(putDraft(emptyDraft, base, { ...base[0], staff_id: 2 }));
  assert.deepEqual(kinds(swapped), ["2026-12-10:cancel", "2026-12-10:add"]);
  assert.deepEqual(swapped.lines[1], { day: "2026-12-10", kind: "add", shift_id: null, staff_id: 2, before: null, after: { start: 840, end: 1080, role: "desk" } });
  // 추가한 임시 근무를 지우면 0줄. 임시 id는 -1부터 줄어든다
  const added = { id: nextId(emptyDraft), staff_id: 2, day: "2026-12-09", start: 600, end: 660, role: "desk" };
  assert.equal(added.id, -1);
  draft = putDraft(emptyDraft, base, added);
  assert.equal(nextId(draft), -2);
  assert.equal(count(removeDraft(draft, base, added)), 0);
  // 기존 근무 삭제는 취소 줄, 화면에서는 빠진다
  const removed = removeDraft(emptyDraft, base, base[2]);
  assert.deepEqual(kinds(draftSlip(removed)), ["2026-12-08:cancel"]);
  assert.equal(applyDraft(base, removed).some((shift) => shift.id === 13), false);
  // 여러 날짜도 전표 1장: 날짜순, 같은 날은 시작 시각순
  draft = putDraft(putDraft(removed, base, added), base, { ...base[0], start: 900 });
  draft = putDraft(draft, base, { ...base[1], role: "desk" });
  const many = draftSlip(draft);
  assert.deepEqual(kinds(many), ["2026-12-08:cancel", "2026-12-09:add", "2026-12-10:change", "2026-12-10:change"]);
  assert.deepEqual(many.lines.slice(2).map((line) => line.shift_id), [12, 11]);
  assert.equal(many.lines.length, 4);

  // 고치기: 요청 중 전표를 초안으로 불러오면 같은 줄이 나온다. 대상 근무가 지워졌으면(null) 못 고친다
  const slip = { id: 7, day: "2026-12-10", applicant_id: 1, status: "requested", issued_at: "2026-12-09T12:14:00Z", confirmed_at: null, lines: [
    { day: "2026-12-10", kind: "cancel", shift_id: 11, staff_id: 1, before: { start: 840, end: 1080, role: "desk" }, after: null },
    { day: "2026-12-10", kind: "add", shift_id: null, staff_id: 2, before: null, after: { start: 840, end: 1080, role: "desk" } },
    { day: "2026-12-10", kind: "change", shift_id: 12, staff_id: 3, before: { start: 600, end: 840, role: "general" }, after: { start: 720, end: 960, role: "general" } },
  ] };
  const loaded = slipDraft(slip);
  assert.equal(loaded.slip, slip);
  assert.deepEqual(draftSlip(loaded).lines.map((line) => line.kind).sort(), ["add", "cancel", "change"]);
  // 여러 날짜 전표도 줄 날짜대로 불러온다(고칠 때 그 주 어디로든 옮길 수 있다)
  const multi = { ...slip, id: 9, day: "2026-12-08", lines: [{ ...slip.lines[1], day: "2026-12-08" }, slip.lines[2]] };
  assert.deepEqual(kinds(draftSlip(slipDraft(multi))), ["2026-12-08:add", "2026-12-10:change"]);
  assert.equal(staleDraft(loaded, base, new Map()), false);
  assert.equal(slipDraft({ ...slip, lines: [{ ...slip.lines[0], shift_id: null }] }), null);

  // 요청 중 표시: 취소·변경은 원래 근무 id, 추가만 유령 블록. 변경 후 자리는 그리지 않는다. 고치는 전표는 뺀다
  const { pending, ghosts } = pendingOf([slip, { ...slip, id: 8, status: "confirmed" }]);
  assert.deepEqual([...pending], [[11, 7], [-1_000_701, 7], [12, 7]]);
  assert.deepEqual(ghosts, [{ id: -1_000_701, staff_id: 2, day: "2026-12-10", start: 840, end: 1080, role: "desk" }]);
  assert.equal(pendingOf([slip], 7).pending.size, 0);
  // 초안의 근무가 다른 곳에서 바뀌었거나 다른 요청 중 전표에 들어가면 stale
  const moved = putDraft(emptyDraft, base, { ...base[0], start: 900 });
  assert.equal(staleDraft(moved, base, new Map()), false);
  assert.equal(staleDraft(moved, base, pending), true);
  assert.equal(staleDraft(moved, [{ ...base[0], end: 1110 }], new Map()), true);
  assert.equal(staleDraft(moved, [], new Map()), true);

  // 되돌리는 전표: 확정 뒤 근무(추가 근무 id 21, 변경 결과)를 거꾸로
  const confirmed = { ...slip, status: "confirmed", lines: [{ ...slip.lines[0], shift_id: null }, { ...slip.lines[1], shift_id: 21 }, slip.lines[2]] };
  const after = [{ id: 21, staff_id: 2, day: "2026-12-10", start: 840, end: 1080, role: "desk" }, { ...base[1], start: 720, end: 960 }];
  const reversed = draftSlip(reverseDraft(confirmed, after));
  assert.deepEqual(reversed, { lines: [
    { day: "2026-12-10", kind: "change", shift_id: 12, staff_id: 3, before: { start: 720, end: 960, role: "general" }, after: { start: 600, end: 840, role: "general" } },
    { day: "2026-12-10", kind: "cancel", shift_id: 21, staff_id: 2, before: { start: 840, end: 1080, role: "desk" }, after: null },
    { day: "2026-12-10", kind: "add", shift_id: null, staff_id: 1, before: null, after: { start: 840, end: 1080, role: "desk" } },
  ] });
  assert.equal(reverseDraft(confirmed, [after[0], { ...after[1], end: 990 }]), null);
  assert.equal(reverseDraft(confirmed, [after[1]]), null);

  // 전표 카드
  const card = renderToStaticMarkup(createElement(SlipCard, { slip, staff }));
  for (const text of ["연속간행물실", "근무 변경 전표", "12월 10일 (목)", "변경 전", "변경 후", "신청인"]) assert.ok(card.includes(text), text);
  assert.match(card, /<strong>이서연<\/strong><span class="slip-cell is-before"><span class="slip-time">14:00–18:00<\/span><small>데스크<\/small><\/span><span class="slip-cell is-cancel"><span class="slip-time">취소<\/span><\/span>/);
  assert.match(card, /<strong>정하늘<\/strong><span class="slip-cell is-none"><span class="slip-time">–<\/span><\/span><span class="slip-cell is-after"><span class="slip-time">14:00–18:00<\/span><small>데스크<\/small>/);
  assert.match(card, /<strong>박준호<\/strong>[\s\S]*<small>대기<\/small>[\s\S]*12:00–16:00<\/span><small>대기<\/small>/);
  assert.match(card, /<span>신청인<\/span><strong>이서연<\/strong>/);
  // 발급 시각은 표시하지 않는다. 날짜가 1개면 날짜 머리 줄 없음
  assert.doesNotMatch(card, /발급/);
  assert.doesNotMatch(card, /slip-day/);
  // 여러 날 초안 → 전표 1장, 근무일 "외 n일", 날짜가 바뀔 때마다 머리 줄
  const manyCard = renderToStaticMarkup(createElement(SlipCard, { slip: { ...many, applicant_id: 1 }, staff }));
  assert.equal((manyCard.match(/<article/g) || []).length, 1);
  assert.match(manyCard, /aria-label="12월 8일 \(화\) 외 2일 근무 변경 전표"/);
  assert.match(manyCard, /<dd><strong>12월 8일 \(화\) 외 2일<\/strong><\/dd>/);
  assert.deepEqual([...manyCard.matchAll(/class="slip-day">([^<]+)</g)].map((match) => match[1]), ["12월 8일 (화)", "12월 9일 (수)", "12월 10일 (목)"]);
  assert.match(manyCard, /slip-day">12월 10일 \(목\)<\/span><strong>박준호<\/strong>[\s\S]*<strong>이서연<\/strong>/);

  // 근무 변경 요청 목록: 쓰기 UI는 관리자만
  const slips = [slip, { ...confirmed, id: 8, applicant_id: 2 }];
  const list = (role, data = slips) => renderToStaticMarkup(createElement(SlipList, {
    resource: { data, refresh: async () => {} }, staff, user: { id: 1, role }, onOpen() {}, onEdit() {}, onChanged: async () => {},
  }));
  const admin = list("admin");
  assert.match(admin, /12월 10일 \(목\) · 이서연[\s\S]*변경 3건[\s\S]*요청 중[\s\S]*>수정<[\s\S]*>삭제</);
  assert.match(admin, /type="checkbox" class="tds-check" aria-label="12월 10일 \(목\) 이서연 전표 확정"\/>/);
  assert.match(admin, /12월 10일 \(목\) · 정하늘[\s\S]*확정<\/span><input type="checkbox" class="tds-check" aria-label="12월 10일 \(목\) 정하늘 전표 확정" disabled="" checked=""\/>/);
  assert.equal((admin.match(/>수정</g) || []).length, 1);
  for (const role of ["worker", "viewer"]) {
    const html = list(role);
    assert.match(html, /12월 10일 \(목\) · 이서연/);
    assert.doesNotMatch(html, /tds-check|>수정<|>삭제</);
  }
  // 요청 중이 확정보다 위, 확정 줄은 취소선 클래스
  const mixed = list("admin", [{ ...confirmed, id: 8, applicant_id: 2 }, slip]);
  assert.ok(mixed.indexOf("이서연") < mixed.indexOf("정하늘"), "요청 중이 위");
  assert.match(mixed, /slip-row is-confirmed[\s\S]*정하늘/);
  assert.match(list("admin", []), /이 주에 근무 변경 요청이 없어요/);
  // 여러 날 전표 제목·확정 체크박스는 "외 n일"
  const multiList = list("admin", [multi]);
  assert.match(multiList, /12월 8일 \(화\) 외 1일 · 이서연/);
  assert.match(multiList, /aria-label="12월 8일 \(화\) 외 1일 이서연 전표 확정"/);
  console.log("PASS: one slip per draft (change/cancel+add/revert/remove/order), slip load, pending ghosts, stale, reverse slip, slip card (date heads), slip list (외 n일, permissions)");
} finally {
  await server.close();
}
