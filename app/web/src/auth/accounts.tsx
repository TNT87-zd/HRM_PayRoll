import { CredentialFields, readCredentials } from './credentials';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { errorMessage, requestJSON } from '../shared/api';
import { Button, DataTable, EmptyState, ErrorNotice, Loading, PageHeading, StatusNotice } from '../shared/ui';
type Registration = { employee_id: string; full_name: string; branch_id: string; username: string; request_id: string; requested_at: string };
const endpoint = '/api/hrm/auth/employee-registrations';
export function AccountsPage() {
  const [rows, setRows] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError('');
    try { setRows(await requestJSON<Registration[]>(endpoint, { signal })); }
    catch (e) { if (!signal?.aborted) setError(errorMessage(e)); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function decide(row: Registration, approved: boolean) {
    if (busy) return;
    setBusy(true); setMessage(''); setError('');
    try {
      await requestJSON(`${endpoint}/${encodeURIComponent(row.employee_id)}`, { method: 'POST', body: { request_id: row.request_id, approved } });
      setMessage(`${approved ? 'Đã duyệt' : 'Đã từ chối'} yêu cầu của ${row.username}.`);
      await load();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget;
    setBusy(true); setMessage(''); setError('');
    try {
      const result = await requestJSON<{ username: string }>('/api/hrm/auth/employee-accounts', { method: 'POST', body: readCredentials(form, true) });
      form.reset();
      setMessage(`Đã tạo tài khoản ${result.username}. Nhân viên có thể đăng nhập ngay.`);
      await load();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <>
    <PageHeading title="Tài khoản nhân viên" description="Xác nhận tên đăng nhập với nhân viên trước khi cấp quyền xem dữ liệu cá nhân." actions={<Button className="secondary" onClick={() => void load()} disabled={loading || busy}>Làm mới yêu cầu</Button>} />
    {message && <StatusNotice>{message}</StatusNotice>}
    {error && <ErrorNotice message={error} retry={() => void load()} />}
    {loading ? <Loading>Đang tải yêu cầu đăng ký…</Loading> : !error && (rows.length ? <DataTable caption={`${rows.length} yêu cầu đăng ký`} headings={['Nhân viên', 'Tên đăng nhập', 'Gửi lúc', 'Trạng thái', 'Thao tác']}>
      {rows.map(row => <tr key={row.request_id}><td><strong>{row.full_name}</strong><small>{row.employee_id} · {row.branch_id}</small></td><td>{row.username}</td><td>{new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(row.requested_at))}</td><td><span className="badge">Chờ duyệt</span></td><td><div className="actions"><Button onClick={() => void decide(row, true)} disabled={busy}>Duyệt</Button><Button className="danger" onClick={() => void decide(row, false)} disabled={busy}>Từ chối</Button></div></td></tr>)}
    </DataTable> : <EmptyState title="Không có yêu cầu chờ duyệt"><p>Các yêu cầu đăng ký mới sẽ xuất hiện tại đây.</p></EmptyState>)}
    <details className="panel"><summary>Tạo tài khoản trực tiếp</summary><p>Cấp tài khoản cho nhân viên đang làm việc bằng mã nhân viên đã có.</p>
      <form onSubmit={create} aria-busy={busy}><fieldset disabled={busy}><CredentialFields employee newPassword /><Button type="submit">{busy ? 'Đang xử lý…' : 'Tạo tài khoản'}</Button></fieldset></form>
    </details>
  </>;
}
