import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { AlertTriangle, Inbox, LoaderCircle } from "lucide-react";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "normal" | "small" | "icon";
  loading?: boolean;
};
export function Button({ variant = "secondary", size = "normal", loading, className = "", children, disabled, ...props }: ButtonProps) {
  return <button className={`btn btn-${variant} ${size === "small" ? "btn-sm" : size === "icon" ? "btn-icon" : ""} ${className}`} disabled={disabled || loading} {...props}>
    {loading && <LoaderCircle className="spin" size={13} aria-hidden="true" />}{children}
  </button>;
}
export function IconButton(props: ButtonProps) { return <Button variant="ghost" size="icon" {...props} />; }

export type InputProps = InputHTMLAttributes<HTMLInputElement>;
export function Input({ className = "", ...props }: InputProps) { return <input className={`input ${className}`} {...props} />; }
export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;
export function Select({ className = "", children, ...props }: SelectProps) { return <select className={`select ${className}`} {...props}>{children}</select>; }

export type ChipProps = { children: ReactNode; tone?: "neutral" | "accent" | "ok" | "warn" | "danger" };
export function Chip({ children, tone = "neutral" }: ChipProps) { return <span className={`chip ${tone === "neutral" ? "" : tone}`}>{children}</span>; }

export function Tabs<T extends string>({ items, value, onChange, label }: { items: readonly { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void; label: string }) {
  return <div className="viewtabs" role="tablist" aria-label={label}>
    {items.map((item) => <button key={item.id} role="tab" aria-selected={value === item.id} className={`viewtab ${value === item.id ? "on" : ""}`} onClick={() => onChange(item.id)}>{item.label}{item.count !== undefined && <span className="n">{item.count}</span>}</button>)}
  </div>;
}

export type EmptyStateProps = { title: string; description: string; action?: ReactNode; icon?: ReactNode };
export function EmptyState({ title, description, action, icon }: EmptyStateProps) {
  return <div className="state-card"><div className="state-icon">{icon ?? <Inbox size={20} />}</div><h3>{title}</h3><p>{description}</p>{action && <div className="state-action">{action}</div>}</div>;
}
export function LoadingState({ label = "正在读取本地数据…", rows = 3 }: { label?: string; rows?: number }) {
  return <div className="loading-state" role="status" aria-label={label}><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton-row"><span /><span /></div>)}</div>;
}
export type ErrorStateProps = { title?: string; message: string; onRetry?: () => void };
export function ErrorState({ title = "无法完成操作", message, onRetry }: ErrorStateProps) {
  return <div className="state-card error-state" role="alert"><div className="state-icon"><AlertTriangle size={20} /></div><h3>{title}</h3><p>{message}</p>{onRetry && <Button onClick={onRetry}>重试</Button>}</div>;
}
export function Spinner() { return <LoaderCircle className="spin" size={14} aria-label="加载中" />; }
