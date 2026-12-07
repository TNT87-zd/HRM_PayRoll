export type Role = 'manager' | 'hr' | 'employee' | 'kiosk';
export type Account = {
  username: string;
  role: Role;
  demo_switch_available?: boolean;
  employee_id?: string | null;
  full_name?: string | null;
};
export type DemoEmployeeInfo = {
  username: string;
  employee_id: string;
  full_name: string;
};
