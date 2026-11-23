import { normalizeErrorString } from '@medplum/core';
import type {
  Appointment,
  Bundle,
  HealthcareService,
  Parameters,
  Patient,
  Practitioner,
  PractitionerRole,
  ProjectMembership,
  ResourceType,
  Schedule,
  Slot,
  User,
} from '@medplum/fhirtypes';
import { SignInForm, useMedplum, useMedplumProfile } from '@medplum/react';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router';
import { getRole, personName, ROLE_LABELS } from './access';
import { getAuditNotes } from './audit-notes';
import { EhrPage } from './EhrPage';
import { DepartmentsPage } from './DepartmentsPage';
import {
  expandRecurringSlotIntervals,
  findAppointmentConflict,
  findAvailableSlots,
  RECURRING_SLOT_SERIES_SYSTEM,
  removeIntervalsConflictingWithSlots,
  removeOverlappingIntervals,
} from './appointment-scheduling';
import type { HospitalRole } from './access';

function ErrorMessage({ error }: { error: unknown }) {
  return error ? (
    <div className="notice error" role="alert">
      {normalizeErrorString(error)}
    </div>
  ) : null;
}

export function App() {
  const client = useMedplum();
  const profile = useMedplumProfile();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>();
  const [projectId, setProjectId] = useState<string>();
  useEffect(() => {
    fetch(new URL('config/public', client.getBaseUrl()))
      .then(async (response) => {
        if (!response.ok) throw new Error('Chạy npm run seed để khởi tạo project demo.');
        return response.json();
      })
      .then((config) => setProjectId(config.projectId))
      .catch(setError);
  }, [client]);
  // A revoked or expired stored session is cleared by the client; fall through to sign-in instead of waiting forever
  if (client.isLoading() && client.getActiveLogin()) return <main className="loading">Đang khôi phục phiên…</main>;
  if (!profile)
    return (
      <Routes>
        <Route
          path="/signin"
          element={
            <div className="login-layout">
              <section className="login-story">
                <div className="brand-mark">+</div>
                <span className="eyebrow">SMART HOSPITAL PLATFORM</span>
                <h1>
                  Kết nối chăm sóc.
                  <br />
                  Đồng hành sức khỏe.
                </h1>
                <p>Không gian làm việc chung cho quản trị viên, bác sĩ và bệnh nhân.</p>
                <span className="edition">Nền tảng quản lý bệnh viện · FHIR</span>
              </section>
              <main className="login-form">
                <ErrorMessage error={error} />
                {!projectId ? (
                  <p className="muted">Đang tải cấu hình bệnh viện…</p>
                ) : (
                  <SignInForm projectId={projectId} disableGoogleAuth onSuccess={() => navigate('/dashboard')}>
                    <h2>Chào mừng trở lại</h2>
                    <p className="muted">Đăng nhập với tài khoản bệnh viện của bạn.</p>
                  </SignInForm>
                )}
              </main>
            </div>
          }
        />
        <Route path="*" element={<Navigate to="/signin" replace />} />
      </Routes>
    );
  const role = getRole(client.getProjectMembership(), profile);
  if (!role)
    return (
      <div role="alert">
        Tài khoản chưa được cấu hình vai trò.<button onClick={() => client.signOut()}>Đăng xuất</button>
      </div>
    );
  async function signOut() {
    try {
      await client.signOut();
      navigate('/signin');
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className="workspace">
      <aside className="sidebar">
        <Link to="/dashboard" className="wordmark">
          <span className="brand-mark small">+</span>
          <span>
            Smart Hospital<small>CARE WORKSPACE</small>
          </span>
        </Link>
        <div className="sidebar-label">KHÔNG GIAN LÀM VIỆC</div>
        <nav>
          <NavLink to="/dashboard">◈ Tổng quan</NavLink>
          {role !== 'Patient' && (
            <>
              <NavLink to="/patients">♡ Bệnh nhân</NavLink>
              <NavLink to="/doctors">✚ Bác sĩ</NavLink>
            </>
          )}
          {role === 'Patient' && <NavLink to={`/patients/${profile.id}`}>♡ Hồ sơ của tôi</NavLink>}
          <NavLink to="/appointments">◷ Lịch hẹn</NavLink>
          <NavLink to="/records">▤ Bệnh án</NavLink>
          {role === 'Admin' && <NavLink to="/users">▤ Người dùng</NavLink>}
          {role === 'Admin' && <NavLink to="/departments">⌂ Khoa & dịch vụ</NavLink>}
        </nav>
        <div className="sidebar-bottom">
          <span className="status-dot" /> Local environment<small>Powered by Medplum · FHIR R4</small>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <div>
            <span className="muted">Bệnh viện / </span>
            {ROLE_LABELS[role]}
          </div>
          <div className="account">
            <span className="avatar">{personName(profile as Patient).slice(0, 1)}</span>
            <span>
              {personName(profile as Patient)}
              <small>{role}</small>
            </span>
            <button className="button secondary" onClick={signOut}>
              Đăng xuất
            </button>
          </div>
        </header>
        <main className="content">
          <ErrorMessage error={error} />
          <Routes>
            <Route path="/dashboard" element={<Dashboard role={role} />} />
            <Route
              path="/appointments"
              element={<AppointmentPage role={role} profile={profile as Patient | Practitioner} />}
            />
            <Route path="/records" element={<EhrPage role={role} profile={profile as Patient | Practitioner} />} />
            <Route
              path="/patients"
              element={
                role !== 'Patient' ? <PeopleList type="Patient" /> : <Navigate to={`/patients/${profile.id}`} replace />
              }
            />
            <Route path="/doctors" element={role !== 'Patient' ? <PeopleList type="Practitioner" /> : <Forbidden />} />
            <Route path="/patients/new" element={role === 'Admin' ? <PersonEditor type="Patient" /> : <Forbidden />} />
            <Route
              path="/doctors/new"
              element={role === 'Admin' ? <PersonEditor type="Practitioner" /> : <Forbidden />}
            />
            <Route
              path="/patients/:id/edit"
              element={<PatientEditorRoute role={role} profile={profile as Patient | Practitioner} />}
            />
            <Route
              path="/doctors/:id/edit"
              element={role === 'Admin' ? <PersonEditor type="Practitioner" /> : <Forbidden />}
            />
            <Route path="/patients/:id" element={<PersonDetails type="Patient" />} />
            <Route
              path="/doctors/:id"
              element={role !== 'Patient' ? <PersonDetails type="Practitioner" /> : <Forbidden />}
            />
            <Route path="/users" element={role === 'Admin' ? <Users /> : <Forbidden />} />
            <Route path="/departments" element={role === 'Admin' ? <DepartmentsPage /> : <Forbidden />} />
            <Route path="/signin" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
        <footer>
          Smart Hospital Platform <span>Quản lý tài khoản & hồ sơ bệnh nhân</span>
        </footer>
      </div>
    </div>
  );
}

function Forbidden() {
  return (
    <div className="notice error" role="alert">
      Bạn không có quyền truy cập chức năng này.
    </div>
  );
}

interface RecurringSlotSeries {
  id: string;
  schedule: Schedule;
  freeSlotCount: number;
  nextStart?: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  weekdays: number[];
  timeZone: string;
}

const RECURRING_SLOT_RULE_URL = `${RECURRING_SLOT_SERIES_SYSTEM}/rule`;
const WAITLIST_PREFERENCE_URL = 'urn:smart-hospital:waitlist-preference';

function getLocalCalendarDate(date = new Date()): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function slotMatchesWaitlistPreference(appointment: Appointment, slot: Slot): boolean {
  const preference = appointment.extension?.find((extension) => extension.url === WAITLIST_PREFERENCE_URL);
  if (!preference) return true;
  const startDate = preference.extension?.find((extension) => extension.url === 'start-date')?.valueDate;
  const endDate = preference.extension?.find((extension) => extension.url === 'end-date')?.valueDate;
  const timezone = preference.extension?.find((extension) => extension.url === 'timezone')?.valueString;
  if (!startDate || !endDate || !timezone || !slot.start) return false;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(slot.start));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const localDate = `${values.year}-${values.month}-${values.day}`;
    return localDate >= startDate && localDate <= endDate;
  } catch {
    return false;
  }
}

function readRecurringSlotRules(schedule: Schedule): RecurringSlotSeries[] {
  if (!schedule.id) return [];
  return (schedule.extension ?? [])
    .filter((extension) => extension.url === RECURRING_SLOT_RULE_URL)
    .flatMap((extension) => {
      const children = extension.extension ?? [];
      const value = (url: string): string | undefined => children.find((child) => child.url === url)?.valueString;
      const weekdays = children
        .filter((child) => child.url === 'weekday')
        .map((child) => child.valueInteger)
        .filter((day): day is number => day !== undefined && Number.isInteger(day) && day >= 0 && day <= 6);
      const id = value('series-id');
      const startDate = children.find((child) => child.url === 'start-date')?.valueDate;
      const endDate = children.find((child) => child.url === 'end-date')?.valueDate;
      const startTime = children.find((child) => child.url === 'start-time')?.valueTime;
      const endTime = children.find((child) => child.url === 'end-time')?.valueTime;
      const timeZone = value('time-zone') ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
      if (!id || !startDate || !endDate || !startTime || !endTime || weekdays.length === 0) return [];
      return [{ id, schedule, freeSlotCount: 0, startDate, endDate, startTime, endTime, weekdays, timeZone }];
    });
}

// old implementation, keep for reference
//       day: '2-digit',
//     }).formatToParts(new Date(slot.start));
//     const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
//     const localDate = `${values.year}-${values.month}-${values.day}`;
//     return localDate >= startDate && localDate <= endDate;
//   } catch {
//     return false;
//   }
// }
// 
// function readRecurringSlotRules(schedule: Schedule): RecurringSlotSeries[] {
//   if (!schedule.id) return [];
//   return (schedule.extension ?? [])
//     .filter((extension) => extension.url === RECURRING_SLOT_RULE_URL)
//     .flatMap((extension) => {
//       const children = extension.extension ?? [];
//       const value = (url: string): string | undefined => children.find((child) => child.url === url)?.valueString;
//       const weekdays = children
//         .filter((child) => child.url === 'weekday')
//         .map((child) => child.valueInteger)
//         .filter((day): day is number => day !== undefined && Number.isInteger(day) && day >= 0 && day <= 6);
//       const id = value('series-id');
//       const startDate = children.find((child) => child.url === 'start-date')?.valueDate;
//       const endDate = children.find((child) => child.url === 'end-date')?.valueDate;
//       const startTime = children.find((child) => child.url === 'start-time')?.valueTime;
//       const endTime = children.find((child) => child.url === 'end-time')?.valueTime;
//       const timeZone = value('time-zone') ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
//       if (!id || !startDate || !endDate || !startTime || !endTime || weekdays.length === 0) return [];
//       return [{ id, schedule, freeSlotCount: 0, startDate, endDate, startTime, endTime, weekdays, timeZone }];
//     });
// }

function toRecurringSlotRuleExtension(rule: RecurringSlotSeries): NonNullable<Schedule['extension']>[number] {
  return {
    url: RECURRING_SLOT_RULE_URL,
    extension: [
      { url: 'series-id', valueString: rule.id },
      { url: 'start-date', valueDate: rule.startDate },
      { url: 'end-date', valueDate: rule.endDate },
      { url: 'start-time', valueTime: rule.startTime },
      { url: 'end-time', valueTime: rule.endTime },
      { url: 'time-zone', valueString: rule.timeZone },
      ...rule.weekdays.map((weekday) => ({ url: 'weekday', valueInteger: weekday })),
    ],
  };
}

function Dashboard({ role }: { role: HospitalRole }) {
  const client = useMedplum();
  const [stats, setStats] = useState<Record<string, number>>({});
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    const types: ResourceType[] =
      role === 'Patient' ? ['Patient', 'Appointment'] : ['Patient', 'Practitioner', 'Appointment'];
    Promise.all(
      types.map(
        async (type) =>
          [type, (await client.search(type, { _summary: 'count', _total: 'accurate' })).total ?? 0] as const
      )
    )
      .then((entries) => {
        if (live) setStats(Object.fromEntries(entries));
      })
      .catch((e) => {
        if (live) setError(e);
      });
    client
      .searchResources('Appointment', { _count: '5', _sort: 'date' })
      .then((data) => {
        if (live) setAppointments(data);
      })
      .catch((e) => {
        if (live) setError(e);
      });
    return () => {
      live = false;
    };
  }, [client, role]);
  return (
    <>
      <PageTitle
        eyebrow="WORKSPACE OVERVIEW"
        title={`Tổng quan ${ROLE_LABELS[role].toLowerCase()}`}
        description="Dữ liệu trong phạm vi quyền truy cập của bạn."
      />
      <ErrorMessage error={error} />
      <div className="stat-grid">
        {Object.entries(stats).map(([type, count]) => (
          <section className="stat-card" key={type}>
            <span>
              {
                (
                  { Patient: 'Hồ sơ bệnh nhân', Practitioner: 'Bác sĩ', Appointment: 'Lịch hẹn cơ bản' } as Record<
                    string,
                    string
                  >
                )[type]
              }
            </span>
            <strong>{count}</strong>
            <small>Đồng bộ từ FHIR API</small>
          </section>
        ))}
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Lịch hẹn trong hệ thống</h2>
            <p className="muted">Lịch hẹn mẫu · Chưa hỗ trợ quy trình đặt lịch</p>
          </div>
          <span className="pill">FHIR Appointment</span>
        </div>
        {appointments.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Nội dung</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map((a) => (
                  <tr key={a.id}>
                    <td>{a.start ? new Date(a.start).toLocaleString('vi-VN') : 'Chưa xác định'}</td>
                    <td>{a.description}</td>
                    <td>
                      <span className="pill">{a.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">Chưa có lịch hẹn trong phạm vi truy cập.</p>
        )}
      </section>
      <section className="info-banner">
        <span>✦</span>
        <div>
          <h3>Một hồ sơ, thông tin nhất quán</h3>
          <p>
            Dữ liệu Patient và Practitioner được tổ chức theo FHIR R4. Mọi truy cập đều được backend kiểm tra quyền.
          </p>
        </div>
      </section>
    </>
  );
}

// old implementation, keep for reference
//             <strong>{count}</strong>
//             <small>Đồng bộ từ FHIR API</small>
//           </section>
//         ))}
//       </div>
//       <section className="panel">
//         <div className="panel-heading">
//           <div>
//             <h2>Lịch hẹn trong hệ thống</h2>
//             <p className="muted">Lịch hẹn mẫu · Chưa hỗ trợ quy trình đặt lịch</p>
//           </div>
//           <span className="pill">FHIR Appointment</span>
//         </div>
//         {appointments.length ? (
//           <div className="table-wrap">
//             <table>
//               <thead>
//                 <tr>
//                   <th>Thời gian</th>
//                   <th>Nội dung</th>
//                   <th>Trạng thái</th>
//                 </tr>
//               </thead>
//               <tbody>
//                 {appointments.map((a) => (
//                   <tr key={a.id}>
//                     <td>{a.start ? new Date(a.start).toLocaleString('vi-VN') : 'Chưa xác định'}</td>
//                     <td>{a.description}</td>
//                     <td>
//                       <span className="pill">{a.status}</span>
//                     </td>
//                   </tr>
//                 ))}
//               </tbody>
//             </table>
//           </div>
//         ) : (
//           <p className="empty">Chưa có lịch hẹn trong phạm vi truy cập.</p>
//         )}
//       </section>
//       <section className="info-banner">
//         <span>✦</span>
//         <div>
//           <h3>Một hồ sơ, thông tin nhất quán</h3>
//           <p>
//             Dữ liệu Patient và Practitioner được tổ chức theo FHIR R4. Mọi truy cập đều được backend kiểm tra quyền.
//           </p>
//         </div>
//       </section>
//     </>
//   );
// }

function AppointmentPage({ role, profile }: { role: HospitalRole; profile: Patient | Practitioner }) {
  const client = useMedplum();
  const navigate = useNavigate();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);
  const [patientServices, setPatientServices] = useState<HealthcareService[]>([]);
  const [hospitalServices, setHospitalServices] = useState<HealthcareService[]>([]);
  const [practitionerRoles, setPractitionerRoles] = useState<PractitionerRole[]>([]);
  const [selectedPatientService, setSelectedPatientService] = useState('');
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  /** Drops cached scheduling searches so the next load reflects writes made moments ago. */
  const reloadSchedulingData = useCallback(() => {
    for (const type of ['Appointment', 'Slot', 'Schedule'] as const) client.invalidateSearches(type);
    setRefresh((value) => value + 1);
  }, [client]);
  const [recurringSeries, setRecurringSeries] = useState<RecurringSlotSeries[]>([]);
  const [selectedRecurringSeriesId, setSelectedRecurringSeriesId] = useState<string>();
  const [seriesPractitionerFilter, setSeriesPractitionerFilter] = useState('');
  const [editRecurringSeries, setEditRecurringSeries] = useState(false);
  const patientProfile = profile.resourceType === 'Patient' ? profile : undefined;
  const doctorProfile = profile.resourceType === 'Practitioner' ? profile : undefined;
  const staff = role !== 'Patient';

  useEffect(() => {
    let live = true;
    setError(undefined);
    const requests: Promise<unknown>[] = [client.searchResources('Appointment', { _count: '100', _sort: 'date' })];
    if (staff) {
      requests.push(
        client.searchResources('Patient', { _count: '100', _sort: 'name' }),
        client.searchResources('Practitioner', { _count: '100', _sort: 'name' }),
        client.searchResources('Schedule', { _count: '100' }),
        client.searchResources('Slot', {
          status: 'free',
          start: `ge${new Date().toISOString()}`,
          _count: '100',
          _sort: 'start',
        }),
        client.searchResources('HealthcareService', { _count: '100' }),
        client.searchResources('PractitionerRole', { _count: '1000' })
      );
    } else {
      requests.push(
        client.post('fhir/R4/Appointment/$available', {
          resourceType: 'Parameters',
          parameter: selectedPatientService
            ? [{ name: 'service', valueReference: { reference: `HealthcareService/${selectedPatientService}` } }]
            : [],
        })
      );
    }
    Promise.all(requests)
      .then(
        ([
          appointmentResults,
          patientResults,
          practitionerResults,
          scheduleResults,
          slotResults,
          serviceResults,
          practitionerRoleResults,
        ]) => {
          if (!live) return;
          setAppointments(appointmentResults as Appointment[]);
          if (staff) {
            setPatients(patientResults as Patient[]);
            setPractitioners(practitionerResults as Practitioner[]);
            setSchedules(scheduleResults as Schedule[]);
            setSlots(slotResults as Slot[]);
            setHospitalServices(serviceResults as HealthcareService[]);
            setPractitionerRoles(practitionerRoleResults as PractitionerRole[]);
          } else {
            const availability = patientResults as Bundle | undefined;
            const resources = availability?.entry?.flatMap((entry) => (entry.resource ? [entry.resource] : [])) ?? [];
            setSlots(resources.filter((resource): resource is Slot => resource.resourceType === 'Slot'));
            setSchedules(resources.filter((resource): resource is Schedule => resource.resourceType === 'Schedule'));
            setPractitioners(
              resources.filter((resource): resource is Practitioner => resource.resourceType === 'Practitioner')
            );
            setPatientServices(
              resources.filter(
                (resource): resource is HealthcareService => resource.resourceType === 'HealthcareService'
              )
            );
          }
        }
      )
      .catch((e) => {
        if (live) setError(e);
      });
    return () => {
      live = false;
    };
  }, [client, staff, refresh, selectedPatientService]);

  useEffect(() => {
    if (!staff) {
      setRecurringSeries([]);
      return;
    }
    let live = true;
    const loadSeries = async (): Promise<void> => {
      const now = new Date().toISOString();
      const grouped = new Map<string, RecurringSlotSeries>();
      const allSchedules: Schedule[] = [];
      for await (const page of client.searchResourcePages('Schedule', { _count: '100' })) allSchedules.push(...page);
      const activeSchedules = allSchedules.filter(
        (schedule): schedule is Schedule & { id: string } => schedule.active !== false && Boolean(schedule.id)
      );
      for (const schedule of activeSchedules) {
        for (const rule of readRecurringSlotRules(schedule)) grouped.set(rule.id, rule);
      }
      for (let index = 0; index < activeSchedules.length; index += 5) {
        await Promise.all(
          activeSchedules.slice(index, index + 5).map(async (schedule) => {
            for await (const page of client.searchResourcePages('Slot', {
              schedule: `Schedule/${schedule.id}`,
              status: 'free',
              start: `ge${now}`,
              _count: '100',
              _sort: 'start',
            })) {
              for (const slot of page) {
                const identifier = slot.identifier?.find((item) => item.system === RECURRING_SLOT_SERIES_SYSTEM)?.value;
                if (!identifier || !slot.start) continue;
                const current = grouped.get(identifier);
                if (!current) continue;
                grouped.set(identifier, {
                  ...current,
                  freeSlotCount: current.freeSlotCount + 1,
                  nextStart: !current.nextStart || slot.start < current.nextStart ? slot.start : current.nextStart,
                });
              }
            }
          })
        );
      }
      if (!live) return;
      const summaries = [...grouped.values()].sort((left, right) =>
        (left.nextStart ?? left.startDate).localeCompare(right.nextStart ?? right.startDate)
      );
      setRecurringSeries(summaries);
      setSelectedRecurringSeriesId((current) =>
        summaries.some((series) => series.id === current) ? current : summaries[0]?.id
      );
    };
    void loadSeries().catch((e) => {
      if (live) setError(e);
    });
    return () => {
      live = false;
    };
  }, [client, staff, refresh]);

  async function createAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const selected = availableSlots.find(({ slot }) => slot.id === String(data.get('slot')));
    if (!selected?.slot.id || !selected.slot.start || !selected.slot.end) {
      setError(new Error('Chọn một khung giờ còn trống.'));
      return;
    }
    const slot = selected.slot;
    const start = new Date(slot.start);
    const end = new Date(slot.end);
    const patientId = String(data.get('patient'));
    const practitionerId = selected.practitionerReference.split('/')[1];
    if (!patientId || !practitionerId || start <= new Date() || end <= start) {
      setError(new Error('Khung giờ, bệnh nhân hoặc bác sĩ không còn hợp lệ.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const currentSlot = await client.readResource('Slot', selected.slot.id);
      if (currentSlot.status !== 'free') {
        setError(new Error('Khung giờ vừa được đặt. Hãy chọn khung giờ khác.'));
        reloadSchedulingData();
        return;
      }
      const existing = await client.searchResources('Appointment', {
        actor: `Practitioner/${practitionerId}`,
        _count: '1000',
      });
      const conflict = findAppointmentConflict(existing, practitionerId, start, end);
      if (conflict) {
        const conflictTime = conflict.start ? new Date(conflict.start).toLocaleString('vi-VN') : 'không xác định';
        setError(new Error(`Bác sĩ đã có lịch hẹn bắt đầu lúc ${conflictTime}.`));
        return;
      }
      await client.post('fhir/R4', {
        resourceType: 'Bundle',
        type: 'transaction',
        entry: [
          {
            resource: { ...currentSlot, status: 'busy' },
            request: {
              method: 'PUT',
              url: `Slot/${slot.id}`,
              ifMatch: currentSlot.meta?.versionId ? `W/"${currentSlot.meta.versionId}"` : undefined,
            },
          },
          {
            resource: {
              resourceType: 'Appointment',
              status: 'booked',
              description: String(data.get('description')).trim() || undefined,
              start: start.toISOString(),
              end: end.toISOString(),
              slot: [{ reference: `Slot/${slot.id}` }],
              participant: [
                { actor: { reference: `Patient/${patientId}` }, status: 'accepted' },
                { actor: { reference: `Practitioner/${practitionerId}` }, status: 'accepted' },
              ],
            },
            request: { method: 'POST', url: 'Appointment' },
          },
        ],
      });
      setMessage('Đã tạo lịch hẹn và đánh dấu khung giờ bận.');
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function cancelAppointment(appointment: Appointment, reason?: string) {
    if (!appointment.id || (!staff && !window.confirm('Hủy lịch hẹn này?'))) return;
    if (staff && !reason?.trim()) {
      setError(new Error('Nhập lý do hủy lịch.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      if (!staff) {
        await client.post('fhir/R4/Appointment/$cancel', {
          resourceType: 'Parameters',
          parameter: [{ name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } }],
        });
        setMessage('Đã hủy lịch hẹn và giải phóng khung giờ.');
        reloadSchedulingData();
        return;
      }
      await client.post('fhir/R4/Appointment/$staff-cancel', {
        resourceType: 'Parameters',
        parameter: [
          { name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } },
          { name: 'reason', valueString: reason!.trim() },
        ],
      });
      setMessage('Đã hủy lịch và lưu lý do vào lịch sử Appointment.');
      reloadSchedulingData();
    } catch (e) {
      setError(e);
      reloadSchedulingData();
    } finally {
      setBusy(false);
    }
  }

  async function submitStaffCancellation(appointment: Appointment, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    await cancelAppointment(appointment, String(new FormData(form).get('staffCancellationReason') ?? ''));
  }

  async function rescheduleAppointment(appointment: Appointment, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!appointment.id) return;
    const form = event.currentTarget;
    const slotId = String(new FormData(form).get('replacementSlot') ?? '');
    if (!slotId) {
      setError(new Error('Chọn khung giờ mới.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.post('fhir/R4/Appointment/$reschedule', {
        resourceType: 'Parameters',
        parameter: [
          { name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } },
          { name: 'slot', valueReference: { reference: `Slot/${slotId}` } },
        ],
      });
      setMessage('Đã đổi lịch và giải phóng khung giờ cũ.');
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
      reloadSchedulingData();
    } finally {
      setBusy(false);
    }
  }

  async function bookOwnAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const slotId = String(data.get('patientSlot') ?? '');
    if (!slotId) {
      setError(new Error('Chọn một khung giờ còn trống.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const parameter: NonNullable<Parameters['parameter']> = [
        { name: 'slot', valueReference: { reference: `Slot/${slotId}` } },
      ];
      if (selectedPatientService) {
        parameter.push({
          name: 'service',
          valueReference: { reference: `HealthcareService/${selectedPatientService}` },
        });
      }
      const description = String(data.get('patientAppointmentDescription') ?? '').trim();
      if (description) parameter.push({ name: 'description', valueString: description });
      await client.post('fhir/R4/Appointment/$book', {
        resourceType: 'Parameters',
        parameter,
      });
      setMessage('Đã đặt lịch hẹn. Khung giờ được giữ trong cùng một giao dịch.');
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
      reloadSchedulingData();
    } finally {
      setBusy(false);
    }
  }

  async function joinWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!patientProfile || !selectedPatientService) {
      setError(new Error('Chọn dịch vụ khám trước khi đăng ký danh sách chờ.'));
      return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    const description = String(data.get('waitlistDescription') ?? '').trim();
    const preferredStartDate = String(data.get('waitlistStartDate') ?? '');
    const preferredEndDate = String(data.get('waitlistEndDate') ?? '');
    if (Boolean(preferredStartDate) !== Boolean(preferredEndDate)) {
      setError(new Error('Nhập cả ngày bắt đầu và ngày kết thúc, hoặc để trống cả hai.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const parameter: NonNullable<Parameters['parameter']> = [
        { name: 'service', valueReference: { reference: `HealthcareService/${selectedPatientService}` } },
      ];
      if (description) parameter.push({ name: 'description', valueString: description });
      if (preferredStartDate && preferredEndDate) {
        parameter.push(
          { name: 'preferredStartDate', valueDate: preferredStartDate },
          { name: 'preferredEndDate', valueDate: preferredEndDate },
          { name: 'timezone', valueString: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC' }
        );
      }
      await client.post('fhir/R4/Appointment/$waitlist', { resourceType: 'Parameters', parameter });
      setMessage(
        'Đã lưu yêu cầu chờ và khoảng ngày mong muốn. Nếu đã có yêu cầu cho dịch vụ này, yêu cầu đó được cập nhật.'
      );
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function offerWaitlistAppointment(appointment: Appointment, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!appointment.id) return;
    const form = event.currentTarget;
    const slotId = String(new FormData(form).get('waitlistSlot') ?? '');
    if (!slotId) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.post('fhir/R4/Appointment/$offer-waitlist', {
        resourceType: 'Parameters',
        parameter: [
          { name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } },
          { name: 'slot', valueReference: { reference: `Slot/${slotId}` } },
        ],
      });
      setMessage('Đã ghép yêu cầu chờ với Slot; Appointment và lịch trống được cập nhật cùng transaction.');
      reloadSchedulingData();
    } catch (e) {
      setError(e);
      reloadSchedulingData();
    } finally {
      setBusy(false);
    }
  }

  async function recordAppointmentOutcome(appointment: Appointment, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staff || !appointment.id || !appointment.start || new Date(appointment.start) > new Date()) return;
    if (!['proposed', 'pending', 'booked', 'arrived', 'checked-in', 'waitlist'].includes(appointment.status ?? ''))
      return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const status = String(data.get('appointmentOutcome'));
    const reason = String(data.get('appointmentOutcomeReason') ?? '').trim();
    if ((status !== 'fulfilled' && status !== 'noshow') || !reason) {
      setError(new Error('Chọn kết quả hợp lệ và nhập lý do ghi nhận.'));
      return;
    }
    if (status === 'noshow' && appointment.end && new Date(appointment.end) > new Date()) {
      setError(new Error('Chỉ ghi nhận không đến sau khi khung giờ hẹn đã kết thúc.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const result = await client.post<Parameters>('fhir/R4/Appointment/$record-outcome', {
        resourceType: 'Parameters',
        parameter: [
          { name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } },
          { name: 'status', valueCode: status },
          { name: 'reason', valueString: reason },
        ],
      });
      const updated = result.parameter?.find((item) => item.name === 'return')?.resource as Appointment | undefined;
      if (!updated) throw new Error('Server did not return the updated Appointment.');
      setAppointments((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setMessage(status === 'fulfilled' ? 'Đã ghi nhận lịch hẹn hoàn tất.' : 'Đã ghi nhận bệnh nhân không đến.');
      form.reset();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function checkInAppointment(appointment: Appointment, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staff || !appointment.id) return;
    const form = event.currentTarget;
    const note = String(new FormData(form).get('checkInNote') ?? '').trim();
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const parameter: NonNullable<Parameters['parameter']> = [
        { name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } },
      ];
      if (note) parameter.push({ name: 'note', valueString: note });
      await client.post('fhir/R4/Appointment/$check-in', { resourceType: 'Parameters', parameter });
      setMessage('Đã check-in bệnh nhân; trạng thái lịch chuyển sang arrived.');
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
      reloadSchedulingData();
    } finally {
      setBusy(false);
    }
  }

  async function startEncounter(appointment: Appointment, patientReference: string | undefined) {
    if (!appointment.id || !patientReference) return;
    const patientId = /^Patient\/([^/]+)$/.exec(patientReference)?.[1];
    if (!patientId) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.post<Parameters>('fhir/R4/Appointment/$start-encounter', {
        resourceType: 'Parameters',
        parameter: [{ name: 'appointment', valueReference: { reference: `Appointment/${appointment.id}` } }],
      });
      navigate(`/records?patient=${encodeURIComponent(patientId)}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function createAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const start = new Date(String(data.get('availabilityStart')));
    const end = new Date(String(data.get('availabilityEnd')));
    const practitionerId = role === 'Doctor' ? profile.id : String(data.get('availabilityPractitioner'));
    if (
      !practitionerId ||
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start <= new Date() ||
      end <= start
    ) {
      setError(new Error('Chọn bác sĩ và khung giờ tương lai hợp lệ.'));
      return;
    }
    const practitionerReference = `Practitioner/${practitionerId}`;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const existingAppointments = await client.searchResources('Appointment', {
        actor: practitionerReference,
        _count: '1000',
      });
      const appointmentConflict = findAppointmentConflict(existingAppointments, practitionerId, start, end);
      if (appointmentConflict) {
        setError(new Error('Không thể mở khung giờ trong khoảng thời gian đã có lịch hẹn.'));
        return;
      }
      const practitionerSchedules = await client.searchResources('Schedule', {
        actor: practitionerReference,
        _count: '100',
      });
      const activeSchedules = practitionerSchedules.filter((item) => item.active !== false);
      let schedule = activeSchedules[0];
      if (!schedule) {
        schedule = await client.createResource<Schedule>({
          resourceType: 'Schedule',
          identifier: [{ system: 'urn:smart-hospital:availability', value: practitionerId }],
          active: true,
          actor: [{ reference: practitionerReference }],
        });
      }
      const existingSlots = (
        await Promise.all(
          activeSchedules.map((item) =>
            client.searchResources('Slot', { schedule: `Schedule/${item.id}`, _count: '1000' })
          )
        )
      ).flat();
      const slotConflict = existingSlots.some((slot) => {
        if (!slot.start || !slot.end || slot.status === 'entered-in-error') return false;
        const slotStart = new Date(slot.start);
        const slotEnd = new Date(slot.end);
        return (
          Number.isFinite(slotStart.getTime()) &&
          Number.isFinite(slotEnd.getTime()) &&
          start < slotEnd &&
          slotStart < end
        );
      });
      if (slotConflict) {
        setError(new Error('Khung giờ giao nhau với một Slot hiện có.'));
        return;
      }
      await client.createResource<Slot>({
        resourceType: 'Slot',
        schedule: { reference: `Schedule/${schedule.id}` },
        status: 'free',
        start: start.toISOString(),
        end: end.toISOString(),
      });
      setMessage('Đã thêm khung giờ trống.');
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function createRecurringAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const replaceSeries = data.has('replaceRecurringSeries');
    const seriesIdToReplace = selectedRecurringSeries?.id;
    const selectedSeries = recurringSeries.find((series) => series.id === seriesIdToReplace);
    const recurrenceTimeZone = replaceSeries
      ? selectedSeries?.timeZone
      : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC');
    const seriesPractitionerId = /^Practitioner\/([^/]+)$/.exec(
      selectedSeries?.schedule.actor?.find((actor) => actor.reference?.startsWith('Practitioner/'))?.reference ?? ''
    )?.[1];
    const practitionerId = replaceSeries
      ? seriesPractitionerId
      : role === 'Doctor'
        ? profile.id
        : String(data.get('availabilityPractitioner'));
    if (!recurrenceTimeZone) {
      setError(new Error('Không xác định được múi giờ để tạo lịch lặp.'));
      return;
    }
    const intervals = removeOverlappingIntervals(
      expandRecurringSlotIntervals({
        startDate: new Date(`${String(data.get('recurringStartDate'))}T00:00:00`),
        endDate: new Date(`${String(data.get('recurringEndDate'))}T00:00:00`),
        startTime: String(data.get('recurringStartTime')),
        endTime: String(data.get('recurringEndTime')),
        weekdays: data.getAll('recurringWeekday').map(Number),
        timeZone: recurrenceTimeZone,
      })
    ).filter(({ start }) => start > new Date());
    if (!practitionerId || intervals.length === 0 || data.getAll('recurringWeekday').length === 0) {
      setError(new Error('Chọn các ngày và khoảng thời gian tương lai hợp lệ để tạo lịch.'));
      return;
    }
    if (replaceSeries && !seriesIdToReplace) {
      setError(new Error('Chọn một series gần đây để thay đổi.'));
      return;
    }
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const practitionerReference = `Practitioner/${practitionerId}`;
      const appointments: Appointment[] = [];
      const practitionerSchedules: Schedule[] = [];
      for await (const page of client.searchResourcePages('Appointment', {
        actor: practitionerReference,
        _count: '100',
        _sort: 'date',
      }))
        appointments.push(...page);
      for await (const page of client.searchResourcePages('Schedule', { actor: practitionerReference, _count: '100' }))
        practitionerSchedules.push(...page);
      const oldSeriesSlots: Slot[] = [];
      if (replaceSeries && selectedSeries?.schedule.id) {
        for await (const page of client.searchResourcePages('Slot', {
          schedule: `Schedule/${selectedSeries.schedule.id}`,
          identifier: `${RECURRING_SLOT_SERIES_SYSTEM}|${seriesIdToReplace}`,
          status: 'free',
          start: `ge${new Date().toISOString()}`,
          _count: '100',
        }))
          oldSeriesSlots.push(...page);
      }
      const activeSchedules = practitionerSchedules.filter((item) => item.active !== false);
      let schedule = replaceSeries
        ? activeSchedules.find(
            (item) =>
              `Schedule/${item.id}` === selectedSeries?.schedule.id &&
              readRecurringSlotRules(item).some((rule) => rule.id === seriesIdToReplace)
          )
        : activeSchedules[0];
      if (replaceSeries && !schedule) {
        setError(new Error('Series không thuộc bác sĩ đã chọn hoặc Schedule của series đã ngừng hoạt động.'));
        return;
      }
      const existingSlots: Slot[] = [];
      for (let index = 0; index < activeSchedules.length; index += 5) {
        await Promise.all(
          activeSchedules.slice(index, index + 5).map(async (item) => {
            for await (const page of client.searchResourcePages('Slot', {
              schedule: `Schedule/${item.id}`,
              _count: '100',
            })) {
              existingSlots.push(...page);
            }
          })
        );
      }
      const oldSlotIds = new Set(oldSeriesSlots.map((slot) => slot.id).filter((id): id is string => Boolean(id)));
      const availableIntervals = removeIntervalsConflictingWithSlots(intervals, existingSlots, oldSlotIds).filter(
        ({ start, end }) => !findAppointmentConflict(appointments, practitionerId, start, end)
      );
      if (availableIntervals.length === 0) {
        setError(new Error('Không có khung giờ mới khả dụng; quy tắc và các Slot hiện tại chưa được thay đổi.'));
        return;
      }
      if (!schedule && !replaceSeries) {
        schedule = await client.createResource<Schedule>({
          resourceType: 'Schedule',
          identifier: [{ system: 'urn:smart-hospital:availability', value: practitionerId }],
          active: true,
          actor: [{ reference: practitionerReference }],
        });
      }
      if (!schedule) throw new Error('Schedule không khả dụng để tạo Slot.');
      const seriesId = replaceSeries ? seriesIdToReplace! : crypto.randomUUID();
      const seriesRule: RecurringSlotSeries = {
        id: seriesId,
        schedule,
        freeSlotCount: availableIntervals.length,
        nextStart: availableIntervals[0]?.start.toISOString(),
        startDate: String(data.get('recurringStartDate')),
        endDate: String(data.get('recurringEndDate')),
        startTime: String(data.get('recurringStartTime')),
        endTime: String(data.get('recurringEndTime')),
        weekdays: data
          .getAll('recurringWeekday')
          .map(Number)
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
        timeZone: recurrenceTimeZone,
      };
      const existingRules = (schedule.extension ?? []).filter(
        (extension) =>
          !(
            extension.url === RECURRING_SLOT_RULE_URL &&
            extension.extension?.some((item) => item.url === 'series-id' && item.valueString === seriesId)
          )
      );
      const updatedSchedule: Schedule = {
        ...schedule,
        extension: [...existingRules, toRecurringSlotRuleExtension(seriesRule)],
      };
      const operationCount =
        (schedule.id ? 1 : 0) + oldSeriesSlots.filter((slot) => slot.id).length + availableIntervals.length;
      if (operationCount > 100) {
        setError(new Error(`Thay series cần ${operationCount} thao tác, vượt giới hạn 100. Hãy rút ngắn khoảng ngày.`));
        return;
      }
      const transactionEntries = [
        ...(schedule.id
          ? [
              {
                resource: updatedSchedule,
                request: {
                  method: 'PUT',
                  url: `Schedule/${schedule.id}`,
                  ifMatch: schedule.meta?.versionId ? `W/\"${schedule.meta.versionId}\"` : undefined,
                },
              },
            ]
          : []),
        ...oldSeriesSlots
          .filter((slot) => slot.id)
          .map((slot) => ({
            resource: { ...slot, status: 'entered-in-error' },
            request: {
              method: 'PUT',
              url: `Slot/${slot.id}`,
              ifMatch: slot.meta?.versionId ? `W/\"${slot.meta.versionId}\"` : undefined,
            },
          })),
        ...availableIntervals.map(({ start, end }) => ({
          resource: {
            resourceType: 'Slot',
            schedule: { reference: `Schedule/${schedule.id}` },
            identifier: [{ system: RECURRING_SLOT_SERIES_SYSTEM, value: seriesId }],
            status: 'free',
            start: start.toISOString(),
            end: end.toISOString(),
          },
          request: { method: 'POST', url: 'Slot' },
        })),
      ];
      if (transactionEntries.length > 100) {
        setError(new Error('Thay đổi series vượt quá 100 thao tác. Hãy dùng khoảng ngày ngắn hơn.'));
        return;
      }
      await client.post('fhir/R4', {
        resourceType: 'Bundle',
        type: 'transaction',
        entry: transactionEntries,
      });
      setEditRecurringSeries(false);
      setSelectedRecurringSeriesId(seriesId);
      setMessage(
        `${replaceSeries ? 'Đã cập nhật' : 'Đã thêm'} ${availableIntervals.length} khung giờ; bỏ qua ${
          intervals.length - availableIntervals.length
        } khung giờ bị trùng.`
      );
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function cancelCreatedRecurringSeries() {
    const seriesId = selectedRecurringSeries?.id;
    if (!seriesId || !window.confirm('Hủy các Slot trống trong tương lai của series đã chọn?')) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const series = recurringSeries.find((item) => item.id === seriesId);
      if (!series?.schedule.id) throw new Error('Không tìm thấy Schedule của series đã chọn.');
      const seriesSlots: Slot[] = [];
      for await (const page of client.searchResourcePages('Slot', {
        schedule: `Schedule/${series.schedule.id}`,
        identifier: `${RECURRING_SLOT_SERIES_SYSTEM}|${seriesId}`,
        status: 'free',
        start: `ge${new Date().toISOString()}`,
        _count: '100',
      }))
        seriesSlots.push(...page);
      for (let index = 0; index < seriesSlots.length; index += 100) {
        const batch = seriesSlots.slice(index, index + 100);
        await client.post('fhir/R4', {
          resourceType: 'Bundle',
          type: 'transaction',
          entry: batch
            .filter((slot) => slot.id)
            .map((slot) => ({
              resource: { ...slot, status: 'busy-unavailable' },
              request: {
                method: 'PUT',
                url: `Slot/${slot.id}`,
                ifMatch: slot.meta?.versionId ? `W/\"${slot.meta.versionId}\"` : undefined,
              },
            })),
        });
      }
      const latestSchedule = await client.readResource('Schedule', series.schedule.id);
      await client.updateResource<Schedule>({
        ...latestSchedule,
        extension: (latestSchedule.extension ?? []).filter(
          (extension) =>
            !(
              extension.url === RECURRING_SLOT_RULE_URL &&
              extension.extension?.some((item) => item.url === 'series-id' && item.valueString === seriesId)
            )
        ),
      });
      setMessage(`Đã ngừng ${seriesSlots.length} Slot còn trống; Slot đã có lịch hẹn được giữ nguyên.`);
      setSelectedRecurringSeriesId(undefined);
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function deactivateSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const scheduleId = String(new FormData(form).get('scheduleToDeactivate'));
    if (!scheduleId || !window.confirm('Tắt Schedule và ngừng các Slot còn trống trong tương lai?')) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      const [schedule, futureFreeSlots] = await Promise.all([
        client.readResource('Schedule', scheduleId),
        client.searchResources('Slot', {
          schedule: `Schedule/${scheduleId}`,
          status: 'free',
          start: `ge${new Date().toISOString()}`,
          _count: '1000',
        }),
      ]);
      if (schedule.active === false) {
        setError(new Error('Schedule đã được tắt.'));
        return;
      }
      if (futureFreeSlots.length > 999) {
        setError(new Error('Schedule cần hơn 1.000 thao tác. Hãy ngừng một số series trước khi tắt Schedule.'));
        return;
      }
      const entries = [
        ...futureFreeSlots
          .filter((slot) => slot.id)
          .map((slot) => ({
            resource: { ...slot, status: 'busy-unavailable' },
            request: {
              method: 'PUT',
              url: `Slot/${slot.id}`,
              ifMatch: slot.meta?.versionId ? `W/\"${slot.meta.versionId}\"` : undefined,
            },
          })),
        {
          resource: { ...schedule, active: false },
          request: {
            method: 'PUT',
            url: `Schedule/${schedule.id}`,
            ifMatch: schedule.meta?.versionId ? `W/\"${schedule.meta.versionId}\"` : undefined,
          },
        },
      ];
      await client.post('fhir/R4', { resourceType: 'Bundle', type: 'transaction', entry: entries });
      setMessage(`Đã tắt Schedule và ngừng ${futureFreeSlots.length} Slot còn trống trong tương lai.`);
      form.reset();
      reloadSchedulingData();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const availableSlots = findAvailableSlots(slots, schedules, role === 'Doctor' ? doctorProfile?.id : undefined).filter(
    ({ practitionerReference }) =>
      practitioners.some(
        (practitioner) => `Practitioner/${practitioner.id}` === practitionerReference && practitioner.active !== false
      )
  );
  const selectedPatientWaitlist =
    patientProfile && selectedPatientService
      ? appointments.find(
          (appointment) =>
            appointment.status === 'waitlist' &&
            !appointment.start &&
            appointment.participant?.some(
              (participant) => participant.actor?.reference === `HealthcareService/${selectedPatientService}`
            )
        )
      : undefined;
  const displayedRecurringSeries = recurringSeries.filter((series) => {
    const practitionerReference = series.schedule.actor?.find((actor) =>
      actor.reference?.startsWith('Practitioner/')
    )?.reference;
    return !seriesPractitionerFilter || practitionerReference === `Practitioner/${seriesPractitionerFilter}`;
  });
  const selectedRecurringSeries =
    displayedRecurringSeries.find((series) => series.id === selectedRecurringSeriesId) ?? displayedRecurringSeries[0];
  useEffect(() => {
    if (editRecurringSeries && !displayedRecurringSeries.some((series) => series.id === selectedRecurringSeriesId)) {
      setEditRecurringSeries(false);
    }
  }, [displayedRecurringSeries, editRecurringSeries, selectedRecurringSeriesId]);
  const displayedAppointments = staff
    ? [...appointments].sort((left, right) => {
        const leftWaiting = left.status === 'waitlist' && !left.start;
        const rightWaiting = right.status === 'waitlist' && !right.start;
        if (leftWaiting !== rightWaiting) return leftWaiting ? -1 : 1;
        const leftTime = leftWaiting ? left.meta?.lastUpdated : left.start;
        const rightTime = rightWaiting ? right.meta?.lastUpdated : right.start;
        return new Date(leftTime ?? 0).getTime() - new Date(rightTime ?? 0).getTime();
      })
    : appointments;
  return (
    <>
      <PageTitle
        eyebrow="APPOINTMENTS"
        title="Lịch hẹn"
        description={staff ? 'Tạo và theo dõi lịch hẹn trong phạm vi quyền truy cập.' : 'Lịch hẹn trong hồ sơ của bạn.'}
      />
      <ErrorMessage error={error} />
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {!staff && (
        <form className="panel editor" onSubmit={bookOwnAppointment}>
          <h2>Đặt lịch khám</h2>
          <p className="muted">
            Chọn một khung giờ còn trống trong 90 ngày tới. Bác sĩ và thời gian được xác nhận lại khi đặt.
          </p>
          <div className="form-grid">
            <label>
              Dịch vụ khám
              <select
                value={selectedPatientService}
                onChange={(event) => {
                  setSlots([]);
                  setSelectedPatientService(event.target.value);
                }}
              >
                <option value="">Tất cả dịch vụ</option>
                {patientServices.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name ?? service.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Khung giờ trống
              <select name="patientSlot" required defaultValue="">
                <option value="" disabled>
                  Chọn khung giờ
                </option>
                {availableSlots.map(({ slot, practitionerReference }) => {
                  const practitioner = practitioners.find(
                    (item) => `Practitioner/${item.id}` === practitionerReference
                  );
                  return (
                    <option key={slot.id} value={slot.id}>
                      {new Date(slot.start!).toLocaleString('vi-VN')} –{' '}
                      {new Date(slot.end!).toLocaleTimeString('vi-VN')} ·{' '}
                      {practitioner ? personName(practitioner) : 'Bác sĩ'}
                    </option>
                  );
                })}
              </select>
            </label>
            <label>
              Nội dung
              <input name="patientAppointmentDescription" maxLength={200} placeholder="Ví dụ: Tái khám" />
            </label>
            {availableSlots.length === 0 && (
              <p className="empty full-width">
                {selectedPatientService
                  ? 'Dịch vụ này chưa có khung giờ trống trong 90 ngày tới.'
                  : 'Chưa có khung giờ trống trong 90 ngày tới.'}
              </p>
            )}
          </div>
          <div className="form-actions">
            <button className="button primary" disabled={busy || availableSlots.length === 0}>
              {busy ? 'Đang đặt…' : 'Đặt lịch'}
            </button>
          </div>
        </form>
      )}
      {!staff && selectedPatientService && (availableSlots.length === 0 || selectedPatientWaitlist) && (
        <form className="panel editor" onSubmit={joinWaitlist}>
          <h2>{selectedPatientWaitlist ? 'Cập nhật yêu cầu chờ' : 'Đăng ký danh sách chờ'}</h2>
          <p className="muted">
            Chọn khoảng ngày bạn có thể đến. Nhân viên chỉ ghép lịch nằm trong khoảng ngày đó và dịch vụ đã chọn.
          </p>
          <div className="form-grid">
            <label>
              Ngày sớm nhất (không bắt buộc)
              <input
                name="waitlistStartDate"
                type="date"
                min={getLocalCalendarDate()}
                defaultValue={
                  selectedPatientWaitlist?.extension
                    ?.find((extension) => extension.url === WAITLIST_PREFERENCE_URL)
                    ?.extension?.find((extension) => extension.url === 'start-date')?.valueDate
                }
              />
            </label>
            <label>
              Ngày muộn nhất (không bắt buộc)
              <input
                name="waitlistEndDate"
                type="date"
                min={getLocalCalendarDate()}
                defaultValue={
                  selectedPatientWaitlist?.extension
                    ?.find((extension) => extension.url === WAITLIST_PREFERENCE_URL)
                    ?.extension?.find((extension) => extension.url === 'end-date')?.valueDate
                }
              />
            </label>
          </div>
          <label>
            Nội dung cần trao đổi (không bắt buộc)
            <textarea
              name="waitlistDescription"
              maxLength={200}
              rows={2}
              defaultValue={selectedPatientWaitlist?.description ?? ''}
              placeholder="Ví dụ: Có thể đến trong giờ hành chính"
            />
          </label>
          <div className="form-actions">
            <button className="button primary" disabled={busy}>
              {busy ? 'Đang lưu…' : selectedPatientWaitlist ? 'Cập nhật yêu cầu' : 'Vào danh sách chờ'}
            </button>
          </div>
        </form>
      )}
      {staff && (
        <form className="panel editor" onSubmit={createAppointment}>
          <h2>Tạo lịch hẹn</h2>
          <p className="muted">Chỉ khung giờ FHIR Slot còn trống mới được dùng để đặt lịch.</p>
          <div className="form-grid">
            <label>
              Bệnh nhân
              <select name="patient" required defaultValue="">
                <option value="" disabled>
                  Chọn bệnh nhân
                </option>
                {patients
                  .filter((patient) => patient.active !== false)
                  .map((patient) => (
                    <option key={patient.id} value={patient.id}>
                      {personName(patient)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Khung giờ trống
              <select name="slot" required defaultValue="">
                <option value="" disabled>
                  Chọn khung giờ
                </option>
                {availableSlots.map(({ slot, practitionerReference }) => {
                  const practitioner = practitioners.find(
                    (item) => `Practitioner/${item.id}` === practitionerReference
                  );
                  return (
                    <option key={slot.id} value={slot.id}>
                      {new Date(slot.start!).toLocaleString('vi-VN')} –{' '}
                      {new Date(slot.end!).toLocaleTimeString('vi-VN')} ·{' '}
                      {practitioner ? personName(practitioner) : 'Bác sĩ'}
                    </option>
                  );
                })}
              </select>
            </label>
            {availableSlots.length === 0 && (
              <p className="empty full-width">Chưa có khung giờ trống cho bác sĩ bạn được phép xem.</p>
            )}
            <label className="full-width">
              Nội dung
              <input name="description" maxLength={200} placeholder="Ví dụ: Tái khám" />
            </label>
          </div>
          <div className="form-actions">
            <button className="button primary" disabled={busy || patients.length === 0 || availableSlots.length === 0}>
              {busy ? 'Đang lưu…' : 'Tạo lịch hẹn'}
            </button>
          </div>
        </form>
      )}
      {staff && (
        <form className="panel editor" onSubmit={createAvailability}>
          <h2>Thêm khung giờ trống</h2>
          <p className="muted">Tạo một Slot riêng trong Schedule của bác sĩ.</p>
          <div className="form-grid">
            {role === 'Admin' ? (
              <label>
                Bác sĩ
                <select name="availabilityPractitioner" required defaultValue="">
                  <option value="" disabled>
                    Chọn bác sĩ
                  </option>
                  {practitioners
                    .filter((practitioner) => practitioner.active !== false)
                    .map((practitioner) => (
                      <option key={practitioner.id} value={practitioner.id}>
                        {personName(practitioner)}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label>
                Bác sĩ
                <input value={doctorProfile ? personName(doctorProfile) : 'Hồ sơ bác sĩ hiện tại'} disabled />
              </label>
            )}
            <label>
              Bắt đầu
              <input name="availabilityStart" type="datetime-local" min={localDateTimeValue(new Date())} required />
            </label>
            <label>
              Kết thúc
              <input name="availabilityEnd" type="datetime-local" required />
            </label>
          </div>
          <div className="form-actions">
            <button className="button primary" disabled={busy || (role === 'Admin' && practitioners.length === 0)}>
              {busy ? 'Đang lưu…' : 'Thêm Slot'}
            </button>
          </div>
        </form>
      )}
      {staff && (
        <form
          key={`${selectedRecurringSeries?.id ?? 'new'}:${editRecurringSeries}`}
          className="panel editor"
          onSubmit={createRecurringAvailability}
        >
          <h2>{editRecurringSeries ? 'Chỉnh sửa quy tắc lịch lặp' : 'Tạo khung giờ lặp'}</h2>
          <p className="muted">
            Ngày và giờ được diễn giải theo{' '}
            {editRecurringSeries
              ? selectedRecurringSeries?.timeZone
              : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')}
            . Quy tắc được lưu trên Schedule và vẫn có thể chỉnh sửa khi không còn Slot trống. Slot đã có lịch hẹn được
            giữ nguyên. Mỗi transaction tối đa 100 thao tác.
          </p>
          <div className="form-grid">
            {role === 'Admin' ? (
              <label>
                Bác sĩ
                <select name="availabilityPractitioner" required defaultValue="">
                  <option value="" disabled>
                    Chọn bác sĩ
                  </option>
                  {practitioners
                    .filter((practitioner) => practitioner.active !== false)
                    .map((practitioner) => (
                      <option key={practitioner.id} value={practitioner.id}>
                        {personName(practitioner)}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label>
                Bác sĩ
                <input value={doctorProfile ? personName(doctorProfile) : 'Hồ sơ bác sĩ hiện tại'} disabled />
              </label>
            )}
            <label>
              Ngày bắt đầu
              <input
                name="recurringStartDate"
                type="date"
                required
                defaultValue={editRecurringSeries ? selectedRecurringSeries?.startDate : undefined}
              />
            </label>
            <label>
              Ngày kết thúc
              <input
                name="recurringEndDate"
                type="date"
                required
                defaultValue={editRecurringSeries ? selectedRecurringSeries?.endDate : undefined}
              />
            </label>
            <label>
              Giờ bắt đầu
              <input
                name="recurringStartTime"
                type="time"
                required
                defaultValue={editRecurringSeries ? selectedRecurringSeries?.startTime : undefined}
              />
            </label>
            <label>
              Giờ kết thúc
              <input
                name="recurringEndTime"
                type="time"
                required
                defaultValue={editRecurringSeries ? selectedRecurringSeries?.endTime : undefined}
              />
            </label>
            <label className="full-width">
              <input
                name="replaceRecurringSeries"
                type="checkbox"
                checked={editRecurringSeries}
                disabled={!selectedRecurringSeries}
                onChange={(event) => setEditRecurringSeries(event.currentTarget.checked)}
              />{' '}
              Chỉnh sửa quy tắc và thay Slot còn trống của series đã chọn
            </label>
            <fieldset className="full-width">
              <legend>Ngày trong tuần</legend>
              {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map((day, index) => (
                <label key={day}>
                  <input
                    name="recurringWeekday"
                    type="checkbox"
                    value={index}
                    defaultChecked={editRecurringSeries && selectedRecurringSeries?.weekdays.includes(index)}
                  />{' '}
                  {day}
                </label>
              ))}
            </fieldset>
          </div>
          <div className="form-actions">
            <button className="button primary" disabled={busy || (role === 'Admin' && practitioners.length === 0)}>
              {busy ? 'Đang lưu…' : editRecurringSeries ? 'Lưu quy tắc lịch lặp' : 'Tạo lịch lặp'}
            </button>
            {recurringSeries.length > 0 && (
              <>
                {role === 'Admin' && (
                  <label>
                    Lọc theo bác sĩ
                    <select
                      value={seriesPractitionerFilter}
                      onChange={(event) => setSeriesPractitionerFilter(event.currentTarget.value)}
                    >
                      <option value="">Tất cả bác sĩ</option>
                      {practitioners.map((practitioner) => (
                        <option key={practitioner.id} value={practitioner.id}>
                          {personName(practitioner)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Quy tắc lịch lặp
                  <select
                    value={selectedRecurringSeriesId ?? displayedRecurringSeries[0]?.id ?? ''}
                    onChange={(event) => setSelectedRecurringSeriesId(event.currentTarget.value)}
                  >
                    {displayedRecurringSeries.map((series) => {
                      const practitionerRef = series.schedule.actor?.find((actor) =>
                        actor.reference?.startsWith('Practitioner/')
                      )?.reference;
                      const practitioner = practitioners.find((item) => `Practitioner/${item.id}` === practitionerRef);
                      const nextStart = series.nextStart
                        ? new Intl.DateTimeFormat('vi-VN', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                            timeZone: series.timeZone,
                          }).format(new Date(series.nextStart))
                        : `${series.startDate} ${series.startTime}`;
                      return (
                        <option
                          key={series.id}
                          value={series.id}
                        >{`${practitioner ? personName(practitioner) : (practitionerRef ?? 'Bác sĩ')} · ${nextStart} · ${series.timeZone} · ${series.freeSlotCount} Slot trống`}</option>
                      );
                    })}
                  </select>
                </label>
                <button
                  className="button"
                  type="button"
                  disabled={busy || !selectedRecurringSeries}
                  onClick={cancelCreatedRecurringSeries}
                >
                  Ngừng quy tắc và Slot trống
                </button>
                {editRecurringSeries && (
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() => setEditRecurringSeries(false)}
                  >
                    Bỏ chỉnh sửa
                  </button>
                )}
              </>
            )}
          </div>
        </form>
      )}
      {staff && schedules.some((schedule) => schedule.active !== false) && (
        <form className="panel editor" onSubmit={deactivateSchedule}>
          <h2>Tắt Schedule</h2>
          <p className="muted">
            Các Slot còn trống trong tương lai được ngừng cùng lúc; lịch hẹn đã đặt vẫn giữ nguyên.
          </p>
          <div className="form-grid">
            <label>
              Schedule đang hoạt động
              <select name="scheduleToDeactivate" required defaultValue="">
                <option value="" disabled>
                  Chọn Schedule
                </option>
                {schedules
                  .filter((schedule) => schedule.active !== false)
                  .map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.actor?.map((actor) => actor.display ?? actor.reference).join(', ') || schedule.id}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button className="button" disabled={busy}>
              {busy ? 'Đang lưu…' : 'Tắt Schedule'}
            </button>
          </div>
        </form>
      )}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{patientProfile ? 'Lịch hẹn của tôi' : 'Lịch hẹn trong hệ thống'}</h2>
            <p className="muted">Dữ liệu được lọc theo quyền trên FHIR API.</p>
          </div>
          <span className="pill">
            {staff
              ? `${appointments.filter((appointment) => appointment.status === 'waitlist').length} yêu cầu chờ`
              : 'FHIR Appointment'}
          </span>
        </div>
        {appointments.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Bệnh nhân</th>
                  <th>Bác sĩ</th>
                  <th>Nội dung</th>
                  <th>Trạng thái</th>
                  <th>Ghi chú</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {displayedAppointments.map((appointment) => {
                  const patientRef = appointment.participant?.find((participant) =>
                    participant.actor?.reference?.startsWith('Patient/')
                  )?.actor?.reference;
                  const practitionerRef = appointment.participant?.find((participant) =>
                    participant.actor?.reference?.startsWith('Practitioner/')
                  )?.actor?.reference;
                  const patient = patients.find((item) => `Patient/${item.id}` === patientRef);
                  const practitioner = practitioners.find((item) => `Practitioner/${item.id}` === practitionerRef);
                  const waitlistServiceReference = appointment.participant?.find((participant) =>
                    participant.actor?.reference?.startsWith('HealthcareService/')
                  )?.actor?.reference;
                  const waitlistService = hospitalServices.find(
                    (service) => `HealthcareService/${service.id}` === waitlistServiceReference
                  );
                  const waitlistPractitioners = new Set(
                    practitionerRoles
                      .filter(
                        (practitionerRole) =>
                          practitionerRole.active !== false &&
                          practitionerRole.organization?.reference === waitlistService?.providedBy?.reference &&
                          practitionerRole.healthcareService?.some(
                            (reference) => reference.reference === waitlistServiceReference
                          )
                      )
                      .map((practitionerRole) => practitionerRole.practitioner?.reference)
                      .filter((reference): reference is string => Boolean(reference))
                  );
                  const waitlistSlots =
                    waitlistService && waitlistService.active !== false
                      ? availableSlots.filter(
                          ({ slot, practitionerReference }) =>
                            waitlistPractitioners.has(practitionerReference) &&
                            slotMatchesWaitlistPreference(appointment, slot)
                        )
                      : [];
                  const isUnscheduledWaitlist = appointment.status === 'waitlist' && !appointment.start;
                  const waitlistPreference = appointment.extension?.find(
                    (extension) => extension.url === WAITLIST_PREFERENCE_URL
                  );
                  const waitlistStartDate = waitlistPreference?.extension?.find(
                    (extension) => extension.url === 'start-date'
                  )?.valueDate;
                  const waitlistEndDate = waitlistPreference?.extension?.find(
                    (extension) => extension.url === 'end-date'
                  )?.valueDate;
                  const waitlistTimezone = waitlistPreference?.extension?.find(
                    (extension) => extension.url === 'timezone'
                  )?.valueString;
                  const waitlistPreferenceLabel =
                    waitlistStartDate && waitlistEndDate
                      ? `Ngày mong muốn: ${waitlistStartDate} – ${waitlistEndDate} (${waitlistTimezone})`
                      : undefined;
                  const canCancel =
                    (!staff && appointment.status === 'waitlist' && !appointment.start) ||
                    (staff && role === 'Admin' && isUnscheduledWaitlist) ||
                    (['proposed', 'pending', 'booked', 'waitlist'].includes(appointment.status ?? '') &&
                      !!appointment.start &&
                      new Date(appointment.start) > new Date());
                  const canRecordOutcome =
                    ['proposed', 'pending', 'booked', 'arrived', 'checked-in', 'waitlist'].includes(
                      appointment.status ?? ''
                    ) &&
                    !!appointment.start &&
                    new Date(appointment.start) <= new Date();
                  const checkInStart = appointment.start
                    ? new Date(appointment.start).getTime() - 4 * 60 * 60 * 1000
                    : Number.NaN;
                  const checkInEnd = appointment.end
                    ? new Date(appointment.end).getTime()
                    : appointment.start
                      ? new Date(appointment.start).getTime() + 60 * 60 * 1000
                      : Number.NaN;
                  const canCheckIn =
                    staff &&
                    ['booked', 'pending', 'waitlist'].includes(appointment.status ?? '') &&
                    Date.now() >= checkInStart &&
                    Date.now() <= checkInEnd;
                  const canStartEncounter =
                    staff &&
                    ['arrived', 'fulfilled'].includes(appointment.status ?? '') &&
                    !!patientRef &&
                    (role === 'Admin' || practitionerRef === `Practitioner/${profile.id}`);
                  return (
                    <tr key={appointment.id} data-resource-id={appointment.id}>
                      <td>
                        {appointment.start
                          ? new Date(appointment.start).toLocaleString('vi-VN')
                          : isUnscheduledWaitlist
                            ? `Đang chờ từ ${appointment.meta?.lastUpdated ? new Date(appointment.meta.lastUpdated).toLocaleString('vi-VN') : 'chưa rõ thời điểm'}`
                            : 'Chưa xác định'}
                      </td>
                      <td>
                        {patient
                          ? personName(patient)
                          : patientProfile && patientRef === `Patient/${patientProfile.id}`
                            ? 'Tôi'
                            : (patientRef ?? '—')}
                      </td>
                      <td>{practitioner ? personName(practitioner) : practitionerRef ? 'Bác sĩ' : '—'}</td>
                      <td>
                        {[
                          appointment.serviceType
                            ?.map((item) => item.text ?? item.coding?.[0]?.display)
                            .filter(Boolean)
                            .join(', '),
                          waitlistPreferenceLabel,
                          appointment.description,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                      <td>
                        <span className="pill">{appointment.status}</span>
                      </td>
                      <td>
                        {[
                          appointment.comment,
                          getAuditNotes(appointment)
                            .map((item) => item.text)
                            .filter(Boolean)
                            .join(' · '),
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                      <td>
                        {canStartEncounter && (
                          <button
                            className="button primary"
                            disabled={busy}
                            onClick={() => void startEncounter(appointment, patientRef)}
                          >
                            {busy ? 'Đang mở…' : 'Mở lần khám'}
                          </button>
                        )}
                        {isUnscheduledWaitlist && staff && (
                          <details>
                            <summary>Ghép lịch chờ</summary>
                            <form
                              className="editor"
                              onSubmit={(event) => void offerWaitlistAppointment(appointment, event)}
                            >
                              <label>
                                Slot còn trống · {waitlistService?.name ?? 'Dịch vụ'}
                                <select name="waitlistSlot" required defaultValue="">
                                  <option value="" disabled>
                                    Chọn thời gian và bác sĩ
                                  </option>
                                  {waitlistSlots.map(({ slot, practitionerReference }) => {
                                    const provider = practitioners.find(
                                      (item) => `Practitioner/${item.id}` === practitionerReference
                                    );
                                    return (
                                      <option key={slot.id} value={slot.id}>
                                        {new Date(slot.start!).toLocaleString('vi-VN')} ·{' '}
                                        {provider ? personName(provider) : 'Bác sĩ'}
                                      </option>
                                    );
                                  })}
                                </select>
                              </label>
                              {waitlistSlots.length === 0 && (
                                <p className="muted">
                                  Chưa có Slot phù hợp ngày mong muốn và bác sĩ được phân công cho dịch vụ này.
                                </p>
                              )}
                              <button className="button primary" disabled={busy || waitlistSlots.length === 0}>
                                Xác nhận ghép lịch
                              </button>
                            </form>
                          </details>
                        )}
                        {canCheckIn && (
                          <details>
                            <summary>Check-in</summary>
                            <form className="editor" onSubmit={(event) => void checkInAppointment(appointment, event)}>
                              <label>
                                Ghi chú lịch hẹn (bệnh nhân có thể xem)
                                <textarea name="checkInNote" maxLength={500} rows={2} />
                              </label>
                              <button className="button primary" disabled={busy}>
                                Xác nhận đã đến
                              </button>
                            </form>
                          </details>
                        )}
                        {canCancel && !staff && (
                          <button
                            className="button secondary"
                            disabled={busy}
                            onClick={() => void cancelAppointment(appointment)}
                          >
                            Hủy lịch của tôi
                          </button>
                        )}
                        {canCancel && staff && (
                          <details>
                            <summary>Hủy lịch</summary>
                            <form
                              className="editor"
                              onSubmit={(event) => void submitStaffCancellation(appointment, event)}
                            >
                              <label>
                                Lý do hủy (bắt buộc)
                                <textarea name="staffCancellationReason" required maxLength={500} rows={2} />
                              </label>
                              <button className="button secondary" disabled={busy}>
                                {busy ? 'Đang hủy…' : 'Xác nhận hủy'}
                              </button>
                            </form>
                          </details>
                        )}
                        {!staff && canCancel && !isUnscheduledWaitlist && (
                          <details>
                            <summary>Đổi lịch</summary>
                            <form
                              className="editor"
                              onSubmit={(event) => void rescheduleAppointment(appointment, event)}
                            >
                              <label>
                                Khung giờ mới
                                <select name="replacementSlot" required defaultValue="">
                                  <option value="" disabled>
                                    Chọn khung giờ
                                  </option>
                                  {availableSlots.map(({ slot, practitionerReference }) => {
                                    const provider = practitioners.find(
                                      (item) => `Practitioner/${item.id}` === practitionerReference
                                    );
                                    return (
                                      <option key={slot.id} value={slot.id}>
                                        {new Date(slot.start!).toLocaleString('vi-VN')} ·{' '}
                                        {provider ? personName(provider) : 'Bác sĩ'}
                                      </option>
                                    );
                                  })}
                                </select>
                              </label>
                              <button className="button" disabled={busy || availableSlots.length === 0}>
                                {busy ? 'Đang đổi…' : 'Xác nhận đổi lịch'}
                              </button>
                            </form>
                          </details>
                        )}
                        {staff && canRecordOutcome && (
                          <details>
                            <summary>Ghi nhận kết quả</summary>
                            <form
                              className="editor"
                              onSubmit={(event) => void recordAppointmentOutcome(appointment, event)}
                            >
                              <label>
                                Kết quả
                                <select name="appointmentOutcome" defaultValue="fulfilled">
                                  <option value="fulfilled">Đã hoàn tất</option>
                                  <option
                                    value="noshow"
                                    disabled={!!appointment.end && new Date(appointment.end) > new Date()}
                                  >
                                    Bệnh nhân không đến
                                  </option>
                                </select>
                              </label>
                              <label>
                                Lý do/ghi chú
                                <textarea name="appointmentOutcomeReason" maxLength={500} rows={2} required />
                              </label>
                              <button className="button" disabled={busy}>
                                Lưu kết quả
                              </button>
                            </form>
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">Chưa có lịch hẹn trong phạm vi truy cập.</p>
        )}
      </section>
    </>
  );
}

function localDateTimeValue(date: Date): string {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

// old implementation, keep for reference
//                               <label>
//                                 Kết quả
//                                 <select name="appointmentOutcome" defaultValue="fulfilled">
//                                   <option value="fulfilled">Đã hoàn tất</option>
//                                   <option
//                                     value="noshow"
//                                     disabled={!!appointment.end && new Date(appointment.end) > new Date()}
//                                   >
//                                     Bệnh nhân không đến
//                                   </option>
//                                 </select>
//                               </label>
//                               <label>
//                                 Lý do/ghi chú
//                                 <textarea name="appointmentOutcomeReason" maxLength={500} rows={2} required />
//                               </label>
//                               <button className="button" disabled={busy}>
//                                 Lưu kết quả
//                               </button>
//                             </form>
//                           </details>
//                         )}
//                       </td>
//                     </tr>
//                   );
//                 })}
//               </tbody>
//             </table>
//           </div>
//         ) : (
//           <p className="empty">Chưa có lịch hẹn trong phạm vi truy cập.</p>
//         )}
//       </section>
//     </>
//   );
// }
// 
// function localDateTimeValue(date: Date): string {
//   const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
//   return localDate.toISOString().slice(0, 16);
// }

function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

// NOTE: temporary workaround
function PeopleList({ type }: { type: 'Patient' | 'Practitioner' }) {
  const client = useMedplum();
  const [items, setItems] = useState<(Patient | Practitioner)[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const base = type === 'Patient' ? '/patients' : '/doctors';
  const admin = client.getProjectMembership()?.admin;
  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      setItems(
        await client.searchResources(type, {
          ...(query.trim() ? { name: query.trim() } : {}),
          _count: '100',
          _sort: '-_lastUpdated',
        })
      );
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [client, type, query]);
  useEffect(() => {
    setItems([]);
    void load();
  }, [type]);
  return (
    <>
      <PageTitle
        eyebrow={type === 'Patient' ? 'PATIENT DIRECTORY' : 'CARE TEAM'}
        title={type === 'Patient' ? 'Quản lý bệnh nhân' : 'Danh sách bác sĩ'}
        description="Tìm kiếm và quản lý thông tin hồ sơ theo chuẩn FHIR."
        action={
          admin && (
            <Link className="button primary" to={`${base}/new`}>
              + Thêm {type === 'Patient' ? 'bệnh nhân' : 'bác sĩ'}
            </Link>
          )
        }
      />
      <section className="panel">
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
        >
          <label htmlFor="search" className="sr-only">
            Tìm theo tên
          </label>
          <input id="search" placeholder="Tìm theo tên…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="button secondary">Tìm kiếm</button>
          <span className="muted">{items.length} hồ sơ</span>
        </form>
        <ErrorMessage error={error} />
        {loading ? (
          <p className="empty">Đang tải hồ sơ…</p>
        ) : items.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Họ và tên</th>
                  <th>Giới tính</th>
                  <th>Liên hệ</th>
                  <th>Trạng thái</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`${base}/${item.id}`} className="person-link">
                        {personName(item)}
                      </Link>
                      <small>{item.identifier?.[0]?.value ?? item.id?.slice(0, 8)}</small>
                    </td>
                    <td>{item.gender ?? '—'}</td>
                    <td>{item.telecom?.find((t) => t.system === 'phone')?.value ?? '—'}</td>
                    <td>
                      <span className={`pill ${item.active === false ? 'inactive' : ''}`}>
                        {item.active === false ? 'Ngừng hoạt động' : 'Đang hoạt động'}
                      </span>
                    </td>
                    <td>
                      <Link to={`${base}/${item.id}`}>Xem hồ sơ →</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">Không tìm thấy hồ sơ phù hợp.</p>
        )}
      </section>
    </>
  );
}

function PersonDetails({ type }: { type: 'Patient' | 'Practitioner' }) {
  const client = useMedplum();
  const { id } = useParams();
  const navigate = useNavigate();
  const [person, setPerson] = useState<Patient | Practitioner>();
  const [error, setError] = useState<unknown>();
  const role = getRole(client.getProjectMembership(), client.getProfile());
  const profile = client.getProfile();
  const base = type === 'Patient' ? '/patients' : '/doctors';
  useEffect(() => {
    setPerson(undefined);
    setError(undefined);
    client.readResource(type, id!).then(setPerson).catch(setError);
  }, [client, type, id]);
  async function remove() {
    if (!window.confirm('Xóa mềm hồ sơ này?')) return;
    try {
      await client.deleteResource(type, id!);
      navigate(base);
    } catch (e) {
      setError(e);
    }
  }
  const canEdit =
    role === 'Admin' || (type === 'Patient' && (role === 'Doctor' || (role === 'Patient' && id === profile?.id)));
  return (
    <>
      <PageTitle
        eyebrow="PERSON RECORD"
        title={person ? personName(person) : 'Hồ sơ'}
        description={`${type} · ${id}`}
        action={
          canEdit &&
          person && (
            <Link className="button primary" to={`${base}/${id}/edit`}>
              Chỉnh sửa hồ sơ
            </Link>
          )
        }
      />
      <ErrorMessage error={error} />
      {person && (
        <section className="panel details">
          <h2>Thông tin cá nhân</h2>
          <dl>
            <dt>Họ và tên</dt>
            <dd>{personName(person)}</dd>
            <dt>Ngày sinh</dt>
            <dd>{person.birthDate ?? '—'}</dd>
            <dt>Giới tính</dt>
            <dd>{person.gender ?? '—'}</dd>
            <dt>Điện thoại</dt>
            <dd>{person.telecom?.find((t) => t.system === 'phone')?.value ?? '—'}</dd>
            <dt>Email</dt>
            <dd>{person.telecom?.find((t) => t.system === 'email')?.value ?? '—'}</dd>
            <dt>Địa chỉ</dt>
            <dd>{person.address?.[0]?.text ?? '—'}</dd>
            <dt>Cập nhật lần cuối</dt>
            <dd>{person.meta?.lastUpdated ? new Date(person.meta.lastUpdated).toLocaleString('vi-VN') : '—'}</dd>
          </dl>
          {role === 'Admin' && (
            <button className="button danger" onClick={remove}>
              Xóa mềm hồ sơ
            </button>
          )}
        </section>
      )}
    </>
  );
}

function PatientEditorRoute({ role, profile }: { role: HospitalRole; profile: Patient | Practitioner }) {
  const { id } = useParams();
  return role !== 'Patient' || profile.id === id ? <PersonEditor type="Patient" /> : <Forbidden />;
}

function PersonEditor({ type }: { type: 'Patient' | 'Practitioner' }) {
  const client = useMedplum();
  const { id } = useParams();
  const navigate = useNavigate();
  const [person, setPerson] = useState<Patient | Practitioner>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);
  const profile = client.getProfile();
  const isAdmin = client.getProjectMembership()?.admin === true;
  const isPatientSelf = type === 'Patient' && profile?.resourceType === 'Patient' && profile.id === id;
  const base = type === 'Patient' ? '/patients' : '/doctors';
  useEffect(() => {
    setPerson(undefined);
    if (id) client.readResource(type, id).then(setPerson).catch(setError);
    else setPerson({ resourceType: type, active: true });
  }, [client, id, type]);
  useEffect(() => {
    if (type === 'Patient' && isAdmin) {
      client.searchResources('Practitioner', { _count: '100', _sort: 'name' }).then(setPractitioners).catch(setError);
    }
  }, [client, type, isAdmin]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!person) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    const telecom = [
      { system: 'phone', value: String(data.get('phone')) },
      { system: 'email', value: String(data.get('email')) },
    ].filter((t) => t.value);
    const address = [{ text: String(data.get('address')) }];
    const existingTelecom = person.resourceType === 'Patient' ? (person.telecom ?? []) : [];
    const selfTelecom = [
      ...existingTelecom.filter((contact) => contact.system !== 'phone' && contact.system !== 'email'),
      ...(['phone', 'email'] as const).flatMap((system) => {
        const existing = existingTelecom.filter((contact) => contact.system === system);
        const value = String(data.get(system)).trim();
        return value ? [{ ...existing[0], system, value }, ...existing.slice(1)] : existing.slice(1);
      }),
    ];
    const existingAddresses = person.resourceType === 'Patient' ? (person.address ?? []) : [];
    const addressText = String(data.get('address')).trim();
    const selfAddress = addressText
      ? [{ ...(existingAddresses[0] ?? {}), text: addressText }, ...existingAddresses.slice(1)]
      : existingAddresses.slice(1);
    const resource = isPatientSelf
      ? ({ ...person, telecom: selfTelecom, address: selfAddress } as Patient | Practitioner)
      : ({
          ...person,
          name: [{ family: String(data.get('family')).trim(), given: [String(data.get('given')).trim()] }],
          gender: String(data.get('gender')) || undefined,
          birthDate: String(data.get('birthDate')) || undefined,
          telecom,
          address,
          active: data.get('active') === 'on',
          ...(type === 'Patient' && isAdmin
            ? {
                generalPractitioner: [
                  ...(person.resourceType === 'Patient'
                    ? (person.generalPractitioner?.filter(
                        (reference) => !reference.reference?.startsWith('Practitioner/')
                      ) ?? [])
                    : []),
                  ...(data.get('generalPractitioner')
                    ? [{ reference: `Practitioner/${String(data.get('generalPractitioner'))}` }]
                    : []),
                ],
              }
            : {}),
        } as Patient | Practitioner);
    try {
      const result = resource.id ? await client.updateResource(resource) : await client.createResource(resource);
      navigate(`${base}/${result.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="PERSON RECORD"
        title={
          isPatientSelf
            ? 'Cập nhật thông tin liên hệ'
            : `${id ? 'Chỉnh sửa' : 'Thêm'} ${type === 'Patient' ? 'bệnh nhân' : 'bác sĩ'}`
        }
        description={
          isPatientSelf
            ? 'Cập nhật điện thoại, email liên hệ và địa chỉ. Email đăng nhập không thay đổi.'
            : 'Thông tin được kiểm tra và lưu trực tiếp qua FHIR API.'
        }
      />
      <ErrorMessage error={error} />
      {person && (
        <form className="panel editor" onSubmit={save}>
          <div className="form-grid">
            <label>
              Họ
              <input
                name="family"
                required={!isPatientSelf}
                maxLength={100}
                readOnly={isPatientSelf}
                defaultValue={person.name?.[0]?.family}
              />
            </label>
            <label>
              Tên
              <input
                name="given"
                required={!isPatientSelf}
                maxLength={100}
                readOnly={isPatientSelf}
                defaultValue={person.name?.[0]?.given?.join(' ')}
              />
            </label>
            <label>
              Ngày sinh
              <input
                name="birthDate"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                readOnly={isPatientSelf}
                defaultValue={person.birthDate}
              />
            </label>
            <label>
              Giới tính
              <select name="gender" disabled={isPatientSelf} defaultValue={person.gender ?? ''}>
                <option value="">Chưa xác định</option>
                <option value="male">Nam</option>
                <option value="female">Nữ</option>
                <option value="other">Khác</option>
                <option value="unknown">Không rõ</option>
              </select>
            </label>
            <label>
              Điện thoại
              <input
                name="phone"
                type="tel"
                maxLength={30}
                defaultValue={person.telecom?.find((t) => t.system === 'phone')?.value}
              />
            </label>
            <label>
              Email
              <input
                name="email"
                type="email"
                defaultValue={person.telecom?.find((t) => t.system === 'email')?.value}
              />
            </label>
            {type === 'Patient' && isAdmin && (
              <label>
                Bác sĩ phụ trách
                <select
                  name="generalPractitioner"
                  defaultValue={
                    (person.resourceType === 'Patient' ? person.generalPractitioner : undefined)
                      ?.find((reference) => reference.reference?.startsWith('Practitioner/'))
                      ?.reference?.slice('Practitioner/'.length) ?? ''
                  }
                >
                  <option value="">Chưa phân công</option>
                  {practitioners.map((practitioner) => (
                    <option key={practitioner.id} value={practitioner.id}>
                      {personName(practitioner)}
                      {practitioner.active === false ? ' · Ngừng hoạt động' : ''}
                    </option>
                  ))}
                </select>
                <small className="muted">Patient chưa được phân công chỉ hiển thị với Admin và chính bệnh nhân.</small>
              </label>
            )}
            <label className="full-width">
              Địa chỉ
              <input
                name="address"
                maxLength={300}
                defaultValue={
                  person.address?.[0]?.text ??
                  (isPatientSelf
                    ? [
                        ...(person.address?.[0]?.line ?? []),
                        person.address?.[0]?.city,
                        person.address?.[0]?.district,
                        person.address?.[0]?.state,
                        person.address?.[0]?.postalCode,
                        person.address?.[0]?.country,
                      ]
                        .filter(Boolean)
                        .join(', ')
                    : undefined)
                }
              />
            </label>
          </div>
          <label className="checkbox">
            <input name="active" type="checkbox" disabled={isPatientSelf} defaultChecked={person.active !== false} />
            Đang hoạt động
          </label>
          <div className="form-actions">
            <button className="button primary" disabled={busy}>
              {busy ? 'Đang lưu…' : 'Lưu hồ sơ'}
            </button>
            <Link className="button secondary" to={id ? `${base}/${id}` : base}>
              Hủy
            </Link>
          </div>
        </form>
      )}
    </>
  );
}

function Users() {
  const client = useMedplum();
  const [members, setMembers] = useState<ProjectMembership[]>([]);
  const [users, setUsers] = useState<Record<string, User>>({});
  const [profiles, setProfiles] = useState<Record<string, Patient | Practitioner>>({});
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const data = await client.searchResources('ProjectMembership', { _count: '100' });
      const humanMembers = data.filter(
        (member) =>
          member.user.reference?.startsWith('User/') &&
          (member.profile.reference?.startsWith('Patient/') || member.profile.reference?.startsWith('Practitioner/'))
      );
      setMembers(humanMembers);
      const profileData = await Promise.all(
        humanMembers.map((member) => {
          const [type, id] = member.profile.reference!.split('/');
          return client.readResource(type as 'Patient' | 'Practitioner', id);
        })
      );
      setProfiles(Object.fromEntries(profileData.map((profile) => [`${profile.resourceType}/${profile.id}`, profile])));
      const people = await client.searchResources('User', { _count: '100' });
      setUsers(Object.fromEntries(people.map((u) => [u.id!, u])));
    } finally {
      setLoading(false);
    }
  }, [client]);
  useEffect(() => {
    void load().catch(setError);
  }, [load]);
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.invite(client.getProject()!.id!, {
        resourceType: data.get('role') === 'Patient' ? 'Patient' : 'Practitioner',
        firstName: String(data.get('firstName')).trim(),
        lastName: String(data.get('lastName')).trim(),
        email: String(data.get('email')),
        password: String(data.get('password')),
        admin: data.get('role') === 'Admin',
        sendEmail: false,
      });
      for (const type of ['ProjectMembership', 'User', 'Patient', 'Practitioner'] as const) {
        client.invalidateSearches(type);
      }
      form.reset();
      await load();
      setMessage('Đã tạo tài khoản local thành công.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function toggle(member: ProjectMembership) {
    if (member.id === client.getProjectMembership()?.id) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.updateResource({ ...member, active: member.active === false });
      await load();
      setMessage(member.active === false ? 'Đã mở khóa thành viên.' : 'Đã khóa thành viên.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function setAdmin(member: ProjectMembership, admin: boolean) {
    if (!member.id || member.id === client.getProjectMembership()?.id || member.admin === admin) return;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      await client.updateResource({ ...member, admin });
      await load();
      setMessage(admin ? 'Đã cấp quyền Admin.' : 'Đã chuyển thành viên về Doctor.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const visibleMembers = members.filter((member) => {
    const user = users[member.user.reference?.split('/')[1] ?? ''];
    const profile = profiles[member.profile.reference ?? ''];
    const haystack = [
      user?.firstName,
      user?.lastName,
      user?.email,
      profile ? personName(profile) : '',
      profile?.telecom?.find((contact) => contact.system === 'email')?.value,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return haystack.includes(query.trim().toLocaleLowerCase());
  });
  return (
    <>
      <PageTitle
        eyebrow="ACCESS MANAGEMENT"
        title="Quản lý người dùng"
        description="Tài khoản và quyền truy cập trong project bệnh viện."
      />
      <ErrorMessage error={error} />
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="panel-heading">
          <h2>Thành viên</h2>
          <span className="pill">{members.length} tài khoản</span>
        </div>
        <label className="directory-search">
          Tìm tên hoặc email
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tên, họ hoặc email đăng nhập"
          />
        </label>
        {loading && <p className="empty">Đang tải thành viên…</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Người dùng</th>
                <th>Vai trò</th>
                <th>Trạng thái</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visibleMembers.map((member) => {
                const user = users[member.user.reference?.split('/')[1] ?? ''];
                const profile = profiles[member.profile.reference ?? ''];
                return (
                  <tr key={member.id}>
                    <td>
                      {user
                        ? `${user.firstName} ${user.lastName}`
                        : profile
                          ? personName(profile)
                          : (member.profile.display ?? member.id)}
                      <small>
                        {user?.email ?? profile?.telecom?.find((contact) => contact.system === 'email')?.value}
                      </small>
                    </td>
                    <td>
                      {member.admin ? 'Admin' : member.profile.reference?.startsWith('Patient/') ? 'Patient' : 'Doctor'}
                      {member.profile.reference?.startsWith('Practitioner/') &&
                        member.id !== client.getProjectMembership()?.id &&
                        member.active !== false && (
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() => void setAdmin(member, !member.admin)}
                          >
                            {member.admin ? 'Chuyển về Doctor' : 'Cấp quyền Admin'}
                          </button>
                        )}
                    </td>
                    <td>{member.active === false ? 'Đã khóa' : 'Hoạt động'}</td>
                    <td>
                      {member.id !== client.getProjectMembership()?.id && (
                        <button className="button secondary" disabled={busy} onClick={() => void toggle(member)}>
                          {member.active === false ? 'Mở khóa' : 'Khóa tài khoản'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!loading && visibleMembers.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty">
                    Không tìm thấy thành viên phù hợp.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <form className="panel editor" onSubmit={invite}>
        <h2>Tạo tài khoản local</h2>
        <p className="muted">Dùng cơ chế invite của Medplum. Mật khẩu được đặt trực tiếp, không gửi email.</p>
        <div className="form-grid">
          <label>
            Tên người dùng
            <input name="firstName" required />
          </label>
          <label>
            Họ người dùng
            <input name="lastName" required />
          </label>
          <label>
            Email đăng nhập
            <input name="email" type="email" required />
          </label>
          <label>
            Mật khẩu ban đầu
            <input name="password" type="password" minLength={8} autoComplete="new-password" required />
          </label>
          <label>
            Vai trò
            <select name="role">
              <option>Doctor</option>
              <option>Patient</option>
              <option>Admin</option>
            </select>
          </label>
        </div>
        <button className="button primary" disabled={busy}>
          {busy ? 'Đang tạo…' : 'Tạo tài khoản'}
        </button>
      </form>
    </>
  );
}
