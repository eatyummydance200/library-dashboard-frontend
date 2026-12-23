export type WorkType = "national" | "service4" | "service6";
export interface Staff {
  id: number;
  name: string;
  phone: string;
  active: number;
  work_type: WorkType | null;
}
// GET /work-hours 한 사람. days는 기간(양끝 포함) 안 날짜별 근무 분 합, 0분 날은 없다.
export interface WorkHours {
  staff_id: number;
  name: string;
  work_type: WorkType | null;
  period_start: string;
  period_end: string;
  prior_minutes: number;
  days: { day: string; minutes: number }[];
}
export interface Teacher {
  id: number;
  name: string;
  extension: string;
  phone: string;
  position: string;
  location: string;
}
export interface User {
  id: number;
  username: string;
  role: "admin" | "viewer";
  staff_id: number | null;
}
export interface Account extends User {
  active: number;
}
export interface Shift {
  id: number;
  staff_id: number;
  day: string;
  start: number;
  end: number;
  role: "desk" | "general";
}
// GET /holidays, /schedule의 holidays. 날짜당 하나, 기간과 상관없다.
export interface Holiday {
  id: number;
  day: string;
  name: string;
}
// GET /schedule의 notes. 관리자가 적는 날짜별 일정(하루 1개, 20자 이하). 구 백엔드에는 없다.
export interface DayNote {
  day: string;
  text: string;
}
export type TermKind = "semester" | "vacation";
// GET /terms. 날짜는 양끝 포함, 표시 시간대는 자정 기준 분. national_end_date 다음 날부터 국가근로 학생을 넣을 수 없다.
export interface Term {
  id: number;
  name: string;
  kind: TermKind;
  start_date: string;
  end_date: string;
  national_end_date: string | null;
  display_start: number;
  display_end: number;
}
export interface Week {
  week: string;
  staff: Staff[];
  shifts: Shift[];
  holidays?: Holiday[]; // 확정표를 주에 얹은 OriginalWeek에는 없다
  notes?: DayNote[];
}
// GET /schedule?from&to (양끝 포함)
export interface ShiftRange {
  from: string;
  to: string;
  staff: Staff[];
  shifts: Shift[];
  holidays: Holiday[];
  notes?: DayNote[];
}
export interface OriginalWeek extends Week {
  saved: boolean;
}
export interface ConfirmedShift extends Omit<Shift, "day"> {
  weekday: number;
}
export interface ConfirmedTable {
  saved: boolean;
  staff: Staff[];
  shifts: ConfirmedShift[];
}
export interface WeeklyHours {
  staff_id: number;
  total_minutes: number;
  desk_minutes: number;
  opens: number;
  closes: number;
}
export interface Duty {
  teacher_id: number;
  teacher: string;
  extension: string;
  phone: string;
}
export interface Status {
  at: string;
  previous: Shift[];
  current: Shift[];
  next: Shift[];
  previous_at: string | null;
  next_at: string | null;
}
export interface Issue {
  id: number;
  day: string;
  end_day: string;
  category: string;
  title: string;
  body: string;
  author: string;
  author_id: number;
  done: number;
  created_at: string;
}
export interface TaggingData {
  year: number;
  staff: Staff[];
  tags: { staff_id: number; month: number; completed: number }[];
}
export interface ArchiveTask {
  id?: number;
  newspaper: string;
  completed: number;
  completed_at?: string | null;
  completed_by_name?: string | null;
}
export interface Assignment {
  group_number: number;
  staff_id: number | null;
  staff_name: string;
  tasks: ArchiveTask[];
}
export interface ArchiveData {
  month: string;
  draw: null | { created_at: string; created_by_name: string };
  assignments: Assignment[];
  groups: string[][];
  participants: { id: number; name: string }[];
}
export interface CleaningRecord {
  month: string;
  created_by: number;
  username: string;
  created_at: string;
  staff: { id: number; name: string }[];
}
export interface ManualData {
  content: string;
  updated_at: string | null;
  updated_by: string | null;
}
export type RegulationsData = ManualData;
export interface Extension {
  number: string;
  place: string;
}
export interface ChatAnswer {
  id: number;
  outcome: "answered" | "not_found" | "refused";
  answer: string;
  sections: string[];
  extensions: Extension[];
  today_count: number;
  warn: boolean;
}
export interface QuestionRecord {
  id: number;
  username: string;
  question: string;
  outcome: ChatAnswer["outcome"];
  answer: string;
  sections: string[];
  extensions: Extension[];
  created_at: string;
  flagged_at: string | null;
  flag_note: string | null;
  resolved_at: string | null;
}
export interface QuestionLog {
  summary: { today_count: number; month_count: number; month_cost_usd: number };
  items: QuestionRecord[];
}
