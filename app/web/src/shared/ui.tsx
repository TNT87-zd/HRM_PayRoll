import { useId, type InputHTMLAttributes, type ReactNode, type ButtonHTMLAttributes } from 'react';
export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`button ${className}`} {...props} />;
}
export function Field({ label, hint, error, id, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  const generated = useId();
  const fieldId = id || generated;
  return <div className="field"><label htmlFor={fieldId}>{label}</label><input id={fieldId} aria-invalid={!!error} aria-describedby={error || hint ? `${fieldId}-help` : undefined} {...props} />
    {(error || hint) && <small id={`${fieldId}-help`} className={error ? 'field-error' : ''}>{error || hint}</small>}</div>;
}
export function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="notice error"><p>{message}</p>{retry && <Button className="secondary" onClick={retry}>Thử lại</Button>}</div>;
}
export function StatusNotice({ children }: { children: ReactNode }) { return <p role="status" className="notice success">{children}</p>; }
export function Loading({ children = 'Đang tải…' }: { children?: ReactNode }) { return <p role="status" className="loading">{children}</p>; }
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children}</div>;
}
export function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1 tabIndex={-1}>{title}</h1>{description && <p>{description}</p>}</div>{actions}</header>;
}
export function DataTable({ caption, headings, children }: { caption: string; headings: string[]; children: ReactNode }) {
  return <div className="table-scroll" role="region" aria-label={caption} tabIndex={0}><table><caption>{caption}</caption><thead><tr>{headings.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
