import { UserRole } from './user-role.enum';

/**
 * Permissions (role.md §8.6). The single source of truth of "who can do
 * what": controllers declare a Resource, the guard derives view / manage
 * from the HTTP method, and /auth/me sends the caller's permissions to the
 * dashboard (which never duplicates this map).
 */

export enum Resource {
  Dashboard = 'dashboard',
  Students = 'students',
  Attendance = 'attendance',
  Fees = 'fees',
  Exams = 'exams',
  /** Sections, subjects, years, branches, rooms, teachers, timetables. */
  Academic = 'academic',
  /** Reference data, schedule config, student custom fields. */
  Settings = 'settings',
  Staff = 'staff',
}

export type Action = 'view' | 'manage';

/**
 * Entering marks is a separate permission. A TEACHER also manages exams, but only
 * for the (section, subject) pairs they teach: the service enforces it
 * (`TeacherScopeService.assertTeachesSubject`), the guard alone is not enough.
 */
export const MARKS_ENTER = 'marks.enter';

/**
 * Deleting students and families is a separate permission: the data-entry
 * role may create and edit them but not delete (explicit `@RequirePermission`
 * on the DELETE routes).
 */
export const RECORDS_DELETE = 'records.delete';

/**
 * Reading one's own exam supervisions (`GET /supervision/my`). Only the supervisor role has it
 * (not the admins: they choose the supervisors, they do not supervise) and it is all she has:
 * she never sees students, marks or the dashboard numbers.
 */
export const SUPERVISION_VIEW = 'supervision.view';

/**
 * The follow-up portal of a guardian or a student on the web (2026-11-23): the dashboard shell with
 * one page that reads `/mobile/...` (the same read-only API as the parents app, which already limits
 * every read to the caller's own children). It is all these two roles have.
 */
export const PORTAL_VIEW = 'portal.view';

export type Permission =
  | `${Resource}.${Action}`
  | typeof MARKS_ENTER
  | typeof RECORDS_DELETE
  | typeof SUPERVISION_VIEW
  | typeof PORTAL_VIEW;

export function permission(resource: Resource, action: Action): Permission {
  return `${resource}.${action}`;
}

const view = (...resources: Resource[]) =>
  resources.map((r) => permission(r, 'view'));
const manage = (...resources: Resource[]) =>
  resources.map((r) => permission(r, 'manage'));

const ALL_PERMISSIONS: readonly Permission[] = [
  ...view(...Object.values(Resource)),
  ...manage(...Object.values(Resource)),
  MARKS_ENTER,
  RECORDS_DELETE,
];

const ROLE_PERMISSIONS: Record<string, readonly Permission[]> = {
  [UserRole.SUPER_ADMIN]: ALL_PERMISSIONS,
  [UserRole.INSTITUTE_ADMIN]: ALL_PERMISSIONS,
  [UserRole.REGISTRAR]: [
    ...view(
      Resource.Dashboard,
      Resource.Students,
      Resource.Attendance,
      Resource.Fees,
      Resource.Exams,
      Resource.Academic,
      Resource.Settings,
    ),
    ...manage(Resource.Students, Resource.Attendance),
    RECORDS_DELETE,
  ],
  // Data entry: students, families, enrollment, attendance and marks; the
  // settings view is only what the registration wizard needs (fields, lists)
  [UserRole.DATA_ENTRY]: [
    ...view(
      Resource.Dashboard,
      Resource.Students,
      Resource.Attendance,
      Resource.Exams,
      Resource.Academic,
      Resource.Settings,
    ),
    ...manage(Resource.Students, Resource.Attendance),
    MARKS_ENTER,
  ],
  [UserRole.ACCOUNTANT]: [
    ...view(
      Resource.Dashboard,
      Resource.Students,
      Resource.Fees,
      Resource.Academic,
      Resource.Settings,
    ),
    ...manage(Resource.Fees),
  ],
  // Supervisor (2026-11-23): only her own assignments; the exam data is read by the administration
  [UserRole.SUPERVISOR]: [SUPERVISION_VIEW],
  // Guardians and students: only the portal (their data is limited by the mobile API itself)
  [UserRole.FAMILY]: [PORTAL_VIEW],
  [UserRole.STUDENT]: [PORTAL_VIEW],
  // Teacher scope (own sections / subjects) is enforced in the services
  [UserRole.TEACHER]: [
    ...view(Resource.Attendance, Resource.Exams, Resource.Academic),
    // Attendance is recorded by the administration, not by teachers (owner decision 2026-11-15)
    ...manage(Resource.Exams),
    MARKS_ENTER,
  ],
};

/** Roles that may sign in to the web dashboard (guardians and students only reach the portal page). */
export const DASHBOARD_ROLES: readonly string[] = [
  UserRole.SUPER_ADMIN,
  UserRole.INSTITUTE_ADMIN,
  UserRole.REGISTRAR,
  UserRole.DATA_ENTRY,
  UserRole.ACCOUNTANT,
  UserRole.SUPERVISOR,
  UserRole.TEACHER,
  UserRole.FAMILY,
  UserRole.STUDENT,
];

export function permissionsOf(role: string | undefined | null): Permission[] {
  return role ? [...(ROLE_PERMISSIONS[role] ?? [])] : [];
}

export function hasPermission(
  role: string | undefined | null,
  required: Permission,
): boolean {
  return permissionsOf(role).includes(required);
}

/** GET / HEAD / OPTIONS read (view); every other method changes data (manage). */
export function actionForMethod(method: string): Action {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())
    ? 'view'
    : 'manage';
}
