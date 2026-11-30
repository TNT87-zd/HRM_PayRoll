import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, MessageSquareShare, RefreshCw, Send } from 'lucide-react';
import { errorMessage, requestJSON } from '../shared/api';
import {
  Button,
  EmptyState,
  ErrorNotice,
  Loading,
  PageHeading,
  StatusNotice,
} from '../shared/ui';
import { Card, StatCard } from '@/components/stat-card';
import { Pill } from '@/components/status-pill';
import { formatDateTimeVN } from '@/lib/format';
import { cn } from '@/lib/utils';

type NotificationItem = {
  notification_id: string;
  recipient: string;
  title: string;
  message: string;
  link: string;
  created_at: string;
  read: boolean;
};

type ZaloStatus = {
  configured: boolean;
  awaiting_configuration: number;
  sent: number;
};

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [zalo, setZalo] = useState<ZaloStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const [notifs, zStatus] = await Promise.all([
        requestJSON<NotificationItem[]>('/api/hrm/notifications', { signal }),
        requestJSON<ZaloStatus>('/api/hrm/notifications/zalo/status', { signal }),
      ]);
      setItems(notifs);
      setZalo(zStatus);
    } catch (e) {
      if (!signal?.aborted) setError(errorMessage(e));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function markRead(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await requestJSON(`/api/hrm/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        body: { read: true },
      });
      setItems((prev) =>
        prev.map((n) => (n.notification_id === id ? { ...n, read: true } : n)),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function dispatchZalo() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await requestJSON<{
        sent: number;
        skipped_no_consent_or_contact: number;
        failed: number;
      }>('/api/hrm/notifications/zalo/dispatch', { method: 'POST' });
      setMessage(
        `Đã xử lý hàng đợi Zalo: gửi thành công ${res.sent}, bỏ qua (chưa opt-in) ${res.skipped_no_consent_or_contact}, lỗi ${res.failed}.`,
      );
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const unread = items.filter((n) => !n.read).length;

  return (
    <div className="space-y-5">
      <PageHeading
        title="Thông báo"
        description="Theo dõi thông báo vận hành nội bộ dành cho HR/Quản lý và điều phối hàng đợi tin nhắn Zalo ZBS."
        actions={
          <>
            <Button className="secondary" onClick={() => void load()} disabled={loading || busy}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Làm mới
            </Button>
            {zalo?.configured ? (
              <Button onClick={() => void dispatchZalo()} disabled={busy}>
                <Send className="size-4" aria-hidden="true" />
                Gửi hàng đợi Zalo
              </Button>
            ) : null}
          </>
        }
      />

      {message ? <StatusNotice>{message}</StatusNotice> : null}
      {error ? <ErrorNotice message={error} retry={() => void load()} /> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatCard
          label="Thông báo chưa đọc"
          value={unread}
          hint={`Tổng ${items.length} thông báo gần nhất`}
          icon={Bell}
          tone="primary"
        />
        <StatCard
          label="Hàng đợi Zalo chờ gửi"
          value={zalo?.awaiting_configuration ?? 0}
          hint={
            zalo?.configured
              ? 'Zalo OA đã cấu hình sẵn sàng'
              : 'Chưa cấu hình ZALO_ACCESS_TOKEN trên máy chủ'
          }
          icon={MessageSquareShare}
          tone={zalo?.configured ? 'success' : 'warning'}
        />
        <StatCard
          label="Tin Zalo đã gửi"
          value={zalo?.sent ?? 0}
          hint="Chỉ gửi cho nhân viên đã opt-in SĐT"
          icon={CheckCheck}
          tone="info"
        />
      </div>

      <Card title="Hộp thư thông báo quản trị">
        {loading ? (
          <Loading>Đang tải thông báo…</Loading>
        ) : items.length === 0 ? (
          <EmptyState title="Chưa có thông báo mới">
            <p>Khi nhân viên gửi đăng ký ca hoặc phát sinh sự kiện mới, thông báo sẽ hiện tại đây.</p>
          </EmptyState>
        ) : (
          <ul className="divide-y">
            {items.map((item) => (
              <li
                key={item.notification_id}
                className={cn(
                  'flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between',
                  !item.read && 'rounded-xl bg-accent/35 px-3',
                )}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{item.title}</p>
                    {!item.read ? <Pill tone="warning">Mới</Pill> : null}
                  </div>
                  <p className="text-sm text-muted-foreground">{item.message}</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {formatDateTimeVN(item.created_at)}
                  </p>
                </div>
                {!item.read ? (
                  <Button
                    size="xs"
                    className="secondary shrink-0"
                    disabled={busy}
                    onClick={() => void markRead(item.notification_id)}
                  >
                    Đánh dấu đã đọc
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
