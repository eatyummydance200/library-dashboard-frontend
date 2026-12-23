// 월간 시간표 (시간표 탭 기본 화면, [월간|주간]의 월간. 옆의 "학기"·"방학" 버튼으로 하위 페이지를 연다). 위: 달력 한 달(월~금) | 오른쪽(모바일은 아래): 누른 날 하루 패널.
// 학기·방학 날짜를 모두 보여주고, 날짜 칸에는 근무자 이름표와 한 줄 일정(휴일·기간 시작/끝·국가근로 종료 + 관리자 일정)을 둔다.
// 하루 패널은 그날 편집기다(관리자): 빈 곳 클릭 추가, 블록 클릭 수정·삭제, 블록 끌기 시간 이동, 끝 끌기 길이 조절(Schedule.tsx의 useShiftDrag).
// 달력 칸·하루 표는 vacation.css·schedule.css를 쓴다.
import { useState } from "react";
import type { CSSProperties } from "react";
import { api, useResource } from "./api";
import type { Shift, ShiftRange, Term, User, WorkHours } from "./types";
import { addMonths, shortDay, today as todayDate } from "./dates";
import { Card, ListRow, PageTop } from "./tds";
import { Action, AdminMenu, Field, Form, Icon, Loading, Modal, ResourceError, useMobile, useNotice, value } from "./ui";
import { DayTrack, ModeSwitch, PageLinks, PersonFilter, ShiftEditor, TimeAxis, useAutoRefresh, useFlash, useShiftDrag } from "./Schedule";
import type { Draft, Editing, SchedulePage, ScheduleMode } from "./Schedule";
import { fmt } from "./WorkHours";
import {
  NOTE_LIMIT,
  autoNotes,
  blockedOn,
  displayOf,
  longDay,
  monthDefaultDay,
  monthLabel,
  monthRange,
  monthWeeks,
  noteLine,
  rangeWarnings,
  shortName,
  termOf,
  warningsOn,
  warningText,
} from "./vacationRules";
import "./schedule.css";
import "./vacation.css";

type Resource<T> = { data?: T; error?: string; refresh: () => Promise<void> };
type Props = {
  user: User;
  onMode?: (mode: ScheduleMode) => void;
  onPage?: (page: SchedulePage) => void;
  onTerms?: () => void;
};

export default function ScheduleMonth(props: Props) {
  const today = todayDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(() => monthDefaultDay(today.slice(0, 7), today));
  const { from, to } = monthRange(month);
  const range = useResource<ShiftRange>(`/schedule?from=${from}&to=${to}`);
  const terms = useResource<{ terms: Term[] }>("/terms");
  const work = useResource<{ staff: WorkHours[] }>("/work-hours");
  useAutoRefresh([range.refresh, terms.refresh, work.refresh]);
  return (
    <MonthBoard
      {...props}
      month={month}
      selected={selected}
      today={today}
      range={range}
      terms={terms}
      work={work}
      onMonth={(next) => {
        setMonth(next);
        setSelected(monthDefaultDay(next, today));
      }}
      onSelect={setSelected}
    />
  );
}

const nameOf = (staff: ShiftRange["staff"], id: number) => staff.find((person) => person.id === id)?.name ?? "근무자";

export function MonthBoard({ user, month, selected, today, range, terms, work, onMonth, onSelect, onMode = () => {}, onPage = () => {}, onTerms = () => {} }: Props & {
  month: string;
  selected: string;
  today: string;
  range: Resource<ShiftRange>;
  terms: Resource<{ terms: Term[] }>;
  work: Resource<{ staff: WorkHours[] }>;
  onMonth: (month: string) => void;
  onSelect: (date: string) => void;
}) {
  const admin = user.role === "admin";
  const mobile = useMobile();
  const [picked, setPicked] = useState<number[]>([]);
  const [editor, setEditor] = useState<{ shift?: Shift; draft?: Draft } | null>(null);
  const [noting, setNoting] = useState(false);
  const weeks = monthWeeks(month);
  const { from: rangeFrom, to: rangeTo } = monthRange(month);
  const data = range.data;
  const termList = terms.data?.terms ?? [];
  const holidays = data?.holidays ?? [];
  const notes = data?.notes ?? [];
  const shifts = data?.shifts ?? [];
  const staff = data?.staff ?? [];
  const thisMonth = today.slice(0, 7);
  const list = rangeWarnings(shifts, rangeFrom, rangeTo, termList, holidays, staff, work.data?.staff);
  const shown = staff.filter((person) => person.active || shifts.some((shift) => shift.staff_id === person.id && shift.day.startsWith(month)));
  const dimmed = (id: number) => !!picked.length && !picked.includes(id);
  const memoOf = (date: string) => notes.find((entry) => entry.day === date)?.text ?? null;
  const holidayOf = (date: string) => holidays.find((entry) => entry.day === date)?.name;

  // 누른 날(하루 패널)
  const term = termOf(selected, termList);
  const holiday = holidayOf(selected);
  const memo = memoOf(selected);
  const selectedNotes = [...autoNotes(selected, termList, holidays), ...(memo ? [memo] : [])];
  const savedDay = shifts.filter((shift) => shift.day === selected);
  const dayWarnings = warningsOn(list, selected);
  const violating = new Set(dayWarnings.flatMap((warning) => "shift_id" in warning && warning.kind !== "period-ended" ? [warning.shift_id] : []));
  const total = savedDay.reduce((sum, shift) => sum + shift.end - shift.start, 0) / 60;
  const [displayStart, displayEnd] = displayOf(selected, termList);
  // 표시 시간대 밖 근무가 있으면 그만큼 늘려서 숨기지 않는다(끄는 중에 눈금이 바뀌지 않게 저장된 근무로 잰다)
  const from = Math.min(displayStart, ...savedDay.map((shift) => shift.start));
  const to = Math.max(displayEnd, ...savedDay.map((shift) => shift.end));
  const canEdit = admin && !!data && !holiday;
  const draft = { day: selected, start: displayStart, end: displayStart + 60 };
  const refreshAll = async () => { await Promise.all([range.refresh(), work.refresh()]); };
  // 하루 패널 끌기: 주간표와 같은 규칙. 표시 시간대 안(이미 밖에 있던 근무는 그 끝까지)에서 30분 단위, 터치는 길게 눌러 끈다.
  const drag = useShiftDrag({
    shifts: data?.shifts,
    refresh: refreshAll,
    dates: [selected],
    from,
    to,
    bounds: (shift) => [Math.min(displayStart, shift.start), Math.max(displayEnd, shift.end)],
    check: (shift, next) => {
      const person = staff.find((entry) => entry.id === shift.staff_id);
      return person ? blockedOn(person, next.day, termList, holidays) : null;
    },
    touch: true,
    dayName: longDay,
  });
  const { dragged, find } = drag;
  const flash = useFlash(data?.shifts, `month/${month}`);
  const dayShifts = drag.visible.filter((shift) => shift.day === selected).sort((a, b) => a.start - b.start || a.id - b.id);
  const pick = (date: string) => {
    onSelect(date);
    if (mobile) document.getElementById("month-day-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // 관리자: 빈 곳 클릭 추가(휴일 아님), 블록 클릭 수정·삭제, 끌기 이동·길이 조절(휴일 아님)
  const editing: Editing = admin && data ? {
    onAdd: canEdit ? (next) => { if (!dragged.current) setEditor({ draft: next }); } : undefined,
    onEdit: (shift) => { if (!dragged.current) setEditor({ shift: find(shift) }); },
    ...(canEdit ? {
      onResize: (event, shift, edge) => drag.startResize(event, find(shift), edge),
      onMove: (event, shift) => drag.startMove(event, find(shift)),
    } satisfies Editing : {}),
  } : {};
  // 근무 추가 창의 날짜 칩: 그 달 평일 중 휴일이 아닌 날, 달력 행별로 묶는다
  const openDates = weeks.flatMap((week, index) => week
    .filter((date) => date.startsWith(month) && !holidayOf(date))
    .map((day) => ({ day, week: `${index + 1}주` })));

  return (
    <section className="view schedule-workspace vac-page" aria-label="월간 시간표">
      <PageTop
        title="시간표"
        lower={!mobile && admin ? "날짜를 누르면 오른쪽에서 그날을 고쳐요. 빈 곳을 누르면 근무 추가, 근무를 누르면 수정, 위·아래 끝을 끌면 길이, 블록을 끌면 시간을 바꿔요." : undefined}
        actions={<>
          <ModeSwitch value="month" onChange={onMode} />
          <PageLinks onPage={onPage} />
          {admin && (
            <AdminMenu>
              <button type="button" disabled={!canEdit} onClick={() => setEditor({ draft })}>근무 추가</button>
              <button type="button" disabled={!data} onClick={() => setNoting(true)}>{memo ? "일정 수정" : "일정 추가"}</button>
              <hr />
              <button type="button" onClick={onTerms}>기간·휴일 관리</button>
              {mobile && <p className="menu-hint">날짜를 누르면 아래에 그날이 보여요. 빈 곳을 누르면 근무 추가, 근무를 누르면 수정이에요. 근무를 길게 눌러 끌면 시간을 옮기고, 위·아래 끝을 끌면 길이를 바꿔요.</p>}
            </AdminMenu>
          )}
        </>}
      />
      <div className="vac-main">
        <Card className="sch-card" label="월간 근무 시간표">
          <div className="sch-head">
            <div className="sch-week">
              <button type="button" className="sch-nav" aria-label="이전 달" onClick={() => onMonth(addMonths(month, -1))}><Icon name="left" /></button>
              <strong className="sch-title" aria-live="polite">{monthLabel(month)}</strong>
              <button type="button" className="sch-nav" aria-label="다음 달" onClick={() => onMonth(addMonths(month, 1))}><Icon name="chevron" /></button>
              {month !== thisMonth && <button type="button" className="text-btn sch-today" onClick={() => onMonth(thisMonth)}>이번 달로</button>}
            </div>
            <span className="sch-legend"><PersonFilter staff={shown} picked={picked} onChange={setPicked} /></span>
          </div>
          {data ? (
            <>
              <ResourceError error={range.error} retry={range.refresh} />
              <ResourceError error={terms.error} retry={terms.refresh} />
              <div className="vac-scroll">
                <div className="vac-cal is-month" role="group" aria-label={`${monthLabel(month)} 달력. 날짜를 누르면 그날을 ${mobile ? "아래에" : "오른쪽에"} 보여줘요`}>
                  <div className="vac-cal-row" aria-hidden="true">
                    {["월", "화", "수", "목", "금"].map((name) => <span key={name} className="vac-dh">{name}</span>)}
                  </div>
                  {weeks.map((week) => (
                    <div key={week[0]} className="vac-cal-row">
                      {week.map((date) => {
                        if (!date.startsWith(month))
                          return <span key={date} className="vac-cell is-outside" aria-hidden="true"><span className="vac-cell-top"><strong>{shortDay(date)}</strong></span></span>;
                        const names = [...new Set(shifts.filter((shift) => shift.day === date).sort((a, b) => a.start - b.start).map((shift) => shift.staff_id))];
                        const closed = !!holidayOf(date);
                        const cellTerm = termOf(date, termList);
                        const nationalEnded = !!cellTerm?.national_end_date && date > cellTerm.national_end_date;
                        const line = noteLine(date, termList, holidays, memoOf(date));
                        const warn = warningsOn(list, date).filter((warning) => warning.kind !== "national-week").length;
                        const cls = ["vac-cell"];
                        if (closed) cls.push("is-closed");
                        if (nationalEnded) cls.push("is-ended");
                        if (date === selected) cls.push("is-selected");
                        if (date === today) cls.push("is-today");
                        if (warn) cls.push("is-warn");
                        return (
                          <button
                            key={date}
                            type="button"
                            className={cls.join(" ")}
                            aria-pressed={date === selected}
                            aria-label={`${longDay(date)}${date === today ? " 오늘" : ""}${line ? ` · ${line}` : ""}${names.length ? ` · 근무 ${names.map((id) => nameOf(staff, id)).join(", ")}` : ""}${warn ? ` · 경고 ${warn}개` : ""}`}
                            onClick={() => pick(date)}
                          >
                            <span className="vac-cell-top">
                              <strong>{Number(date.slice(8))}</strong>
                              {!!warn && <span className="vac-tag" aria-hidden="true">경고 {warn}</span>}
                            </span>
                            {line && <span className="vac-note" title={line} aria-hidden="true">{line}</span>}
                            {!!names.length && (
                              <span className="vac-names" aria-hidden="true">
                                {names.map((id) => <span key={id} className={`vac-name${dimmed(id) ? " is-dim" : ""}`}>{shortName(nameOf(staff, id))}</span>)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <Loading error={range.error} retry={range.refresh} />
          )}
        </Card>
        <Card className="sch-card vac-detail" labelledBy="month-day-title">
          <div className="vac-day-head">
            {term && <span className="vac-day-upper">{term.name}</span>}
            <h2 id="month-day-title">{longDay(selected)}</h2>
            <span className="vac-day-sum">{savedDay.length ? `근무 ${fmt(total)}시간` : "근무 없음"}</span>
          </div>
          {!data ? (
            <Loading error={range.error} retry={range.refresh} />
          ) : (
            <>
              <ListRow
                className="vac-note-row"
                title="일정"
                sub={selectedNotes.length ? selectedNotes.join(" · ") : "없음"}
                right={admin && <button type="button" className="text-btn" onClick={() => setNoting(true)}>{memo ? "일정 수정" : "일정 추가"}</button>}
              />
              {holiday && !dayShifts.length && (
                <div className="vac-closed">
                  <strong>근무 없음</strong>
                  <span>{holiday}</span>
                </div>
              )}
              {(!holiday || !!dayShifts.length) && (
                <div className="sch-board is-single vac-board" style={{ "--slots": (to - from) / 30 } as CSSProperties} aria-label="30분 단위 하루 근무 시간표">
                  <TimeAxis from={from} to={to} />
                  <DayTrack
                    key={selected}
                    date={selected}
                    shifts={dayShifts}
                    staff={staff}
                    changed={violating}
                    changedLabel="규칙 위반"
                    dim={picked}
                    flash={flash}
                    dragging={drag.adjust?.id}
                    today={selected === today}
                    holiday={holiday}
                    from={from}
                    to={to}
                    mixed
                    {...editing}
                  />
                </div>
              )}
              {!!dayWarnings.length && (
                <ul className="vac-warn" aria-label="경고">
                  {dayWarnings.map((warning, index) => <li key={index}>{warningText(warning, (id) => nameOf(staff, id))}</li>)}
                </ul>
              )}
              {admin && !holiday && (
                <div className="vac-day-actions">
                  <button type="button" className="btn primary large" disabled={!canEdit} onClick={() => setEditor({ draft })}>
                    근무 추가
                  </button>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
      {editor && data && (
        <ShiftEditor
          key={editor.shift?.id ?? `new/${editor.draft?.day}`}
          week={{ week: selected, staff, shifts }}
          shift={editor.shift}
          draft={editor.draft}
          vacation={{
            dates: openDates,
            blocked: (person, day) => blockedOn(person, day, termList, holidays),
            from: displayStart,
            to: displayEnd,
            showRole: term?.kind !== "vacation",
          }}
          onClose={() => setEditor(null)}
          onSaved={refreshAll}
        />
      )}
      {noting && admin && <NoteEditor day={selected} text={memo} onClose={() => setNoting(false)} onSaved={range.refresh} />}
    </section>
  );
}

/** 관리자 일정(하루 1개, 20자 이하). 저장은 덮어쓰기, 삭제는 그날 일정을 지운다. 오류 문구는 서버 그대로 */
export function NoteEditor({ day, text, onClose, onSaved }: { day: string; text: string | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const notice = useNotice();
  const [draft, setDraft] = useState(text ?? "");
  // 되돌리기: 이전 일정으로 다시 저장하거나, 없었으면 지운다
  const undo = async () => {
    await (text ? api(`/notes/${day}`, "PUT", { text }) : api(`/notes/${day}`, "DELETE"));
    await onSaved();
  };
  return (
    <Modal title={`${longDay(day)} 일정 ${text ? "수정" : "추가"}`} onClose={onClose}>
      <Form
        onClose={onClose}
        onSave={async (form) => {
          const next = value(form, "text").trim();
          if (!next) throw new Error("일정을 입력해주세요.");
          await api(`/notes/${day}`, "PUT", { text: next });
          onClose();
          await onSaved();
          notice("일정을 저장했어요.", undo);
        }}
      >
        <Field label="일정">
          <input name="text" required maxLength={NOTE_LIMIT} placeholder="예: 서가 점검" value={draft} onChange={(event) => setDraft(event.target.value)} />
        </Field>
        <p className="hint" aria-live="polite">{draft.length}/{NOTE_LIMIT}자 · 날짜 칸에는 휴일·기간 일정 뒤에 한 줄로 보여요.</p>
        {text && (
          <Action
            className="btn danger"
            run={async () => {
              if (!confirm("이 일정을 삭제할까요?")) return;
              await api(`/notes/${day}`, "DELETE");
              onClose();
              await onSaved();
              notice("일정을 삭제했어요.", undo);
            }}
          >
            삭제
          </Action>
        )}
      </Form>
    </Modal>
  );
}
