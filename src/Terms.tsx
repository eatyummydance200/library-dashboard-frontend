// 기간·휴일 관리 (#terms, 관리자만). 기간: 연도+구분 이름(2026 2학기 등)·종류·시작~종료·국가근로 종료일·표시 시간대. 휴일: 날짜·이름(기간과 무관).
// 오류 문구(겹침 409 등)는 서버 문구를 그대로 보여준다.
import { useState } from "react";
import { api, useResource } from "./api";
import type { Holiday, Term, TermKind, User } from "./types";
import { minutes, shortDay, time } from "./dates";
import { Badge, Card, ListHeader, ListRow, PageTop } from "./tds";
import { Action, Field, Form, Loading, Modal, ResourceError, useNotice, value } from "./ui";
import { BackLink, TimeSelect } from "./Schedule";
import { longDay } from "./vacationRules";
import "./work-hours.css";
import "./vacation.css";

type Resource<T> = { data?: T; error?: string; refresh: () => Promise<void> };
// 종류를 고르면 채워지는 표시 시간대 기본값(서버 기본값과 같다)
export const DISPLAY: Record<TermKind, [number, number]> = { vacation: [540, 1020], semester: [540, 1320] };
const KIND_LABEL: Record<TermKind, string> = { semester: "학기", vacation: "방학" };
// 기간 이름은 "연도 + 구분"으로만 만든다(예: 2026 2학기, 2026 겨울방학). 겨울방학은 시작한 해의 연도.
export const SEASONS: Record<TermKind, readonly string[]> = { semester: ["1학기", "2학기"], vacation: ["여름방학", "겨울방학"] };
/** 새 기간의 기본 구분: 오늘 날짜에 가까운 것(1~7월 1학기·여름방학, 8~12월 2학기·겨울방학) */
export function defaultSeason(kind: TermKind, today: string) {
  return SEASONS[kind][Number(today.slice(5, 7)) <= 7 ? 0 : 1];
}
/** 저장된 이름을 연도·구분으로 읽는다. 형식이 다르면(예전 이름) null */
export function parseTermName(name: string): { year: number; season: string } | null {
  const match = /^(\d{4}) (1학기|2학기|여름방학|겨울방학)$/.exec(name.trim());
  return match ? { year: Number(match[1]), season: match[2] } : null;
}

export function termSub(term: Term) {
  return [
    `${shortDay(term.start_date)} ~ ${shortDay(term.end_date)}`,
    term.national_end_date ? `국가근로 ~${shortDay(term.national_end_date)}` : "",
    `${time(term.display_start)}–${time(term.display_end)}`,
  ].filter(Boolean).join(" · ");
}
export const shiftCountNotice = (count: number) => `이 날 근무 ${count}개가 있어요. 시간표에서 지워 주세요.`;

export default function Terms({ user, backLabel, onBack }: { user: User; backLabel?: string; onBack: () => void }) {
  const terms = useResource<{ terms: Term[] }>("/terms");
  const holidays = useResource<{ holidays: Holiday[] }>("/holidays");
  return <TermsView user={user} terms={terms} holidays={holidays} backLabel={backLabel} onBack={onBack} />;
}

// backLabel: 돌아갈 페이지 이름(시간표·학기·방학 중 연 곳)
export function TermsView({ user, terms, holidays, backLabel = "시간표", onBack }: {
  user: User;
  backLabel?: string;
  terms: Resource<{ terms: Term[] }>;
  holidays: Resource<{ holidays: Holiday[] }>;
  onBack: () => void;
}) {
  const [term, setTerm] = useState<{ term?: Term } | null>(null);
  const [holiday, setHoliday] = useState<{ holiday?: Holiday } | null>(null);
  const admin = user.role === "admin";
  return (
    <section className="view schedule-workspace terms-page" aria-label="기간·휴일 관리">
      <BackLink label={backLabel} onBack={onBack} />
      <PageTop title="기간·휴일 관리" lower="기간마다 날짜와 표시 시간대를, 휴일에는 근무를 넣을 수 없는 날을 정해요." />
      <Card className="sch-card" labelledBy="terms-title">
        <ListHeader id="terms-title" title="기간" tail={admin && <button type="button" className="text-btn" onClick={() => setTerm({})}>기간 추가</button>} />
        {terms.data ? (
          <>
            <ResourceError error={terms.error} retry={terms.refresh} />
            {terms.data.terms.map((entry) => (
              <ListRow
                key={entry.id}
                title={<>{entry.name} <Badge color={entry.kind === "vacation" ? "blue" : "grey"}>{KIND_LABEL[entry.kind]}</Badge></>}
                sub={termSub(entry)}
                onClick={admin ? () => setTerm({ term: entry }) : undefined}
                ariaLabel={`${entry.name} 기간 수정`}
              />
            ))}
            {!terms.data.terms.length && <p className="sch-empty-note">등록된 기간이 없어요.</p>}
          </>
        ) : (
          <Loading error={terms.error} retry={terms.refresh} />
        )}
      </Card>
      <Card className="sch-card" labelledBy="holidays-title">
        <ListHeader id="holidays-title" title="휴일" tail={admin && <button type="button" className="text-btn" onClick={() => setHoliday({})}>휴일 추가</button>} />
        {holidays.data ? (
          <>
            <ResourceError error={holidays.error} retry={holidays.refresh} />
            {holidays.data.holidays.map((entry) => (
              <ListRow
                key={entry.id}
                title={entry.name}
                sub={longDay(entry.day)}
                onClick={admin ? () => setHoliday({ holiday: entry }) : undefined}
                ariaLabel={`${entry.name} 휴일 수정`}
              />
            ))}
            {!holidays.data.holidays.length && <p className="sch-empty-note">등록된 휴일이 없어요.</p>}
          </>
        ) : (
          <Loading error={holidays.error} retry={holidays.refresh} />
        )}
      </Card>
      {term && admin && <TermEditor term={term.term} onClose={() => setTerm(null)} onSaved={terms.refresh} />}
      {holiday && admin && <HolidayEditor holiday={holiday.holiday} onClose={() => setHoliday(null)} onSaved={holidays.refresh} />}
    </section>
  );
}

function TermEditor({ term, onClose, onSaved }: { term?: Term; onClose: () => void; onSaved: () => Promise<void> }) {
  const notice = useNotice();
  const [kind, setKind] = useState<TermKind>(term?.kind ?? "vacation");
  const today = new Date().toLocaleDateString("sv-SE");
  const parsed = term ? parseTermName(term.name) : null;
  const [year, setYear] = useState(parsed?.year ?? Number((term?.start_date ?? today).slice(0, 4)));
  const [season, setSeason] = useState(parsed && SEASONS[kind].includes(parsed.season) ? parsed.season : defaultSeason(kind, term?.start_date ?? today));
  const thisYear = Number(today.slice(0, 4));
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, year])].sort((a, b) => a - b);
  // 종류를 바꾸면 표시 시간대를 그 종류 기본값으로 다시 채운다
  const [display, setDisplay] = useState<[number, number]>(term ? [term.display_start, term.display_end] : DISPLAY[kind]);
  return (
    <Modal title={term ? "기간 수정" : "기간 추가"} onClose={onClose}>
      <Form
        onClose={onClose}
        onSave={async (form) => {
          const body = {
            name: `${year} ${season}`,
            kind,
            start_date: value(form, "start_date"),
            end_date: value(form, "end_date"),
            national_end_date: value(form, "national_end_date") || null,
            display_start: minutes(value(form, "display_start")),
            display_end: minutes(value(form, "display_end")),
          };
          await api(term ? `/terms/${term.id}` : "/terms", term ? "PUT" : "POST", body);
          onClose();
          await onSaved();
          notice("기간을 저장했어요.");
        }}
      >
        <Field label="연도">
          <select name="year" value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {years.map((entry) => <option key={entry} value={entry}>{entry}년</option>)}
          </select>
        </Field>
        <Field label="종류">
          <select name="kind" value={kind} onChange={(event) => {
            const next = event.target.value as TermKind;
            setKind(next);
            setSeason(SEASONS[next][SEASONS[kind].indexOf(season) === 0 ? 0 : 1]);
            setDisplay(DISPLAY[next]);
          }}>
            <option value="semester">학기</option>
            <option value="vacation">방학</option>
          </select>
        </Field>
        <Field label={kind === "semester" ? "학기" : "방학"}>
          <select name="season" value={season} onChange={(event) => setSeason(event.target.value)}>
            {SEASONS[kind].map((entry) => <option key={entry} value={entry}>{entry}</option>)}
          </select>
        </Field>
        <Field label="시작일">
          <input name="start_date" type="date" required defaultValue={term?.start_date} />
        </Field>
        <Field label="종료일">
          <input name="end_date" type="date" required defaultValue={term?.end_date} />
        </Field>
        <Field label="국가근로 종료일 (비워 두면 제한 없음)">
          <input name="national_end_date" type="date" defaultValue={term?.national_end_date ?? ""} />
        </Field>
        <TimeSelect key={`start/${display[0]}`} name="display_start" label="표시 시작 시각" initial={display[0]} min={540} max={1290} />
        <TimeSelect key={`end/${display[1]}`} name="display_end" label="표시 종료 시각" initial={display[1]} min={570} max={1320} />
        <p className="hint">국가근로 종료일 다음 날부터 국가근로 학생을 넣을 수 없어요. 표시 시간대는 월간 시간표에서 날짜를 누르면 보이는 하루 표의 범위예요.</p>
        {term && (
          <Action
            className="btn danger"
            run={async () => {
              if (!confirm("기간만 지우고 근무는 그대로 둬요. 이 기간을 삭제할까요?")) return;
              await api(`/terms/${term.id}`, "DELETE");
              onClose();
              await onSaved();
              notice("기간을 삭제했어요.");
            }}
          >
            삭제
          </Action>
        )}
      </Form>
    </Modal>
  );
}

function HolidayEditor({ holiday, onClose, onSaved }: { holiday?: Holiday; onClose: () => void; onSaved: () => Promise<void> }) {
  const notice = useNotice();
  return (
    <Modal title={holiday ? "휴일 수정" : "휴일 추가"} onClose={onClose}>
      <Form
        onClose={onClose}
        onSave={async (form) => {
          const body = { day: value(form, "day"), name: value(form, "name").trim() };
          const result = await api<{ shift_count?: number }>(holiday ? `/holidays/${holiday.id}` : "/holidays", holiday ? "PUT" : "POST", body);
          onClose();
          await onSaved();
          notice(result.shift_count ? shiftCountNotice(result.shift_count) : "휴일을 저장했어요.");
        }}
      >
        <Field label="날짜">
          <input name="day" type="date" required defaultValue={holiday?.day} />
        </Field>
        <Field label="이름">
          <input name="name" required maxLength={40} placeholder="예: 성탄절, 도서관 휴관일" defaultValue={holiday?.name} />
        </Field>
        <p className="hint">휴일에는 근무를 넣을 수 없어요. 이미 있는 근무는 그대로 남으니 시간표에서 지워 주세요.</p>
        {holiday && (
          <Action
            className="btn danger"
            run={async () => {
              if (!confirm("이 휴일을 삭제할까요?")) return;
              await api(`/holidays/${holiday.id}`, "DELETE");
              onClose();
              await onSaved();
              notice("휴일을 삭제했어요.");
            }}
          >
            삭제
          </Action>
        )}
      </Form>
    </Modal>
  );
}
