import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button, Field } from '../shared/ui';

export function CredentialFields({
  newPassword = false,
  employee = false,
}: {
  newPassword?: boolean;
  employee?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="space-y-4">
      {employee ? (
        <Field
          label="Mã nhân viên"
          name="employee_id"
          required
          maxLength={40}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="VD: NV001"
          hint="Dùng mã nhân viên do quản lý cung cấp."
        />
      ) : null}
      <Field
        label="Tên đăng nhập"
        name="username"
        required
        minLength={3}
        maxLength={80}
        pattern="[a-zA-Z0-9_.\-]+"
        autoComplete="username"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="VD: quanly.cn01"
        hint="3–80 ký tự: chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang."
      />
      <Field
        label="Mật khẩu"
        name="password"
        type={visible ? 'text' : 'password'}
        required
        minLength={12}
        maxLength={128}
        autoComplete={newPassword ? 'new-password' : 'current-password'}
        hint="Từ 12 đến 128 ký tự."
      />
      <div>
        <Button
          type="button"
          className="text-button"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? (
            <>
              <EyeOff className="size-3.5" aria-hidden="true" /> Ẩn mật khẩu
            </>
          ) : (
            <>
              <Eye className="size-3.5" aria-hidden="true" /> Hiện mật khẩu
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

export function readCredentials(form: HTMLFormElement, employee = false) {
  const values = new FormData(form);
  return {
    username: String(values.get('username') ?? '').trim(),
    password: String(values.get('password') ?? ''),
    ...(employee ? { employee_id: String(values.get('employee_id') ?? '').trim() } : {}),
  };
}
