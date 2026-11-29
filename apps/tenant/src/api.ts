// VITE_API_BASE is set at build time; if a build forgets it, derive the API
// from the app's own host (app.X -> api.X) rather than calling localhost.
const API_BASE =
  import.meta.env.VITE_API_BASE ??
  (typeof window !== "undefined" && /^app\./.test(window.location.hostname) ? `https://${window.location.hostname.replace(/^app\./, "api.")}` : "http://localhost:8787");

export function getToken(): string | null {
  return localStorage.getItem("tenant_token");
}
export function setToken(token: string) {
  localStorage.setItem("tenant_token", token);
}
export function clearToken() {
  localStorage.removeItem("tenant_token");
  localStorage.removeItem("tenant_role");
  localStorage.removeItem("tenant_staff_id");
}

export type Role = "owner" | "staff" | "admin";
export function getRole(): Role | null {
  return (localStorage.getItem("tenant_role") as Role | null) ?? null;
}
export function isStaffOnly(): boolean {
  return getRole() === "staff";
}

export function getTenantId(): string | null {
  try { const payload = getToken()?.split('.')[1]; if (!payload) return null; const parsed = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))); return typeof parsed.tenant_id === 'string' ? parsed.tenant_id : null; } catch { return null; }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${getToken() ?? ""}`, "Content-Type": "application/json" },
  });
  if (res.status === 401) {
    clearToken();
    window.location.href = "/login";
    throw new Error("Unauthorized");
  }
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return res.json() as Promise<T>;
}

// --- Auth --------------------------------------------------------------
export async function login(identifier: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  if (!res.ok) throw new Error("Invalid credentials");
  const data = (await res.json()) as { accessToken: string; user: { name: string; role: Role; staffId: string | null }; tenant: { id: string; subdomain: string } };
  setToken(data.accessToken);
  localStorage.setItem("tenant_role", data.user.role);
  if (data.user.staffId) localStorage.setItem("tenant_staff_id", data.user.staffId);
  return data;
}

// --- Types ---------------------------------------------------------------
export interface Lead {
  id: string;
  customer_name: string | null;
  phone: string;
  service_interest: string | null;
  area: string | null;
  mood: "hot" | "warm" | "neutral" | "cold";
  status: "open" | "quoted" | "booked" | "closed";
  notes: string | null;
  created_at: string;
}
export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  tags: string[];
  is_repeat_customer: boolean;
  has_active_contract: boolean;
  completed_bookings_count: number;
  billing_cycle: "weekly" | "monthly" | "per_service";
  outstanding?: number;
  unbilled?: number;
  last_service?: string | null;
  created_at?: string;
}
export interface CustomerAddress {
  id: string;
  label: string;
  address_line: string;
  area: string | null;
  city: string | null;
  is_default: boolean;
}
export interface Booking {
  customer_name?: string; customer_phone?: string; service_name?: string; service_price?: number; notes?: string | null;
  id: string;
  customer_id: string;
  staff_id: string | null;
  service_id: string;
  area: string | null;
  status: "scheduled" | "en_route" | "in_progress" | "completed" | "cancelled";
  scheduled_start: string;
  scheduled_end: string;
  source: string;
}
export interface Service {
  id: string;
  name: string;
  category: string | null;
  duration_minutes: number;
  price: number;
  active: boolean;
  deposit_type: "none" | "fixed" | "percentage";
  deposit_value: number;
}
export interface Staff {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  role: string;
  color: string;
  active: boolean;
  service_areas: string[];
  pay_type: "monthly" | "daily" | "hourly";
  pay_rate: number;
  joined_on: string | null;
}
export interface StaffAvailability {
  id: string;
  staff_id: string;
  day_of_week: number; // 0=Sunday .. 6=Saturday
  start_time: string; // "09:00"
  end_time: string; // "18:00"
}
export interface TeamMember {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: "owner" | "staff" | "admin";
  staff_id: string | null;
  active: boolean;
}
export interface Invoice {
  id: string;
  invoice_number: string;
  customer_id: string;
  kind: "standard" | "deposit";
  status: "draft" | "sent" | "paid" | "partial" | "overdue" | "cancelled";
  subtotal: number;
  vat_amount: number;
  total: number;
  amount_paid: number;
  currency: string;
  due_date: string | null;
  created_at: string;
  customer_name?: string | null;
  customer_phone?: string | null;
}
export interface InvoiceLine {
  id?: string;
  kind: "labor" | "materials" | "addon";
  description: string;
  quantity: number;
  unit_price: number;
  total?: number;
}
export interface Payment {
  id: string;
  method: string;
  amount: number;
  status: string;
  paid_at: string | null;
}
export interface AccountingSummary {
  from: string; to: string;
  revenue: number; outputVat: number; invoicedTotal: number; invoiceCount: number;
  collected: number; paymentCount: number;
  expenses: number; expensesGross: number; inputVat: number;
  netProfit: number; vatPayable: number; netCashFlow: number;
  expensesByCategory: Array<{ category: string; amount: number; vat: number }>;
  receivables: { amount: number; count: number };
  unbilled: { amount: number; count: number };
  payables: { amount: number; count: number };
  monthly: Array<{ month: string; revenue: number; expenses: number; collected: number; profit: number }>;
}
export interface Expense {
  id: string; category: string; expense_date: string; description: string | null; vendor: string | null;
  amount: number; vat_amount: number; payment_method: string | null; staff_name: string | null;
  payroll_run_id: string | null; vendor_bill_id: string | null;
}
export interface Transaction {
  direction: "in" | "out"; id: string; date: string; amount: number; method: string | null; category: string;
  description: string; party: string | null; invoice_id: string | null; customer_id: string | null;
}
export interface VatReport {
  from: string; to: string; taxableSales: number; outputVat: number; inputVat: number; vatPayable: number;
  sales: Array<{ invoice_number: string; subtotal: number; vat_amount: number; total: number; date: string; customer: string | null }>;
  purchases: Array<{ id: string; date: string; description: string | null; vendor: string; amount: number; vat_amount: number }>;
}
export interface PayrollRun { id: string; period: string; status: "draft" | "paid"; total: number; payment_method: string | null; paid_at: string | null }
export interface PayrollLine {
  id: string; staff_id: string; staff_name: string; pay_type: string; pay_rate: number; days_worked: number; minutes_worked: number;
  base_amount: number; bonus: number; deductions: number; net_amount: number; notes: string | null;
}
export interface StaffProfile {
  staff: Staff; month: string;
  login: { id: string; email: string | null; phone: string | null; active: number | boolean } | null;
  stats: { daysWorked: number; minutesWorked: number; jobsCompleted: number; routineVisits: number };
  attendance: Array<{ id: string; work_date: string; clock_in_at: string; clock_out_at: string | null; notes: string | null }>;
  workLogs: Array<{ id: string; log_date: string; description: string; minutes: number | null; customer_name: string | null }>;
  routines: Array<{ id: string; title: string; customer_name: string; days_of_week: number[]; time_of_day: string | null }>;
  payroll: Array<{ period: string; status: string; days_worked: number; minutes_worked: number; base_amount: number; bonus: number; deductions: number; net_amount: number }>;
}
export interface Task {
  id: string;
  booking_id: string | null;
  assigned_staff_id: string | null;
  title: string;
  description: string | null;
  type: "job_reminder" | "follow_up" | "general";
  due_at: string | null;
  status: "pending" | "done";
}
export interface Broadcast {
  id: string;
  name: string;
  message_template: string;
  status: "draft" | "scheduled" | "sending" | "sent" | "failed";
  sent_count: number;
  created_at: string;
}
export interface VendorBill {
  id: string;
  vendor_name: string;
  description: string | null;
  amount: number;
  due_date: string | null;
  status: "unpaid" | "paid";
}
export interface Referral {
  id: string;
  referring_customer_id: string;
  referred_name: string | null;
  referred_phone: string | null;
  reward_status: "pending" | "granted";
  reward_description: string | null;
}
export interface SiteContent {
  businessName?: string;
  heroText?: string;
  hours?: string;
  phone?: string;
  address?: string;
  logoUrl?: string;
  gallery?: string[];
  testimonials?: Array<{ name: string; quote: string }>;
  languages?: Array<"en" | "ar">;
  design?: "modern" | "elegant" | "bold" | "danfe";
}
export interface Site {
  id: string;
  template_key: string;
  draft_content: SiteContent;
  live_content: SiteContent | null;
  sections_enabled: string[];
  published_at: string | null;
}
export interface SiteVersion {
  id: string;
  content: SiteContent;
  published_by: string | null;
  created_at: string;
}
export interface DnsRecord {
  type: string;
  name: string;
  value: string;
}
export interface FollowUpItem {
  type: "hot_lead" | "stalling_quote" | "rebook_due";
  id: string;
  title: string;
  subtitle: string;
  phone: string;
}
export interface StaffingGap {
  date: string;
  hour: number;
  bookedCount: number;
  availableStaffCount: number;
}
export interface Domain {
  id: string;
  domain: string;
  type: "subdomain" | "custom" | "manual";
  status: "pending" | "verifying" | "active" | "error" | "manual_pending";
  ssl_status: string | null;
  dns_records: DnsRecord[] | null;
  error_message: string | null;
  last_checked_at: string | null;
}

// --- Staff workforce app (attendance, work logs, customer routines) -------
export interface Attendance {
  id: string;
  staff_id: string;
  staff_name?: string;
  work_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  clock_in_lat: number | null;
  clock_in_lng: number | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  notes: string | null;
  edited_by: string | null;
  worked_minutes: number;
}
export interface WorkLog {
  id: string;
  staff_id?: string;
  staff_name?: string;
  log_date?: string;
  customer_id: string | null;
  customer_name?: string | null;
  description: string;
  minutes: number | null;
  created_at: string;
}
export interface RoutineCompletion {
  id: string;
  routine_id: string;
  staff_id: string;
  staff_name?: string;
  service_date: string;
  done_items: string[];
  notes: string | null;
  completed_at: string;
}
export interface Routine {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_phone?: string;
  staff_id?: string | null;
  staff_name?: string | null;
  title: string;
  days_of_week: number[];
  time_of_day: string | null;
  checklist: string[];
  notes: string | null;
  price_per_visit?: number | null;
  active?: boolean;
  due_on_date?: boolean;
  completion: RoutineCompletion | null;
}
export interface MyDay {
  date: string;
  staffName: string | null;
  attendance: Attendance | null;
  routines: Routine[];
  tasks: Task[];
  workLogs: WorkLog[];
}
export interface StaffDayStatus {
  id: string;
  name: string;
  color: string;
  status: "absent" | "clocked_in" | "clocked_out";
  attendance: Attendance | null;
}
export type RoutineInput = {
  customer_id: string;
  staff_id?: string | null;
  title: string;
  days_of_week: number[];
  time_of_day?: string | null;
  checklist: string[];
  notes?: string | null;
  price_per_visit?: number | null;
  active?: boolean;
};

export interface AccountActivity {
  kind: "job" | "routine_visit" | "work_log";
  id: string;
  date: string;
  at: string;
  title: string;
  staff_name: string | null;
  detail: string | null;
  minutes?: number | null;
  amount?: number | null;
  status?: string;
  items_done?: string[];
  items_total?: number;
}
export interface CustomerAccount {
  customer: Customer;
  addresses: CustomerAddress[];
  routines: Array<Omit<Routine, "customer_name" | "completion">>;
  activity: AccountActivity[];
  invoices: Invoice[];
  summary: { completedJobs: number; routineVisits: number; minutesLogged: number; totalBilled: number; totalPaid: number; outstanding: number; accruedNotYetInvoiced: number };
}

function qs(params?: Record<string, string | undefined>): string {
  const entries = Object.entries(params ?? {}).filter(([, v]) => v) as [string, string][];
  return entries.length ? "?" + new URLSearchParams(entries).toString() : "";
}

/** Best-effort GPS fix for attendance; resolves empty if denied/unavailable so clocking in never blocks on it. */
export function currentPosition(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve({});
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve({}),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

// --- API surface -----------------------------------------------------------
export const api = {

  // Staff self-service (routes/me.ts) — always scoped to the caller's own staff_id server-side.
  myDay: (date?: string) => request<MyDay>(`/api/me/today${qs({ date })}`),
  clockIn: (body: { lat?: number; lng?: number; notes?: string }) => request<{ id: string; work_date: string }>("/api/me/clock-in", { method: "POST", body: JSON.stringify(body) }),
  clockOut: (body: { lat?: number; lng?: number; notes?: string }) => request<{ ok: boolean; worked_minutes: number }>("/api/me/clock-out", { method: "POST", body: JSON.stringify(body) }),
  myAttendance: (params?: { from?: string; to?: string }) => request<{ attendance: Attendance[] }>(`/api/me/attendance${qs(params)}`),
  myCustomers: () => request<{ customers: Array<{ id: string; name: string }> }>("/api/me/customers"),
  addWorkLog: (body: { description: string; minutes?: number; customer_id?: string }) => request<{ id: string }>("/api/me/work-logs", { method: "POST", body: JSON.stringify(body) }),
  deleteWorkLog: (id: string) => request(`/api/me/work-logs/${id}`, { method: "DELETE" }),
  completeRoutine: (id: string, body: { done_items: string[]; notes?: string }) => request<{ ok: boolean; billed: { amount: number; invoiceId: string } | null }>(`/api/me/routines/${id}/complete`, { method: "POST", body: JSON.stringify(body) }),
  undoRoutine: (id: string) => request(`/api/me/routines/${id}/complete`, { method: "DELETE" }),
  completeMyTask: (id: string) => request(`/api/me/tasks/${id}/done`, { method: "PATCH" }),

  // Owner workforce views (routes/workforce.ts)
  attendanceDay: (date?: string) => request<{ date: string; staff: StaffDayStatus[] }>(`/api/workforce/attendance/day${qs({ date })}`),
  attendance: (params?: { from?: string; to?: string; staff_id?: string }) => request<{ attendance: Attendance[] }>(`/api/workforce/attendance${qs(params)}`),
  editAttendance: (id: string, body: { clock_in_at?: string; clock_out_at?: string | null; notes?: string | null }) => request(`/api/workforce/attendance/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  workLogs: (params?: { from?: string; to?: string; staff_id?: string }) => request<{ workLogs: WorkLog[] }>(`/api/workforce/work-logs${qs(params)}`),
  routines: (date?: string) => request<{ date: string; routines: Routine[] }>(`/api/workforce/routines${qs({ date })}`),
  createRoutine: (body: RoutineInput) => request<{ id: string }>("/api/workforce/routines", { method: "POST", body: JSON.stringify(body) }),
  updateRoutine: (id: string, body: Partial<RoutineInput>) => request(`/api/workforce/routines/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteRoutine: (id: string) => request(`/api/workforce/routines/${id}`, { method: "DELETE" }),
  today: () => request<{ todaysBookings: Booking[]; moneyComingInToday: number; moneyOwedOverdue: number }>("/api/stats/today"),
  cashFlowForecast: () => request<{ moneyExpectedThisWeek: number; confirmedJobs: number }>("/api/stats/cash-flow-forecast"),

  leads: () => request<{ leads: Lead[] }>("/api/leads"),
  updateLead: (id: string, body: Partial<Pick<Lead, "status" | "mood" | "notes">>) => request(`/api/leads/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  customers: () => request<{ customers: Customer[] }>("/api/customers"),
  createCustomer: (body: { name: string; phone: string; email?: string; notes?: string; tags?: string[]; billing_cycle?: Customer["billing_cycle"]; address?: { label?: string; address_line: string; area?: string; city?: string } }) =>
    request<{ id: string }>("/api/customers", { method: "POST", body: JSON.stringify(body) }),
  updateCustomer: (id: string, body: Partial<{ name: string; phone: string; email: string; notes: string; tags: string[]; billing_cycle: Customer["billing_cycle"] }>) =>
    request(`/api/customers/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  addCustomerAddress: (id: string, body: { label?: string; address_line: string; area?: string; city?: string; is_default?: boolean }) =>
    request<{ id: string }>(`/api/customers/${id}/addresses`, { method: "POST", body: JSON.stringify(body) }),
  deleteCustomerAddress: (id: string, addressId: string) => request(`/api/customers/${id}/addresses/${addressId}`, { method: "DELETE" }),
  customerAccount: (id: string) => request<CustomerAccount>(`/api/customers/${id}/account`),

  bookings: (params?: { from?: string; to?: string; customer_id?: string; staff_id?: string; status?: string }) => request<{ bookings: Booking[] }>(`/api/bookings${qs(params)}`),
  customerBookingLink: (id: string) => request<{ url: string; expiresInDays: number }>(`/api/bookings/${id}/customer-link`, { method: 'POST' }),
  createBooking: (body: { customer_id: string; service_id: string; staff_id?: string; address_id?: string; area?: string; scheduled_start: string; scheduled_end: string; recurrence_rule?: "weekly" | "biweekly" | "monthly"; recurrence_count?: number; notes?: string }) =>
    request<{ id?: string; bookingIds?: string[] }>("/api/bookings", { method: "POST", body: JSON.stringify(body) }),
  cancelBooking: (id: string, reason?: string) => request(`/api/bookings/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  rescheduleBooking: (id: string, body: { scheduled_start: string; scheduled_end: string }) => request(`/api/bookings/${id}/reschedule`, { method: "PATCH", body: JSON.stringify(body) }),
  updateBookingStatus: (id: string, status: Booking["status"]) => request<{ ok: boolean; invoiceId?: string }>(`/api/bookings/${id}/status`, { method: "POST", body: JSON.stringify({ status }) }),
  assignStaff: (bookingId: string, staffId: string) => request(`/api/bookings/${bookingId}/assign-staff`, { method: "PATCH", body: JSON.stringify({ staff_id: staffId }) }),
  availableStaff: (params: { area?: string; start: string; end: string }) => {
    const qs = new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v))).toString();
    return request<{ staff: Array<{ id: string; name: string; color: string }> }>(`/api/bookings/available-staff?${qs}`);
  },

  // My Jobs — the staff-role mobile flow. Bookings are scoped server-side to
  // the caller's own staff_id (see routes/bookings.ts), never trusted client-side.
  myJobs: (params?: { from?: string; to?: string; status?: string }) => {
    const qs = params ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString() : "";
    return request<{ bookings: Booking[] }>(`/api/bookings/mine${qs}`);
  },
  checkInJob: (id: string) => request<{ ok: boolean }>(`/api/bookings/${id}/checkin`, { method: "POST", body: JSON.stringify({}) }),
  completeJob: (id: string) => request<{ ok: boolean; invoiceId?: string }>(`/api/bookings/${id}/checkout`, { method: "POST", body: JSON.stringify({}) }),

  suggestionsToday: () => request<{ followUps: FollowUpItem[]; staffingGaps: StaffingGap[] }>("/api/suggestions/today"),

  services: () => request<{ services: Service[] }>("/api/services"),
  createService: (body: { name: string; category?: string; duration_minutes?: number; price?: number; deposit_type?: Service["deposit_type"]; deposit_value?: number }) =>
    request<{ id: string }>("/api/services", { method: "POST", body: JSON.stringify(body) }),
  updateService: (id: string, body: Partial<Pick<Service, "name" | "category" | "duration_minutes" | "price" | "deposit_type" | "deposit_value">>) =>
    request(`/api/services/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteService: (id: string) => request(`/api/services/${id}`, { method: "DELETE" }),
  staff: () => request<{ staff: Staff[] }>("/api/staff"),
  createStaff: (body: { name: string; phone?: string; email?: string; role?: string; color?: string; service_areas?: string[]; pay_type?: Staff["pay_type"]; pay_rate?: number; joined_on?: string | null }) =>
    request<{ id: string }>("/api/staff", { method: "POST", body: JSON.stringify(body) }),
  updateStaff: (id: string, body: Partial<{ name: string; phone: string; email: string; role: string; color: string; active: boolean; service_areas: string[]; pay_type: Staff["pay_type"]; pay_rate: number; joined_on: string | null }>) =>
    request(`/api/staff/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  staffAvailability: (staffId: string) => request<{ availability: StaffAvailability[] }>(`/api/staff/${staffId}/availability`),
  addStaffAvailability: (staffId: string, body: { day_of_week: number; start_time: string; end_time: string }) =>
    request<{ id: string }>(`/api/staff/${staffId}/availability`, { method: "POST", body: JSON.stringify(body) }),
  deleteStaffAvailability: (staffId: string, availabilityId: string) =>
    request(`/api/staff/${staffId}/availability/${availabilityId}`, { method: "DELETE" }),

  invoices: () => request<{ invoices: Invoice[] }>("/api/invoices"),
  invoice: (id: string) => request<{ invoice: Invoice; lineItems: InvoiceLine[]; payments: Payment[] }>(`/api/invoices/${id}`),
  createInvoice: (body: { customer_id: string; line_items: InvoiceLine[]; due_date?: string }) => request<{ id: string; invoice_number: string }>("/api/invoices", { method: "POST", body: JSON.stringify(body) }),
  updateInvoiceLines: (id: string, body: { line_items: InvoiceLine[]; due_date?: string | null }) => request(`/api/invoices/${id}/lines`, { method: "PUT", body: JSON.stringify(body) }),
  recordPayment: (id: string, body: { method: "cash" | "card" | "bank_transfer" | "payment_link"; amount: number }) => request<{ ok: boolean; status: string }>(`/api/invoices/${id}/payments`, { method: "POST", body: JSON.stringify(body) }),
  cancelInvoice: (id: string) => request(`/api/invoices/${id}/cancel`, { method: "POST" }),
  sendInvoice: (id: string) => request(`/api/invoices/${id}/send`, { method: "POST" }),

  tasks: (status?: string) => request<{ tasks: Task[] }>(`/api/tasks${status ? `?status=${status}` : ""}`),
  completeTask: (id: string) => request(`/api/tasks/${id}/done`, { method: "PATCH" }),
  createTask: (body: { title: string; type?: string; due_at?: string; assigned_staff_id?: string }) => request("/api/tasks", { method: "POST", body: JSON.stringify(body) }),

  team: () => request<{ team: TeamMember[] }>("/api/team"),
  inviteTeamMember: (body: { name: string; email?: string; phone?: string }) => request<{ id: string; tempPassword: string }>("/api/team/invite", { method: "POST", body: JSON.stringify(body) }),
  deactivateTeamMember: (id: string) => request(`/api/team/${id}/deactivate`, { method: "PATCH" }),

  teamPerformance: (params?: { from?: string; to?: string }) => {
    const qs = params ? "?" + new URLSearchParams(params as Record<string, string>).toString() : "";
    return request<{ teamPerformance: Array<{ staffId: string; staffName: string; jobsScheduled: number; jobsCompleted: number; jobsCancelled: number }> }>(`/api/reports/team-performance${qs}`);
  },
  winRate: () => request<{ byStatus: Array<{ status: string; count: number }>; totalLeads: number; winRate: number }>("/api/reports/win-rate"),
  arAging: () => request<{ buckets: Record<string, number>; items: Array<{ invoiceId: string; invoiceNumber: string; outstanding: number; daysOverdue: number; bucket: string }> }>("/api/reports/ar-aging"),

  broadcasts: () => request<{ broadcasts: Broadcast[] }>("/api/broadcasts"),
  createBroadcast: (body: { name: string; message_template: string }) => request<{ id: string }>("/api/broadcasts", { method: "POST", body: JSON.stringify(body) }),
  sendBroadcast: (id: string) => request<{ sentCount: number; audienceSize: number }>(`/api/broadcasts/${id}/send`, { method: "POST" }),

  accountingSummary: (params?: { from?: string; to?: string }) => request<AccountingSummary>(`/api/accounting/summary${qs(params)}`),
  transactions: (params?: { from?: string; to?: string }) => request<{ transactions: Transaction[] }>(`/api/accounting/transactions${qs(params)}`),
  vatReport: (params?: { from?: string; to?: string }) => request<VatReport>(`/api/accounting/vat${qs(params)}`),
  expenses: (params?: { from?: string; to?: string; category?: string }) => request<{ expenses: Expense[] }>(`/api/accounting/expenses${qs(params)}`),
  createExpense: (body: { category: string; amount: number; vat_amount?: number; expense_date: string; description?: string; vendor?: string; payment_method?: string; staff_id?: string }) =>
    request<{ id: string }>("/api/accounting/expenses", { method: "POST", body: JSON.stringify(body) }),
  deleteExpense: (id: string) => request(`/api/accounting/expenses/${id}`, { method: "DELETE" }),

  payrollRuns: () => request<{ runs: PayrollRun[] }>("/api/payroll/runs"),
  payrollRun: (id: string) => request<{ run: PayrollRun; lines: PayrollLine[] }>(`/api/payroll/runs/${id}`),
  generatePayroll: (period: string) => request<{ id: string; total: number }>("/api/payroll/runs", { method: "POST", body: JSON.stringify({ period }) }),
  updatePayrollLine: (runId: string, lineId: string, body: Partial<{ base_amount: number; bonus: number; deductions: number; notes: string | null }>) =>
    request(`/api/payroll/runs/${runId}/lines/${lineId}`, { method: "PATCH", body: JSON.stringify(body) }),
  payPayroll: (runId: string, body: { payment_method: "cash" | "card" | "bank_transfer"; paid_on?: string }) => request(`/api/payroll/runs/${runId}/pay`, { method: "POST", body: JSON.stringify(body) }),
  deletePayroll: (runId: string) => request(`/api/payroll/runs/${runId}`, { method: "DELETE" }),
  staffProfile: (id: string, month?: string) => request<StaffProfile>(`/api/staff/${id}/profile${qs({ month })}`),

  vendorBills: () => request<{ vendorBills: VendorBill[] }>("/api/vendor-bills"),
  createVendorBill: (body: { vendor_name: string; description?: string; amount: number; due_date?: string }) => request<{ id: string }>("/api/vendor-bills", { method: "POST", body: JSON.stringify(body) }),
  payVendorBill: (id: string, body?: { payment_method?: string; vat_amount?: number }) => request(`/api/vendor-bills/${id}/pay`, { method: "PATCH", body: JSON.stringify(body ?? {}) }),

  referrals: () => request<{ referrals: Referral[] }>("/api/referrals"),
  createReferral: (body: { referring_customer_id: string; referred_name?: string; referred_phone?: string }) => request<{ id: string }>("/api/referrals", { method: "POST", body: JSON.stringify(body) }),
  grantReferral: (id: string) => request(`/api/referrals/${id}/grant`, { method: "PATCH", body: JSON.stringify({}) }),

  billing: () => request<{ plan: "starter" | "growth"; subscription_status: string; next_billing_date: string | null; monthlyPrice: number }>("/api/billing"),
  changePlan: (plan: "starter" | "growth") => request("/api/billing/plan", { method: "PATCH", body: JSON.stringify({ plan }) }),

  site: () => request<{ site: Site }>("/api/sites"),
  updateSite: (body: { content?: SiteContent; template_key?: string; sections_enabled?: string[] }) =>
    request<{ ok: true; draftContent: SiteContent }>("/api/sites", { method: "PATCH", body: JSON.stringify(body) }),
  publishSite: () => request<{ ok: true; publishedAt: string }>("/api/sites/publish", { method: "POST" }),
  siteVersions: () => request<{ versions: SiteVersion[] }>("/api/sites/versions"),
  rollbackSiteVersion: (id: string) => request(`/api/sites/versions/${id}/rollback`, { method: "POST" }),

  domains: () => request<{ domains: Domain[] }>("/api/domains"),
  addDomain: (domain: string) => request<{ id: string; status: string; dnsRecords: DnsRecord[] }>("/api/domains", { method: "POST", body: JSON.stringify({ domain }) }),
  checkDomain: (id: string) => request<{ status: string; sslStatus?: string }>(`/api/domains/${id}/check`, { method: "POST" }),
  addManualDomain: (domain: string) => request<{ id: string; status: string }>("/api/domains/manual", { method: "POST", body: JSON.stringify({ domain }) }),
  activateManualDomain: (id: string) => request<{ status: string }>(`/api/domains/${id}/activate`, { method: "POST" }),

  chatwootStatus: () => request<{ connected: boolean; accountId: number | null; inboxId: number | null }>("/api/whatsapp/chatwoot"),
  chatwootConnect: (body: { accountId: number; inboxId: number; token: string }) => request<{ ok: boolean }>("/api/whatsapp/chatwoot", { method: "POST", body: JSON.stringify(body) }),
  customerCycle: (id: string, billing_cycle: string) => request(`/api/customers/${id}`, { method: "PATCH", body: JSON.stringify({ billing_cycle }) }),
  whatsappConfig: () => request<{ metaAppId: string | null; embeddedSignupConfigId: string | null }>("/api/whatsapp/config"),
  whatsappStatus: () => request<{ connected: boolean; whatsappNumber: string | null; onboardingType: "coexistence" | "new_number" | null }>("/api/whatsapp/status"),
  whatsappConnect: (body: { code: string; wabaId?: string; phoneNumberId?: string; phoneNumber?: string; onboardingType?: "coexistence" | "new_number" }) =>
    request<{ ok: boolean; whatsappNumber: string | null }>("/api/whatsapp/connect", { method: "POST", body: JSON.stringify(body) }),
};
