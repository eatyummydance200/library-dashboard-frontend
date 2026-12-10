// 근무 변경 전표: 주간표 초안 계산(순수 함수), 전표 카드·목록·창, 이미지 저장(canvas 2D).
import { Fragment, useState } from "react";
import { api, message } from "./api";
import { time } from "./dates";
import { Badge, ListHeader, ListRow } from "./tds";
import type { Shift, Slip, SlipLine, SlipTime, Staff, User } from "./types";
import { Action, Field, Form, Loading, Modal, ResourceError, useMobile, useNotice } from "./ui";

// ---------- 초안 ----------
// touched: 기존 근무의 처음 건드리기 직전 값과 지금 초안 값(null=삭제). added: 새 근무(id는 -1부터 음수).
// slip: 고치는 중인 요청 중 전표.
export type ShiftDraft = { touched: Record<number, { before: Shift; after: Shift | null }>; added: Shift[]; slip?: Slip };
export const emptyDraft: ShiftDraft = { touched: {}, added: [] };

const same = (a: Shift, b: Shift) =>
  a.staff_id === b.staff_id && a.day === b.day && a.start === b.start && a.end === b.end && a.role === b.role;
const timeOf = ({ start, end, role }: SlipTime): SlipTime => ({ start, end, role });
// 초안에 새로 넣을 근무의 임시 id
export const nextId = (draft: ShiftDraft) => Math.min(0, ...draft.added.map((shift) => shift.id)) - 1;

export function putDraft(draft: ShiftDraft, base: Shift[], next: Shift): ShiftDraft {
  if (next.id < 0) {
    const has = draft.added.some((shift) => shift.id === next.id);
    return { ...draft, added: has ? draft.added.map((shift) => (shift.id === next.id ? next : shift)) : [...draft.added, next] };
  }
  const before = draft.touched[next.id]?.before ?? base.find((shift) => shift.id === next.id);
  if (!before) return draft;
  const touched = { ...draft.touched };
  if (same(before, next)) delete touched[next.id];
  else touched[next.id] = { before, after: next };
  return { ...draft, touched };
}
export function removeDraft(draft: ShiftDraft, base: Shift[], shift: Shift): ShiftDraft {
  if (shift.id < 0) return { ...draft, added: draft.added.filter((entry) => entry.id !== shift.id) };
  const before = draft.touched[shift.id]?.before ?? base.find((entry) => entry.id === shift.id);
  return before ? { ...draft, touched: { ...draft.touched, [shift.id]: { before, after: null } } } : draft;
}
export function applyDraft(base: Shift[], draft: ShiftDraft) {
  return [
    ...base.filter((shift) => !(shift.id in draft.touched)),
    ...Object.values(draft.touched).flatMap(({ after }) => (after ? [after] : [])),
    ...draft.added,
  ];
}
// 초안 → 전표 1장의 줄(여러 날짜 포함). 날짜·사람이 바뀌면 취소+추가, 시간·역할만 바뀌면 변경.
export function draftSlip(draft: ShiftDraft): { lines: SlipLine[] } {
  const lines: SlipLine[] = [];
  const add = (shift: Shift) =>
    lines.push({ day: shift.day, kind: "add", shift_id: null, staff_id: shift.staff_id, before: null, after: timeOf(shift) });
  for (const { before, after } of Object.values(draft.touched)) {
    const line = { day: before.day, shift_id: before.id, staff_id: before.staff_id, before: timeOf(before) };
    if (after && after.day === before.day && after.staff_id === before.staff_id) {
      lines.push({ ...line, kind: "change", after: timeOf(after) });
      continue;
    }
    lines.push({ ...line, kind: "cancel", after: null });
    if (after) add(after);
  }
  draft.added.forEach(add);
  return { lines: sortLines(lines) };
}
// 날짜 → 시작 시각 → 취소·추가·변경 순. 서버는 보낸 순서대로 돌려주므로 카드도 이 순서로 다시 정렬한다.
const KIND_ORDER = { cancel: 0, add: 1, change: 2 };
function sortLines<T extends SlipLine>(lines: T[]) {
  return [...lines].sort((a, b) => a.day.localeCompare(b.day) || (a.before ?? a.after)!.start - (b.before ?? b.after)!.start || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}
// 요청 중 전표를 초안으로 불러온다(고치기). 대상 근무가 지워진 줄이 있으면 null.
export function slipDraft(slip: Slip): ShiftDraft | null {
  const draft: ShiftDraft = { touched: {}, added: [], slip };
  for (const line of slip.lines) {
    if (line.kind === "add") {
      draft.added.push({ id: nextId(draft), staff_id: line.staff_id, day: line.day, ...line.after! });
      continue;
    }
    if (line.shift_id === null) return null;
    const shift = (value: SlipTime | null) => value && { id: line.shift_id!, staff_id: line.staff_id, day: line.day, ...timeOf(value) };
    draft.touched[line.shift_id] = { before: shift(line.before)!, after: shift(line.after) };
  }
  return draft;
}
// 확정 전표를 반대로 되돌리는 초안. 대상 근무가 없거나 전표 뒤에 바뀌었으면 null.
export function reverseDraft(slip: Slip, base: Shift[]): ShiftDraft | null {
  const draft: ShiftDraft = { touched: {}, added: [] };
  for (const line of slip.lines) {
    if (line.kind === "cancel") {
      draft.added.push({ id: nextId(draft), staff_id: line.staff_id, day: line.day, ...timeOf(line.before!) });
      continue;
    }
    const now = base.find((shift) => shift.id === line.shift_id);
    if (!now || !same(now, { ...now, staff_id: line.staff_id, day: line.day, ...timeOf(line.after!) })) return null;
    draft.touched[now.id] = { before: now, after: line.kind === "add" ? null : { ...now, ...timeOf(line.before!) } };
  }
  return draft;
}
// 요청 중 전표가 붙잡고 있는 근무(id → 전표 id)와, 추가 줄을 그릴 유령 블록. 변경 줄의 "변경 후" 자리는 그리지 않는다.
export function pendingOf(slips: Slip[], exclude?: number) {
  const pending = new Map<number, number>();
  const ghosts: Shift[] = [];
  for (const slip of slips) {
    if (slip.status !== "requested" || slip.id === exclude) continue;
    slip.lines.forEach((line, index) => {
      if (line.kind === "add") {
        const id = -1_000_000 - (slip.id * 100 + index);
        pending.set(id, slip.id);
        ghosts.push({ id, staff_id: line.staff_id, day: line.day, ...timeOf(line.after!) });
      } else if (line.shift_id !== null) pending.set(line.shift_id, slip.id);
    });
  }
  return { pending, ghosts };
}
// 건드린 근무가 그사이 다른 곳에서 바뀌었거나 다른 요청 중 전표에 들어갔으면 초안을 그대로 요청할 수 없다.
export function staleDraft(draft: ShiftDraft, base: Shift[], pending: Map<number, number>) {
  return Object.values(draft.touched).some(({ before }) => {
    const now = base.find((shift) => shift.id === before.id);
    return !now || !same(now, before) || pending.has(before.id);
  });
}

// ---------- 전표 문구 (DOM 카드와 이미지가 함께 쓴다) ----------
export type CardSlip = Pick<Slip, "lines" | "applicant_id">;
type Cell = { text: string; role?: string; tone: "none" | "before" | "cancel" | "after" };
// 줄 표: 날짜가 여러 개면 날짜가 바뀔 때마다 날짜 머리 줄(head)이 끼어든다.
type Row = { head: string } | { name: string; before: Cell; after: Cell };
export function dayLabel(day: string) {
  const [, month, date] = day.split("-");
  return `${Number(month)}월 ${Number(date)}일 (${"일월화수목금토"[new Date(`${day}T00:00:00Z`).getUTCDay()]})`;
}
// 전표의 날짜 문구: "12월 10일 (목)" 또는 "12월 9일 (수) 외 1일"
export function slipDayLabel({ lines }: Pick<Slip, "lines">) {
  const days = [...new Set(lines.map((line) => line.day))].sort();
  if (!days.length) return "–";
  return days.length > 1 ? `${dayLabel(days[0])} 외 ${days.length - 1}일` : dayLabel(days[0]);
}
const nameOf = (staff: Staff[], id: number) => staff.find((person) => person.id === id)?.name ?? "–";
function slipText(slip: CardSlip, staff: Staff[]) {
  const cell = (value: SlipTime | null, tone: Cell["tone"], empty: Cell): Cell =>
    value ? { text: `${time(value.start)}–${time(value.end)}`, role: value.role === "desk" ? "데스크" : "대기", tone } : empty;
  const lines = sortLines(slip.lines);
  const many = new Set(lines.map((line) => line.day)).size > 1;
  return {
    day: slipDayLabel(slip),
    rows: lines.flatMap((line, index): Row[] => [
      ...(many && line.day !== lines[index - 1]?.day ? [{ head: dayLabel(line.day) }] : []),
      {
        name: nameOf(staff, line.staff_id),
        before: cell(line.before, "before", { text: "–", tone: "none" }),
        after: cell(line.after, "after", { text: "취소", tone: "cancel" }),
      },
    ]),
    applicant: nameOf(staff, slip.applicant_id),
  };
}

// ---------- 전표 카드 (시안 7-D1, 세로로 긴 영수증) ----------
export function SlipCard({ slip, staff }: { slip: CardSlip; staff: Staff[] }) {
  const { day, rows, applicant } = slipText(slip, staff);
  const cell = ({ text, role, tone }: Cell) => (
    <span className={`slip-cell is-${tone}`}>
      <span className="slip-time">{text}</span>
      {role && <small>{role}</small>}
    </span>
  );
  return (
    <article className="slip" aria-label={`${day} 근무 변경 전표`}>
      <div className="slip-paper">
        <div className="slip-top">
          <span>연속간행물실</span>
          <h3>근무 변경 전표</h3>
        </div>
        <hr />
        <dl className="slip-meta">
          <div>
            <dt>근무일</dt>
            <dd><strong>{day}</strong></dd>
          </div>
        </dl>
        <hr />
        <div className="slip-grid">
          <span />
          <span className="slip-col">변경 전</span>
          <span className="slip-col">변경 후</span>
          {rows.map((row, index) => "head" in row ? (
            <span key={index} className="slip-day">{row.head}</span>
          ) : (
            <Fragment key={index}>
              <strong>{row.name}</strong>
              {cell(row.before)}
              {cell(row.after)}
            </Fragment>
          ))}
        </div>
        <hr />
        <div className="slip-foot">
          <span>신청인</span>
          <strong>{applicant}</strong>
        </div>
      </div>
    </article>
  );
}

// ---------- 이미지 (canvas 2D, 폭 340 · 2배, 종이 최소 높이 380) ----------
export async function slipImage(slip: Slip, staff: Staff[]) {
  await Promise.all([document.fonts.load("700 20px Pretendard"), document.fonts.load("15px Pretendard")]);
  await document.fonts.ready;
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const { day, rows, applicant } = slipText(slip, staff);
  const W = 340, M = 20, left = M + 24, right = W - M - 24, before = left + 56 + (right - left - 56) / 2;
  const natural = 24 + 50 + 3 * 34 + 22 + 18 + rows.reduce((sum, row) => sum + ("head" in row ? 25 : 48), 0) + 24 + 20;
  const paper = Math.max(natural, 380), extra = paper - natural;
  const top = 28 + 9, bottom = top + paper, H = bottom + 9 + 28;
  const canvas = document.createElement("canvas");
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2, 2);
  ctx.textBaseline = "middle";
  ctx.fillStyle = color("canvas");
  ctx.fillRect(0, 0, W, H);
  // 종이와 위·아래 톱니(12px 간격, 높이 6px)
  ctx.fillStyle = color("card");
  ctx.fillRect(M, top, W - 2 * M, paper);
  for (const [edge, sign] of [[top, -1], [bottom, 1]]) {
    ctx.beginPath();
    ctx.moveTo(M, edge);
    for (let x = M; x <= W - M; x += 12) {
      ctx.lineTo(x, edge + sign * 8.5);
      if (x < W - M) ctx.lineTo(x + 6, edge + sign * 2.5);
    }
    ctx.lineTo(W - M, edge);
    ctx.fill();
  }
  const text = (value: string, x: number, y: number, size: number, tone: string, weight = 400, align: CanvasTextAlign = "right") => {
    ctx.font = `${weight} ${size}px Pretendard, sans-serif`;
    ctx.fillStyle = color(tone);
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
    return ctx.measureText(value).width;
  };
  let y = top + 24;
  ctx.letterSpacing = "2px";
  text("연속간행물실", W / 2, y + 9, 12, "grey600", 400, "center");
  ctx.letterSpacing = "0px";
  text("근무 변경 전표", W / 2, y + 22 + 14, 20, "ink", 700, "center");
  y += 50;
  const dash = () => {
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color("grey300");
    ctx.beginPath();
    ctx.moveTo(left, y + 17);
    ctx.lineTo(right, y + 17);
    ctx.stroke();
    y += 34;
  };
  dash();
  text("근무일", left, y + 11, 14, "grey600", 400, "left");
  text(day, right, y + 11, 15, "ink", 600);
  y += 22;
  dash();
  text("변경 전", before, y + 9, 12, "grey600");
  text("변경 후", right, y + 9, 12, "grey600");
  y += 18;
  const cell = ({ text: value, role, tone }: Cell, x: number) => {
    const width = text(value, x, y + 11.5, 15, { none: "grey500", before: "grey500", cancel: "red600", after: "blue700" }[tone], tone === "cancel" || tone === "after" ? 600 : 400);
    if (tone === "before") ctx.fillRect(x - width, y + 11.5, width, 1.2); // 취소선
    if (role) text(role, x, y + 23 + 8.5, 12, "grey500");
  };
  for (const row of rows) {
    y += 8;
    if ("head" in row) {
      text(row.head, left, y + 8.5, 12, "grey600", 400, "left");
      y += 17;
      continue;
    }
    text(row.name, left, y + 11.5, 15, "ink", 600, "left");
    cell(row.before, before);
    cell(row.after, right);
    y += 40;
  }
  y += extra; // 줄이 적어도 세로로 긴 모양 유지
  dash();
  text("신청인", left, y + 12, 14, "grey600", 400, "left");
  text(applicant, right, y + 12, 16, "ink", 700);
  return { canvas, name: `근무변경전표-${slip.day}-${applicant}.png` };
}
// 휴대폰은 공유 시트(카톡 등), 그 밖에는 PNG 내려받기.
export async function saveSlip(slip: Slip, staff: Staff[], mobile: boolean) {
  const { canvas, name } = await slipImage(slip, staff);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("이미지를 만들지 못했어요.");
  const file = new File([blob], name, { type: "image/png" });
  if (mobile && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file], title: "근무 변경 전표" });
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      // 공유가 막히면(사용자 동작이 만료된 경우 등) 내려받기로 넘어간다
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- 근무 변경 요청 목록 ----------
export function SlipList({ resource, staff, user, onOpen, onEdit, onChanged }: {
  resource: { data?: Slip[]; error?: string; refresh: () => Promise<void> };
  staff: Staff[];
  user: User;
  onOpen: (slip: Slip) => void;
  onEdit: (slip: Slip) => void;
  onChanged: () => Promise<void>;
}) {
  const notice = useNotice();
  const [busy, setBusy] = useState<number | null>(null);
  const admin = user.role === "admin";
  const slips = resource.data;
  return (
    <>
      <ListHeader id="sch-slips-title" title="근무 변경 요청" />
      {!slips ? (
        <Loading error={resource.error} retry={resource.refresh} />
      ) : (
        <>
          <ResourceError error={resource.error} retry={resource.refresh} />
          {!slips.length && <p className="sch-empty-note">이 주에 근무 변경 요청이 없어요.</p>}
          {/* 요청 중을 위로, 그 안에서는 서버 순서(날짜·id) 유지 */}
          {[...slips].sort((a, b) => Number(a.status !== "requested") - Number(b.status !== "requested")).map((slip) => {
            const title = `${slipDayLabel(slip)} · ${nameOf(staff, slip.applicant_id)}`;
            const requested = slip.status === "requested";
            return (
              <ListRow
                key={slip.id}
                className={requested ? "slip-row" : "slip-row is-confirmed"}
                title={title}
                sub={`변경 ${slip.lines.length}건`}
                onClick={() => onOpen(slip)}
                right={
                  <>
                    {requested ? <Badge color="yellow" fill>요청 중</Badge> : <Badge color="grey">확정</Badge>}
                    {admin && requested && (
                      <>
                        <button type="button" className="text-btn" onClick={() => onEdit(slip)}>수정</button>
                        <Action
                          className="text-btn"
                          run={async () => {
                            if (!confirm("이 전표를 삭제할까요?")) return;
                            await api(`/shift-slips/${slip.id}`, "DELETE");
                            await onChanged();
                            notice("전표를 삭제했어요.");
                          }}
                        >
                          삭제
                        </Action>
                      </>
                    )}
                    {admin && (
                      <input
                        type="checkbox"
                        className="tds-check"
                        aria-label={`${title.replace(" · ", " ")} 전표 확정`}
                        checked={!requested}
                        disabled={!requested || busy !== null}
                        onChange={async () => {
                          if (!confirm(`${slipDayLabel(slip)} ${nameOf(staff, slip.applicant_id)} 전표를 확정할까요? 시간표에 바로 반영되고 되돌릴 수 없어요.`)) return;
                          setBusy(slip.id);
                          try {
                            await api(`/shift-slips/${slip.id}/confirm`, "POST");
                            await onChanged();
                            notice("전표를 확정했어요.");
                          } catch (error) {
                            notice(message(error));
                          } finally {
                            setBusy(null);
                          }
                        }}
                      />
                    )}
                  </>
                }
              />
            );
          })}
        </>
      )}
    </>
  );
}

// ---------- 전표 보기 창 ----------
export function SlipDialog({ slip, staff, admin, onClose, onReverse }: {
  slip: Slip;
  staff: Staff[];
  admin: boolean;
  onClose: () => void;
  onReverse: () => void;
}) {
  const mobile = useMobile();
  return (
    <Modal title={slip.status === "requested" ? "요청 중인 전표" : "확정된 전표"} onClose={onClose}>
      <SlipCard slip={slip} staff={staff} />
      <div className="form-actions">
        {admin && slip.status === "confirmed" && <button type="button" className="btn" onClick={onReverse}>되돌리는 전표 만들기</button>}
        <Action className="btn primary" run={() => saveSlip(slip, staff, mobile)}>이미지로 저장</Action>
      </div>
    </Modal>
  );
}

// ---------- 전표 만들기·고치기 창 ----------
export function SlipCreate({ draft, staff, onClose, onSaved }: {
  draft: ShiftDraft;
  staff: Staff[];
  onClose: () => void;
  onSaved: (text: string) => Promise<void>;
}) {
  const { lines } = draftSlip(draft);
  const editing = draft.slip;
  const active = staff.filter((person) => person.active);
  const [applicant, setApplicant] = useState(active.some((person) => person.id === editing?.applicant_id) ? editing!.applicant_id : 0);
  return (
    <Modal title={editing ? "전표 고치기" : "전표 만들기"} onClose={onClose}>
      <Form
        submit={editing ? "고치기" : "요청하기"}
        onClose={onClose}
        onSave={async () => {
          if (editing) {
            await api<Slip>(`/shift-slips/${editing.id}`, "PUT", { applicant_id: applicant, lines });
            await onSaved("전표를 고쳤어요.");
          } else {
            await api<Slip>("/shift-slips", "POST", { applicant_id: applicant, lines });
            await onSaved("전표를 요청했어요.");
          }
        }}
      >
        <Field label="신청인">
          <select name="applicant_id" required value={applicant || ""} onChange={(event) => setApplicant(Number(event.target.value))}>
            <option value="" disabled>신청인을 고르세요</option>
            {active.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </Field>
        <div className="slip-previews">
          <SlipCard slip={{ lines, applicant_id: applicant }} staff={staff} />
        </div>
      </Form>
    </Modal>
  );
}
