import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { api, message, useResource } from "./api";
import type { ConfirmedShift, ConfirmedTable, OriginalWeek, Shift, Staff, Term, User, Week, WeeklyHours, WorkHours } from "./types";
import {
  addDays,
  days,
  koreaParts,
  minutes,
  monday,
  shortDay,
  time,
  weekLabel,
} from "./dates";
import { todayIndex } from "./DayStrip";
import { WeekStepper } from "./Issues";
import { Badge, Card, ListHeader, ListRow, PageTop, Segmented, Tabs } from "./tds";
import { HoursCard } from "./WorkHours";
import { shortName } from "./vacationRules";
import "./schedule.css";
import {
  Action,
  Icon,
  Menu,
  AdminMenu,
  Field,
  Form,
  Loading,
  Modal,
  ResourceError,
  numeric,
  useMobile,
  useNotice,
  value,
} from "./ui";

function weekdayOf(day: string) {
  return ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}
// The confirmed table is one weekday template; render it on the dates of the week being viewed.
function onWeek(table: ConfirmedTable, week: string): OriginalWeek {
  return { week, saved: table.saved, staff: table.staff, shifts: table.shifts.map(({ weekday, ...shift }) => ({ ...shift, day: addDays(week, weekday - 1) })) };
}
function toConfirmed({ staff_id, day, start, end, role }: Shift) {
  return { staff_id, weekday: weekdayOf(day), start, end, role };
}
export type Draft = Pick<Shift, "day" | "start" | "end">;
export type Editing = {
  editLabel?: string;
  onAdd?: (draft: Draft) => void;
  onEdit?: (shift: Shift) => void;
  onResize?: (event: ReactPointerEvent<HTMLSpanElement>, shift: Shift, edge: "start" | "end") => void;
  onMove?: (event: ReactPointerEvent<HTMLButtonElement>, shift: Shift) => void;
};
export function overlaps(shifts: Shift[], entry: Omit<Shift, "id" | "role">, exclude?: number) {
  return shifts.some((other) => other.id !== exclude && other.staff_id === entry.staff_id &&
    other.day === entry.day && other.start < entry.end && other.end > entry.start);
}
// A day's shifts that have no identical confirmed entry (same staff, time and role) are changes.
function changes(shifts: Shift[], confirmed: ConfirmedShift[]) {
  const left = [...confirmed];
  const changed = new Set<number>();
  for (const shift of shifts) {
    const index = left.findIndex((entry) => entry.staff_id === shift.staff_id && entry.start === shift.start && entry.end === shift.end && entry.role === shift.role);
    if (index < 0) changed.add(shift.id);
    else left.splice(index, 1);
  }
  return changed;
}
// 데스크·대기를 따로 줄 세운다(빈 데스크 줄도 한 칸 남긴다). mixed면 역할 구분 없이 한 줄 묶음(월간 하루 패널).
function layout(entries: Shift[], mixed = false) {
  const result: (Shift & { lane: number })[] = [];
  let lanes = 0;
  for (const role of mixed ? ["all"] : ["desk", "general"]) {
    const ends: number[] = [];
    for (const shift of entries
      .filter((shift) => mixed || shift.role === role)
      .sort((a, b) => a.start - b.start || a.end - b.end || a.id - b.id)) {
      let lane = ends.findIndex((end) => end <= shift.start);
      if (lane < 0) lane = ends.length;
      ends[lane] = shift.end;
      result.push({ ...shift, lane: lanes + lane });
    }
    lanes += Math.max(1, ends.length);
  }
  return { entries: result, lanes };
}
const roleName = (shift: Shift) => (shift.role === "desk" ? "데스크" : "대기");
const fields = ({ staff_id, day, start, end, role }: Shift) => ({ staff_id, day, start, end, role });
const NONE = new Set<number>();

// 시간표 탭: 시간표(월간·주간 전환) 페이지와 하위 페이지 학기(Semester, #semester)·방학(Vacation.tsx, #vacation).
// 하위 페이지는 시간표 머리의 "학기"·"방학" 버튼으로 열고 뒤로가기로 돌아온다. 기간·휴일 관리는 Terms.tsx(#terms)다.
export type ScheduleMode = "month" | "week";
export type SchedulePage = "semester" | "vacation";
export type PageProps = {
  user: User;
  onTerms?: () => void;
};
/** 시간표 머리의 하위 페이지 버튼(관리 메뉴와 같은 크기의 작은 버튼).
 *  머리 버튼은 2단: 1단 [월간|주간], 2단 학기·방학·관리. 줄바꿈 자리(.sch-actions-break)는 schedule.css 참고 */
export function PageLinks({ onPage }: { onPage: (page: SchedulePage) => void }) {
  return (
    <>
      <span className="sch-actions-break" aria-hidden="true" />
      <button type="button" className="btn small sch-page-link" onClick={() => onPage("semester")}>학기</button>
      <button type="button" className="btn small sch-page-link" onClick={() => onPage("vacation")}>방학</button>
    </>
  );
}
/** 하위 페이지(학기·방학·기간·휴일 관리) 위의 뒤로가기. 근무 기록 화면과 같은 모양 */
export function BackLink({ label = "시간표", onBack }: { label?: string; onBack: () => void }) {
  return (
    <button type="button" className="hours-back" onClick={onBack}>
      <Icon name="left" />{label}
    </button>
  );
}
export function ModeSwitch({ value, onChange }: { value: ScheduleMode; onChange: (value: ScheduleMode) => void }) {
  return (
    <Segmented
      label="시간표 보기"
      items={[{ key: "month", label: "월간" }, { key: "week", label: "주간" }] as const}
      value={value}
      onChange={(key) => { if (key !== value) onChange(key); }}
    />
  );
}
// 강조할 근무자(여러 명). 고르지 않은 사람의 블록은 흐리게(.is-dim) 보인다. 비어 있으면 모두.
export function PersonFilter({ staff, picked, onChange }: { staff: Staff[]; picked: number[]; onChange: (picked: number[]) => void }) {
  const pickedNames = staff.filter((entry) => picked.includes(entry.id)).map((entry) => entry.name);
  const pickedLabel = !pickedNames.length ? "모든 근무자" : pickedNames.length === 1 ? pickedNames[0] : `${pickedNames[0]} 외 ${pickedNames.length - 1}명`;
  return (
    <Menu
      className="admin-menu sch-person"
      label="강조할 근무자 선택 (여러 명)"
      summary={<>{pickedLabel}<Icon name="chevron" /></>}
    >
      {staff.map((entry) => (
        <label key={entry.id} className="check-row">
          <span>{entry.name}</span>
          <input
            type="checkbox"
            className="tds-check"
            checked={picked.includes(entry.id)}
            onChange={() => onChange(picked.includes(entry.id) ? picked.filter((id) => id !== entry.id) : [...picked, entry.id])}
          />
        </label>
      ))}
      {!!picked.length && <><hr /><button type="button" onClick={() => onChange([])}>모두 보기</button></>}
    </Menu>
  );
}
// 확정표를 붙여넣은 결과 알림. 휴일·국가근로 종료 후 날짜는 서버가 건너뛰고 수를 알려준다.
export type CopyResult = { ok: boolean; existing?: number; count?: number; skipped?: number; holiday_skipped?: number; national_skipped?: number };
export function copyNotice(result: CopyResult) {
  const passed = [
    result.holiday_skipped ? `휴일 ${result.holiday_skipped}개` : "",
    result.national_skipped ? `국가근로 종료 후 ${result.national_skipped}개` : "",
  ].filter(Boolean);
  return `${result.count}개 확정 근무를 주간표에 붙여넣었어요.${passed.length ? ` ${passed.join(", ")}는 건너뛰었어요.` : ""}${result.skipped ? ` 퇴직한 근무자의 근무 ${result.skipped}개는 제외했어요.` : ""}`;
}
// 1분마다·탭으로 돌아올 때 다시 읽는다. refreshers 개수는 화면마다 고정이다.
export function useAutoRefresh(refreshers: (() => Promise<void>)[], onTick?: () => void) {
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) {
        onTick?.();
        for (const run of refreshers) void run();
      }
    };
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, refreshers);
}
// 추가·수정·이동으로 달라진 블록을 잠깐 강조한다. 같은 표(key)의 직전 모습과 비교하므로 주를 넘길 때는 반응하지 않는다.
export function useFlash(saved: Shift[] | undefined, key: string) {
  const seen = useRef({ key: "", map: new Map<number, string>() });
  const [flash, setFlash] = useState<number[]>([]);
  useEffect(() => {
    if (!saved) return;
    const map = new Map(saved.map((shift) => [shift.id, `${shift.day}/${shift.start}/${shift.end}/${shift.role}/${shift.staff_id}`]));
    const before = seen.current;
    seen.current = { key, map };
    if (before.key !== key) return;
    const ids = [...map].filter(([id, value]) => before.map.get(id) !== value).map(([id]) => id);
    if (!ids.length) return;
    setFlash(ids);
    const timer = setTimeout(() => setFlash([]), 700);
    return () => clearTimeout(timer);
  }, [saved, key]);
  return flash;
}

export type Adjust = { id: number; day: string; start: number; end: number };
const weekdayName = (day: string) => `${days[weekdayOf(day) - 1]}요일`;
/**
 * 근무 블록 끌기 공용(주간표 5요일 · 월간 하루 패널 1일). 블록 몸통을 끌면 다른 시각(·요일)으로 옮기고, 위·아래 끝을 끌면 길이를 바꾼다.
 * 30분 단위이고 bounds(기본 from~to) 밖으로는 못 나간다. 끄는 동안 adjust로 새 위치를 바로 보여주고, 저장에 실패하면 되돌린다.
 * 같은 사람 근무와 겹치면 저장하지 않고, check가 이유를 돌려주면(휴일·국가근로 종료 등) 그 문구를 보여준다. 서버 오류 문구는 그대로 알린다.
 * dates는 보드(.sch-board) 안 트랙(.sch-track) 순서대로의 날짜. 터치는 touch일 때만 길게 눌러(0.35초) 끌기 시작한다(그 전에 움직이면 스크롤).
 */
export function useShiftDrag({ shifts, refresh, dates, from = 540, to = 1320, bounds, check, touch = false, dayName = weekdayName }: {
  shifts: Shift[] | undefined;
  refresh: () => Promise<void>;
  dates: string[];
  from?: number;
  to?: number;
  bounds?: (shift: Shift) => [number, number];
  check?: (shift: Shift, next: Adjust) => string | null;
  touch?: boolean;
  dayName?: (day: string) => string;
}) {
  const notice = useNotice();
  const [adjust, setAdjust] = useState<Adjust | null>(null);
  const dragged = useRef(false); // 블록을 끌어 옮긴 직후의 클릭(수정 창·근무 추가)을 막는다
  const slots = (to - from) / 30;
  const limits = (shift: Shift) => bounds?.(shift) ?? [from, to];
  // 되돌리기: 끌기 전의 근무 값으로 다시 저장한다.
  const restore = (shift: Shift) => async () => {
    await api(`/shifts/${shift.id}`, "PUT", fields(shift));
    await refresh();
  };
  async function save(shift: Shift, next: Adjust, done: string) {
    const blocked = check?.(shift, next);
    if (blocked) return notice(blocked);
    try {
      await api(`/shifts/${shift.id}`, "PUT", { staff_id: shift.staff_id, day: next.day, start: next.start, end: next.end, role: shift.role });
      await refresh();
      notice(done, restore(shift));
    } catch (error) {
      notice(error instanceof Error ? error.message : "근무를 저장하지 못했어요.");
    }
  }
  // 끝 손잡이를 끌어 길이를 바꾼다. 같은 사람의 앞뒤 근무를 넘지 못하게 여기서 막고, 저장 때 서버가 다시 검사한다.
  function startResize(event: ReactPointerEvent<HTMLSpanElement>, shift: Shift, edge: "start" | "end") {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const grid = handle.closest(".sch-track")!.getBoundingClientRect();
    const [low, high] = limits(shift);
    const others = (shifts ?? []).filter((other) => other.id !== shift.id && other.staff_id === shift.staff_id && other.day === shift.day);
    const min = edge === "start" ? Math.max(low, ...others.filter((other) => other.end <= shift.start).map((other) => other.end)) : shift.start + 30;
    const max = edge === "start" ? shift.end - 30 : Math.min(high, ...others.filter((other) => other.start >= shift.end).map((other) => other.start));
    let next: Adjust = { id: shift.id, day: shift.day, start: shift.start, end: shift.end };
    handle.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent) => {
      const minute = from + Math.round(((moved.clientY - grid.top) / grid.height) * slots) * 30;
      next = { ...next, [edge]: Math.min(max, Math.max(min, minute)) };
      setAdjust(next);
    };
    const finish = async (keep: boolean) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      if (keep && (next.start !== shift.start || next.end !== shift.end))
        await save(shift, next, `근무 시간을 ${time(next.start)}–${time(next.end)}로 바꿨어요.`);
      setAdjust(null);
    };
    const up = () => void finish(true);
    const cancel = () => void finish(false);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
  }
  // 블록 몸통을 끌어 다른 시각·요일로 옮긴다(길이는 그대로). 블록이 다른 요일 칸으로 넘어가면 DOM 요소가 새로 만들어지므로 이동 이벤트는 window에서 받는다.
  function startMove(event: ReactPointerEvent<HTMLButtonElement>, shift: Shift) {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".sch-handle")) return;
    const pressing = event.pointerType === "touch";
    if (pressing && !touch) return;
    const board = event.currentTarget.closest(".sch-board");
    const tracks = [...(board?.querySelectorAll(".sch-track") ?? [])].map((track) => track.getBoundingClientRect());
    if (!tracks.length) return;
    const slot = tracks[0].height / slots;
    const origin = { x: event.clientX, y: event.clientY };
    const length = shift.end - shift.start;
    const [low, high] = limits(shift);
    let next: Adjust = { id: shift.id, day: shift.day, start: shift.start, end: shift.end };
    let moving = false;
    // 터치: 길게 누르면 끌 수 있는 상태가 되고 블록이 들린다. 그 전에 손가락이 움직이면 스크롤로 보고 그만둔다.
    let armed = !pressing;
    const timer = pressing ? setTimeout(() => {
      armed = dragged.current = true;
      setAdjust(next);
    }, 350) : undefined;
    const move = (moved: PointerEvent) => {
      const distance = Math.hypot(moved.clientX - origin.x, moved.clientY - origin.y);
      if (!armed) {
        if (distance >= 6) void finish(false);
        return;
      }
      if (!moving && distance < 6) return;
      moving = dragged.current = true;
      const start = Math.min(high - length, Math.max(low, shift.start + Math.round((moved.clientY - origin.y) / slot) * 30));
      const index = tracks.findIndex((rect) => moved.clientX >= rect.left && moved.clientX <= rect.right);
      next = { id: shift.id, day: index < 0 || !dates[index] ? next.day : dates[index], start, end: start + length };
      setAdjust(next);
    };
    // 들린 동안에는 화면이 스크롤되지 않게 한다(스크롤이 시작되면 브라우저가 포인터를 취소한다)
    const hold = (touchEvent: TouchEvent) => { if (armed) touchEvent.preventDefault(); };
    const menu = (menuEvent: Event) => menuEvent.preventDefault();
    const finish = async (keep: boolean) => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("touchmove", hold);
      window.removeEventListener("contextmenu", menu);
      setTimeout(() => { dragged.current = false; });
      if (!moving || !keep || (next.day === shift.day && next.start === shift.start)) return setAdjust(null);
      if (overlaps(shifts ?? [], { staff_id: shift.staff_id, day: next.day, start: next.start, end: next.end }, shift.id)) {
        notice("같은 사람의 근무와 겹쳐서 옮길 수 없어요.");
        return setAdjust(null);
      }
      await save(shift, next, `근무를 ${dayName(next.day)} ${time(next.start)}–${time(next.end)}로 옮겼어요.`);
      setAdjust(null);
    };
    const up = () => void finish(true);
    const cancel = () => void finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    if (pressing) {
      window.addEventListener("touchmove", hold, { passive: false });
      window.addEventListener("contextmenu", menu);
    }
  }
  // 화면의 블록은 끄는 중 바뀐 사본일 수 있어 원본을 찾아 넘긴다.
  const find = (shift: Shift) => shifts?.find((entry) => entry.id === shift.id) ?? shift;
  const visible = (shifts ?? []).map((shift) => shift.id === adjust?.id ? { ...shift, day: adjust.day, start: adjust.start, end: adjust.end } : shift);
  return { adjust, visible, dragged, find, startResize, startMove };
}

// 주간 시간표("이번 주"). 끌어서 옮기기·길이 조절, 확정표와 다른 근무 표시, 휴일 표시. 확정표 보기는 학기 화면(Semester)으로 옮겼다.
export default function Schedule({ user, onMode = () => {}, onPage = () => {}, onTerms = () => {} }: PageProps & { onMode?: (mode: ScheduleMode) => void; onPage?: (page: SchedulePage) => void }) {
  const [week, setWeek] = useState(monday());
  const data = useResource<Week>(`/schedule?week=${week}`);
  const table = useResource<ConfirmedTable>("/schedule/original");
  const terms = useResource<{ terms: Term[] }>("/terms");
  const [clock, setClock] = useState(koreaParts());
  const [picked, setPicked] = useState<number[]>([]); // 강조할 근무자(비어 있으면 모두)
  const [editor, setEditor] = useState<{ shift?: Shift; draft?: Draft } | null>(null);
  const [copying, setCopying] = useState(false);
  const [day, setDay] = useState(todayIndex);
  const mobile = useMobile();
  const admin = user.role === "admin";
  const notice = useNotice();
  useAutoRefresh([data.refresh, table.refresh], () => setClock(koreaParts()));
  const dates = days.map((_, index) => addDays(week, index));
  // 끌어서 옮기기·길이 조절(마우스·펜만: 터치는 스크롤과 겹쳐서 뺐다)
  const drag = useShiftDrag({ shifts: data.data?.shifts, refresh: data.refresh, dates });
  const { adjust, dragged, find } = drag;
  const visibleShifts = drag.visible;
  // Compare only once the week has shifts; an empty week hasn't been copied from the table yet.
  const comparing = !!table.data?.saved && !!data.data?.shifts.length;
  const todayKey = `${clock.year}-${clock.month}-${clock.day}`;
  const minute = Number(clock.hour) * 60 + Number(clock.minute);
  const now = dates.includes(todayKey) && minute >= 540 && minute < 1320 ? { minute, clock: `${clock.hour}:${clock.minute}` } : undefined;
  const changedOn = (index: number) => comparing
    ? changes(visibleShifts.filter((shift) => shift.day === dates[index]), table.data!.shifts.filter((entry) => entry.weekday === index + 1))
    : NONE;
  const editing: Editing = !admin ? {} : {
    onAdd: (draft) => { if (!dragged.current) setEditor({ draft }); },
    onEdit: (shift) => { if (!dragged.current) setEditor({ shift: find(shift) }); },
    onResize: (event, shift, edge) => drag.startResize(event, find(shift), edge),
    onMove: (event, shift) => drag.startMove(event, find(shift)),
  };
  const shifts = visibleShifts;
  const staff = data.data?.staff ?? [];
  const flash = useFlash(data.data?.shifts, `week/${data.data?.week}`);
  const range = `${shortDay(week)} ~ ${shortDay(addDays(week, 4))}`;
  const holidayOn = (date: string) => data.data?.holidays?.find((entry) => entry.day === date)?.name;
  const actions = (
    <>
      <ModeSwitch value="week" onChange={onMode} />
      <PageLinks onPage={onPage} />
      {admin && (
        <AdminMenu>
          <button type="button" disabled={!data.data} onClick={() => setEditor({})}>주간표에 근무 추가</button>
          <button type="button" disabled={!data.data} onClick={() => setCopying(true)}>확정표대로 채우기</button>
          <hr />
          <button type="button" onClick={onTerms}>기간·휴일 관리</button>
          {mobile && <p className="menu-hint">빈 칸을 누르면 근무 추가, 근무를 누르면 수정이에요. 위·아래 끝을 끌면 길이를 바꿔요.</p>}
        </AdminMenu>
      )}
    </>
  );
  const date = dates[day];
  const dayShifts = shifts.filter((shift) => shift.day === date).sort((a, b) => a.start - b.start || a.id - b.id);
  const legend = (
    <>
      <Badge color="blue">데스크</Badge>
      <Badge color="yellow">대기</Badge>
      <Badge color="red">확정표와 다름</Badge>
    </>
  );
  const mobileBody = (
    <>
      <Tabs
        fluid
        label="시간표 요일 선택"
        value={String(day)}
        onChange={(key) => setDay(Number(key))}
        items={dates.map((entry, index) => ({
          key: String(index),
          label: `${days[index]} ${Number(entry.slice(8))}`,
          aria: `${shortDay(entry)} ${days[index]}요일${entry === todayKey ? " · 오늘" : ""}`,
        }))}
      />
      <div className="sch-day-panel" role="tabpanel" aria-label={`${shortDay(date)} ${days[day]}요일 근무`}>
        <div className="sch-legend">{legend}</div>
        {data.data ? (
          <>
            <ResourceError error={data.error} retry={data.refresh} />
            <div className="sch-board is-single" style={{ "--slots": 26 } as CSSProperties} aria-label="30분 단위 하루 근무 시간표">
              <TimeAxis />
              <DayTrack
                key={date}
                date={date}
                holiday={holidayOn(date)}
                shifts={dayShifts}
                staff={staff}
                changed={changedOn(day)}
                flash={flash}
                dragging={adjust?.id}
                today={date === todayKey}
                now={date === todayKey ? now : undefined}
                {...editing}
              />
            </div>
          </>
        ) : (
          <Loading error={data.error} retry={data.refresh} />
        )}
      </div>
    </>
  );
  const desktopBody = (
    <Card className="sch-card" label="주간 근무 시간표">
      <div className="sch-head">
        <div className="sch-week">
          <button type="button" className="sch-nav" aria-label="이전 주" onClick={() => setWeek(addDays(week, -7))}><Icon name="left" /></button>
          <strong className="sch-title" aria-live="polite">{weekLabel(week)}</strong>
          <span className="sch-range">{range}</span>
          <button type="button" className="sch-nav" aria-label="다음 주" onClick={() => setWeek(addDays(week, 7))}><Icon name="chevron" /></button>
          {week !== monday() && <button type="button" className="text-btn sch-today" onClick={() => setWeek(monday())}>이번 주로</button>}
        </div>
        <div className="sch-legend">{legend}</div>
        <PersonFilter staff={staff} picked={picked} onChange={setPicked} />
      </div>
      {data.data ? (
        <>
          <ResourceError error={data.error} retry={data.refresh} />
          <div className="sch-scroll">
            <div className="sch-board" style={{ "--slots": 26 } as CSSProperties} aria-label="30분 단위 주간 근무 시간표">
              <TimeAxis />
              {dates.map((entry, index) => (
                <DayTrack
                  key={entry}
                  date={entry}
                  holiday={holidayOn(entry)}
                  shifts={shifts.filter((shift) => shift.day === entry)}
                  staff={staff}
                  changed={changedOn(index)}
                  dim={picked}
                  flash={flash}
                  dragging={adjust?.id}
                  today={entry === todayKey}
                  now={entry === todayKey ? now : undefined}
                  {...editing}
                />
              ))}
            </div>
          </div>
        </>
      ) : (
        <Loading error={data.error} retry={data.refresh} />
      )}
    </Card>
  );
  return (
    <section className="view schedule-workspace" aria-label={mobile ? "시간표" : "주간 시간표"}>
      <PageTop
        upper={mobile && (
          <WeekStepper
            label={`${weekLabel(week)} · ${range}`}
            current={week === monday()}
            onMove={(offset) => setWeek(addDays(week, offset * 7))}
            onToday={() => {
              setWeek(monday());
              setDay(todayIndex());
            }}
          />
        )}
        title="시간표"
        lower={!mobile && admin ? "빈 칸을 누르면 근무 추가, 근무를 누르면 수정, 위·아래 끝을 끌면 길이, 블록을 끌면 자리를 바꿔요." : undefined}
        actions={actions}
      />
      {mobile ? mobileBody : desktopBody}
      {editor && data.data && (
        <ShiftEditor
          key={editor.shift?.id ?? "new"}
          week={data.data}
          shift={editor.shift}
          draft={editor.draft}
          onClose={() => setEditor(null)}
          onSaved={data.refresh}
        />
      )}
      {copying && (
        <Modal title="확정표를 주간 근무 시간표에 붙여넣기" onClose={() => setCopying(false)}>
          <Form
            submit="주간표에 붙여넣기"
            onClose={() => setCopying(false)}
            onSave={async (form) => {
              const target = value(form, "target");
              // 방학 기간이 걸친 주면 한 번 묻는다(서버는 막지 않는다)
              const vacation = terms.data?.terms.find((term) => term.kind === "vacation" && term.start_date <= addDays(monday(target), 4) && term.end_date >= monday(target));
              if (vacation && !confirm(`방학 기간(${vacation.name})이에요. 확정표를 붙여넣을까요?`)) return;
              let result = await api<CopyResult>("/schedule/original/copy", "POST", { target });
              if (!result.ok) {
                if (!confirm(`대상 주에 근무 ${result.existing}개가 있어요. 모두 지우고 확정표로 덮어쓸까요?`)) return;
                result = await api<CopyResult>("/schedule/original/copy", "POST", { target, overwrite: true });
              }
              setCopying(false);
              await data.refresh();
              notice(copyNotice(result));
            }}
          >
            <Field label="붙여넣을 주에 속한 날짜">
              <input name="target" type="date" required defaultValue={week} />
            </Field>
            <p className="hint">확정표의 요일과 시간을 대상 주에 복사해요. 대상 주에 근무가 있으면 덮어쓸지 물어봐요. 퇴직한 근무자의 근무와 휴일, 국가근로 종료 후 날짜는 빼고 복사해요.</p>
          </Form>
        </Modal>
      )}
    </section>
  );
}

type Resource<T> = { data?: T; error?: string; refresh: () => Promise<void> };
// 학기 페이지(#semester, 시간표 탭의 하위 페이지: 머리의 "학기" 버튼으로 열고 뒤로가기로 돌아간다): 확정표(관리자는 빈 칸 추가·근무 수정)와 확정표 기준 주당 근무 시간, 학기당 근무 시간(#hours/{id} 링크).
export function Semester(props: PageProps & { onBack?: () => void }) {
  const thisWeek = monday();
  const table = useResource<ConfirmedTable>("/schedule/original");
  const hours = useResource<{ overrides: WeeklyHours[] }>("/schedule/hours");
  const work = useResource<{ staff: WorkHours[] }>("/work-hours");
  const current = useResource<Week>(`/schedule?week=${thisWeek}`);
  useAutoRefresh([table.refresh, hours.refresh, work.refresh, current.refresh]);
  const [clock] = useState(koreaParts());
  return <SemesterBoard {...props} week={thisWeek} today={`${clock.year}-${clock.month}-${clock.day}`} table={table} hours={hours} work={work} current={current} />;
}
export function SemesterBoard({ user, onTerms = () => {}, onBack = () => {}, week, today, table, hours, work, current }: PageProps & {
  onBack?: () => void;
  week: string;
  today: string;
  table: Resource<ConfirmedTable>;
  hours: Resource<{ overrides: WeeklyHours[] }>;
  work: Resource<{ staff: WorkHours[] }>;
  current: Resource<Week>;
}) {
  const admin = user.role === "admin";
  const mobile = useMobile();
  const notice = useNotice();
  const [picked, setPicked] = useState<number[]>([]);
  const [editor, setEditor] = useState<{ shift?: Shift; draft?: Draft } | null>(null);
  const [day, setDay] = useState(todayIndex);
  const original = table.data && onWeek(table.data, week);
  const dates = days.map((_, index) => addDays(week, index));
  const shifts = original?.shifts ?? [];
  const staff = original?.staff ?? [];
  const flash = useFlash(original?.shifts, `confirmed/${week}`);
  const saved = async () => { await Promise.all([table.refresh(), hours.refresh()]); };
  const canSaveFirst = !!current.data?.shifts.length && !current.error && !table.error;
  async function saveFirst() {
    if (!current.data || !confirm("이번 주 주간표를 확정표로 저장할까요?")) return;
    await api("/schedule/original", "PUT", { shifts: current.data.shifts.map(toConfirmed) });
    await saved();
    notice("확정된 근무 시간표를 저장했어요.");
  }
  const editing: Editing = !admin || table.error ? {} : {
    editLabel: "확정 근무 수정",
    onAdd: (draft) => setEditor({ draft }),
    onEdit: (shift) => setEditor({ shift }),
  };
  const unsaved = original && !original.saved && (
    <p className="sch-empty-note">
      {admin ? "관리 메뉴에서 확정표에 근무를 추가하거나 이번 주 주간표를 확정표로 저장해 주세요." : "아직 확정표가 없어요."}
    </p>
  );
  const legend = (
    <>
      <Badge color="blue">데스크</Badge>
      <Badge color="yellow">대기</Badge>
    </>
  );
  const date = dates[day];
  const board = mobile ? (
    <>
      <Tabs
        fluid
        label="확정표 요일 선택"
        value={String(day)}
        onChange={(key) => setDay(Number(key))}
        items={dates.map((_, index) => ({ key: String(index), label: days[index], aria: `${days[index]}요일` }))}
      />
      <div className="sch-day-panel" role="tabpanel" aria-label={`${days[day]}요일 확정 근무`}>
        <div className="sch-legend">{legend}</div>
        {original ? (
          <>
            <ResourceError error={table.error} retry={table.refresh} />
            {unsaved || (
              <div className="sch-board is-single" style={{ "--slots": 26 } as CSSProperties} aria-label="30분 단위 확정 근무 시간표">
                <TimeAxis />
                <DayTrack key={date} date={date} shifts={shifts.filter((shift) => shift.day === date)} staff={staff} changed={NONE} flash={flash} template {...editing} />
              </div>
            )}
          </>
        ) : (
          <Loading error={table.error} retry={table.refresh} />
        )}
      </div>
    </>
  ) : (
    <Card className="sch-card" label="확정된 근무 시간표">
      <div className="sch-head">
        <strong className="sch-title">확정표</strong>
        <div className="sch-legend">{legend}</div>
        <PersonFilter staff={staff} picked={picked} onChange={setPicked} />
      </div>
      {original ? (
        <>
          <ResourceError error={table.error} retry={table.refresh} />
          {unsaved || (
            <div className="sch-scroll">
              <div className="sch-board" style={{ "--slots": 26 } as CSSProperties} aria-label="30분 단위 확정 근무 시간표">
                <TimeAxis />
                {dates.map((entry) => (
                  <DayTrack key={entry} date={entry} shifts={shifts.filter((shift) => shift.day === entry)} staff={staff} changed={NONE} dim={picked} flash={flash} template {...editing} />
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <Loading error={table.error} retry={table.refresh} />
      )}
    </Card>
  );
  return (
    <section className="view schedule-workspace" aria-label="학기">
      <BackLink onBack={onBack} />
      <PageTop
        upper={mobile && "매주 기본이 되는 확정표예요"}
        title="학기"
        lower={!mobile && (admin ? "매주 기본이 되는 확정표예요. 빈 칸을 눌러 추가하고 근무를 눌러 고쳐요." : "매주 기본이 되는 확정표예요")}
        actions={<>
          {admin && (
            <AdminMenu>
              <button type="button" disabled={!original || !!table.error} onClick={() => setEditor({})}>확정표에 근무 추가</button>
              {original && !original.saved && (
                <Action disabled={!canSaveFirst} run={saveFirst}>이번 주 주간표를 확정표로 저장</Action>
              )}
              <hr />
              <button type="button" onClick={onTerms}>기간·휴일 관리</button>
              {mobile && <p className="menu-hint">빈 칸을 누르면 근무 추가, 근무를 누르면 수정이에요.</p>}
            </AdminMenu>
          )}
        </>}
      />
      {board}
      <div className="sch-row">
        <Card className="sch-card" labelledBy="sch-hours-title">
          <ListHeader id="sch-hours-title" title="확정표 기준 주당 근무 시간" />
          {original?.saved ? (
            hours.data ? <>
              <ResourceError error={table.error} retry={table.refresh} />
              <ResourceError error={hours.error} retry={hours.refresh} />
              <Stats week={original} overrides={hours.data.overrides} />
            </> : <Loading error={hours.error} retry={hours.refresh} />
          ) : original ? <p className="sch-empty-note">확정된 근무 시간표를 먼저 저장해 주세요.</p> : <Loading error={table.error} retry={table.refresh} />}
        </Card>
        <HoursCard resource={work} today={today} />
      </div>
      {editor && original && (
        <ShiftEditor key={`${week}/${editor.shift?.id ?? "new"}`} week={original} shift={editor.shift} draft={editor.draft} confirmed onClose={() => setEditor(null)} onSaved={saved} />
      )}
    </section>
  );
}
// 왼쪽 시각 눈금 (정시만). 블록마다 시각이 적혀 있어 스크린리더에는 숨긴다.
// from~to(자정 기준 분)는 기본 09:00~22:00. 월간 하루 패널은 그날 기간의 표시 시간대를 넘긴다.
export function TimeAxis({ from = 540, to = 1320 }: { from?: number; to?: number }) {
  const hours = Array.from({ length: Math.floor(to / 60) - Math.ceil(from / 60) + 1 }, (_, index) => (Math.ceil(from / 60) + index) * 60);
  return (
    <div className="sch-axis" aria-hidden="true">
      <div className="sch-day-head" />
      <div className="sch-axis-ticks">
        {hours.map((minute) => (
          <span key={minute} style={{ top: `${((minute - from) / (to - from)) * 100}%` }}>{time(minute)}</span>
        ))}
      </div>
    </div>
  );
}
// 하루 한 열의 근무 블록 (데스크톱 주간표·확정표). template이면 날짜 없이 요일만 쓴다.
// onAdd/onEdit/onResize가 있으면 빈 칸 클릭 추가, 블록 클릭 편집, 위·아래 끝 드래그 조정을 켠다.
// holiday가 있으면 회색 칸에 "휴무(이름)"을 쓰고 빈 칸 추가를 끈다(서버도 막는다). changed 블록은 빨강 점선.
export function DayTrack({ date, shifts, staff, changed, dim = [], flash = [], dragging, template = false, today = false, now, holiday, from = 540, to = 1320, mixed = false, changedLabel = "확정표와 다름", editLabel = "근무 수정", onAdd: add, onEdit, onResize, onMove }: Editing & {
  date: string;
  shifts: Shift[];
  staff: Week["staff"];
  changed: Set<number>;
  dim?: number[];
  flash?: number[];
  dragging?: number;
  template?: boolean;
  today?: boolean;
  now?: { minute: number; clock: string };
  holiday?: string;
  from?: number;
  to?: number;
  mixed?: boolean;
  changedLabel?: string;
}) {
  const weekday = weekdayOf(date) - 1;
  const placed = layout(shifts, mixed);
  const slots = (to - from) / 30;
  const onAdd = holiday ? undefined : add;
  return (
    <section className={`sch-day${today ? " is-today" : ""}${holiday ? " is-holiday" : ""}`} aria-label={template ? `${days[weekday]}요일` : `${date} ${days[weekday]}요일${today ? " · 오늘" : ""}${holiday ? ` · 휴무(${holiday})` : ""}`}>
      <h3 className="sch-day-head">
        <small>{days[weekday]}</small>
        {!template && <span className="sch-date">{Number(date.slice(8))}</span>}
      </h3>
      <div
        className={`sch-track${onAdd ? " can-add" : ""}`}
        style={{ "--lanes": placed.lanes } as CSSProperties}
        title={onAdd ? "빈 곳을 눌러 근무 추가" : undefined}
        onClick={onAdd ? (event) => {
          if ((event.target as HTMLElement).closest(".sch-block")) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const start = Math.min(to - 30, from + Math.floor(((event.clientY - rect.top) / rect.height) * slots) * 30);
          onAdd({ day: date, start, end: Math.min(to, start + 60) });
        } : undefined}
      >
        {placed.entries.map((shift) => {
          const name = staff.find((person) => person.id === shift.staff_id)?.name ?? "근무자";
          const span = (shift.end - shift.start) / 30;
          const label = `${name} · ${time(shift.start)}–${time(shift.end)} · ${roleName(shift)}${changed.has(shift.id) ? ` · ${changedLabel}` : ""}`;
          return (
            <button
              key={shift.id}
              type="button"
              data-shift-id={shift.id}
              className={`sch-block ${shift.role === "desk" ? "is-desk" : "is-standby"}${span === 1 ? " is-short" : ""}${dim.length && !dim.includes(shift.staff_id) ? " is-dim" : ""}${changed.has(shift.id) ? " is-changed" : ""}${onEdit ? " is-editable" : ""}${onMove ? " is-movable" : ""}${flash.includes(shift.id) ? " is-flash" : ""}${dragging === shift.id ? " is-dragging" : ""}`}
              style={{ gridRow: `${(shift.start - from) / 30 + 1}/span ${span}`, gridColumn: shift.lane + 1 }}
              title={label}
              aria-label={`${label}${onEdit ? ` · ${editLabel}` : ""}`}
              onClick={onEdit && (() => onEdit(shift))}
              onPointerDown={onMove && ((event) => onMove(event, shift))}
            >
              <strong>{shortName(name)}</strong>
              {span > 1 && <small>{time(shift.start)}–{time(shift.end)}</small>}
              {onResize && (["start", "end"] as const).map((edge) => (
                <span
                  key={edge}
                  className={`sch-handle ${edge}`}
                  aria-hidden="true"
                  onPointerDown={(event) => onResize(event, shift, edge)}
                  onClick={(event) => event.stopPropagation()}
                />
              ))}
            </button>
          );
        })}
        {holiday ? <span className="sch-empty">휴무({holiday})</span> : !placed.entries.length && <span className="sch-empty">근무가 없어요</span>}
        {now && (
          <span className="sch-now" style={{ top: `${((now.minute - from) / (to - from)) * 100}%` }}>
            <span className="sr-only">현재 {now.clock}</span>
          </span>
        )}
      </div>
    </section>
  );
}

function originalHours(week: Week, person: number): WeeklyHours {
  const closing = new Map<string, number>();
  for (const shift of week.shifts)
    closing.set(shift.day, Math.max(closing.get(shift.day) ?? 1260, shift.end));
  const shifts = week.shifts.filter((shift) => shift.staff_id === person);
  return {
    staff_id: person,
    total_minutes: shifts.reduce((sum, shift) => sum + shift.end - shift.start, 0),
    desk_minutes: shifts.filter((shift) => shift.role === "desk").reduce((sum, shift) => sum + shift.end - shift.start, 0),
    opens: new Set(shifts.filter((shift) => shift.start === 540).map((shift) => shift.day)).size,
    closes: new Set(shifts.filter((shift) => shift.end === closing.get(shift.day)).map((shift) => shift.day)).size,
  };
}
const hoursText = (value: number) => `${Math.round((value / 60) * 10) / 10}시간`;
// 근무자별 주당 시간. 예전에 저장한 조정값이 있으면 확정표 계산 대신 그 값을 보여준다(화면에서 고칠 수는 없다).
function Stats({ week, overrides }: { week: Week; overrides: WeeklyHours[] }) {
  return (
    <>
      {week.staff.map((person) => {
        const override = overrides.find((entry) => entry.staff_id === person.id);
        const result = override ?? originalHours(week, person.id);
        const sub = `데스크 ${hoursText(result.desk_minutes)} · 대기 ${hoursText(result.total_minutes - result.desk_minutes)} · 오픈 ${result.opens}회 · 마감 ${result.closes}회`;
        return (
          <ListRow
            key={person.id}
            title={<>{person.name}{override && <span className="sch-adjusted"><Badge color="grey">조정됨</Badge></span>}</>}
            sub={sub}
            right={<b className="sch-total">{hoursText(result.total_minutes)}</b>}
          />
        );
      })}
    </>
  );
}
// 오전/오후 + 시 + 00·30분 선택. 오전은 9~11시, 오후는 0~10시만 고를 수 있다.
export function TimeSelect({ name, label, initial, min, max }: { name: string; label: string; initial: number; min: number; max: number }) {
  const [minute, setMinute] = useState(initial);
  const set = (next: number) => setMinute(Math.min(max, Math.max(min, next)));
  const hour = Math.floor(minute / 60);
  const half = minute % 60;
  const pm = hour >= 12;
  const hours = pm ? Array.from({ length: 11 }, (_, index) => 12 + index) : [9, 10, 11];
  return (
    <div className="field" role="group" aria-label={label}>
      {label}
      <input type="hidden" name={name} value={time(minute)} />
      <div className="time-select">
        <select aria-label={`${label} 오전/오후`} value={pm ? "pm" : "am"} onChange={(event) =>
          set(event.target.value === "pm" ? Math.min(22, hour + 12) * 60 + half : Math.max(9, hour - 12) * 60 + half)}>
          <option value="am">오전</option>
          <option value="pm">오후</option>
        </select>
        <select aria-label={`${label} 시`} value={hour} onChange={(event) => set(Number(event.target.value) * 60 + half)}>
          {hours.map((value) => <option key={value} value={value}>{pm ? value - 12 : value}시</option>)}
        </select>
        <select aria-label={`${label} 분`} value={half} onChange={(event) => set(hour * 60 + Number(event.target.value))}>
          <option value={0}>00분</option>
          <option value={30} disabled={hour * 60 + 30 > max}>30분</option>
        </select>
      </div>
    </div>
  );
}
// 월간 시간표에서 쓰는 추가 옵션. 새 근무는 dates 중 여러 날짜를 골라 같은 시간으로 넣는다(week는 날짜 묶음 이름).
// blocked가 이유를 돌려주는 날은 그 사람을 넣지 않는다. showRole이 없으면(방학 날짜) 역할은 숨기고 새 근무는 대기(general)로
// 저장한다(기존 데스크 근무는 역할 유지). from~to는 그날 기간의 표시 시간대로, 기본 시작 시각에 쓴다.
export type VacationEditing = {
  dates: { day: string; week: string }[];
  blocked: (person: Staff, day: string) => string | null;
  from: number;
  to: number;
  showRole?: boolean;
};
type Failure = { day: string; reason: string };
export function ShiftEditor({
  week,
  shift,
  draft,
  confirmed = false,
  vacation,
  onClose,
  onSaved,
}: {
  week: Pick<Week, "week" | "staff" | "shifts">;
  shift?: Shift;
  draft?: Draft;
  confirmed?: boolean;
  vacation?: VacationEditing;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const notice = useNotice();
  const first = shift?.day ?? draft?.day ?? vacation?.dates[0]?.day ?? week.week;
  const [chosen, setChosen] = useState<string[]>([first]);
  const multiple = !!vacation && !shift;
  const reasonFor = (person: Staff) => {
    if (!vacation) return null;
    const reasons = chosen.map((day) => vacation.blocked(person, day));
    return reasons.length && reasons.every(Boolean) ? reasons[0] : null;
  };
  // 되돌리기: 확정표는 연 시점의 표 전체를, 주간표 수정은 수정 전 값을 다시 저장한다. 주간표 새 근무 추가는 새 id를 몰라 되돌리기가 없다.
  const undo = (save: () => Promise<unknown>) => async () => { await save(); await onSaved(); };
  const undoConfirmed = undo(() => api("/schedule/original", "PUT", { shifts: week.shifts.map(toConfirmed) }));
  const from = vacation?.from ?? 540;
  const weeks = vacation ? [...new Set(vacation.dates.map((entry) => entry.week))] : [];
  // 여러 날짜: 날짜마다 순서대로 저장하고, 못 넣은 날짜와 이유를 모은다. 넣은 날짜는 선택에서 빠진다.
  async function saveMany(entry: { staff_id: number; start: number; end: number; role: string }) {
    const person = week.staff.find((item) => item.id === entry.staff_id)!;
    const failures: Failure[] = [];
    let saved = 0;
    for (const day of [...chosen].sort()) {
      const reason = vacation!.blocked(person, day)
        ?? (overlaps(week.shifts, { ...entry, day }) ? "같은 사람의 근무 시간이 겹칩니다." : null);
      if (reason) {
        failures.push({ day, reason });
        continue;
      }
      try {
        await api("/shifts", "POST", { ...entry, day });
        saved++;
      } catch (error) {
        failures.push({ day, reason: message(error) });
      }
    }
    if (saved) await onSaved();
    if (failures.length) {
      setChosen(failures.map((failure) => failure.day));
      throw new Error([
        saved ? `근무 ${saved}개는 저장했고, 아래 날짜는 넣지 못했어요.` : "아래 날짜에 넣지 못했어요.",
        ...failures.map((failure) => `${shortDay(failure.day)}: ${failure.reason}`),
      ].join("\n"));
    }
    onClose();
    notice(`근무 ${saved}개를 저장했어요.`);
  }
  return (
    <Modal title={confirmed ? (shift ? "확정 근무 수정" : "확정 근무 추가") : shift ? "근무 수정" : "근무 추가"} className={vacation ? "vac-editor" : ""} onClose={onClose}>
      <Form
        onClose={onClose}
        submit="저장하기"
        disabled={multiple && !chosen.length}
        onSave={async (form) => {
          const entry = {
            staff_id: numeric(form, "staff_id"),
            start: minutes(value(form, "start")),
            end: minutes(value(form, "end")),
            role: value(form, "role"),
          };
          if (entry.end <= entry.start) throw new Error("종료 시각은 시작 시각보다 늦어야 해요.");
          if (multiple) return saveMany(entry);
          const day = confirmed ? addDays(week.week, numeric(form, "weekday") - 1) : value(form, "day");
          const person = week.staff.find((item) => item.id === entry.staff_id);
          const blocked = vacation && person && vacation.blocked(person, day);
          if (blocked) throw new Error(blocked);
          if (overlaps(week.shifts, { ...entry, day }, shift?.id)) throw new Error("같은 사람의 근무 시간이 겹칩니다.");
          if (confirmed) {
            await api("/schedule/original", "PUT", { shifts: [...week.shifts.filter((item) => item.id !== shift?.id).map(toConfirmed), { ...entry, weekday: numeric(form, "weekday") }] });
          } else {
            await api(shift ? `/shifts/${shift.id}` : "/shifts", shift ? "PUT" : "POST", { ...entry, day });
          }
          onClose();
          await onSaved();
          notice("근무를 저장했어요.", confirmed ? undoConfirmed : shift && undo(() => api(`/shifts/${shift.id}`, "PUT", fields(shift))));
        }}
      >
        {confirmed ? (
          <Field label="요일">
            <select name="weekday" defaultValue={weekdayOf(shift?.day ?? draft?.day ?? week.week)}>
              {days.map((day, index) => <option key={day} value={index + 1}>{day}요일</option>)}
            </select>
          </Field>
        ) : multiple ? (
          <fieldset className="field choice-chips vac-dates">
            <legend>날짜 (여러 날 고르면 같은 시간으로 넣어요)</legend>
            {weeks.map((number) => (
              <div key={number} role="group" aria-label={number}>
                <span className="vac-dates-week" aria-hidden="true">{number}</span>
                {vacation!.dates.filter((entry) => entry.week === number).map(({ day }) => (
                  <label key={day}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(day)}
                      onChange={() => setChosen(chosen.includes(day) ? chosen.filter((item) => item !== day) : [...chosen, day])}
                    />
                    {shortDay(day)} {days[weekdayOf(day) - 1]}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        ) : (
          <Field label="날짜">
            {vacation ? (
              <input name="day" type="date" required value={chosen[0] ?? ""} onChange={(event) => setChosen([event.target.value])} />
            ) : (
              <input name="day" type="date" required defaultValue={first} />
            )}
          </Field>
        )}
        <Field label="근무자">
          <select name="staff_id" required defaultValue={shift?.staff_id}>
            {week.staff
              .filter(
                (person) => person.active || person.id === shift?.staff_id,
              )
              .map((person) => {
                const reason = reasonFor(person);
                return (
                  <option key={person.id} value={person.id} disabled={!!reason}>
                    {person.name}
                    {!person.active && " (비활성)"}
                    {reason && ` (${reason.startsWith("국가근로") ? "국가근로 종료" : "넣을 수 없음"})`}
                  </option>
                );
              })}
          </select>
        </Field>
        {vacation && !vacation.showRole ? (
          <input type="hidden" name="role" value={shift?.role ?? "general"} />
        ) : (
          <Field label="구분">
            <select name="role" defaultValue={shift?.role ?? "desk"}>
              <option value="desk">데스크</option>
              <option value="general">대기 근무</option>
            </select>
          </Field>
        )}
        <TimeSelect name="start" label="시작 시각" initial={shift?.start ?? draft?.start ?? from} min={540} max={1290} />
        <TimeSelect name="end" label="종료 시각" initial={shift?.end ?? draft?.end ?? from + 60} min={570} max={1320} />
        {shift && (
          <Action
            className="btn danger"
            run={async () => {
              if (!confirm("이 근무를 삭제할까요?")) return;
              if (confirmed) {
                await api("/schedule/original", "PUT", { shifts: week.shifts.filter((entry) => entry.id !== shift.id).map(toConfirmed) });
              } else {
                await api(`/shifts/${shift.id}`, "DELETE");
              }
              onClose();
              await onSaved();
              notice("근무를 삭제했어요.", confirmed ? undoConfirmed : undo(() => api("/shifts", "POST", fields(shift))));
            }}
          >
            삭제
          </Action>
        )}
      </Form>
    </Modal>
  );
}
