import type { ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  XCircle,
} from 'lucide-react';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral' | 'accent';

interface StatusBadgeProps {
  tone: BadgeTone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}

const TONE_STYLES: Record<BadgeTone, string> = {
  success:
    'bg-[var(--color-success-bg)] text-[var(--color-success-fg)] border-[var(--color-success-border)]',
  warning:
    'bg-[var(--color-warning-bg)] text-[var(--color-warning-fg)] border-[var(--color-warning-border)]',
  danger:
    'bg-[var(--color-danger-bg)] text-[var(--color-danger-fg)] border-[var(--color-danger-border)]',
  accent:
    'bg-[var(--color-accent-subtle)] text-[var(--color-accent)] border-[var(--color-border)]',
  neutral:
    'bg-[var(--color-surface-subtle)] text-[var(--color-fg-muted)] border-[var(--color-border)]',
};

function DefaultIcon({ tone }: { tone: BadgeTone }) {
  if (tone === 'success') {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (tone === 'warning') {
    return <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (tone === 'danger') {
    return <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  return <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}

export function StatusBadge({
  tone,
  children,
  icon,
  className = '',
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-pill)] border px-2.5 py-0.5 text-xs font-medium ${TONE_STYLES[tone]} ${className}`}
    >
      {icon ?? <DefaultIcon tone={tone} />}
      <span>{children}</span>
    </span>
  );
}
