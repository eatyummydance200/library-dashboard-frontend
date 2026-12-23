// 방학 페이지 (#vacation, 시간표 탭의 하위 페이지: 시간표 머리 "방학" 버튼으로 열고 뒤로가기로 돌아간다). 근로학생별 방학 시간 | 근로 유형별 근로 기준 (가로 3:2, 좁으면 아래로).
// 방학 날짜의 근무 편집은 월간 시간표(ScheduleMonth.tsx)에서 한다. 방학이 여러 개면 기간 메뉴로 고른다.
import { useState } from "react";
import { useResource } from "./api";
import type { ShiftRange, Term, User, WorkHours, WorkType } from "./types";
import { addDays, shortDay, today as todayDate } from "./dates";
import { Card, ListHeader, PageTop } from "./tds";
import { AdminMenu, Icon, Loading, Menu, ResourceError } from "./ui";
import { BackLink, useAutoRefresh } from "./Schedule";
import { DAY_LIMIT, WORK_TYPES, fmt } from "./WorkHours";
import { longDay, pickVacation, termWeeks, vacationSummary } from "./vacationRules";
import "./schedule.css";
import "./vacation.css";

type Resource<T> = { data?: T; error?: string; refresh: () => Promise<void> };
type Props = {
  user: User;
  onTerms?: () => void;
  onBack?: () => void;
};

/** 기간 목록을 읽고 볼 방학을 정한다. 방학이 없으면 등록 안내(관리자만 관리 화면으로). */
export default function Vacation({ user, onTerms = () => {}, onBack = () => {} }: Props) {
  const terms = useResource<{ terms: Term[] }>("/terms");
  const [chosen, setChosen] = useState<number | null>(null);
  const list = terms.data?.terms ?? [];
  const vacations = list.filter((term) => term.kind === "vacation");
  const term = vacations.find((entry) => entry.id === chosen) ?? pickVacation(list, todayDate());
  if (!terms.data || !term) return <VacationEmpty user={user} terms={terms} onTerms={onTerms} onBack={onBack} />;
  return <VacationRange key={term.id} user={user} term={term} terms={list} onChoose={setChosen} onTerms={onTerms} onBack={onBack} />;
}

export function VacationEmpty({ user, terms, onTerms = () => {}, onBack = () => {} }: Props & { terms: Resource<{ terms: Term[] }> }) {
  const admin = user.role === "admin";
  return (
    <section className="view schedule-workspace vac-page" aria-label="방학">
      <BackLink onBack={onBack} />
      <PageTop
        title="방학"
        actions={admin && <AdminMenu><button type="button" onClick={onTerms}>기간·휴일 관리</button></AdminMenu>}
      />
      <Card label="방학">
        {terms.data ? (
          <p className="sch-empty-note">{admin ? "기간·휴일 관리에서 방학을 등록해 주세요." : "등록된 방학이 없어요."}</p>
        ) : (
          <Loading error={terms.error} retry={terms.refresh} />
        )}
      </Card>
    </section>
  );
}

function VacationRange(props: Props & { term: Term; terms: Term[]; onChoose: (id: number) => void }) {
  const { term } = props;
  // 방학 배정 시간은 기간 안 근무로 센다
  const range = useResource<ShiftRange>(`/schedule?from=${term.start_date}&to=${term.end_date}`);
  const work = useResource<{ staff: WorkHours[] }>("/work-hours");
  useAutoRefresh([range.refresh, work.refresh]);
  return <VacationBoard {...props} range={range} work={work} />;
}

const TYPE_ORDER: WorkType[] = ["national", "service6", "service4"];
const hours = (value: number) => `${fmt(value)}h`;

export function VacationBoard({ user, term, terms, range, work, onChoose, onTerms = () => {}, onBack = () => {} }: Props & {
  term: Term;
  terms: Term[];
  range: Resource<ShiftRange>;
  work: Resource<{ staff: WorkHours[] }>;
  onChoose: (id: number) => void;
}) {
  const admin = user.role === "admin";
  const weeks = termWeeks(term);
  const vacations = terms.filter((entry) => entry.kind === "vacation");
  const holidays = (range.data?.holidays ?? []).filter((entry) => entry.day >= term.start_date && entry.day <= term.end_date);
  const rows = work.data && range.data ? vacationSummary(work.data.staff, range.data.shifts, term) : [];
  const periodOf = (type: WorkType) => {
    const person = work.data?.staff.find((entry) => entry.work_type === type);
    return person ? `${shortDay(person.period_start)} ~ ${shortDay(person.period_end)}` : "–";
  };
  const loading = !work.data ? work : !range.data ? range : null;

  return (
    <section className="view schedule-workspace vac-page" aria-label="방학">
      <BackLink onBack={onBack} />
      <PageTop
        title="방학"
        lower={`${term.name} · ${longDay(term.start_date)} ~ ${longDay(term.end_date)} · ${weeks.length}주${range.data ? ` · 휴일 ${holidays.length}일` : ""}`}
        actions={<>
          {vacations.length > 1 && (
            <Menu className="admin-menu" label="다른 방학 보기" summary={<>기간<Icon name="chevron" /></>}>
              {vacations.map((entry) => (
                <button key={entry.id} type="button" aria-current={entry.id === term.id ? "true" : undefined} onClick={() => onChoose(entry.id)}>
                  {entry.name}
                </button>
              ))}
            </Menu>
          )}
          {admin && <AdminMenu><button type="button" onClick={onTerms}>기간·휴일 관리</button></AdminMenu>}
        </>}
      />
      <div className="vac-row">
        <Card className="sch-card vac-summary" labelledBy="vac-summary-title">
          <ListHeader id="vac-summary-title" title="근로학생별 방학 시간" />
          {!loading ? (
            <>
              <ResourceError error={work.error} retry={work.refresh} />
              <ResourceError error={range.error} retry={range.refresh} />
              <div className="vac-table-wrap">
                <table className="vac-table">
                  <thead>
                    <tr>
                      <th scope="col">이름</th>
                      <th scope="col">근로 유형</th>
                      <th scope="col">근로 기간</th>
                      <th scope="col" className="is-num">최대</th>
                      <th scope="col" className="is-num">{shortDay(addDays(term.start_date, -1))} 기준 잔여</th>
                      <th scope="col" className="is-num">방학 배정</th>
                      <th scope="col" className="is-num">배정 후 잔여</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.staff_id}>
                        <th scope="row">{row.name}</th>
                        <td>{row.work_type ? WORK_TYPES[row.work_type].label : "미지정"}</td>
                        <td>~ {shortDay(row.period_end)}</td>
                        <td className="is-num">{row.limit === null ? "–" : hours(row.limit)}</td>
                        <td className="is-num">{row.before === null ? "–" : hours(row.before)}</td>
                        <td className="is-num">{hours(row.assigned)}</td>
                        <td className={`is-num is-strong${row.after !== null && row.after < 0 ? " is-over" : ""}`}>{row.after === null ? "–" : hours(row.after)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && <p className="sch-empty-note">재직 중인 근무자가 없어요.</p>}
              </div>
            </>
          ) : (
            <Loading error={loading.error} retry={loading.refresh} />
          )}
        </Card>
        <Card className="sch-card vac-rules" labelledBy="vac-rules-title">
          <ListHeader id="vac-rules-title" title="근로 유형별 근로 기준" />
          <div className="vac-table-wrap">
            <table className="vac-table">
              <thead>
                <tr>
                  <td />
                  {TYPE_ORDER.map((type) => <th key={type} scope="col">{WORK_TYPES[type].label}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">근로 기간</th>
                  {TYPE_ORDER.map((type) => <td key={type}>{periodOf(type)}</td>)}
                </tr>
                {([["하루", () => DAY_LIMIT], ["한 주", (type: WorkType) => WORK_TYPES[type].week], ["한 달", (type: WorkType) => WORK_TYPES[type].month], ["총 근로시간", (type: WorkType) => WORK_TYPES[type].total]] as const).map(([name, limit]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    {TYPE_ORDER.map((type) => {
                      const value = limit(type);
                      return <td key={type} className={value ? undefined : "is-none"}>{value ? `${value}시간` : "제한 없음"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </section>
  );
}
