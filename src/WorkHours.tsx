// 학기당 근무 시간: 시간표 탭 카드(HoursCard)와 개인 근무 기록 화면(WorkHoursPage).
// 시안 docs/handoff/shift-hours/mockup-record.html의 chart()·untangle()·조정 팝업을 옮겼다. 기간은 서버가 정한다.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, useResource } from "./api";
import type { User, WorkHours, WorkType } from "./types";
import { addDays, addMonths, days, monday, today as todayDate } from "./dates";
import { Card, ListHeader, PageTop } from "./tds";
import { Form, Icon, Loading, Modal, ResourceError, Stepper, useNotice, value } from "./ui";
import "./work-hours.css";

type Resource = { data?: { staff: WorkHours[] }; error?: string; refresh: () => Promise<void> };

// 한도(시간). week 0은 제한 없음. 하루 한도는 모든 유형 8시간.
export const WORK_TYPES: Record<WorkType, { who: string; label: string; span: string; total: number; month: number; week: number }> = {
  national: { who: "국가근로장학생", label: "국가근로", span: "학기", total: 400, month: 80, week: 40 },
  service4: { who: "봉사장학생(4개월)", label: "봉사장학 4개월", span: "근로 기간", total: 320, month: 100, week: 0 },
  service6: { who: "봉사장학생(6개월)", label: "봉사장학 6개월", span: "근로 기간", total: 480, month: 100, week: 0 },
};
export const DAY_LIMIT = 8;

/** 시간 숫자: 정수면 그대로, 아니면 소수 한 자리 (3.5) */
export const fmt = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

/** 시간 단위 합계. 완료 = 조정 + 오늘 이전, 예정 = 오늘부터. 월 합계에는 조정을 넣지 않는다. */
export function summarize(p: WorkHours, today: string) {
  const prior = p.prior_minutes / 60;
  const months: Record<string, { done: number; plan: number }> = {};
  let done = prior;
  let plan = 0;
  for (const { day, minutes } of p.days) {
    if (day < p.period_start || day > p.period_end) continue;
    const h = minutes / 60;
    const month = (months[day.slice(0, 7)] ??= { done: 0, plan: 0 });
    if (day < today) {
      month.done += h;
      done += h;
    } else {
      month.plan += h;
      plan += h;
    }
  }
  return { prior, done, plan, months };
}

/** 조정 시간 입력 검사. 빈 칸은 0시간. 문제가 없으면 "" */
export function checkPrior(input: string, badInput: boolean) {
  const n = Number(input);
  if (badInput || !Number.isFinite(n)) return "숫자로 입력해 주세요.";
  if (n < 0 || n > 500) return "0~500시간 사이로 입력해 주세요.";
  if (!Number.isInteger(n * 2)) return "30분(0.5시간) 단위로 입력해 주세요.";
  return "";
}

/** 시간표 탭 "학기당 근무 시간" 카드. 행 전체가 #hours/{id} 링크(화살표 없음). */
export function HoursCard({ resource, today }: { resource: Resource; today: string }) {
  const staff = resource.data?.staff;
  return (
    <Card className="sch-card" labelledBy="hours-card-title">
      <ListHeader id="hours-card-title" title="학기당 근무 시간" />
      {staff ? (
        <>
          <ResourceError error={resource.error} retry={resource.refresh} />
          {staff.map((person) => {
            const type = person.work_type && WORK_TYPES[person.work_type];
            const done = summarize(person, today).done;
            return (
              <div key={person.staff_id} className="list-row hours-row">
                <a
                  className="list-row-main hours-link"
                  href={`#hours/${person.staff_id}`}
                  aria-label={type
                    ? `${person.name}, ${type.label}, 최대 ${type.total}시간 중 ${fmt(done)}시간 일함. 근무 기록 보기`
                    : `${person.name}, 근로 유형 미지정. 근무 기록 보기`}
                >
                  <span className="list-row-text">
                    <span className="list-row-title">{person.name}</span>
                    <span className="list-row-sub">{type ? type.label : "근로 유형 미지정"}</span>
                  </span>
                  <span className={`hours-num${type && done > type.total ? " is-over" : ""}`}>
                    {type ? <><b>{`${fmt(done)}h`}</b>{` / ${type.total}h`}</> : "–"}
                  </span>
                </a>
              </div>
            );
          })}
          {!staff.length && <p className="sch-empty-note">재직 중인 근무자가 없어요.</p>}
        </>
      ) : (
        <Loading error={resource.error} retry={resource.refresh} />
      )}
    </Card>
  );
}

// 막대 위 숫자끼리, 또는 아래 눈금(0, 최대)과 겹치면 숫자 몇 개를 막대 아래로 내린다.
// 내리는 조합(최대 8가지)을 적게 내리는 순으로 시험해 처음 안 겹치는 것을 쓴다.
// 어떤 조합도 안 되면 가장 덜 겹치는 조합을 쓰고, 겹친 눈금을 숨긴 뒤 그래도 겹치는 조정 숫자를 숨긴다.
function untangle(chart: HTMLElement) {
  const rect = (e: Element) => e.getBoundingClientRect();
  const hit = (x: Element, y: Element) => {
    const a = rect(x), b = rect(y);
    return a.right + 6 > b.left && b.right + 6 > a.left && a.bottom > b.top && b.bottom > a.top;
  };
  const labels = [...chart.querySelectorAll<HTMLElement>(".hours-lb")];
  const axis = [...chart.querySelectorAll<HTMLElement>(".hours-ax")];
  const all = [...labels, ...axis];
  for (const e of all) e.style.visibility = "";
  const hits = () => {
    let n = 0;
    for (let i = 0; i < labels.length; i++) for (const other of all.slice(i + 1)) if (hit(labels[i], other)) n++;
    return n;
  };
  const set = (mask: number) => labels.forEach((e, i) => e.classList.toggle("low", !!((mask >> i) & 1)));
  const count = (mask: number) => mask.toString(2).split("1").length - 1;
  const masks = [...Array(1 << labels.length).keys()].sort((x, y) => count(x) - count(y));
  let best = 0, min = Infinity;
  for (const mask of masks) {
    set(mask);
    const n = hits();
    if (!n) return;
    if (n < min) {
      min = n;
      best = mask;
    }
  }
  set(best);
  axis.forEach((a) => { if (labels.some((l) => hit(l, a))) a.style.visibility = "hidden"; });
  const prior = chart.querySelector<HTMLElement>(".hours-lb.a");
  if (prior && labels.some((l) => l !== prior && hit(l, prior))) prior.style.visibility = "hidden";
}

// 막대: 왼쪽 0, 오른쪽 최대. 넘치면 넘친 만큼 축을 늘리고 최대 눈금을 그 자리에 둔다.
// 숫자는 각 구간 끝의 누적값. 조정만 있고 실제 완료가 없으면 완료 숫자는 조정 숫자와 같아 생략한다.
function Chart({ title, done, plan, cap, prior = 0 }: { title: string; done: number; plan: number; cap: number; prior?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const chart = ref.current!;
    const fix = () => untangle(chart);
    fix();
    window.addEventListener("resize", fix);
    return () => window.removeEventListener("resize", fix);
  });
  const end = Math.max(cap, done + plan);
  const pc = (v: number) => `${((v / end) * 100).toFixed(2)}%`;
  const over = Math.max(0, done + plan - cap);
  const label = (v: number, cls: string) => {
    const x = (v / end) * 100;
    return (
      <span key={cls} className={`hours-lb ${cls}`} style={{ left: pc(v), transform: `translateX(${x < 8 ? 0 : x > 92 ? -100 : -50}%)` }}>
        {`${fmt(v)}h`}
      </span>
    );
  };
  return (
    <>
      <h3>{title}</h3>
      <div
        ref={ref}
        className="hours-chart"
        role="img"
        aria-label={`${title} 최대 ${cap}시간 중 완료 ${fmt(done)}시간${prior ? `(조정 ${fmt(prior)}시간 포함)` : ""}, 예정 포함 ${fmt(done + plan)}시간`}
      >
        <div className="hours-track">
          <i className="a" style={{ width: pc(Math.min(prior, cap)) }} />
          <i className="d" style={{ width: pc(Math.min(done, cap) - Math.min(prior, cap)) }} />
          <i className="p" style={{ width: pc(Math.max(0, plan - over)) }} />
          <i className="x" style={{ width: pc(over) }} />
        </div>
        {!!prior && label(prior, `a${prior > cap ? " over" : ""}`)}
        {done > prior && label(done, `d${done > cap ? " over" : ""}`)}
        {!!plan && label(done + plan, `p${over ? " over" : ""}`)}
        <span className="hours-ax" style={{ left: 0 }}>0</span>
        <span className="hours-ax" style={{ left: pc(cap), transform: "translateX(-100%)" }}>{`${cap}h`}</span>
      </div>
    </>
  );
}

// 조정 시간 팝업: 0~500시간, 30분 단위. 확인(또는 Enter)으로만 저장하고 Esc·취소·바깥 클릭은 그냥 닫는다.
function PriorDialog({ person, onClose, onSaved }: { person: WorkHours; onClose: () => void; onSaved: () => Promise<void> }) {
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const notice = useNotice();
  // Modal이 showModal()을 부른 뒤에 실행된다(부모 effect가 나중)
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const prior = person.prior_minutes / 60;
  return (
    <Modal title="조정 시간" className="hours-dialog" onClose={onClose} dismissible>
      <Form
        submit="확인"
        disabled={!!error}
        onClose={onClose}
        onSave={async (data) => {
          await api(`/work-hours/${person.staff_id}`, "PATCH", { prior_minutes: Math.round(Number(value(data, "hours")) * 60) });
          onClose();
          await onSaved();
          notice("조정 시간을 저장했어요.");
        }}
      >
        <p className="hours-dialog-desc">0~500시간 사이로, 30분 단위로 입력할 수 있어요.</p>
        <label className={`hours-field${error ? " is-bad" : ""}`}>
          <input
            ref={input}
            name="hours"
            type="number"
            inputMode="decimal"
            min={0}
            max={500}
            step={0.5}
            placeholder="0"
            autoComplete="off"
            defaultValue={prior ? fmt(prior) : ""}
            aria-label="조정 시간"
            aria-invalid={!!error}
            aria-describedby={error ? "hours-prior-error" : undefined}
            onChange={(event) => setError(checkPrior(event.currentTarget.value, event.currentTarget.validity.badInput))}
          />
          <span>시간</span>
        </label>
        {error && <p className="hours-error" id="hours-prior-error">{error}</p>}
      </Form>
    </Modal>
  );
}

/** #hours/{id}: 시간표 탭 안에서 연 근무 기록. 학기 화면의 "학기당 근무 시간" 행에서 들어온다. */
export function HoursRecord({ user, staffId, backLabel, onBack }: { user: User; staffId: number; backLabel?: string; onBack: () => void }) {
  const resource = useResource<{ staff: WorkHours[] }>("/work-hours");
  return <WorkHoursPage user={user} staffId={staffId} resource={resource} today={todayDate()} backLabel={backLabel} onBack={onBack} />;
}

const dayName = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;

/** 개인 근무 기록 화면 (통계 확인 전용). 조정 시간만 관리자가 고친다. */
export default function WorkHoursPage({ user, staffId, resource, today, backLabel = "시간표", onBack }: {
  user: User;
  staffId: number;
  resource: Resource;
  today: string;
  backLabel?: string;
  onBack: () => void;
}) {
  const [month, setMonth] = useState<string>();
  const [editing, setEditing] = useState(false);
  const person = resource.data?.staff.find((entry) => entry.staff_id === staffId);
  const back = (
    <button type="button" className="hours-back" onClick={onBack}>
      <Icon name="left" />{backLabel}
    </button>
  );
  if (!person)
    return (
      <section className="view hours-page" aria-label="근무 기록">
        {back}
        {resource.data ? <p className="hours-none">근무자를 찾을 수 없어요.</p> : <Loading error={resource.error} retry={resource.refresh} />}
      </section>
    );

  const type = person.work_type && WORK_TYPES[person.work_type];
  const { period_start: start, period_end: end } = person;
  const months: string[] = [];
  for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = addMonths(m, 1)) months.push(m);
  const thisMonth = today.slice(0, 7);
  const view = month && months.includes(month) ? month : months.includes(thisMonth) ? thisMonth : months[0];
  const index = months.indexOf(view);
  const inPeriod = (day: string) => day >= start && day <= end;
  const hours = new Map(person.days.map((entry) => [entry.day, entry.minutes / 60]));
  const hoursOn = (day: string) => (inPeriod(day) ? hours.get(day) ?? 0 : 0);
  const sum = summarize(person, today);
  const monthSum = sum.months[view] ?? { done: 0, plan: 0 };
  const lastDay = addDays(`${addMonths(view, 1)}-01`, -1);
  const weeks: string[] = [];
  for (let w = monday(`${view}-01`); w <= lastDay; w = addDays(w, 7)) weeks.push(w);
  const admin = user.role === "admin";

  const cell = (day: string, weekday: number) => {
    const h = hoursOn(day);
    const past = day < today;
    const cls = ["hours-day"];
    let label = "근무 없음";
    if (day.slice(0, 7) !== view) cls.push("is-out");
    if (!inPeriod(day)) {
      cls.push("is-na");
      label = "근로 기간 밖";
    } else if (h) {
      cls.push(past ? "is-done" : "is-plan");
      if (h > DAY_LIMIT) cls.push("is-bad");
      label = `${past ? "완료" : "예정"} ${fmt(h)}시간`;
    }
    if (day === today) cls.push("is-today");
    return (
      <div key={day} className={cls.join(" ")} role="img" aria-label={`${dayName(day)}(${days[weekday]})${day === today ? " 오늘" : ""}, ${label}`}>
        <span className="hours-date">{Number(day.slice(8))}</span>
        {!!h && <span className="hours-h">{`${fmt(h)}h`}</span>}
      </div>
    );
  };

  return (
    <section className="view hours-page" aria-label="근무 기록">
      {back}
      <PageTop upper={type ? type.who : "근로 유형 미지정"} title={`${person.name}님의 근무 기록이에요`} />
      <div className="hours-main">
        <Card label="근무 달력">
          <div className="hours-cal-head">
            <Stepper
              label={`${view.slice(0, 4)}년 ${Number(view.slice(5))}월`}
              prev="이전 달"
              next="다음 달"
              canPrev={index > 0}
              canNext={index < months.length - 1}
              onMove={(offset) => setMonth(months[index + offset])}
            />
            {view !== thisMonth && months.includes(thisMonth) && (
              <button type="button" className="text-btn sch-today" onClick={() => setMonth(thisMonth)}>이번 달로</button>
            )}
          </div>
          <div className="hours-grid">
            {days.map((name) => <span key={name} className="hours-dh">{name}</span>)}
            <span className="hours-dh hours-wkh">주 합계</span>
            {weeks.flatMap((week) => {
              const dates = days.map((_, i) => addDays(week, i));
              const total = dates.reduce((acc, day) => acc + hoursOn(day), 0);
              const last = addDays(week, 7) > lastDay;
              return [
                ...dates.map(cell),
                <div
                  key={`${week}-total`}
                  className={`hours-wk${type?.week && total > type.week ? " is-over" : ""}${total ? "" : " is-zero"}${last ? " is-last" : ""}`}
                  role="img"
                  aria-label={`주 합계 ${fmt(total)}시간`}
                >
                  {total ? `${fmt(total)}h` : "–"}
                </div>,
              ];
            })}
          </div>
          <div className="hours-legend">
            <span><i className="hours-dot d" />완료</span>
            <span><i className="hours-dot p" />예정</span>
          </div>
        </Card>
        <div className="hours-side">
          {type ? (
            <>
              <Card labelledBy="hours-limit-title">
                <div className="hours-card-head">
                  <h2 id="hours-limit-title">최대 근무 시간</h2>
                  <div className="hours-legend-s">
                    <span><i className="hours-dot a" />조정</span>
                    <span><i className="hours-dot d" />완료</span>
                    <span><i className="hours-dot p" />예정</span>
                  </div>
                </div>
                <div className="hours-lim"><Chart title={type.span} done={sum.done} plan={sum.plan} cap={type.total} prior={sum.prior} /></div>
                <div className="hours-lim"><Chart title={`${Number(view.slice(5))}월`} done={monthSum.done} plan={monthSum.plan} cap={type.month} /></div>
                <div className="hours-lim">
                  <div className="hours-adj">
                    <span id="hours-adj-label">조정</span>
                    {admin ? (
                      <button type="button" className="hours-adj-btn" aria-haspopup="dialog" aria-describedby="hours-adj-label hours-adj-desc" onClick={() => setEditing(true)}>
                        <b>{fmt(sum.prior)}</b><span>시간</span>
                      </button>
                    ) : (
                      <span className="hours-adj-text"><b>{fmt(sum.prior)}</b><span>시간</span></span>
                    )}
                  </div>
                  <p className="hours-adj-desc" id="hours-adj-desc">대시보드를 쓰기 전에 일한 시간을 더해요. 학기 합계에만 들어가요.</p>
                </div>
              </Card>
              <Card labelledBy="hours-rule-title">
                <div className="hours-card-head"><h2 id="hours-rule-title">{`${type.label} 근무 기준`}</h2></div>
                <dl className="hours-rules">
                  {([["하루", DAY_LIMIT], ["주", type.week], ["월", type.month], [type.span, type.total]] as const).map(([name, limit]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd className={limit ? undefined : "is-none"}>{limit ? `${limit}시간` : "제한 없음"}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </>
          ) : (
            <Card label="근로 유형 안내">
              <p className="hours-none">근로 유형이 정해지지 않았어요. 인적관리에서 정하면 한도와 학기 합계가 보여요.</p>
            </Card>
          )}
        </div>
      </div>
      {editing && admin && <PriorDialog person={person} onClose={() => setEditing(false)} onSaved={resource.refresh} />}
    </section>
  );
}
