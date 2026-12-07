import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Bot,
  Compass,
  FolderLock,
  Home,
  Lock,
  User,
} from 'lucide-react';
import type {
  AttributeValue,
  AuthUser,
  DocumentIndexRecord,
  DocumentType,
  LifecycleStage,
  LocaleCode,
  OpportunityLifecycle,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from './domain/schemas';
import {
  buildContinuityAssessments,
  transitionLifecycleStage,
  type OpportunityAssessment,
} from './engine/continuity';
import { toProfileMap } from './engine/eligibility';
import { buildMinimizedAiContext } from './engine/privacyGate';
import { t } from './i18n/translations';
import {
  clearPersistedAuthSession,
  completeGoogleOAuthRedirectCallback,
  fetchGeminiStatus,
  fetchSavedOpportunitiesRemote,
  fetchStudentOnboardingProfile,
  fetchVerifiedCatalogFromBackend,
  hasPendingOAuthCallbackInUrl,
  loadPersistedAuthSession,
  logoutAccount,
  persistAuthSession,
  queryRemoteDiscovery,
  recordRecentlyViewedRemote,
  refreshAuthSession,
  registerAuthSessionHandlers,
  removeSavedOpportunityRemote,
  saveOpportunityRemote,
  subscribeCrossTabAuthSync,
} from './agents/remoteCatalogClient';
import { apiUrl, checkBackendHealth, isHtmlContentType } from './config/api';
import { getOrCreateLocalSyncSubjectId } from './config/syncSubject';
import { AppSidebar, type AppRouteTab } from './ui/dashboard/AppSidebar';
import { DashboardHeader } from './ui/dashboard/DashboardHeader';
import { DashboardView } from './ui/dashboard/DashboardView';
import type { Opportunity } from './domain/schemas';
import { ErrorBoundary } from './ui/primitives/ErrorBoundary';
import { ToastRegion, type ToastItem } from './ui/primitives/ToastRegion';

const AdminDashboardPanel = lazy(() =>
  import('./ui/AdminDashboardPanel').then((m) => ({ default: m.AdminDashboardPanel })),
);
const AiChatWorkspace = lazy(() =>
  import('./ui/AiChatWorkspace').then((m) => ({ default: m.AiChatWorkspace })),
);
const AuthModal = lazy(() =>
  import('./ui/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const NotificationsPanel = lazy(() =>
  import('./ui/NotificationsPanel').then((m) => ({ default: m.NotificationsPanel })),
);
const ScholarshipApplicationModal = lazy(() =>
  import('./ui/ScholarshipApplicationModal').then((m) => ({ default: m.ScholarshipApplicationModal })),
);
const HelpSupportPanel = lazy(() =>
  import('./ui/dashboard/HelpSupportPanel').then((m) => ({ default: m.HelpSupportPanel })),
);
const ContinuityHub = lazy(() =>
  import('./ui/ContinuityHub').then((m) => ({ default: m.ContinuityHub })),
);
const DataIntelligenceDashboard = lazy(() =>
  import('./ui/DataIntelligenceDashboard').then((m) => ({ default: m.DataIntelligenceDashboard })),
);
const DocumentVaultPanel = lazy(() =>
  import('./ui/DocumentVaultPanel').then((m) => ({ default: m.DocumentVaultPanel })),
);
const GuidanceDrawer = lazy(() =>
  import('./ui/GuidanceDrawer').then((m) => ({ default: m.GuidanceDrawer })),
);
const OpportunityDetailPage = lazy(() =>
  import('./ui/OpportunityDetailPage').then((m) => ({ default: m.OpportunityDetailPage })),
);
const OpportunityDiscovery = lazy(() =>
  import('./ui/OpportunityDiscovery').then((m) => ({ default: m.OpportunityDiscovery })),
);
const PrivacyVaultPanel = lazy(() =>
  import('./ui/PrivacyVaultPanel').then((m) => ({ default: m.PrivacyVaultPanel })),
);
const RoleProfilePanel = lazy(() =>
  import('./ui/RoleProfilePanel').then((m) => ({ default: m.RoleProfilePanel })),
);
const UnifiedGeminiAssistantDrawer = lazy(() =>
  import('./ui/UnifiedGeminiAssistantDrawer').then((m) => ({ default: m.UnifiedGeminiAssistantDrawer })),
);
const UniversalIntelligenceWorkspace = lazy(() =>
  import('./ui/UniversalIntelligenceWorkspace').then((m) => ({ default: m.UniversalIntelligenceWorkspace })),
);
import {
  db,
  ensureDatabaseSeeded,
  inspectAndPersistStorage,
  type StorageHealth,
} from './vault/db';
import {
  changeVaultPassphrase,
  enableVaultPassphraseLock,
  exportEncryptedStateBackup,
  readDocumentFromVault,
  removeDocumentFromVault,
  restoreEncryptedStateBackup,
  storeDocumentInVault,
  unlockVaultWithPassphrase,
} from './vault/vaultService';

type TabId = AppRouteTab;

interface RouteState {
  tab: TabId;
  detailId: string | null;
}

const VALID_TABS: TabId[] = [
  'dashboard',
  'discover',
  'chat',
  'vault',
  'tracker',
  'hub',
  'notifications',
  'roles',
  'privacy',
  'help',
  'intelligence',
  'universal',
  'admin',
];
const IDLE_LOCK_TIMEOUT_MS = 15 * 60 * 1000;

function readRouteFromHash(): RouteState {
  if (typeof window === 'undefined') return { tab: 'dashboard', detailId: null };
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (raw.startsWith('opportunity/')) {
    const id = raw.slice('opportunity/'.length).trim();
    if (id) return { tab: 'discover', detailId: decodeURIComponent(id) };
  }
  const tab = raw as TabId;
  return { tab: VALID_TABS.includes(tab) ? tab : 'dashboard', detailId: null };
}

export function App() {
  const [route, setRoute] = useState<RouteState>(() => readRouteFromHash());
  const [seeded, setSeeded] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null);
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [sourcesCount, setSourcesCount] = useState<number>(9);
  const [backendStatus, setBackendStatus] = useState<'checking' | 'connected' | 'unavailable'>('checking');
  const [applicationTarget, setApplicationTarget] = useState<Opportunity | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authExternalError, setAuthExternalError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => {
    return loadPersistedAuthSession()?.user ?? null;
  });
  const [authToken, setAuthToken] = useState<string | null>(() => {
    return loadPersistedAuthSession()?.token ?? null;
  });
  const [authExpiresAt, setAuthExpiresAt] = useState<string | null>(() => {
    return loadPersistedAuthSession()?.expiresAt ?? null;
  });
  const [oauthCallbackPending, setOauthCallbackPending] = useState<boolean>(() =>
    hasPendingOAuthCallbackInUrl(),
  );
  const [chatInitialPrompt, setChatInitialPrompt] = useState<string | null>(null);
  const [chatOpportunityId, setChatOpportunityId] = useState<string | undefined>(undefined);
  const [headerSearchQuery, setHeaderSearchQuery] = useState('');
  const [discoverInitialQuery, setDiscoverInitialQuery] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [geminiActive, setGeminiActive] = useState(false);
  const [geminiModelName, setGeminiModelName] = useState<string | undefined>(undefined);
  const [localSubjectId] = useState<string>(() => getOrCreateLocalSyncSubjectId());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [guidanceTarget, setGuidanceTarget] = useState<{
    open: boolean;
    assessment: OpportunityAssessment | null;
  }>({ open: false, assessment: null });

  const mainHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const shouldMoveFocusRef = useRef(false);
  const promptedOnboardingForUserRef = useRef<string | null>(null);
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [onboardingProgressPct, setOnboardingProgressPct] = useState(0);

  const pushToast = useCallback((message: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((tItem) => tItem.id !== id));
    }, 4000);
  }, []);

  const refreshGeminiConnection = useCallback(async () => {
    try {
      const status = await fetchGeminiStatus(true);
      if (!status) return;
      const isLiveConnected =
        typeof status.connected === 'boolean'
          ? status.connected
          : Boolean(status.connectivity?.connected ?? status.connectivity?.reachable ?? status.configured);
      setGeminiActive(isLiveConnected);
      setGeminiModelName(status.model);
    } catch {
      // Keep deterministic/offline Gemini badge on network errors
    }
  }, []);

  const syncBackendCatalog = useCallback(() => {
    if (syncInFlightRef.current) return syncInFlightRef.current;
    const run = (async () => {
      setBackendStatus('checking');
      const [health, remote] = await Promise.all([
        checkBackendHealth(),
        fetchVerifiedCatalogFromBackend(1000),
      ]);
      if (!remote.available && !health.ok) {
        setBackendStatus('unavailable');
        return;
      }
      setBackendStatus('connected');
      if (health.geminiModel) setGeminiModelName(health.geminiModel);
      void refreshGeminiConnection();

      void fetch(apiUrl('/api/v1/sources'), { headers: { accept: 'application/json' } })
        .then(async (res) => {
          if (!res.ok || isHtmlContentType(res)) return;
          const body = (await res.json()) as { sources?: unknown[] };
          if (Array.isArray(body.sources) && body.sources.length > 0) {
            setSourcesCount(body.sources.length);
          }
        })
        .catch(() => {});

      if (remote.items.length > 0) {
        await db.transaction('rw', db.opportunities, async () => {
          await db.opportunities.filter((o) => Boolean(o.isSampleFixture)).delete();
          await db.opportunities.bulkPut(remote.items);
        });
      } else {
        await queryRemoteDiscovery({
          query: '',
          category: 'all',
          regionCode: 'all',
          targetRoles: [],
          deadlineFilter: 'all',
        });
      }
    })().finally(() => {
      syncInFlightRef.current = null;
    });
    syncInFlightRef.current = run;
    return run;
  }, [refreshGeminiConnection]);

  useEffect(() => {
    void ensureDatabaseSeeded()
      .then(async () => {
        setSeeded(true);
        await syncBackendCatalog();
      })
      .catch((err) =>
        setGlobalError(
          err instanceof Error
            ? err.message
            : 'Unable to initialize local IndexedDB vault.',
        ),
      );
    void inspectAndPersistStorage().then(setStorageHealth);
  }, [syncBackendCatalog]);

  useEffect(() => {
    return registerAuthSessionHandlers({
      onRefreshed: (session) => {
        setCurrentUser(session.user);
        setAuthToken(session.token);
        setAuthExpiresAt(session.expiresAt);
      },
      onExpired: () => {
        setCurrentUser(null);
        setAuthToken(null);
        setAuthExpiresAt(null);
        setAuthExternalError('Your session has expired or was signed out. Please sign in again.');
        pushToast('Session expired — please sign in again');
      },
    });
  }, [pushToast]);

  useEffect(() => {
    return subscribeCrossTabAuthSync({
      onSessionSync: (synced) => {
        setCurrentUser(synced.user);
        setAuthToken(synced.token);
        setAuthExpiresAt(synced.expiresAt);
        setAuthExternalError(null);
      },
      onSessionCleared: () => {
        setCurrentUser(null);
        setAuthToken(null);
        setAuthExpiresAt(null);
      },
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    void completeGoogleOAuthRedirectCallback()
      .then((outcome) => {
        if (!active) return;
        setOauthCallbackPending(false);
        if (outcome.status === 'none') return;
        if (outcome.status === 'success') {
          setCurrentUser(outcome.data.user);
          setAuthToken(outcome.data.token);
          setAuthExpiresAt(outcome.data.expiresAt);
          setAuthExternalError(null);
          setAuthModalOpen(false);
          setRoute({ tab: 'dashboard', detailId: null });
          persistAuthSession(outcome.data);
          pushToast(`Signed in via Google as ${outcome.data.user.displayName}`);
        } else {
          setAuthExternalError(outcome.error);
          setAuthModalOpen(true);
          pushToast(outcome.error);
        }
      })
      .catch(() => {
        if (!active) return;
        setOauthCallbackPending(false);
        setAuthExternalError('Unable to complete Google OAuth verification. Please try again.');
        setAuthModalOpen(true);
      });
    return () => {
      active = false;
    };
  }, [pushToast]);

  useEffect(() => {
    if (!authToken || oauthCallbackPending) return;
    let active = true;
    void fetch(apiUrl('/api/v1/auth/me'), {
      headers: { authorization: `Bearer ${authToken}`, accept: 'application/json' },
    })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          let refreshed = null;
          const rt = loadPersistedAuthSession()?.refreshToken;
          if (rt) refreshed = await refreshAuthSession(rt);
          if (!active) return;
          if (refreshed?.token) {
            setCurrentUser(refreshed.user);
            setAuthToken(refreshed.token);
            setAuthExpiresAt(refreshed.expiresAt);
            persistAuthSession(refreshed);
            return;
          }
          clearPersistedAuthSession();
          setCurrentUser(null);
          setAuthToken(null);
          setAuthExpiresAt(null);
          setAuthExternalError('Your previous session expired or was revoked. Please sign in again.');
          pushToast('Session expired — please sign in again');
          return;
        }
        const body = (await res.json()) as { user?: AuthUser };
        if (body.user) {
          setCurrentUser(body.user);
          const stored = loadPersistedAuthSession();
          persistAuthSession({
            user: body.user,
            token: authToken,
            refreshToken: stored?.refreshToken ?? null,
            expiresAt: stored?.expiresAt ?? new Date(Date.now() + 3600_000).toISOString(),
            authProvider: stored?.authProvider,
            emailVerified: stored?.emailVerified,
          });
        }
      })
      .catch(() => {
        // Offline / server unreachable: keep restored session until online verification
      });
    return () => {
      active = false;
    };
  }, [authToken, oauthCallbackPending, pushToast]);

  useEffect(() => {
    if (!authToken || !authExpiresAt) return;
    const rt = loadPersistedAuthSession()?.refreshToken;
    if (!rt) return;
    const expiresMs = new Date(authExpiresAt).getTime();
    if (!Number.isFinite(expiresMs)) return;
    const refreshInMs = Math.max(expiresMs - Date.now() - 120_000, 5_000);
    const timer = window.setTimeout(() => {
      void refreshAuthSession(rt).then((refreshed) => {
        if (refreshed?.token) {
          setCurrentUser(refreshed.user);
          setAuthToken(refreshed.token);
          setAuthExpiresAt(refreshed.expiresAt);
          persistAuthSession(refreshed);
        }
      });
    }, refreshInMs);
    return () => window.clearTimeout(timer);
  }, [authToken, authExpiresAt]);

  // Post-login onboarding check: prompt/direct newly signed-in students with incomplete profiles
  useEffect(() => {
    if (!currentUser || !authToken || currentUser.role !== 'student') {
      setNeedsOnboarding(false);
      return;
    }
    let active = true;
    void fetchSavedOpportunitiesRemote(authToken).then(async (remoteSavedIds) => {
      if (!active || remoteSavedIds.length === 0) return;
      await db.transaction('rw', db.savedOpportunities, async () => {
        for (const oppId of remoteSavedIds) {
          const exists = await db.savedOpportunities.get(oppId);
          if (!exists) {
            await db.savedOpportunities.put({ opportunityId: oppId, savedAt: Date.now() });
          }
        }
      });
    });
    void fetchStudentOnboardingProfile({
      syncSubjectId: currentUser.syncSubjectId,
      token: authToken,
    })
      .then((profile) => {
        if (!active) return;
        const pct = profile?.profileCompletionPercent ?? 0;
        const completed = Boolean(profile?.onboardingCompleted);
        setOnboardingProgressPct(pct);
        setNeedsOnboarding(!completed);
        if (!completed && promptedOnboardingForUserRef.current !== currentUser.userId) {
          promptedOnboardingForUserRef.current = currentUser.userId;
          setRoute({ tab: 'roles', detailId: null });
          if (typeof window !== 'undefined') {
            window.location.hash = '#/roles';
          }
          pushToast('Complete your 6-step student profile to unlock personalized scholarships.');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser, authToken, pushToast]);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(readRouteFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (shouldMoveFocusRef.current) {
      mainHeadingRef.current?.focus();
      shouldMoveFocusRef.current = false;
    }
  }, [route]);

  const navigateTo = useCallback((tab: TabId) => {
    shouldMoveFocusRef.current = true;
    setRoute({ tab, detailId: null });
    if (typeof window !== 'undefined' && window.location.hash !== `#/${tab}`) {
      window.location.hash = `#/${tab}`;
    }
  }, []);

  const roles = useLiveQuery(() => db.roles.orderBy('priority').toArray(), [], []);
  const attributes = useLiveQuery(() => db.profileAttributes.toArray(), [], []);
  const intents = useLiveQuery(() => db.intents.toArray(), [], []);
  const opportunities = useLiveQuery(() => db.opportunities.toArray(), [], []);
  const lifecycles = useLiveQuery(() => db.lifecycles.toArray(), [], []);
  const documents = useLiveQuery(
    () => db.documents.orderBy('createdAt').reverse().toArray(),
    [],
    [],
  );
  const reminders = useLiveQuery(() => db.reminders.toArray(), [], []);
  const auditLogs = useLiveQuery(
    () => db.auditLogs.orderBy('timestamp').reverse().toArray(),
    [],
    [],
  );
  const vaultMeta = useLiveQuery(() => db.vaultMeta.get('primary'), []);
  const savedRows = useLiveQuery(() => db.savedOpportunities.toArray(), [], []);
  const recentRows = useLiveQuery(
    () => db.recentViews.orderBy('viewedAt').reverse().toArray(),
    [],
    [],
  );
  const consentGrants = useLiveQuery(() => db.consentGrants.toArray(), [], []);
  const smartNotifications = useLiveQuery(() => db.smartNotifications.toArray(), [], []);
  const applicationSubmissions = useLiveQuery(
    () => db.applicationSubmissions.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );
  const prefs = useLiveQuery(() => db.userPreferences.get('primary'), []);

  const locale: LocaleCode = prefs?.locale ?? 'en';
  const presentationMode = prefs?.presentationMode ?? 'simple';
  const activeIntentId = prefs?.activeIntentId ?? null;
  const dict = t(locale);

  const lockEnabled = Boolean(vaultMeta?.lockEnabled);
  const vaultLocked = lockEnabled && vaultKey === null;

  // Auto-lock idle Vault key after 15 minutes of inactivity.
  useEffect(() => {
    if (!vaultKey) return;
    let timer = setTimeout(() => setVaultKey(null), IDLE_LOCK_TIMEOUT_MS);
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setVaultKey(null), IDLE_LOCK_TIMEOUT_MS);
    };
    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [vaultKey]);

  const profileMap = useMemo(() => toProfileMap(attributes), [attributes]);
  const activeRoleSlugs = useMemo(
    () => roles.filter((r) => r.isActive).map((r) => r.slug),
    [roles],
  );

  const assessments = useMemo(
    () =>
      buildContinuityAssessments(
        opportunities,
        profileMap,
        documents,
        lifecycles,
        activeRoleSlugs,
      ),
    [opportunities, profileMap, documents, lifecycles, activeRoleSlugs],
  );

  const savedIds = useMemo(
    () => new Set(savedRows.map((s) => s.opportunityId)),
    [savedRows],
  );
  const recentIds = useMemo(
    () => recentRows.map((r) => r.opportunityId),
    [recentRows],
  );

  const detailAssessment = useMemo(() => {
    if (!route.detailId) return null;
    return assessments.find((a) => a.opportunity.id === route.detailId) ?? null;
  }, [assessments, route.detailId]);

  const minimizedContext = useMemo(
    () =>
      buildMinimizedAiContext({
        roles,
        attributes,
        intents,
        assessment: guidanceTarget.assessment ?? detailAssessment,
      }),
    [roles, attributes, intents, guidanceTarget.assessment, detailAssessment],
  );

  const hasVolatileDocuments = documents.some(
    (d) => d.storageBackend === 'memory-fallback',
  );

  const runMutation = async (fn: () => Promise<void>, successToast?: string) => {
    setGlobalError(null);
    try {
      await fn();
      if (successToast) pushToast(successToast);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Local vault update failed.',
      );
    }
  };

  const updatePreferences = async (
    patch: Partial<{
      locale: LocaleCode;
      presentationMode: 'simple' | 'detailed';
      activeIntentId: string | null;
    }>,
  ) => {
    await runMutation(async () => {
      const current = await db.userPreferences.get('primary');
      await db.userPreferences.put({
        id: 'primary',
        locale: patch.locale ?? current?.locale ?? 'en',
        presentationMode:
          patch.presentationMode ?? current?.presentationMode ?? 'simple',
        voiceOutputEnabled: current?.voiceOutputEnabled ?? false,
        activeIntentId:
          patch.activeIntentId !== undefined
            ? patch.activeIntentId
            : (current?.activeIntentId ?? null),
        updatedAt: Date.now(),
      });
    });
  };

  const handleOpenDetail = async (opportunityId: string) => {
    shouldMoveFocusRef.current = true;
    setRoute({ tab: 'discover', detailId: opportunityId });
    if (typeof window !== 'undefined') {
      window.location.hash = `#/opportunity/${encodeURIComponent(opportunityId)}`;
    }
    try {
      await db.recentViews.put({ opportunityId, viewedAt: Date.now() });
      if (authToken && /^[0-9a-f-]{36}$/i.test(opportunityId)) {
        void recordRecentlyViewedRemote(opportunityId, authToken);
      }
    } catch {
      // Non-blocking history log
    }
  };

  const handleToggleSave = async (opportunityId: string) => {
    await runMutation(async () => {
      const existing = await db.savedOpportunities.get(opportunityId);
      const isUuid = /^[0-9a-f-]{36}$/i.test(opportunityId);
      if (existing) {
        await db.savedOpportunities.delete(opportunityId);
        if (authToken && isUuid) {
          void removeSavedOpportunityRemote({ opportunityId, token: authToken });
        }
        pushToast('Removed from Saved Opportunities');
      } else {
        await db.savedOpportunities.put({ opportunityId, savedAt: Date.now() });
        let syncedRemotely = false;
        if (authToken && isUuid) {
          syncedRemotely = await saveOpportunityRemote({
            opportunityId,
            syncSubjectId: effectiveSyncSubjectId,
            token: authToken,
          });
        }
        pushToast(syncedRemotely ? 'Saved & synced to your account' : 'Saved opportunity locally');
      }
    });
  };

  const handleToggleRole = async (role: UserRole) => {
    await runMutation(async () => {
      await db.roles.update(role.id, {
        isActive: !role.isActive,
        updatedAt: Date.now(),
      });
    });
  };

  const handleAddCustomRole = async (label: string, description: string) => {
    await runMutation(async () => {
      const now = Date.now();
      const slug = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      await db.roles.put({
        id: `role_${slug}_${now}`,
        slug: slug || `custom_${now}`,
        label,
        description,
        isCustom: true,
        isActive: true,
        priority: roles.length + 1,
        updatedAt: now,
      });
    }, `Added role "${label}"`);
  };

  const handleSaveAttribute = async (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => {
    await runMutation(async () => {
      const now = Date.now();
      await db.profileAttributes.put({
        key,
        label,
        value,
        category,
        source: 'user_entered',
        sensitivity,
        verifiedAt: now,
        expiresAt: null,
        updatedAt: now,
      });
    });
  };

  const handleClearAttribute = async (key: string) => {
    await runMutation(async () => {
      await db.profileAttributes.delete(key);
    }, 'Profile field cleared');
  };

  const handleAddIntent = async (
    title: string,
    category: UserIntent['category'],
  ) => {
    await runMutation(async () => {
      const now = Date.now();
      const id = `intent_${now}`;
      await db.intents.add({
        id,
        title,
        category,
        notes: '',
        status: 'active',
        linkedRoleSlugs: activeRoleSlugs,
        targetDate: null,
        createdAt: now,
        updatedAt: now,
      });
      await updatePreferences({ activeIntentId: id });
    }, 'Intent added');
  };

  const handleToggleIntentStatus = async (intent: UserIntent) => {
    await runMutation(async () => {
      await db.intents.update(intent.id, {
        status: intent.status === 'completed' ? 'active' : 'completed',
        updatedAt: Date.now(),
      });
    });
  };

  const handleStartTracking = async (opportunityId: string) => {
    await runMutation(async () => {
      const existing = await db.lifecycles
        .where('opportunityId')
        .equals(opportunityId)
        .first();
      if (existing) return;

      const assessment = assessments.find(
        (a) => a.opportunity.id === opportunityId,
      );
      if (assessment?.eligibility.status === 'not_eligible') {
        throw new Error('Cannot track an opportunity marked Not Eligible.');
      }

      const now = Date.now();
      const initialStage: LifecycleStage = assessment?.documents.ready
        ? 'ready_to_apply'
        : 'gathering_documents';

      const chosenIntentId =
        activeIntentId &&
        intents.some((i) => i.id === activeIntentId && i.status === 'active')
          ? activeIntentId
          : (intents.find((i) => i.status === 'active')?.id ?? null);

      await db.lifecycles.add({
        id: `lc_${opportunityId}_${now}`,
        opportunityId,
        intentId: chosenIntentId,
        stage: initialStage,
        notes: '',
        completedStepIndices: [],
        submittedAt: null,
        renewalAt: null,
        updatedAt: now,
      });
      navigateTo('hub');
    }, 'Added to Continuity Pipeline');
  };

  const handleAdvanceStage = async (
    lifecycle: OpportunityLifecycle,
    nextStage: LifecycleStage,
    renewalCycleDays: number | null,
  ) => {
    await runMutation(async () => {
      const updated = transitionLifecycleStage(
        lifecycle,
        nextStage,
        Date.now(),
        renewalCycleDays,
      );
      await db.lifecycles.put(updated);
    }, 'Lifecycle stage updated');
  };

  const handleUploadDocument = async (input: {
    title: string;
    docType: DocumentType;
    mimeType: string;
    bytes: Uint8Array;
    issuedAt: number | null;
    expiresAt: number | null;
    extractedMeta?: DocumentIndexRecord['extractedMeta'];
  }) => {
    const record = await storeDocumentInVault(input, vaultKey);
    if (record.storageBackend === 'memory-fallback') {
      pushToast(
        'Saved to temporary RAM only (OPFS unavailable) — export backup before closing.',
      );
    } else {
      pushToast(`Saved "${input.title}" to Vault`);
    }
  };

  const handleReadDocument = async (record: DocumentIndexRecord) => {
    return readDocumentFromVault(record, vaultKey);
  };

  const handleDeleteDocument = async (record: DocumentIndexRecord) => {
    await removeDocumentFromVault(record, vaultKey);
    pushToast(`Deleted "${record.title}"`);
  };

  const tabTitles: Record<TabId, string> = {
    dashboard: 'Dashboard',
    discover: dict.navDiscover,
    intelligence: 'Data Intelligence Centre',
    universal: 'Universal Intelligence Bridge',
    chat: 'ANANTA AI Assistant',
    vault: dict.navVault,
    tracker: 'Application Tracker',
    hub: dict.navHub,
    notifications: 'Notifications & Alerts',
    roles: dict.navRoles,
    privacy: dict.navPrivacy,
    help: 'Help & Support',
    admin: 'Admin Operations Dashboard',
  };

  const unreadNotificationsCount = useMemo(() => {
    const activeSmart = smartNotifications.filter((n) => n.status !== 'dismissed').length;
    return activeSmart > 0 ? activeSmart : reminders.length;
  }, [smartNotifications, reminders]);

  const studentDisplayName = useMemo(() => {
    if (currentUser?.displayName) return currentUser.displayName;
    const attrName = attributes.find((a) => a.key === 'fullName')?.value;
    return typeof attrName === 'string' && attrName.trim() ? attrName.trim() : 'Student Scholar';
  }, [currentUser, attributes]);

  const mobileQuickItems: Array<{
    id: TabId;
    shortLabel: string;
    icon: typeof Home;
  }> = [
    { id: 'dashboard', shortLabel: 'Home', icon: Home },
    { id: 'discover', shortLabel: 'Discover', icon: Compass },
    { id: 'chat', shortLabel: 'AI Chat', icon: Bot },
    { id: 'vault', shortLabel: 'Vault', icon: FolderLock },
    { id: 'roles', shortLabel: 'Profile', icon: User },
  ];

  const effectiveSyncSubjectId = currentUser?.syncSubjectId ?? localSubjectId;

  const activeHeading = detailAssessment
    ? detailAssessment.opportunity.title
    : tabTitles[route.tab];

  return (
    <div className="min-h-dvh overflow-x-hidden bg-[var(--color-bg)] text-[var(--color-fg)] lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[var(--radius-sm)] focus:bg-[var(--color-primary)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--color-on-primary)]"
      >
        Skip to main content
      </a>

      <AppSidebar
        activeTab={route.tab}
        unreadNotifications={unreadNotificationsCount}
        seeded={seeded}
        backendStatus={backendStatus}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onNavigate={(tab) => navigateTo(tab)}
      />

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        <DashboardHeader
          searchQuery={headerSearchQuery}
          onSearchChange={setHeaderSearchQuery}
          onSearchSubmit={(val) => {
            setDiscoverInitialQuery(val);
            navigateTo('discover');
          }}
          geminiActive={geminiActive}
          geminiModel={geminiModelName}
          unreadCount={unreadNotificationsCount}
          currentUser={currentUser}
          studentName={studentDisplayName}
          locale={locale}
          presentationMode={presentationMode}
          onToggleLocale={() =>
            void updatePreferences({
              locale: locale === 'en' ? 'ta' : 'en',
            })
          }
          onTogglePresentationMode={() =>
            void updatePreferences({
              presentationMode:
                presentationMode === 'simple' ? 'detailed' : 'simple',
            })
          }
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigate={(tab) => navigateTo(tab)}
          onOpenAuthModal={() => setAuthModalOpen(true)}
          onOpenGuidanceDrawer={() =>
            setGuidanceTarget({
              open: true,
              assessment: detailAssessment ?? assessments[0] ?? null,
            })
          }
          onSignOut={() => {
            void logoutAccount(authToken);
            setCurrentUser(null);
            setAuthToken(null);
            setAuthExpiresAt(null);
            clearPersistedAuthSession();
            pushToast('Signed out');
          }}
        />

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-4 py-4 sm:px-6"
        >
          <h1
            ref={mainHeadingRef}
            tabIndex={-1}
            className="sr-only focus:outline-none"
          >
            {activeHeading}
          </h1>
          {globalError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-4 text-sm text-[var(--color-danger-fg)]"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{globalError}</span>
              </div>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="cursor-pointer text-xs font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {backendStatus === 'unavailable' && route.tab !== 'discover' && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-4 py-3 text-xs text-[var(--color-danger-fg)]"
            >
              <span>
                <strong>Backend API Offline:</strong> Live remote synchronization could not connect. Local encrypted Vault data remains accessible.
              </span>
              <button
                type="button"
                onClick={() => void syncBackendCatalog()}
                className="cursor-pointer rounded-lg border border-current px-3 py-1 text-xs font-semibold hover:opacity-85"
              >
                Retry Connection
              </button>
            </div>
          )}

          {currentUser && needsOnboarding && route.tab !== 'roles' && (
            <div
              role="status"
              className="glass-strip flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/85 px-4 py-3 text-xs text-[#101D3A]"
            >
              <span>
                <strong>Finish Student Onboarding ({onboardingProgressPct}% complete):</strong>{' '}
                Complete your 6-step student profile to unlock accurate personalized scholarship matches.
              </span>
              <button
                type="button"
                onClick={() => navigateTo('roles')}
                className="cursor-pointer rounded-xl bg-gradient-to-r from-[#1B64FF] to-[#134BE3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:brightness-105"
              >
                Resume Onboarding →
              </button>
            </div>
          )}

          {hasVolatileDocuments && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-4 text-sm text-[var(--color-warning-fg)]"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Volatile Storage Fallback Active
                </p>
                <p className="mt-0.5 text-xs">
                  OPFS persistent file storage was unavailable in this browser
                  context. Documents tagged <code>memory-fallback</code> will
                  not survive a page reload—export an encrypted backup to avoid
                  losing files.
                </p>
              </div>
            </div>
          )}

          <ErrorBoundary sectionName={activeHeading}>
            <Suspense
              fallback={
                <div
                  role="status"
                  aria-live="polite"
                  className="glass-panel rounded-2xl p-6 text-sm text-[var(--color-fg-muted)]"
                >
                  Loading {activeHeading}…
                </div>
              }
            >
              {detailAssessment ? (
              <OpportunityDetailPage
                assessment={detailAssessment}
                roles={roles}
                attributes={attributes}
                intents={intents}
                documents={documents}
                vaultLocked={vaultLocked}
                locale={locale}
                presentationMode={presentationMode}
                isSaved={savedIds.has(detailAssessment.opportunity.id)}
                onChangeMode={(mode) => updatePreferences({ presentationMode: mode })}
                onToggleSave={() =>
                  handleToggleSave(detailAssessment.opportunity.id)
                }
                onSaveAttribute={handleSaveAttribute}
                onStartTracking={() =>
                  handleStartTracking(detailAssessment.opportunity.id)
                }
                onPrepareApplication={() =>
                  setApplicationTarget(detailAssessment.opportunity)
                }
                onAskAi={() => {
                  setChatOpportunityId(detailAssessment.opportunity.id);
                  setChatInitialPrompt(
                    `Check whether I can apply, explain missing documents, and guide me through the official application process for ${detailAssessment.opportunity.title}`,
                  );
                  navigateTo('chat');
                }}
                onOpenGuidance={() =>
                  setGuidanceTarget({ open: true, assessment: detailAssessment })
                }
                onBack={() => navigateTo('discover')}
              />
            ) : route.tab === 'dashboard' ? (
              <DashboardView
                assessments={assessments}
                attributes={attributes}
                currentUser={currentUser}
                sourceCount={sourcesCount}
                onNavigate={(tab) => navigateTo(tab)}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onOpenChat={(prompt) => {
                  if (prompt) setChatInitialPrompt(prompt);
                  navigateTo('chat');
                }}
                onOpenGuidanceDrawer={() =>
                  setGuidanceTarget({
                    open: true,
                    assessment: detailAssessment ?? assessments[0] ?? null,
                  })
                }
              />
            ) : route.tab === 'discover' ? (
              <OpportunityDiscovery
                assessments={assessments}
                locale={locale}
                presentationMode={presentationMode}
                savedIds={savedIds}
                recentIds={recentIds}
                profileMap={profileMap}
                documents={documents}
                sourceCount={sourcesCount}
                backendStatus={backendStatus}
                onRetryBackend={() => void syncBackendCatalog()}
                initialQuery={discoverInitialQuery}
                onToggleSave={handleToggleSave}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onStartTracking={handleStartTracking}
                onOpenGuidance={(assessment) =>
                  setGuidanceTarget({ open: true, assessment })
                }
                onSaveAttribute={handleSaveAttribute}
                onOpenChat={(prompt) => {
                  if (prompt) setChatInitialPrompt(prompt);
                  navigateTo('chat');
                }}
                onPrepareApplication={(opp) => setApplicationTarget(opp)}
                onNavigateVault={() => navigateTo('vault')}
                onOpenIntelligence={() => navigateTo('intelligence')}
              />
            ) : route.tab === 'intelligence' ? (
              <DataIntelligenceDashboard
                currentUser={currentUser}
                authToken={authToken}
              />
            ) : route.tab === 'universal' ? (
              <UniversalIntelligenceWorkspace
                locale={locale}
                attributes={attributes}
                documents={documents}
                syncSubjectId={effectiveSyncSubjectId}
                currentUser={currentUser}
                authToken={authToken}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onToast={pushToast}
              />
            ) : route.tab === 'chat' ? (
              <AiChatWorkspace
                locale={locale}
                attributes={attributes}
                documents={documents}
                assessments={assessments}
                syncSubjectId={effectiveSyncSubjectId}
                currentUser={currentUser}
                authToken={authToken}
                initialPrompt={chatInitialPrompt}
                activeOpportunityId={chatOpportunityId}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onNavigateProfile={() => navigateTo('roles')}
                onPrepareApplication={(opp) => setApplicationTarget(opp)}
                onSaveAttribute={handleSaveAttribute}
              />
            ) : route.tab === 'notifications' ? (
              <NotificationsPanel
                syncSubjectId={effectiveSyncSubjectId}
                authToken={authToken}
                assessments={assessments}
                documents={documents}
                onOpenDetail={(id) => void handleOpenDetail(id)}
              />
            ) : route.tab === 'hub' || route.tab === 'tracker' ? (
              <ContinuityHub
                roles={roles}
                intents={intents}
                activeIntentId={activeIntentId}
                documents={documents}
                reminders={reminders}
                assessments={assessments}
                smartNotifications={smartNotifications}
                submissions={applicationSubmissions}
                savedCount={savedIds.size}
                recentActivityCount={recentIds.length}
                onSelectActiveIntent={(id) =>
                  updatePreferences({ activeIntentId: id })
                }
                onAdvanceStage={handleAdvanceStage}
                onStartTracking={handleStartTracking}
                onPrepareApplication={(opp) => setApplicationTarget(opp)}
                onDismissNotification={async (cand) => {
                  const now = Date.now();
                  await db.smartNotifications.put({
                    id: `notif_${cand.opportunityId}`,
                    opportunityId: cand.opportunityId,
                    status: 'dismissed',
                    eligibilityDecision: cand.eligibilityDecision,
                    explanation: cand.explanation,
                    missingDocuments: cand.missingDocuments,
                    createdAt: now,
                    updatedAt: now,
                  });
                }}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onOpenGuidance={(assessment) =>
                  setGuidanceTarget({ open: true, assessment })
                }
                onNavigateTab={(tab) => navigateTo(tab)}
              />
            ) : route.tab === 'admin' ? (
              currentUser && currentUser.role === 'student' ? (
                <section className="glass-strip mx-auto max-w-2xl rounded-2xl p-6 text-center">
                  <Lock className="mx-auto h-8 w-8 text-[#2563EB]" aria-hidden="true" />
                  <h2 className="mt-3 text-lg font-bold text-slate-900">
                    Protected Administrative Route
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    You are signed in as a <strong>Student</strong>. Only Administrator or Authorized Data Manager accounts can access governance and verification tools.
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigateTo('dashboard')}
                      className="cursor-pointer rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Return to Dashboard
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="cursor-pointer rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      Switch Account
                    </button>
                  </div>
                </section>
              ) : (
                <AdminDashboardPanel
                  currentUser={currentUser}
                  authToken={authToken}
                  onAuthenticated={(user, token, refreshToken, expiresAt, authProvider) => {
                    setCurrentUser(user);
                    setAuthToken(token);
                    if (expiresAt) setAuthExpiresAt(expiresAt);
                    setAuthExternalError(null);
                    persistAuthSession({
                      user,
                      token,
                      refreshToken: refreshToken ?? null,
                      expiresAt: expiresAt ?? new Date(Date.now() + 3600_000).toISOString(),
                      authProvider,
                    });
                    pushToast(`Signed in as ${user.displayName}`);
                  }}
                />
              )
            ) : route.tab === 'vault' ? (
              <DocumentVaultPanel
                documents={documents}
                vaultLocked={vaultLocked}
                hasVaultKey={vaultKey !== null}
                syncSubjectId={effectiveSyncSubjectId}
                authToken={authToken}
                onUploadDocument={handleUploadDocument}
                onReadDocument={handleReadDocument}
                onDeleteDocument={handleDeleteDocument}
                onNavigatePrivacy={() => navigateTo('privacy')}
              />
            ) : route.tab === 'roles' ? (
              <RoleProfilePanel
                roles={roles}
                attributes={attributes}
                intents={intents}
                syncSubjectId={effectiveSyncSubjectId}
                authToken={authToken}
                currentUser={currentUser}
                assessments={assessments}
                onToggleRole={handleToggleRole}
                onAddCustomRole={handleAddCustomRole}
                onSaveAttribute={handleSaveAttribute}
                onClearAttribute={handleClearAttribute}
                onAddIntent={handleAddIntent}
                onToggleIntentStatus={handleToggleIntentStatus}
                onOpenDetail={(id) => void handleOpenDetail(id)}
                onOnboardingCompleted={(pct) => {
                  setNeedsOnboarding(false);
                  setOnboardingProgressPct(pct);
                  pushToast('Student profile completed! Recommendations unlocked.');
                }}
              />
            ) : route.tab === 'help' ? (
              <HelpSupportPanel
                onNavigate={(tab) => navigateTo(tab)}
                onOpenGuidanceDrawer={() =>
                  setGuidanceTarget({
                    open: true,
                    assessment: detailAssessment ?? assessments[0] ?? null,
                  })
                }
              />
            ) : (
              <PrivacyVaultPanel
                storageHealth={storageHealth}
                lockEnabled={lockEnabled}
                isUnlocked={vaultKey !== null}
                minimizedContext={minimizedContext}
                auditLogs={auditLogs}
                onEnableLock={async (pass) => {
                  const key = await enableVaultPassphraseLock(pass);
                  setVaultKey(key);
                }}
                onRotatePassphrase={async (curr, next) => {
                  const key = await changeVaultPassphrase(curr, next);
                  setVaultKey(key);
                }}
                onUnlock={async (pass) => {
                  const key = await unlockVaultWithPassphrase(pass);
                  setVaultKey(key);
                }}
                onLockNow={() => setVaultKey(null)}
                onExportBackup={(pass) =>
                  exportEncryptedStateBackup(pass, vaultKey)
                }
                onRestoreBackup={async (bundle, pass) => {
                  await restoreEncryptedStateBackup(bundle, pass, vaultKey);
                }}
              />
            )}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Bottom Navigation (Max 5 Items, Safe-Area Aware) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-[var(--color-border)] bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl shadow-[0_-6px_24px_rgb(15_23_42_/_0.06)] lg:hidden"
      >
        {mobileQuickItems.map((item) => {
          const Icon = item.icon;
          const active = route.tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active && !route.detailId ? 'page' : undefined}
              onClick={() => navigateTo(item.id)}
              className={`flex min-h-[56px] flex-1 cursor-pointer flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium ${
                active
                  ? 'text-[var(--color-primary)]'
                  : 'text-[var(--color-fg-muted)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      <Suspense fallback={null}>
        {applicationTarget !== null && (
          <ScholarshipApplicationModal
            open={applicationTarget !== null}
            opportunity={applicationTarget}
            roles={roles}
            attributes={attributes}
            intents={intents}
            documents={documents}
            consentGrants={consentGrants}
            vaultLocked={vaultLocked}
            vaultKey={vaultKey}
            locale={locale}
            presentationMode={presentationMode}
            onQuickUploadDocument={handleUploadDocument}
            onClose={() => setApplicationTarget(null)}
            onSubmissionComplete={() => pushToast('Application progress updated')}
          />
        )}

        {guidanceTarget.open && (
          <GuidanceDrawer
            open={guidanceTarget.open}
            onClose={() => setGuidanceTarget((prev) => ({ ...prev, open: false }))}
            roles={roles}
            attributes={attributes}
            intents={intents}
            documents={documents}
            assessment={guidanceTarget.assessment}
            locale={locale}
            presentationMode={presentationMode}
            vaultLocked={vaultLocked}
          />
        )}

        <UnifiedGeminiAssistantDrawer
          activeTab={route.tab}
          locale={locale}
          assessments={assessments}
          syncSubjectId={effectiveSyncSubjectId}
          authToken={authToken}
          activeOpportunityId={route.detailId ?? undefined}
          onOpenDetail={(id) => void handleOpenDetail(id)}
        />

        {authModalOpen && (
          <AuthModal
            open={authModalOpen}
            currentUser={currentUser}
            authToken={authToken}
            externalError={authExternalError}
            onClearExternalError={() => setAuthExternalError(null)}
            onClose={() => setAuthModalOpen(false)}
            onAuthenticated={(user, token, refreshToken, expiresAt, authProvider) => {
              const resolvedExpires = expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
              setCurrentUser(user);
              setAuthToken(token);
              setAuthExpiresAt(resolvedExpires);
              setAuthExternalError(null);
              persistAuthSession({
                user,
                token,
                refreshToken: refreshToken ?? null,
                expiresAt: resolvedExpires,
                authProvider,
              });
              pushToast(`Signed in as ${user.displayName}`);
            }}
            onLoggedOut={(reason) => {
              setCurrentUser(null);
              setAuthToken(null);
              setAuthExpiresAt(null);
              clearPersistedAuthSession();
              pushToast(reason ?? 'Signed out');
            }}
          />
        )}
      </Suspense>

      <ToastRegion
        toasts={toasts}
        onDismiss={(id) =>
          setToasts((prev) => prev.filter((item) => item.id !== id))
        }
      />
    </div>
  );
}
