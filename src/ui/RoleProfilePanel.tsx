import { useState } from 'react';
import {
  Check,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Target,
  UserCheck,
} from 'lucide-react';
import type {
  AttributeValue,
  AuthUser,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import type { OpportunityAssessment } from '../engine/continuity';
import { PROFILE_ATTRIBUTE_CATALOG } from '../domain/seed';
import { StudentOnboardingWizard } from './StudentOnboardingWizard';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface RoleProfilePanelProps {
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  syncSubjectId?: string;
  authToken?: string | null;
  currentUser?: AuthUser | null;
  assessments?: OpportunityAssessment[];
  onToggleRole: (role: UserRole) => Promise<void>;
  onAddCustomRole: (label: string, description: string) => Promise<void>;
  onSaveAttribute: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
  onClearAttribute: (key: string) => Promise<void>;
  onAddIntent: (title: string, category: UserIntent['category']) => Promise<void>;
  onToggleIntentStatus: (intent: UserIntent) => Promise<void>;
  onOpenDetail?: (opportunityId: string) => void;
  onOnboardingCompleted?: (completionPercent: number) => void;
}

export function RoleProfilePanel({
  roles,
  attributes,
  intents,
  syncSubjectId,
  authToken,
  currentUser,
  assessments = [],
  onToggleRole,
  onAddCustomRole,
  onSaveAttribute,
  onClearAttribute,
  onAddIntent,
  onToggleIntentStatus,
  onOpenDetail,
  onOnboardingCompleted,
}: RoleProfilePanelProps) {
  const [customRoleLabel, setCustomRoleLabel] = useState('');
  const [customRoleDesc, setCustomRoleDesc] = useState('');
  const [roleError, setRoleError] = useState<string | null>(null);
  const [intentTitle, setIntentTitle] = useState('');
  const [intentCategory, setIntentCategory] =
    useState<UserIntent['category']>('scholarship');
  const [intentError, setIntentError] = useState<string | null>(null);
  const attrMap = new Map(attributes.map((a) => [a.key, a]));

  const handleCustomRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customRoleLabel.trim()) {
      setRoleError('Enter a role name before adding.');
      return;
    }
    setRoleError(null);
    await onAddCustomRole(
      customRoleLabel.trim(),
      customRoleDesc.trim() || 'Custom personal context role.',
    );
    setCustomRoleLabel('');
    setCustomRoleDesc('');
  };

  const handleIntentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intentTitle.trim()) {
      setIntentError('Enter a goal or intent title.');
      return;
    }
    setIntentError(null);
    await onAddIntent(intentTitle.trim(), intentCategory);
    setIntentTitle('');
  };

  return (
    <div className="space-y-6">
      <StudentOnboardingWizard
        syncSubjectId={syncSubjectId}
        authToken={authToken}
        currentUser={currentUser}
        attributes={attributes}
        assessments={assessments}
        onSaveAttribute={onSaveAttribute}
        onOpenDetail={onOpenDetail}
        onOnboardingCompleted={onOnboardingCompleted}
      />

      <section
        aria-labelledby="roles-section-heading"
        className="glass-strip rounded-2xl p-5 sm:p-6"
      >
        <div className="mb-4">
          <h2
            id="roles-section-heading"
            className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
          >
            <UserCheck
              className="h-5 w-5 text-[var(--color-primary)]"
              aria-hidden="true"
            />
            1. User Roles (Who You Are — Multi-Select)
          </h2>
          <p className="mt-1 max-w-[68ch] text-sm text-[var(--color-fg-muted)]">
            Roles adapt your dashboard and prioritization without locking away
            other opportunities. Select every role that fits your life context.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {roles.map((role) => (
            <button
              key={role.id}
              type="button"
              onClick={() => void onToggleRole(role)}
              aria-pressed={role.isActive}
              className={`flex min-h-[44px] cursor-pointer flex-col rounded-[var(--radius-md)] border p-3.5 text-left transition-colors ${
                role.isActive
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)] text-[var(--color-fg)]'
                  : 'border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-fg)] hover:border-[var(--color-border-strong)]'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="font-medium">{role.label}</span>
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    role.isActive
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                      : 'border-[var(--color-border-strong)]'
                  }`}
                >
                  {role.isActive && <Check className="h-3.5 w-3.5" />}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                {role.description}
              </p>
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => void handleCustomRoleSubmit(e)}
          className="mt-4 border-t border-[var(--color-border)] pt-4"
          noValidate
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1">
              <label
                htmlFor="custom-role-label"
                className="mb-1 block text-xs font-medium text-[var(--color-fg)]"
              >
                Custom role name
              </label>
              <input
                id="custom-role-label"
                type="text"
                value={customRoleLabel}
                aria-invalid={Boolean(roleError)}
                aria-describedby={roleError ? 'custom-role-err' : undefined}
                onChange={(e) => {
                  setCustomRoleLabel(e.target.value);
                  if (roleError && e.target.value.trim()) setRoleError(null);
                }}
                placeholder="e.g. Researcher, Caregiver, Artisan"
                className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
              />
            </div>
            <div className="min-w-52 flex-1">
              <label
                htmlFor="custom-role-desc"
                className="mb-1 block text-xs font-medium text-[var(--color-fg)]"
              >
                Description (optional)
              </label>
              <input
                id="custom-role-desc"
                type="text"
                value={customRoleDesc}
                onChange={(e) => setCustomRoleDesc(e.target.value)}
                placeholder="Brief context for this role"
                className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
              />
            </div>
            <Button type="submit" variant="primary">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Role
            </Button>
          </div>
          {roleError && (
            <p
              id="custom-role-err"
              role="alert"
              className="mt-1.5 text-xs text-[var(--color-danger-fg)]"
            >
              {roleError}
            </p>
          )}
        </form>
      </section>

      <section
        aria-labelledby="profile-section-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <div className="mb-4">
          <h2
            id="profile-section-heading"
            className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
          >
            <ShieldCheck
              className="h-5 w-5 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            2. User Profile (Factual Circumstances — Stored Locally)
          </h2>
          <p className="mt-1 max-w-[68ch] text-sm text-[var(--color-fg-muted)]">
            Used strictly for deterministic eligibility evaluation on your
            device. Fields marked <strong>PII Restricted</strong> are masked or
            redacted before leaving the Privacy Gate.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {PROFILE_ATTRIBUTE_CATALOG.map((spec) => {
            const current = attrMap.get(spec.key);
            return (
              <div
                key={spec.key}
                className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={`attr_${spec.key}`}
                    className="text-sm font-medium text-[var(--color-fg)]"
                  >
                    {spec.label}
                  </label>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      tone={
                        spec.sensitivity === 'pii_restricted'
                          ? 'warning'
                          : 'success'
                      }
                      icon={
                        spec.sensitivity === 'pii_restricted' ? (
                          <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : undefined
                      }
                    >
                      {spec.sensitivity === 'pii_restricted'
                        ? 'PII Restricted'
                        : 'Predicate Safe'}
                    </StatusBadge>
                    {current !== undefined && (
                      <button
                        type="button"
                        onClick={() => void onClearAttribute(spec.key)}
                        aria-label={`Clear ${spec.label}`}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-xs text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-fg)]"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {spec.valueType === 'boolean' ? (
                  <select
                    id={`attr_${spec.key}`}
                    value={
                      current === undefined
                        ? ''
                        : current.value === true
                          ? 'true'
                          : 'false'
                    }
                    onChange={(e) => {
                      if (e.target.value === '') {
                        void onClearAttribute(spec.key);
                        return;
                      }
                      void onSaveAttribute(
                        spec.key,
                        spec.label,
                        e.target.value === 'true',
                        spec.category,
                        spec.sensitivity,
                      );
                    }}
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)]"
                  >
                    <option value="">Not specified</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : spec.options ? (
                  <select
                    id={`attr_${spec.key}`}
                    value={typeof current?.value === 'string' ? current.value : ''}
                    onChange={(e) => {
                      if (!e.target.value) {
                        void onClearAttribute(spec.key);
                        return;
                      }
                      void onSaveAttribute(
                        spec.key,
                        spec.label,
                        e.target.value,
                        spec.category,
                        spec.sensitivity,
                      );
                    }}
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)]"
                  >
                    <option value="">Not specified</option>
                    {spec.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                ) : spec.valueType === 'number' ? (
                  <input
                    id={`attr_${spec.key}`}
                    type="number"
                    value={typeof current?.value === 'number' ? current.value : ''}
                    placeholder={spec.placeholder}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '') {
                        void onClearAttribute(spec.key);
                        return;
                      }
                      const num = Number(raw);
                      if (!Number.isNaN(num) && num >= 0) {
                        void onSaveAttribute(
                          spec.key,
                          spec.label,
                          num,
                          spec.category,
                          spec.sensitivity,
                        );
                      }
                    }}
                    className="tabular-nums min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
                  />
                ) : (
                  <input
                    id={`attr_${spec.key}`}
                    type={spec.key === 'email' ? 'email' : spec.key === 'dateOfBirth' ? 'date' : 'text'}
                    value={typeof current?.value === 'string' ? current.value : ''}
                    placeholder={spec.placeholder}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (!raw.trim()) {
                        void onClearAttribute(spec.key);
                        return;
                      }
                      void onSaveAttribute(
                        spec.key,
                        spec.label,
                        raw,
                        spec.category,
                        spec.sensitivity,
                      );
                    }}
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="intents-section-heading"
        className="glass-panel rounded-2xl p-5 sm:p-6"
      >
        <div className="mb-4">
          <h2
            id="intents-section-heading"
            className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
          >
            <Target
              className="h-5 w-5 text-[var(--color-accent)]"
              aria-hidden="true"
            />
            3. User Intents (What You Want to Accomplish Now)
          </h2>
          <p className="mt-1 max-w-[68ch] text-sm text-[var(--color-fg-muted)]">
            Separate from your identity—capture active, time-bound goals to
            anchor your continuity tracking.
          </p>
        </div>

        <form
          onSubmit={(e) => void handleIntentSubmit(e)}
          className="mb-4"
          noValidate
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1">
              <label
                htmlFor="intent-title-input"
                className="mb-1 block text-xs font-medium text-[var(--color-fg)]"
              >
                Goal or intent
              </label>
              <input
                id="intent-title-input"
                type="text"
                value={intentTitle}
                aria-invalid={Boolean(intentError)}
                aria-describedby={intentError ? 'intent-title-err' : undefined}
                onChange={(e) => {
                  setIntentTitle(e.target.value);
                  if (intentError && e.target.value.trim()) setIntentError(null);
                }}
                placeholder="e.g. Secure tuition funding before fall semester"
                className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
              />
            </div>
            <div>
              <label
                htmlFor="intent-category-select"
                className="mb-1 block text-xs font-medium text-[var(--color-fg)]"
              >
                Category
              </label>
              <select
                id="intent-category-select"
                value={intentCategory}
                onChange={(e) =>
                  setIntentCategory(e.target.value as UserIntent['category'])
                }
                className="min-h-[44px] sm:min-h-[38px] rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
              >
                <option value="scholarship">Scholarship</option>
                <option value="grant">Grant</option>
                <option value="subsidy">Subsidy</option>
                <option value="pension">Pension</option>
                <option value="job">Job / Skill</option>
                <option value="admission">Admission</option>
                <option value="funding">Funding</option>
                <option value="welfare">Welfare</option>
              </select>
            </div>
            <Button type="submit" variant="primary">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Intent
            </Button>
          </div>
          {intentError && (
            <p
              id="intent-title-err"
              role="alert"
              className="mt-1.5 text-xs text-[var(--color-danger-fg)]"
            >
              {intentError}
            </p>
          )}
        </form>

        <div className="space-y-2">
          {intents.map((intent) => (
            <div
              key={intent.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] px-4 py-3"
            >
              <div>
                <p
                  className={`text-sm font-medium ${
                    intent.status === 'completed'
                      ? 'text-[var(--color-fg-muted)] line-through'
                      : 'text-[var(--color-fg)]'
                  }`}
                >
                  {intent.title}
                </p>
                <span className="text-xs uppercase tracking-wide text-[var(--color-fg-muted)]">
                  {intent.category} • {intent.status}
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void onToggleIntentStatus(intent)}
              >
                {intent.status === 'completed' ? 'Reopen' : 'Mark Completed'}
              </Button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
