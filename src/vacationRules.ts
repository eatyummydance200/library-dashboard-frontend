// 시간표 계산 (화면과 무관한 순수 함수). ScheduleMonth.tsx(월간)·Vacation.tsx(방학)가 쓰고 scripts/check-vacation.mjs가 검사한다.
// 경고는 화면에만 보이고 저장을 막지 않는다. 서버가 막는 것은 휴일과 국가근로 종료 후 배정뿐이다.
import type { Holiday, Shift, Staff, Term, WorkHours } from "./types";
import { addDays, addMonths, monday, shortDay } from "./dates";
import { DAY_LIMIT, WORK_TYPES, fmt } from "./WorkHours";

export type TermWeek = { index: number; monday: string; dates: string[] };
/** 기간을 덮는 월~금 주 목록. 1주차는 시작일이 속한 주 */
export function termWeeks(term: Pick<Term, "start_date" | "end_date">): TermWeek[] {
  const weeks: TermWeek[] = [];
  for (let week = monday(term.start_date), index = 1; week <= term.end_date; week = addDays(week, 7), index++)
    weeks.push({ index, monday: week, dates: [0, 1, 2, 3, 4].map((offset) => addDays(week, offset)) });
  return weeks;
}

export type DayState =
  | { kind: "holiday"; name: string }
  | { kind: "out" }
  | { kind: "national-ended" }
  | { kind: "open" };
/** 날짜 상태. 휴일이 먼저이고, 기간 밖, 국가근로 종료일 다음 날부터, 나머지는 open */
export function dayState(date: string, term: Term, holidays: Holiday[]): DayState {
  const holiday = holidays.find((entry) => entry.day === date);
  if (holiday) return { kind: "holiday", name: holiday.name };
  if (date < term.start_date || date > term.end_date) return { kind: "out" };
  if (term.national_end_date && date > term.national_end_date) return { kind: "national-ended" };
  return { kind: "open" };
}

/** 그 사람을 그날 넣을 수 없으면 이유(서버와 같은 규칙). 국가근로 종료일 당일은 넣을 수 있다 */
export function blockedReason(person: Pick<Staff, "work_type">, date: string, term: Term, holidays: Holiday[]) {
  const state = dayState(date, term, holidays);
  if (state.kind === "holiday") return `휴일(${state.name})에는 근무를 넣을 수 없습니다.`;
  if (state.kind === "national-ended" && person.work_type === "national")
    return `국가근로 종료일(${term.national_end_date}) 이후에는 국가근로 학생을 배정할 수 없습니다.`;
  return null;
}

export type Warning =
  | { kind: "national-day"; date: string; staff_id: number; minutes: number }
  | { kind: "national-week"; date: string; staff_id: number; minutes: number }
  | { kind: "holiday"; date: string; staff_id: number; shift_id: number; name: string }
  | { kind: "national-ended"; date: string; staff_id: number; shift_id: number }
  | { kind: "period-ended"; date: string; staff_id: number; shift_id: number; period_end: string };

/**
 * 기간 안 날짜의 경고. 주 40시간은 기간 밖 날짜까지 월~금 전체로 계산하고 date는 그 주 월요일이다.
 * 근로 기간 종료는 국가근로가 아닌 학생이 work-hours의 period_end 다음 날 근무할 때다(국가근로는 national-ended가 맡는다).
 */
export function warnings(shifts: Shift[], term: Term, holidays: Holiday[], staff: Pick<Staff, "id" | "work_type">[], work: Pick<WorkHours, "staff_id" | "period_end">[] = []): Warning[] {
  const inTerm = (date: string) => date >= term.start_date && date <= term.end_date;
  const type = (id: number) => staff.find((person) => person.id === id)?.work_type ?? null;
  const result: Warning[] = [];
  const day = new Map<string, number>();
  const week = new Map<string, number>();
  for (const shift of shifts) {
    if (type(shift.staff_id) !== "national") continue;
    const length = shift.end - shift.start;
    day.set(`${shift.staff_id}/${shift.day}`, (day.get(`${shift.staff_id}/${shift.day}`) ?? 0) + length);
    week.set(`${shift.staff_id}/${monday(shift.day)}`, (week.get(`${shift.staff_id}/${monday(shift.day)}`) ?? 0) + length);
  }
  for (const [key, minutes] of [...day].sort()) {
    const [id, date] = key.split("/");
    if (inTerm(date) && minutes > DAY_LIMIT * 60) result.push({ kind: "national-day", date, staff_id: Number(id), minutes });
  }
  for (const [key, minutes] of [...week].sort()) {
    const [id, date] = key.split("/");
    if (date <= term.end_date && addDays(date, 4) >= term.start_date && minutes > WORK_TYPES.national.week * 60)
      result.push({ kind: "national-week", date, staff_id: Number(id), minutes });
  }
  for (const shift of [...shifts].sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start)) {
    if (!inTerm(shift.day)) continue;
    const state = dayState(shift.day, term, holidays);
    const base = { date: shift.day, staff_id: shift.staff_id, shift_id: shift.id };
    if (state.kind === "holiday") result.push({ kind: "holiday", ...base, name: state.name });
    else if (state.kind === "national-ended" && type(shift.staff_id) === "national") result.push({ kind: "national-ended", ...base });
    else if (type(shift.staff_id) !== "national") {
      const end = work.find((person) => person.staff_id === shift.staff_id)?.period_end;
      if (end && shift.day > end) result.push({ kind: "period-ended", ...base, period_end: end });
    }
  }
  return result;
}

/** 경고 한 줄 문구 */
export function warningText(warning: Warning, name: (id: number) => string) {
  switch (warning.kind) {
    case "national-day":
      return `${name(warning.staff_id)} 하루 ${fmt(warning.minutes / 60)}시간 (국가근로 ${DAY_LIMIT}시간까지)`;
    case "national-week":
      return `${name(warning.staff_id)} 이번 주 ${fmt(warning.minutes / 60)}시간 (국가근로 ${WORK_TYPES.national.week}시간까지)`;
    case "holiday":
      return `휴일(${warning.name})에 ${name(warning.staff_id)} 근무가 있어요. 지워 주세요.`;
    case "national-ended":
      return `국가근로 종료 후 ${name(warning.staff_id)} 근무가 있어요. 지워 주세요.`;
    case "period-ended":
      return `${name(warning.staff_id)} 근로 기간 종료(${shortDay(warning.period_end)}) 후 근무예요`;
  }
}

/** 하루 패널에 보여줄 경고: 그날 경고 + 그 주의 주 40시간 경고 */
export function warningsOn(list: Warning[], date: string) {
  return list.filter((warning) => warning.kind === "national-week" ? warning.date === monday(date) : warning.date === date);
}

export type VacationRow = {
  staff_id: number;
  name: string;
  work_type: WorkHours["work_type"];
  period_start: string;
  period_end: string;
  /** 최대(시간). 미지정이면 null이고 잔여도 null */
  limit: number | null;
  /** 방학 시작 전일 기준 잔여 = 최대 − (조정 + 근로 기간 시작 ~ 방학 시작 전일 근무) */
  before: number | null;
  /** 방학 기간(start_date~end_date) 근무 합 */
  assigned: number;
  /** 배정 후 잔여 = 잔여 − 방학 배정 */
  after: number | null;
};
/** 근로학생별 방학 시간(시간 단위). 방학 배정은 범위 조회 shifts로 계산해 work-hours의 period_end 컷과 무관하다 */
export function vacationSummary(work: WorkHours[], shifts: Shift[], term: Pick<Term, "start_date" | "end_date">): VacationRow[] {
  return work.map((person) => {
    const limit = person.work_type ? WORK_TYPES[person.work_type].total : null;
    const used = person.prior_minutes + person.days
      .filter((entry) => entry.day >= person.period_start && entry.day < term.start_date)
      .reduce((sum, entry) => sum + entry.minutes, 0);
    const assigned = shifts
      .filter((shift) => shift.staff_id === person.staff_id && shift.day >= term.start_date && shift.day <= term.end_date)
      .reduce((sum, shift) => sum + shift.end - shift.start, 0) / 60;
    const before = limit === null ? null : limit - used / 60;
    return {
      staff_id: person.staff_id,
      name: person.name,
      work_type: person.work_type,
      period_start: person.period_start,
      period_end: person.period_end,
      limit,
      before,
      assigned,
      after: before === null ? null : before - assigned,
    };
  });
}

/** 기본으로 볼 방학: 오늘이 속한 방학 → 다가오는 방학(가장 가까운) → 가장 최근 방학. 없으면 null */
export function pickVacation(terms: Term[], today: string) {
  const vacations = terms.filter((term) => term.kind === "vacation").sort((a, b) => a.start_date.localeCompare(b.start_date));
  return vacations.find((term) => term.start_date <= today && today <= term.end_date)
    ?? vacations.find((term) => term.start_date > today)
    ?? vacations.at(-1)
    ?? null;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** "12월 22일(화)" */
export function longDay(date: string) {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일(${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]})`;
}

// ---------- 월간 시간표 ----------

/** 관리자 일정 최대 글자 수(서버와 같다) */
export const NOTE_LIMIT = 20;
/** 기간 밖 날짜의 하루 표 범위(09:00~22:00) */
export const OPEN_HOURS: [number, number] = [540, 1320];

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const isWeekday = (date: string) => weekdayOf(date) >= 1 && weekdayOf(date) <= 5;

/**
 * 달력 한 달의 월~금 주 행. 그 달 1일~말일의 평일을 모두 덮고, 그 달 평일이 하나도 없는 행(1일이 토·일인 달의 앞 주)은 뺀다.
 * month는 "YYYY-MM". 행의 다른 달 날짜는 화면에서 흐리게 둔다.
 */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const weeks: string[][] = [];
  for (let week = monday(first); week <= last; week = addDays(week, 7)) {
    const dates = [0, 1, 2, 3, 4].map((offset) => addDays(week, offset));
    if (dates.some((date) => date.startsWith(month))) weeks.push(dates);
  }
  return weeks;
}
/** 월간 조회 범위: 첫 행 월요일 ~ 마지막 행 금요일(주 40시간 경고를 주 전체로 세려고 주 단위로 읽는다) */
export function monthRange(month: string) {
  const weeks = monthWeeks(month);
  return { from: weeks[0][0], to: weeks.at(-1)![4] };
}

/** 그 날짜가 속한 기간(기간끼리는 겹치지 않는다). 없으면 null */
export function termOf(date: string, terms: Term[]) {
  return terms.find((term) => term.start_date <= date && date <= term.end_date) ?? null;
}
/** 그 날짜의 하루 표 범위: 속한 기간의 표시 시간대, 기간 밖이면 09:00~22:00 */
export function displayOf(date: string, terms: Term[]): [number, number] {
  const term = termOf(date, terms);
  return term ? [term.display_start, term.display_end] : OPEN_HOURS;
}

/** 기간의 첫 평일(시작일이 주말이면 다음 월요일)과 마지막 평일. 달력에는 평일만 있어서 시작·끝 일정을 여기에 단다 */
function firstWeekday(term: Term) {
  let date = term.start_date;
  while (!isWeekday(date)) date = addDays(date, 1);
  return date <= term.end_date ? date : null;
}
function lastWeekday(term: Term) {
  let date = term.end_date;
  while (!isWeekday(date)) date = addDays(date, -1);
  return date >= term.start_date ? date : null;
}

/**
 * 자동 일정: 휴일 이름 → "{기간} 시작" → "국가근로 종료"(종료일 다음 날부터 기간 끝까지 매일) → "{기간} 끝".
 * 기간 밖 날짜는 휴일만.
 */
export function autoNotes(date: string, terms: Term[], holidays: Holiday[]) {
  const notes: string[] = [];
  const holiday = holidays.find((entry) => entry.day === date);
  if (holiday) notes.push(holiday.name);
  const term = termOf(date, terms);
  if (term) {
    if (date === firstWeekday(term)) notes.push(`${term.name} 시작`);
    if (term.national_end_date && date > term.national_end_date) notes.push("국가근로 종료");
    if (date === lastWeekday(term)) notes.push(`${term.name} 끝`);
  }
  return notes;
}
/** 날짜 칸 한 줄 일정: 자동 일정 + 관리자 일정을 " · "로 잇는다. 넘치면 화면에서 말줄임 */
export function noteLine(date: string, terms: Term[], holidays: Holiday[], memo?: string | null) {
  return [...autoNotes(date, terms, holidays), memo?.trim() ?? ""].filter(Boolean).join(" · ");
}
/** 날짜 옆 좁은 자리에 쓰는 일정: 기간 이름의 연도를 뺀다("2026 겨울방학 시작" → "겨울방학 시작"). 전체는 title과 하루 패널에 있다 */
export function cellNote(line: string) {
  return line.replace(/\d{4} (?=(?:1학기|2학기|여름방학|겨울방학) (?:시작|끝))/g, "");
}

// 기간 밖 날짜에 쓰는 가짜 기간(국가근로 종료 없음). 경고 계산에만 쓴다
const outside = (start_date: string, end_date: string): Term => ({
  id: 0, name: "", kind: "semester", start_date, end_date, national_end_date: null, display_start: OPEN_HOURS[0], display_end: OPEN_HOURS[1],
});
/**
 * from~to(양끝 포함) 전체의 경고. 날짜를 속한 기간별로 이어진 구간으로 나눠 warnings()를 그대로 쓰고,
 * 기간 밖 구간은 국가근로 종료가 없는 기간처럼 센다. 구간 경계에 걸친 주 40시간 경고는 하나만 남긴다.
 */
export function rangeWarnings(shifts: Shift[], from: string, to: string, terms: Term[], holidays: Holiday[], staff: Pick<Staff, "id" | "work_type">[], work: Pick<WorkHours, "staff_id" | "period_end">[] = []): Warning[] {
  const parts: Term[] = [];
  let current: { term: Term | null; start: string; end: string } | null = null;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const term = termOf(date, terms);
    if (current && current.term?.id === term?.id) current.end = date;
    else {
      if (current) parts.push(current.term ? { ...current.term, start_date: current.start, end_date: current.end } : outside(current.start, current.end));
      current = { term, start: date, end: date };
    }
  }
  if (current) parts.push(current.term ? { ...current.term, start_date: current.start, end_date: current.end } : outside(current.start, current.end));
  const seen = new Set<string>();
  return parts.flatMap((part) => warnings(shifts, part, holidays, staff, work)).filter((warning) => {
    if (warning.kind !== "national-week") return true;
    const key = `${warning.staff_id}/${warning.date}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
/** 그 사람을 그날 넣을 수 없으면 이유: 휴일은 누구나, 국가근로 종료 후는 국가근로 학생만(속한 기간 기준) */
export function blockedOn(person: Pick<Staff, "work_type">, date: string, terms: Term[], holidays: Holiday[]) {
  return blockedReason(person, date, termOf(date, terms) ?? outside(date, date), holidays);
}
/** 그 달의 평일(달력 칸 중 그 달 날짜) */
export function monthDates(month: string) {
  return monthWeeks(month).flat().filter((date) => date.startsWith(month));
}
/** 달을 열 때 고를 날: 이번 달이면 오늘(주말이면 다음 평일, 없으면 마지막 평일), 다른 달이면 첫 평일 */
export function monthDefaultDay(month: string, today: string) {
  const dates = monthDates(month);
  return today.startsWith(month) ? dates.find((date) => date >= today) ?? dates.at(-1)! : dates[0];
}
/** "2026년 12월" */
export function monthLabel(month: string) {
  return `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월`;
}

/** 시간표 칸·블록에 보일 짧은 이름: 한글 세 글자 이상이면 성을 빼고 뒤 두 글자(이나래 → 나래). 두 글자·한글이 아니면 그대로.
 *  전체 이름은 title·aria-label·필터·편집 창에서 쓴다. */
export function shortName(name: string) {
  const chars = [...name.trim()];
  return chars.length >= 3 && /^[가-힣]+$/.test(name.trim()) ? chars.slice(-2).join("") : name;
}
