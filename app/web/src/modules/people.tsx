import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Plus,
  RefreshCw,
  ScanFace,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { createIdempotencyKey, errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  EmptyState,
  ErrorNotice,
  Field,
  Loading,
  PageHeading,
  StatusNotice,
} from '../shared/ui';
import { Label, selectClassName } from '@/components/ui/form-controls';
import { Modal } from '@/components/ui/modal';
import { Avatar } from '@/components/avatar';
import { EmployeeStatusPill, FaceStatusPill, Pill } from '@/components/status-pill';
import {
  formatBranchName,
  formatContractType,
  formatPrimaryShift,
  LEGACY_SHIFT_TO_CODE,
  ROLE_OPTIONS,
  ROLE_VN,
} from '@/lib/constants';
import { formatDate, formatVND, todayISOVN } from '@/lib/format';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type BranchOption = { branch_id: string; branch_name: string };
type ShiftOption = { shift_id: string; shift_name?: string; contract_type?: string };
type EmployeeOptions = {
  branches: BranchOption[];
  shifts: ShiftOption[];
  roles: { id: string; name: string }[];
};

export type EmployeeRow = {
  employee_id: string;
  full_name: string;
  branch_id: string;
  role: string;
  role_vn: string;
  contract_type: 'FT' | 'PT';
  primary_shift: string;
  hire_date: string;
  employment_status: 'active' | 'inactive';
  has_face: boolean;
  face_status: string;
  photo_count: number;
  base_salary?: number | null;
  hourly_rate?: number | null;
};

type EmployeeListResponse = {
  items: EmployeeRow[];
  total: number;
  page: number;
  page_size: number;
};

function EmployeeDetailContent({
  emp,
  branchLabel,
  onEdit,
}: {
  emp: EmployeeRow;
  branchLabel: string;
  onEdit: () => void;
}) {
  const isRegistered =
    emp.has_face || emp.face_status === 'registered' || emp.face_status === 'legacy';
  const shiftText = formatPrimaryShift(emp.primary_shift);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3.5 rounded-2xl bg-muted/50 p-4">
        <Avatar name={emp.full_name} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base leading-snug font-semibold text-foreground sm:text-lg">
            {emp.full_name}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {emp.role_vn || ROLE_VN[emp.role] || emp.role} · {branchLabel}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <EmployeeStatusPill status={emp.employment_status} />
            <Pill tone="info">{formatContractType(emp.contract_type)}</Pill>
            <span className="rounded-full border bg-background px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
              Mã lưu trữ: {emp.employee_id}
            </span>
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2.5 text-sm">
        <div className="rounded-xl border bg-background/50 p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="size-3.5 shrink-0" aria-hidden="true" /> Ngày vào làm
          </dt>
          <dd className="mt-1 font-semibold tabular-nums">{formatDate(emp.hire_date)}</dd>
        </div>

        <div className="rounded-xl border bg-background/50 p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Wallet className="size-3.5 shrink-0" aria-hidden="true" />{' '}
            {emp.contract_type === 'FT' ? 'Lương cơ bản tháng' : 'Đơn giá theo giờ'}
          </dt>
          <dd className="mt-1 font-semibold tabular-nums">
            {emp.contract_type === 'FT'
              ? formatVND(emp.base_salary)
              : `${formatVND(emp.hourly_rate)}/giờ`}
          </dd>
        </div>

        <div className="col-span-2 rounded-xl border bg-background/50 p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" /> Ca làm việc mặc định
          </dt>
          <dd className="mt-1 font-medium text-foreground">
            {shiftText || 'Chưa gắn ca cố định'}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-accent/35 p-3.5">
        <div>
          <p className="text-xs font-medium text-muted-foreground">Nhận diện khuôn mặt chấm công</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <FaceStatusPill hasFace={emp.has_face} faceStatus={emp.face_status} />
            {emp.photo_count > 0 ? (
              <span className="text-xs text-muted-foreground">({emp.photo_count} mẫu ảnh)</span>
            ) : null}
          </div>
        </div>
        <Link
          to={`/manage/enrollment?employee_id=${encodeURIComponent(emp.employee_id)}`}
          className={cn(buttonVariants({ size: 'sm' }))}
        >
          <ScanFace className="size-3.5" aria-hidden="true" />
          {isRegistered ? 'Cập nhật khuôn mặt' : 'Đăng ký ngay'}
        </Link>
      </div>

      <div className="flex justify-end border-t pt-3">
        <Button size="sm" className="secondary w-full sm:w-auto" onClick={onEdit}>
          <Edit3 className="size-3.5" aria-hidden="true" />
          Chỉnh sửa hồ sơ
        </Button>
      </div>
    </div>
  );
}

export function PeoplePage() {
  const [options, setOptions] = useState<EmployeeOptions | null>(null);
  const [data, setData] = useState<EmployeeListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [query, setQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [faceFilter, setFaceFilter] = useState<'' | 'registered' | 'missing'>('');
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<EmployeeRow | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [formKey, setFormKey] = useState(() => createIdempotencyKey());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Controlled form state for Create / Edit
  const [fullName, setFullName] = useState('');
  const [branchId, setBranchId] = useState('');
  const [role, setRole] = useState('phuc_vu');
  const [contractType, setContractType] = useState<'FT' | 'PT'>('FT');
  const [primaryShift, setPrimaryShift] = useState('');
  const [hireDate, setHireDate] = useState(() => todayISOVN());
  const [payAmount, setPayAmount] = useState('8500000');
  const [employmentStatus, setEmploymentStatus] = useState<'active' | 'inactive'>('active');

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    setIsDesktop(mq.matches);
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        page: String(page),
        page_size: '25',
      });
      if (query.trim()) params.set('q', query.trim());
      if (branchFilter) params.set('branch_id', branchFilter);
      if (faceFilter) params.set('face_status', faceFilter);
      try {
        const [opts, list] = await Promise.all([
          options
            ? Promise.resolve(options)
            : requestJSON<EmployeeOptions>('/api/employees/options', { signal }),
          requestJSON<EmployeeListResponse>(`/api/employees?${params.toString()}`, { signal }),
        ]);
        if (!options) setOptions(opts);
        setData(list);
      } catch (e) {
        if (!signal?.aborted) setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [branchFilter, faceFilter, options, page, query],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  async function selectEmployeeRow(emp: EmployeeRow) {
    // Immediately display detail panel from row snapshot for instant 0ms feedback
    setSelected(emp);
    try {
      const detail = await requestJSON<EmployeeRow>(
        `/api/employees/${encodeURIComponent(emp.employee_id)}`,
      );
      setSelected((curr) => (curr?.employee_id === detail.employee_id ? detail : curr));
    } catch {
      // keep snapshot already displayed if background refresh fails
    }
  }

  function openCreate() {
    const firstBranch = options?.branches[0]?.branch_id ?? 'CN01';
    const matchingShift =
      options?.shifts.find((s) => !s.contract_type || s.contract_type === 'FT')?.shift_id ?? '';
    setFullName('');
    setBranchId(firstBranch);
    setRole('phuc_vu');
    setContractType('FT');
    setPrimaryShift(matchingShift);
    setHireDate(todayISOVN());
    setPayAmount('8500000');
    setEmploymentStatus('active');
    setFormError('');
    setFormKey(createIdempotencyKey());
    setModalMode('create');
  }

  function openEdit(emp: EmployeeRow) {
    const validBranchIds = new Set((options?.branches ?? []).map((b) => b.branch_id));
    const safeBranch =
      validBranchIds.size === 0 || validBranchIds.has(emp.branch_id)
        ? emp.branch_id
        : (options?.branches[0]?.branch_id ?? 'CN01');

    const validShiftIds = new Set((options?.shifts ?? []).map((s) => s.shift_id));
    const mappedShift = LEGACY_SHIFT_TO_CODE[emp.primary_shift] ?? emp.primary_shift ?? '';
    const safeShift = validShiftIds.has(mappedShift) ? mappedShift : '';

    setFullName(emp.full_name);
    setBranchId(safeBranch);
    setRole(emp.role);
    setContractType(emp.contract_type);
    setPrimaryShift(safeShift);
    setHireDate(emp.hire_date);
    setPayAmount(
      String(emp.contract_type === 'FT' ? (emp.base_salary ?? '') : (emp.hourly_rate ?? '')),
    );
    setEmploymentStatus(emp.employment_status);
    setFormError('');
    setModalMode('edit');
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError('');
    const numericPay = Number(payAmount);
    const payload = {
      full_name: fullName.trim(),
      branch_id: branchId,
      role,
      contract_type: contractType,
      primary_shift: primaryShift,
      hire_date: hireDate,
      base_salary: contractType === 'FT' && numericPay > 0 ? numericPay : null,
      hourly_rate: contractType === 'PT' && numericPay > 0 ? numericPay : null,
    };

    try {
      if (modalMode === 'create') {
        const created = await requestJSON<EmployeeRow>('/api/employees', {
          method: 'POST',
          headers: { 'Idempotency-Key': formKey },
          body: payload,
        });
        setMessage(`Đã tạo hồ sơ ${created.full_name} (${created.employee_id}).`);
        setSelected(created);
      } else if (modalMode === 'edit' && selected) {
        const updated = await requestJSON<EmployeeRow>(
          `/api/employees/${encodeURIComponent(selected.employee_id)}`,
          {
            method: 'PATCH',
            body: { ...payload, employment_status: employmentStatus },
          },
        );
        setMessage(`Đã cập nhật hồ sơ ${updated.full_name}.`);
        setSelected(updated);
      }
      setModalMode(null);
      await loadList();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const branchMap = useMemo(
    () => Object.fromEntries((options?.branches ?? []).map((b) => [b.branch_id, b.branch_name])),
    [options],
  );
  const items = data?.items ?? [];

  const filterBranchChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of options?.branches ?? []) {
      map.set(b.branch_id, b.branch_name);
    }
    for (const item of items) {
      if (item.branch_id && !map.has(item.branch_id)) {
        map.set(item.branch_id, formatBranchName(item.branch_id));
      }
    }
    return Array.from(map.entries());
  }, [items, options]);

  const availableShifts = (options?.shifts ?? []).filter(
    (s) => !s.contract_type || s.contract_type === contractType,
  );
  const registeredOnPage = items.filter(
    (e) => e.has_face || e.face_status === 'registered' || e.face_status === 'legacy',
  ).length;

  function resolveBranchLabel(id: string) {
    return branchMap[id] ?? formatBranchName(id);
  }

  return (
    <div className="space-y-4">
      <PageHeading
        title="Nhân sự"
        description="Kho lưu trữ hồ sơ nhân viên, hợp đồng lao động và trạng thái đăng ký nhận diện khuôn mặt."
        actions={
          <>
            <Button className="secondary" onClick={() => void loadList()} disabled={loading}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            <Link
              to="/manage/enrollment"
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
            >
              <ScanFace className="size-4 text-primary" aria-hidden="true" />
              Đăng ký khuôn mặt
            </Link>
            <Button onClick={openCreate}>
              <Plus className="size-4" aria-hidden="true" />
              Thêm nhân viên
            </Button>
          </>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void loadList()} /> : null}

      {/* Compact Space-Saving KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3.5 rounded-2xl border bg-card px-4 py-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Users className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Tổng nhân sự khớp bộ lọc</p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <strong className="text-xl font-bold tabular-nums">{data?.total ?? '—'}</strong>
              <span className="text-xs text-muted-foreground">Trang {data?.page ?? 1}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border bg-card px-4 py-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-success/12 text-[oklch(0.43_0.14_152)]">
            <ScanFace className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Đã đăng ký khuôn mặt</p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <strong className="text-xl font-bold tabular-nums">
                {registeredOnPage}/{items.length}
              </strong>
              <span className="truncate text-xs text-muted-foreground">trên trang hiện tại</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border bg-card px-4 py-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-info/12 text-[oklch(0.42_0.12_235)]">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Chi nhánh đang quản lý</p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <strong className="text-xl font-bold tabular-nums">
                {filterBranchChoices.length || '—'}
              </strong>
              <span className="truncate text-xs text-muted-foreground">cơ sở hoạt động</span>
            </p>
          </div>
        </div>
      </div>

      {/* Balanced Master-Detail Workspace */}
      <div
        className={cn(
          'grid items-start gap-4',
          selected && isDesktop && 'lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]',
        )}
      >
        {/* Employee Directory Card */}
        <div className="min-w-0 overflow-hidden rounded-2xl border bg-card">
          <search className="border-b p-3.5 sm:p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                void loadList();
              }}
              className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Tìm theo họ tên hoặc mã nhân viên…"
                  aria-label="Tìm nhân viên theo họ tên hoặc mã"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-9 w-full rounded-xl border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/45"
                />
              </div>

              <select
                aria-label="Lọc theo chi nhánh"
                value={branchFilter}
                onChange={(e) => {
                  setBranchFilter(e.target.value);
                  setPage(1);
                }}
                className={cn(selectClassName, 'h-9 rounded-xl sm:w-48')}
              >
                <option value="">Tất cả chi nhánh</option>
                {filterBranchChoices.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>

              <div
                role="group"
                aria-label="Lọc theo trạng thái đăng ký khuôn mặt"
                className="inline-flex flex-wrap gap-1 rounded-xl bg-muted p-1"
              >
                {(
                  [
                    { key: '', label: 'Tất cả' },
                    { key: 'registered', label: 'Đã đăng ký khuôn mặt' },
                    { key: 'missing', label: 'Chưa đăng ký' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key || 'all'}
                    type="button"
                    aria-pressed={faceFilter === tab.key}
                    onClick={() => {
                      setFaceFilter(tab.key);
                      setPage(1);
                    }}
                    className={cn(
                      'cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                      faceFilter === tab.key
                        ? 'bg-card text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </form>
          </search>

          {loading ? (
            <div className="p-5">
              <Loading>Đang tải danh sách nhân sự…</Loading>
            </div>
          ) : items.length === 0 ? (
            <div className="p-6">
              <EmptyState title="Không tìm thấy nhân viên phù hợp">
                <p>Thử đổi điều kiện lọc hoặc thêm hồ sơ nhân viên mới.</p>
              </EmptyState>
            </div>
          ) : (
            <>
              <div
                className="w-full overflow-x-auto [scrollbar-gutter:stable]"
                role="region"
                aria-label="Danh sách nhân sự"
                tabIndex={0}
              >
                <table className="w-full min-w-[580px] border-separate border-spacing-0 text-left text-sm">
                  <caption className="visually-hidden">
                    Kho lưu trữ hồ sơ nhân sự — bấm trực tiếp vào nhân viên để mở chi tiết
                  </caption>
                  <thead className="sticky top-0 z-10 bg-muted/55 backdrop-blur">
                    <tr className="text-xs text-muted-foreground">
                      <th scope="col" className="border-b px-4 py-2.5 font-semibold">
                        Nhân viên
                      </th>
                      <th scope="col" className="border-b px-3 py-2.5 font-semibold">
                        Chi nhánh & Hợp đồng
                      </th>
                      <th scope="col" className="border-b px-3 py-2.5 font-semibold">
                        Nhận diện khuôn mặt
                      </th>
                      <th scope="col" className="border-b px-4 py-2.5 font-semibold">
                        Trạng thái
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {items.map((emp) => {
                      const isCurrent = selected?.employee_id === emp.employee_id;
                      const shiftLabel = formatPrimaryShift(emp.primary_shift);
                      return (
                        <tr
                          key={emp.employee_id}
                          onClick={() => void selectEmployeeRow(emp)}
                          className={cn(
                            'group cursor-pointer transition-colors',
                            isCurrent ? 'bg-accent/65' : 'hover:bg-muted/45',
                          )}
                        >
                          <th scope="row" className="px-4 py-3 font-normal">
                            <button
                              type="button"
                              aria-pressed={isCurrent}
                              onClick={(e) => {
                                e.stopPropagation();
                                void selectEmployeeRow(emp);
                              }}
                              className="flex w-full cursor-pointer items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <Avatar name={emp.full_name} size="sm" />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold text-foreground group-hover:text-primary">
                                  {emp.full_name}
                                </span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                  <span className="font-mono text-[11px]">{emp.employee_id}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{emp.role_vn || ROLE_VN[emp.role] || emp.role}</span>
                                </span>
                              </span>
                            </button>
                          </th>

                          <td className="px-3 py-3 text-xs">
                            <span className="block font-medium text-foreground">
                              {resolveBranchLabel(emp.branch_id)}
                            </span>
                            <span className="mt-0.5 block text-muted-foreground">
                              {formatContractType(emp.contract_type)}
                              {shiftLabel ? ` · ${shiftLabel}` : ''}
                            </span>
                          </td>

                          <td className="px-3 py-3">
                            <FaceStatusPill
                              hasFace={emp.has_face}
                              faceStatus={emp.face_status}
                            />
                          </td>

                          <td className="px-4 py-3">
                            <div className="flex items-center justify-between gap-2">
                              <EmployeeStatusPill status={emp.employment_status} />
                              <ChevronRight
                                aria-hidden="true"
                                className={cn(
                                  'size-4 shrink-0 transition-transform',
                                  isCurrent
                                    ? 'translate-x-0.5 text-primary opacity-100'
                                    : 'text-muted-foreground opacity-0 group-hover:opacity-65',
                                )}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
                <span>
                  Hiển thị {items.length} / {data?.total ?? 0} nhân viên · Trang {page}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    className="secondary"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" aria-hidden="true" />
                    Trước
                  </Button>
                  <Button
                    size="xs"
                    className="secondary"
                    disabled={!data || page * data.page_size >= data.total || loading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Sau
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Sticky Desktop Detail Panel */}
        {selected && isDesktop ? (
          <aside
            aria-label={`Hồ sơ chi tiết của ${selected.full_name}`}
            className="rounded-2xl border bg-card p-5 shadow-xs lg:sticky lg:top-6"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-foreground">Hồ sơ chi tiết</h2>
                <p className="text-xs text-muted-foreground">
                  Thông tin lưu trữ & trạng thái nhận diện
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng hồ sơ chi tiết"
                onClick={() => setSelected(null)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <EmployeeDetailContent
              emp={selected}
              branchLabel={resolveBranchLabel(selected.branch_id)}
              onEdit={() => openEdit(selected)}
            />
          </aside>
        ) : null}
      </div>

      {/* Mobile / Tablet Detail Modal (so mobile users see details immediately without scrolling past the table) */}
      <Modal
        open={Boolean(selected) && !isDesktop && modalMode === null}
        onClose={() => setSelected(null)}
        title="Hồ sơ chi tiết"
        description={selected ? `Mã lưu trữ: ${selected.employee_id}` : undefined}
      >
        {selected ? (
          <EmployeeDetailContent
            emp={selected}
            branchLabel={resolveBranchLabel(selected.branch_id)}
            onEdit={() => openEdit(selected)}
          />
        ) : null}
      </Modal>

      {/* Create / Edit Modal */}
      <Modal
        open={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={
          modalMode === 'edit' && selected
            ? `Cập nhật hồ sơ · ${selected.full_name}`
            : 'Thêm nhân viên mới'
        }
        description="Điền đúng loại hợp đồng (Toàn thời gian hưởng lương tháng, Bán thời gian hưởng đơn giá giờ) và chi nhánh công tác."
      >
        <form onSubmit={submitForm} aria-busy={saving} className="space-y-4">
          <fieldset disabled={saving} className="space-y-4">
            <legend className="visually-hidden">Thông tin hồ sơ nhân sự</legend>
            <Field
              label="Họ và tên"
              required
              minLength={2}
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="VD: Nguyễn Thị Mai Anh"
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="emp-branch">
                  Chi nhánh <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <select
                  id="emp-branch"
                  required
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className={selectClassName}
                >
                  {(options?.branches ?? []).map((b) => (
                    <option key={b.branch_id} value={b.branch_id}>
                      {b.branch_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="emp-role">
                  Chức vụ <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <select
                  id="emp-role"
                  required
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className={selectClassName}
                >
                  {(options?.roles.length
                    ? options.roles
                    : ROLE_OPTIONS.map((r) => ({ id: r.value, name: r.label }))
                  ).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Segmented Contract Type Buttons */}
            <fieldset className="space-y-2">
              <legend className="text-sm leading-none font-medium text-foreground">
                Loại hợp đồng <span className="text-destructive" aria-hidden="true">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { key: 'FT', title: 'Toàn thời gian (FT)', desc: 'Hưởng lương cơ bản tháng' },
                    { key: 'PT', title: 'Bán thời gian (PT)', desc: 'Hưởng đơn giá theo giờ' },
                  ] as const
                ).map((item) => {
                  const active = contractType === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        if (contractType === item.key) return;
                        setContractType(item.key);
                        setPrimaryShift('');
                        setPayAmount(item.key === 'FT' ? '8500000' : '28000');
                      }}
                      className={cn(
                        'flex cursor-pointer flex-col rounded-xl border px-3 py-2.5 text-left transition-all active:scale-[0.98]',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                        active
                          ? 'border-primary bg-accent/85 text-accent-foreground ring-1 ring-primary/30'
                          : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-muted/50',
                      )}
                    >
                      <span className="text-xs font-semibold">{item.title}</span>
                      <span className="mt-0.5 text-[11px] text-muted-foreground">{item.desc}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-shift">Ca làm mặc định</Label>
                <select
                  id="emp-shift"
                  value={primaryShift}
                  onChange={(e) => setPrimaryShift(e.target.value)}
                  className={selectClassName}
                >
                  <option value="">Chưa gắn ca cố định</option>
                  {availableShifts.map((s) => (
                    <option key={s.shift_id} value={s.shift_id}>
                      {formatPrimaryShift(s.shift_id, s.shift_name)}
                    </option>
                  ))}
                </select>
              </div>

              <Field
                label="Ngày vào làm"
                type="date"
                required
                value={hireDate}
                onChange={(e) => setHireDate(e.target.value)}
              />

              <Field
                label={contractType === 'FT' ? 'Lương tháng (₫)' : 'Đơn giá giờ (₫/giờ)'}
                type="number"
                min={0}
                step={contractType === 'FT' ? 1000 : 100}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                hint={
                  contractType === 'FT'
                    ? 'Tối thiểu vùng II: 4.730.000 ₫'
                    : 'Tối thiểu vùng II: 22.700 ₫/h'
                }
              />
            </div>

            {modalMode === 'edit' ? (
              <fieldset className="space-y-2">
                <legend className="text-sm leading-none font-medium text-foreground">
                  Trạng thái làm việc
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'active', label: 'Đang làm việc' },
                      { key: 'inactive', label: 'Ngừng hoạt động' },
                    ] as const
                  ).map((st) => {
                    const active = employmentStatus === st.key;
                    return (
                      <button
                        key={st.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setEmploymentStatus(st.key)}
                        className={cn(
                          'cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition-all',
                          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                          active
                            ? 'border-primary bg-accent/85 text-accent-foreground ring-1 ring-primary/30'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}

            {formError ? <ErrorNotice message={formError} /> : null}

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button className="secondary" onClick={() => setModalMode(null)}>
                Hủy
              </Button>
              <Button type="submit">
                {saving
                  ? 'Đang lưu…'
                  : modalMode === 'edit'
                    ? 'Lưu thay đổi'
                    : 'Tạo hồ sơ nhân viên'}
              </Button>
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
}
