import crypto from 'node:crypto';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { registerGlobalErrorHandler } from './app/errorHandling.js';
import { PublicResponseCache } from './app/publicResponseCache.js';
import { AuthService } from './auth/authService.js';
import {
  getMissingSupabaseEnvKeys,
  isSupabaseConfigured,
  validateGeminiEnv,
  validateGoogleOAuthEnv,
  type AppEnv,
} from './config/env.js';
import { createAiProvider } from './core/aiProvider.js';
import { AnantaCoreOrchestrator } from './core/anantaCore.js';
import { checkDatabaseHealth, type SqlDatabase } from './db/database.js';
import {
  createSupabaseAuthClient,
  probeSupabaseHealth,
  validateSupabaseEnv,
} from './db/supabaseClient.js';
import {
  AssistantChatRequestSchema,
  type AuthUser,
  DiscoveryQueryRequestSchema,
  DraftOpportunityInputSchema,
  NotificationPreferencesSchema,
} from './domain/contracts.js';
import { AutonomousScholarshipAgent } from './agents/autonomousScholarshipAgent.js';
import { EnterpriseDataIntelligenceSuite } from './agents/dataIntelligenceAgents.js';
import { SEVEN_AGENT_ROSTER, SevenAgentCoordinator, TWELVE_AGENT_ROSTER } from './agents/sevenAgentPipeline.js';
import { IngestionPipeline } from './ingestion/pipeline.js';
import {
  OFFICIAL_PORTAL_CAPABILITIES,
  OfficialSourceAdapterRegistry,
} from './ingestion/sourceAdapters.js';
import type { OfficialApiAdapter } from './execution/adapters.js';
import {
  ApplicationRepository,
  assertNoCredentialFields,
} from './repositories/applicationRepository.js';
import { DocumentVaultRepository } from './repositories/documentVaultRepository.js';
import { EducationStatisticsRepository } from './repositories/educationStatisticsRepository.js';
import { EligibilityAssessmentRepository } from './repositories/eligibilityRepository.js';
import { NotificationAndChatRepository } from './repositories/notificationAndChatRepository.js';
import { OpportunityRepository } from './repositories/opportunityRepository.js';
import { Stage9NotificationAndContinuityEngine } from './engine/stage9NotificationEngine.js';
import { detectAndSanitizePromptInjection, GeminiProvider } from './gemini/geminiProvider.js';
import {
  GeminiDocumentAnalyzer,
  GeminiEligibilityAgent,
  GeminiScholarshipResearchAgent,
} from './gemini/geminiPlatformServices.js';
import {
  STAGE6_SPECIALIZED_AGENTS,
  Stage6GeminiAgentHub,
} from './gemini/stage6SpecializedAgents.js';
import { GeminiService } from './gemini/geminiService.js';
import {
  ExecuteToolRequestSchema,
  UniversalProcessRequestSchema,
} from './gemini/schemas.js';
import {
  GEMINI_FUNCTION_DECLARATIONS,
  UNIVERSAL_DOMAIN_MODULES,
} from './gemini/toolRegistry.js';
import {
  GeminiUniversalOrchestrator,
  getHackathonSampleScenario,
} from './gemini/universalOrchestrator.js';

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function createServerApp(options: {
  db: SqlDatabase;
  env: AppEnv;
  logger?: boolean;
  officialApiAdapters?: readonly OfficialApiAdapter[];
  supabaseClient?: SupabaseClient;
  supabaseAuthClient?: SupabaseClient | null;
}): Promise<FastifyInstance> {
  const { db, env } = options;

  const app = Fastify({
    bodyLimit: 24 * 1024 * 1024,
    logger:
      options.logger === false
        ? false
        : {
            redact: [
              'req.headers.authorization',
              'req.headers["x-api-key"]',
              'req.headers["x-goog-api-key"]',
            ],
          },
  });

  registerGlobalErrorHandler(app, env.NODE_ENV === 'production');

  await app.register(helmet, {
    contentSecurityPolicy: false, // JSON API server; frontend serves HTML CSP
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  await app.register(compress, {
    global: true,
    threshold: 1024,
  });

  const publicCache = new PublicResponseCache(30_000, 64);

  const configuredOrigins = env.CORS_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOriginSet = new Set<string>(configuredOrigins);
  if (env.NODE_ENV === 'production') {
    allowedOriginSet.add('https://ananta-ai-xi.vercel.app');
  }
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const normalized = origin.trim().replace(/\/+$/, '');
      if (allowedOriginSet.has(normalized)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Sync-Subject-Id',
      'X-Admin-Token',
      'Accept',
    ],
    credentials: true,
    maxAge: 86400,
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const reqPath = req.url.split('?')[0] ?? '';
    if (
      req.method === 'GET' &&
      (reqPath === '/api/v1/opportunities' || reqPath === '/api/v1/catalog/stats')
    ) {
      if (!reply.hasHeader('cache-control')) {
        reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      }
    } else if (
      reqPath.startsWith('/api/v1/auth') ||
      reqPath.startsWith('/api/v1/documents') ||
      reqPath.startsWith('/api/v1/student') ||
      reqPath.startsWith('/api/v1/applications') ||
      reqPath.startsWith('/api/v1/continuity') ||
      reqPath.startsWith('/api/v1/onboarding') ||
      reqPath.startsWith('/api/v1/notifications') ||
      reqPath.startsWith('/api/v1/admin')
    ) {
      reply.header('Cache-Control', 'no-store, private');
      reply.header('Pragma', 'no-cache');
    }
    return payload;
  });

  const repo = new OpportunityRepository(db);
  const appRepo = new ApplicationRepository(db, options.officialApiAdapters ?? []);
  const statsRepo = new EducationStatisticsRepository(db);
  const eligibilityRepo = new EligibilityAssessmentRepository(db);
  const notifChatRepo = new NotificationAndChatRepository(db);
  const resolvedSupabaseAuthClient =
    options.supabaseAuthClient !== undefined
      ? options.supabaseAuthClient
      : createSupabaseAuthClient(env);
  const authService = new AuthService(db, env.AUTH_SECRET, {
    supabaseAdmin: options.supabaseClient ?? null,
    supabasePublic: resolvedSupabaseAuthClient,
    supabaseUrl: env.SUPABASE_URL,
    googleRedirectUri: env.GOOGLE_REDIRECT_URI,
    corsOrigin: env.CORS_ORIGIN,
    nodeEnv: env.NODE_ENV,
  });
  const pipeline = new IngestionPipeline(db);
  const intelligenceSuite = new EnterpriseDataIntelligenceSuite(db);
  const autonomousAgent = new AutonomousScholarshipAgent(db);
  const geminiProvider = new GeminiProvider(db, env);
  const geminiService = new GeminiService(db, env);
  const geminiDocAnalyzer = new GeminiDocumentAnalyzer(geminiProvider);
  const vaultRepo = new DocumentVaultRepository(db, {
    supabaseAdmin: options.supabaseClient ?? null,
    signingSecret: env.AUTH_SECRET,
  });
  const stage9Engine = new Stage9NotificationAndContinuityEngine(db, env);
  const geminiResearchAgent = new GeminiScholarshipResearchAgent(db, geminiProvider, geminiService);
  const geminiEligibilityAgent = new GeminiEligibilityAgent(db, geminiProvider);
  const stage6Hub = new Stage6GeminiAgentHub(db, geminiProvider);
  const aiProvider = createAiProvider(env, geminiProvider);
  const core = new AnantaCoreOrchestrator(db, aiProvider, {
    aiTimeoutMs: env.AI_TIMEOUT_MS,
    geminiProvider,
  });
  const universalOrchestrator = new GeminiUniversalOrchestrator(db, geminiService);
  const sevenAgentCoordinator = new SevenAgentCoordinator(db, env);

  const extractBearer = (req: FastifyRequest): string => {
    const authHeader = req.headers.authorization ?? '';
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  };

  const resolveOptionalUser = async (req: FastifyRequest): Promise<AuthUser | null> => {
    const token = extractBearer(req);
    if (!token) return null;
    const localUser = await authService.verifyToken(token);
    if (localUser) return localUser;
    if (options.supabaseClient) {
      return authService.verifySupabaseBearer(token, options.supabaseClient);
    }
    return null;
  };

  const requireUser = async (req: FastifyRequest, reply: FastifyReply): Promise<AuthUser | void> => {
    const user = await resolveOptionalUser(req);
    if (!user) {
      return reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Valid user session bearer token required.',
      });
    }
    (req as FastifyRequest & { authUser?: AuthUser }).authUser = user;
  };

  const requireRoles = (allowedRoles: readonly ('admin' | 'data_manager')[]) => {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      const bearer = extractBearer(req);
      const expected = env.ADMIN_API_TOKEN.trim();
      if (expected.length >= 16 && constantTimeTokenMatch(bearer, expected)) {
        return;
      }

      const user = await resolveOptionalUser(req);
      if (!user) {
        return reply.code(401).send({
          error: 'UNAUTHORIZED',
          message: 'Valid authorized role session or admin bearer token required.',
        });
      }
      if (user.role === 'admin' || allowedRoles.includes(user.role as 'admin' | 'data_manager')) {
        (req as FastifyRequest & { authUser?: AuthUser }).authUser = user;
        return;
      }

      return reply.code(403).send({
        error: 'FORBIDDEN_ROLE',
        message: 'This operation requires institutional administrator or authorized data-manager privileges.',
      });
    };
  };

  const requireAdmin = requireRoles(['admin']);
  const requireDataManagerOrAdmin = requireRoles(['admin', 'data_manager']);

  app.get('/api/v1/health', async (req, reply) => {
    const query = req.query as { probe?: string } | undefined;
    const shouldProbeSupabase = query?.probe === 'supabase';
    const dbHealth = await checkDatabaseHealth(db);
    if (!dbHealth.ok) {
      return reply.code(503).send({
        status: 'degraded',
        service: 'ananta-ai-server',
        dbDriver: db.driver,
        dbLatencyMs: dbHealth.latencyMs,
        dbError: dbHealth.error,
        supabaseConfigured: isSupabaseConfigured(env),
        geminiConfigured: geminiService.isConfigured(),
        timestamp: new Date().toISOString(),
      });
    }
    const [countRes, verifiedRes, statsRes, supabaseProbe] = await Promise.all([
      db.query<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM opportunities WHERE verification_status <> 'rejected' AND archived_duplicate_of IS NULL`,
      ),
      db.query<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM opportunities WHERE verification_status = 'officially_verified' AND archived_duplicate_of IS NULL`,
      ),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM education_statistics'),
      shouldProbeSupabase && options.supabaseClient
        ? probeSupabaseHealth(options.supabaseClient)
        : Promise.resolve(null),
    ]);
    return {
      status: 'ok',
      service: 'ananta-ai-server',
      dbDriver: db.driver,
      remotePostgresConnected: db.driver === 'pg',
      dbLatencyMs: dbHealth.latencyMs,
      migrationsApplied: dbHealth.migrationsApplied,
      rlsEnabledTablesCount: dbHealth.rlsEnabledTablesCount,
      rlsPoliciesCount: dbHealth.rlsPoliciesCount,
      requiredModulesTotal: dbHealth.requiredModulesTotal,
      requiredModulesPresent: dbHealth.requiredModulesPresent,
      missingModules: dbHealth.missingModules,
      supabaseConfigured:
        Boolean(options.supabaseClient) ||
        isSupabaseConfigured(env) ||
        validateSupabaseEnv(env).valid,
      supabaseClientInitialized: Boolean(options.supabaseClient),
      supabaseAuthInitialized: Boolean(resolvedSupabaseAuthClient),
      missingEnvVars: getMissingSupabaseEnvKeys(env),
      authCapabilities: authService.getAuthCapabilities(),
      ...(supabaseProbe ? { supabaseProbe } : {}),
      geminiConfigured: geminiService.isConfigured(),
      geminiModel: geminiService.model,
      geminiLiveModel: geminiService.liveModel,
      aiProvider: aiProvider.providerId,
      aiProviderMode: env.AI_PROVIDER_MODE,
      fallbackProvider: 'deterministic_only',
      catalogCount: Number(countRes.rows[0]?.cnt ?? 0),
      catalogVerifiedCount: Number(verifiedRes.rows[0]?.cnt ?? 0),
      educationStatsCount: Number(statsRes.rows[0]?.cnt ?? 0),
      emailAlertsConfigured: Boolean(env.SMTP_HOST.trim() && env.SMTP_FROM.trim()),
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/v1/health/supabase', async () => {
    const dbHealth = await checkDatabaseHealth(db);
    const supabaseProbe = options.supabaseClient
      ? await probeSupabaseHealth(options.supabaseClient)
      : null;
    const oauthStatus = validateGoogleOAuthEnv(env);
    return {
      ok: dbHealth.ok && db.driver === 'pg' && Boolean(supabaseProbe?.reachable),
      dbDriver: db.driver,
      remotePostgresConnected: db.driver === 'pg',
      databaseUrlConfigured: Boolean(env.DATABASE_URL.trim()),
      supabaseUrlConfigured: Boolean(env.SUPABASE_URL.trim()),
      supabaseAnonKeyConfigured: Boolean(env.SUPABASE_ANON_KEY.trim()),
      supabaseServiceRoleConfigured: Boolean(env.SUPABASE_SERVICE_ROLE_KEY.trim()),
      supabaseAdminClientInitialized: Boolean(options.supabaseClient),
      supabaseAuthClientInitialized: Boolean(resolvedSupabaseAuthClient),
      migrationsApplied: dbHealth.migrationsApplied,
      rlsEnabledTablesCount: dbHealth.rlsEnabledTablesCount,
      rlsPoliciesCount: dbHealth.rlsPoliciesCount,
      requiredModulesTotal: dbHealth.requiredModulesTotal,
      requiredModulesPresent: dbHealth.requiredModulesPresent,
      missingModules: dbHealth.missingModules,
      googleOAuth: {
        configured: oauthStatus.configured,
        supabaseOAuthReady: oauthStatus.supabaseOAuthReady,
        redirectUriConfigured: Boolean((env.GOOGLE_REDIRECT_URI ?? '').trim()),
      },
      authCapabilities: authService.getAuthCapabilities(),
      missingEnvVars: getMissingSupabaseEnvKeys(env),
      supabaseProbe,
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/api/v1/health/production-readiness', async () => {
    const dbHealth = await checkDatabaseHealth(db);
    const oauthStatus = validateGoogleOAuthEnv(env);
    const [oppStatsRes, retentionRes] = await Promise.all([
      db.query<{
        total: string | number;
        verified: string | number;
        verified_govt: string | number;
        verified_private: string | number;
        unverified: string | number;
        closed_or_expired: string | number;
        active_count: string | number;
        https_urls: string | number;
      }>(
        `SELECT
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE verification_status = 'officially_verified') AS verified,
           COUNT(*) FILTER (WHERE verification_status = 'officially_verified' AND sector = 'government') AS verified_govt,
           COUNT(*) FILTER (WHERE verification_status = 'officially_verified' AND sector = 'private') AS verified_private,
           COUNT(*) FILTER (WHERE verification_status = 'awaiting_verification') AS unverified,
           COUNT(*) FILTER (WHERE verification_status = 'expired' OR application_status IN ('closed','expired')) AS closed_or_expired,
           COUNT(*) FILTER (WHERE verification_status IN ('officially_verified','awaiting_verification') AND (application_status IS NULL OR application_status NOT IN ('closed','expired'))) AS active_count,
           COUNT(*) FILTER (WHERE canonical_source_url LIKE 'https://%') AS https_urls
         FROM opportunities`,
      ),
      db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM data_retention_policies'),
    ]);

    const row = oppStatsRes.rows[0];
    return {
      readyForLocalLaunch:
        dbHealth.ok &&
        dbHealth.rlsEnabledTablesCount >= 40 &&
        Number(row?.verified ?? 0) >= 500,
      readyForManagedRemoteProduction:
        dbHealth.ok &&
        db.driver === 'pg' &&
        env.ADMIN_API_TOKEN.trim().length >= 32 &&
        env.AUTH_SECRET.trim().length >= 32 &&
        Boolean(env.GOOGLE_REDIRECT_URI.trim()) &&
        env.CORS_ORIGIN.split(',').some((o) => o.trim().startsWith('https://')),
      database: dbHealth,
      security: {
        helmetEnabled: true,
        rateLimitEnabled: true,
        adminTokenConfigured: env.ADMIN_API_TOKEN.trim().length >= 32,
        authSecretConfigured: env.AUTH_SECRET.trim().length >= 32,
        corsHttpsConfigured: env.CORS_ORIGIN.split(',').some((o) => o.trim().startsWith('https://')),
        retentionPoliciesCount: Number(retentionRes.rows[0]?.cnt ?? 0),
      },
      integrations: {
        supabaseConfigured: isSupabaseConfigured(env),
        geminiConfigured: geminiService.isConfigured(),
        aiProvider: aiProvider.providerId,
        aiProviderMode: env.AI_PROVIDER_MODE,
        googleOAuthConfigured: oauthStatus.configured,
        googleOAuthRedirectConfigured: Boolean(env.GOOGLE_REDIRECT_URI.trim()),
        smtpConfigured: Boolean(env.SMTP_HOST.trim() && env.SMTP_FROM.trim()),
      },
      catalog: {
        total: Number(row?.total ?? 0),
        verified: Number(row?.verified ?? 0),
        verifiedGovt: Number(row?.verified_govt ?? 0),
        verifiedPrivate: Number(row?.verified_private ?? 0),
        unverified: Number(row?.unverified ?? 0),
        activeCount: Number(row?.active_count ?? 0),
        closedOrExpired: Number(row?.closed_or_expired ?? 0),
        httpsOfficialUrls: Number(row?.https_urls ?? 0),
      },
      timestamp: new Date().toISOString(),
    };
  });

  const normalizePayloadKey = (key: string): string =>
    key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

  const FORBIDDEN_PRIVILEGED_PROFILE_KEYS = new Set([
    'role',
    'roles',
    'userrole',
    'adminrole',
    'permissions',
    'permission',
    'scopes',
    'scope',
    'grants',
    'accountstatus',
    'status',
    'isadmin',
    'admin',
    'issuperadmin',
    'superadmin',
    'issuperuser',
    'superuser',
    'emailverified',
    'verified',
    'isverified',
    'accesslevel',
    'privilegelevel',
    'privilege',
    'privileges',
    'privileged',
    'claims',
    'appmetadata',
    'sessionrevokedbefore',
    'authprovider',
    'lastoauthprovider',
    'userid',
    'ownerid',
    'supabaseuserid',
    'profileid',
    'syncsubjectid',
  ]);

  const findPrivilegedFieldInPayload = (
    payload: unknown,
    opts?: { allowStudentRole?: boolean; allowTopLevelSyncSubjectId?: boolean },
    depth = 0,
  ): string | null => {
    if (!payload || typeof payload !== 'object' || depth > 4) {
      return null;
    }
    if (Array.isArray(payload)) {
      for (const item of payload) {
        const nested = findPrivilegedFieldInPayload(item, opts, depth + 1);
        if (nested) return nested;
      }
      return null;
    }
    for (const [key, val] of Object.entries(payload as Record<string, unknown>)) {
      const normalized = normalizePayloadKey(key);
      if (FORBIDDEN_PRIVILEGED_PROFILE_KEYS.has(normalized)) {
        if (opts?.allowStudentRole && normalized === 'role' && val === 'student') {
          continue;
        }
        // Only exact camelCase top-level `syncSubjectId` is tolerated (and still verified against session ownership)
        // for existing frontend onboarding client payloads; `sync_subject_id` and nested ownership IDs are rejected.
        if (
          opts?.allowTopLevelSyncSubjectId &&
          depth === 0 &&
          key === 'syncSubjectId'
        ) {
          continue;
        }
        return key;
      }
      if (val && typeof val === 'object') {
        const nested = findPrivilegedFieldInPayload(val, opts, depth + 1);
        if (nested) return nested;
      }
    }
    return null;
  };

  // Authentication & Session Routes (RBAC)
  const RegisterSchema = z.object({
    email: z.string().email().max(160),
    password: z.string().min(8).max(128),
    displayName: z.string().min(2).max(100),
    redirectTo: z.string().url().max(400).optional(),
    role: z.string().max(40).optional(),
    acceptedTermsAndPrivacy: z.boolean().optional(),
  });

  app.post(
    '/api/v1/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const privilegedRegisterField = findPrivilegedFieldInPayload(req.body, {
        allowStudentRole: true,
      });
      if (privilegedRegisterField) {
        return reply.code(403).send({
          error: 'PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN',
          message: 'Public users cannot register themselves with privileged roles, permissions, or account status.',
        });
      }
      const parsed = RegisterSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_REGISTRATION', issues: parsed.error.issues });
      }
      if (parsed.data.role && parsed.data.role !== 'student') {
        return reply.code(403).send({
          error: 'PRIVILEGED_ROLE_REGISTRATION_FORBIDDEN',
          message: 'Public users cannot register themselves as administrators or data managers.',
        });
      }
      try {
        const result = await authService.register({
          email: parsed.data.email,
          password: parsed.data.password,
          displayName: parsed.data.displayName,
          redirectTo: parsed.data.redirectTo,
          acceptedTermsAndPrivacy: parsed.data.acceptedTermsAndPrivacy,
        });
        return reply.code(201).send(result);
      } catch (err) {
        if (err instanceof Error && err.message === 'EMAIL_ALREADY_REGISTERED') {
          return reply.code(409).send({
            error: 'EMAIL_ALREADY_REGISTERED',
            message: 'An account with this email already exists.',
          });
        }
        if (err instanceof Error && err.message === 'PRODUCTION_SUPABASE_AUTH_NOT_CONFIGURED') {
          return reply.code(503).send({
            error: 'SUPABASE_AUTH_NOT_CONFIGURED',
            message: 'Supabase Auth public configuration is required in production.',
          });
        }
        if (err instanceof Error && err.message.startsWith('SUPABASE_SIGNUP_FAILED:')) {
          return reply.code(400).send({
            error: 'SUPABASE_SIGNUP_FAILED',
            message: err.message.replace('SUPABASE_SIGNUP_FAILED:', '').trim(),
          });
        }
        throw err;
      }
    },
  );

  const LoginSchema = z.object({
    email: z.string().email().max(160),
    password: z.string().min(1).max(128),
  });

  app.post(
    '/api/v1/auth/login',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = LoginSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_LOGIN_INPUT' });
      }
      try {
        return await authService.login(parsed.data);
      } catch (err) {
        if (err instanceof Error && err.message === 'PRODUCTION_SUPABASE_AUTH_NOT_CONFIGURED') {
          return reply.code(503).send({
            error: 'SUPABASE_AUTH_NOT_CONFIGURED',
            message: 'Supabase Auth public configuration is required in production.',
          });
        }
        return reply.code(401).send({
          error: 'INVALID_CREDENTIALS',
          message: 'Incorrect email or password.',
        });
      }
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z.object({ refreshToken: z.string().min(10).max(2048) }).safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_REFRESH_TOKEN' });
      }
      const refreshed = await authService.refreshSession(parsed.data.refreshToken);
      if (!refreshed) {
        return reply.code(401).send({ error: 'REFRESH_FAILED', message: 'Session could not be refreshed.' });
      }
      return refreshed;
    },
  );

  app.post('/api/v1/auth/logout', async (req) => {
    const token = extractBearer(req);
    if (token) {
      await authService.logout(token);
    }
    return { loggedOut: true };
  });

  app.post('/api/v1/auth/logout-all', { preHandler: requireUser }, async (req) => {
    const user = (req as FastifyRequest & { authUser?: AuthUser }).authUser!;
    const token = extractBearer(req);
    return authService.logoutAll(user.userId, token);
  });

  app.delete('/api/v1/auth/account', { preHandler: requireUser }, async (req, reply) => {
    const user = (req as FastifyRequest & { authUser?: AuthUser }).authUser!;
    const parsed = z
      .object({
        confirmPhrase: z.string().trim(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success || parsed.data.confirmPhrase !== 'DELETE MY ACCOUNT') {
      return reply.code(400).send({
        error: 'CONFIRMATION_PHRASE_REQUIRED',
        message: 'Type DELETE MY ACCOUNT to permanently delete your account and student records.',
      });
    }
    const token = extractBearer(req);
    if (token) {
      await authService.logout(token);
    }
    return authService.deleteAccount(user.userId);
  });

  app.post(
    '/api/v1/admin/users/:userId/role',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const idParsed = z.string().uuid().safeParse((req.params as { userId: string }).userId);
      const bodyParsed = z
        .object({ role: z.enum(['student', 'admin', 'data_manager']) })
        .safeParse(req.body ?? {});
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: 'INVALID_ROLE_ASSIGNMENT' });
      }
      try {
        const updated = await authService.assignUserRole(idParsed.data, bodyParsed.data.role);
        return { updated: true, user: updated };
      } catch (err) {
        return reply.code(404).send({
          error: 'USER_NOT_FOUND',
          message: err instanceof Error ? err.message : 'User not found.',
        });
      }
    },
  );

  app.get('/api/v1/auth/me', { preHandler: requireUser }, async (req) => {
    const user = (req as FastifyRequest & { authUser?: AuthUser }).authUser!;
    return { user, authCapabilities: authService.getAuthCapabilities() };
  });

  app.post('/api/v1/auth/change-password', { preHandler: requireUser }, async (req, reply) => {
    const user = (req as FastifyRequest & { authUser?: AuthUser }).authUser!;
    const parsed = z.object({ newPassword: z.string().min(8).max(128) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_NEW_PASSWORD', issues: parsed.error.issues });
    }
    const ok = await authService.updatePasswordForAuthenticatedUser(user.userId, parsed.data.newPassword);
    return { updated: ok };
  });

  app.post('/api/v1/auth/request-verification', { preHandler: requireUser }, async (req) => {
    const user = (req as FastifyRequest & { authUser?: AuthUser }).authUser!;
    const out = await authService.createEmailVerificationToken(user.userId);
    return {
      sent: true,
      email: out.email,
      alreadyVerified: out.alreadyVerified,
      // Token returned in local/non-SMTP mode so automated tests & local dev verify cleanly
      ...(env.SMTP_HOST.trim() ? {} : { verificationTokenPreview: out.verificationToken }),
    };
  });

  app.post('/api/v1/auth/verify-email', async (req, reply) => {
    const parsed = z.object({ verificationToken: z.string().min(12).max(128) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_VERIFICATION_TOKEN' });
    }
    const result = await authService.verifyEmailWithToken(parsed.data.verificationToken);
    if (!result.verified) {
      return reply.code(400).send({ error: 'VERIFICATION_TOKEN_INVALID_OR_EXPIRED' });
    }
    return { verified: true, email: result.email };
  });

  app.post(
    '/api/v1/auth/request-reset',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z.object({ email: z.string().email().max(160) }).safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_EMAIL' });
      }
      const res = await authService.requestPasswordReset(parsed.data.email);
      return {
        accepted: res.accepted,
        expiresAt: res.expiresAt,
        ...(env.SMTP_HOST.trim() || !res.resetToken ? {} : { resetTokenPreview: res.resetToken }),
      };
    },
  );

  app.post(
    '/api/v1/auth/reset-password',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          email: z.string().email().max(160),
          resetToken: z.string().min(12).max(128),
          newPassword: z.string().min(8).max(128),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_RESET_PAYLOAD', issues: parsed.error.issues });
      }
      const ok = await authService.resetPasswordWithToken(parsed.data);
      if (!ok) {
        return reply.code(400).send({ error: 'RESET_TOKEN_INVALID_OR_EXPIRED' });
      }
      return { reset: true };
    },
  );

  const DocumentReadinessValueSchema = z.enum(['ready', 'in_progress', 'not_started', 'not_applicable']);

  const computeProfileCompletionPercent = (p: {
    fullName?: string | null;
    dateOfBirth?: string | null;
    age?: number | null;
    stateCode?: string | null;
    domicileState?: string | null;
    district?: string | null;
    preferredLanguage?: string | null;
    educationLevel?: string | null;
    institutionName?: string | null;
    courseType?: string | null;
    courseName?: string | null;
    academicYear?: string | null;
    boardOrUniversity?: string | null;
    academicScorePercent?: number | null;
    familyIncomeRange?: string | null;
    annualHouseholdIncomeInr?: number | null;
    familyCircumstances?: string[];
    socialCategory?: string | null;
    eligibilityCategories?: string[];
    scholarshipInterests?: string[];
    documentReadiness?: Record<string, string>;
    consentGranted?: boolean;
    dataProcessingConsent?: boolean;
    isMinor?: boolean;
    guardianConsentGranted?: boolean;
  }): number => {
    let score = 0;
    if (p.fullName?.trim()) score += 5;
    if (p.dateOfBirth || p.age) score += 5;
    if (p.stateCode?.trim() || p.domicileState?.trim()) score += 5;
    if (p.district?.trim()) score += 3;
    if (p.preferredLanguage?.trim()) score += 2;

    if (p.educationLevel?.trim()) score += 8;
    if (p.institutionName?.trim()) score += 5;
    if (p.courseType?.trim() || p.courseName?.trim()) score += 6;
    if (p.academicYear?.trim()) score += 3;
    if (p.boardOrUniversity?.trim() || p.academicScorePercent !== null && p.academicScorePercent !== undefined) score += 3;

    if (p.familyIncomeRange?.trim() || (p.annualHouseholdIncomeInr !== null && p.annualHouseholdIncomeInr !== undefined)) score += 10;
    if (
      (p.familyCircumstances && p.familyCircumstances.length > 0) ||
      p.socialCategory?.trim() ||
      (p.eligibilityCategories && p.eligibilityCategories.length > 0)
    ) {
      score += 10;
    }

    if (p.scholarshipInterests && p.scholarshipInterests.length > 0) score += 15;
    if (p.documentReadiness && Object.keys(p.documentReadiness).length > 0) score += 10;

    const legalOk = Boolean(p.consentGranted && (p.dataProcessingConsent ?? p.consentGranted));
    const minorOk = !p.isMinor || Boolean(p.guardianConsentGranted);
    if (legalOk && minorOk) score += 10;

    return Math.min(100, Math.max(0, score));
  };

  const OnboardingPayloadSchema = z.object({
    syncSubjectId: z.string().uuid().optional(),
    step: z.number().int().min(1).max(6).default(1),
    markComplete: z.boolean().default(false),
    consentGranted: z.boolean().default(false),
    dataProcessingConsent: z.boolean().optional(),
    aiAssistanceConsent: z.boolean().optional(),
    documentProcessingConsent: z.boolean().optional(),
    guardianConsentGranted: z.boolean().default(false),
    guardianRelation: z.enum(['parent', 'legal_guardian', 'institution_warden']).nullable().optional(),
    guardianOccupation: z.string().max(100).nullable().optional(),
    familyMembersCount: z.number().int().min(1).max(30).nullable().optional(),
    familyCircumstances: z.array(z.string().max(48)).max(12).optional(),
    fullName: z.string().min(1).max(120).nullable().optional(),
    email: z.string().email().max(160).nullable().optional(),
    contactPhone: z
      .string()
      .regex(/^\+?[0-9\s-]{8,18}$/, 'Enter a valid phone number or leave blank')
      .nullable()
      .optional(),
    preferredLanguage: z.enum(['en', 'ta', 'hi']).optional(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    age: z.number().int().min(5).max(100).nullable().optional(),
    stateCode: z.string().max(16).nullable().optional(),
    domicileState: z.string().max(32).nullable().optional(),
    district: z.string().max(80).nullable().optional(),
    educationLevel: z.string().max(48).nullable().optional(),
    courseType: z.string().max(48).nullable().optional(),
    courseName: z.string().max(120).nullable().optional(),
    academicYear: z.string().max(48).nullable().optional(),
    boardOrUniversity: z.string().max(140).nullable().optional(),
    institutionName: z.string().max(160).nullable().optional(),
    academicScorePercent: z.number().min(0).max(100).nullable().optional(),
    annualHouseholdIncomeInr: z.number().int().min(0).max(50000000).nullable().optional(),
    familyIncomeRange: z.string().max(64).nullable().optional(),
    socialCategory: z.string().max(32).nullable().optional(),
    eligibilityCategories: z.array(z.string().max(48)).max(15).optional(),
    scholarshipInterests: z.array(z.string().max(64)).max(15).optional(),
    documentReadiness: z.record(z.string(), DocumentReadinessValueSchema).optional(),
    gender: z.string().max(24).nullable().optional(),
    disabilityStatus: z.boolean().nullable().optional(),
    disabilityPercent: z.number().int().min(0).max(100).nullable().optional(),
    disabilityType: z.string().max(80).nullable().optional(),
  });

  const extractStringField = (obj: unknown, key: string): string | null => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const val = (obj as Record<string, unknown>)[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
  };

  const resolveAuthenticatedProfileOwner = async (
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ user: AuthUser; userId: string; syncSubjectId: string } | null> => {
    const user = await resolveOptionalUser(req);
    if (!user) {
      void reply.code(401).send({
        error: 'SESSION_AUTH_REQUIRED',
        message: 'Authenticated bearer session is required.',
      });
      return null;
    }

    const params = req.params as Record<string, unknown> | undefined;
    const query = req.query as Record<string, unknown> | undefined;
    const headerSubjectRaw = req.headers['x-sync-subject-id'];
    const headerSubject =
      typeof headerSubjectRaw === 'string' && headerSubjectRaw.trim().length > 0
        ? headerSubjectRaw.trim()
        : null;

    if (headerSubject && headerSubject !== user.syncSubjectId) {
      void reply.code(403).send({
        error: 'FORBIDDEN_PROFILE_ACCESS',
        message: 'Authenticated students can only read or modify their own profile.',
      });
      return null;
    }

    const paramSubjectId = extractStringField(params, 'subjectId');
    if (paramSubjectId && paramSubjectId !== user.syncSubjectId) {
      void reply.code(403).send({
        error: 'FORBIDDEN_PROFILE_ACCESS',
        message: 'Authenticated students can only read or modify their own profile.',
      });
      return null;
    }

    const subjectCandidates = [
      extractStringField(params, 'syncSubjectId'),
      extractStringField(query, 'syncSubjectId'),
      extractStringField(query, 'sync_subject_id'),
      extractStringField(req.body, 'syncSubjectId'),
      extractStringField(req.body, 'sync_subject_id'),
    ];
    for (const candidate of subjectCandidates) {
      if (candidate && candidate !== user.syncSubjectId) {
        void reply.code(403).send({
          error: 'FORBIDDEN_PROFILE_ACCESS',
          message: 'Authenticated students can only read or modify their own profile.',
        });
        return null;
      }
    }

    const userCandidates = [
      extractStringField(params, 'userId'),
      extractStringField(query, 'userId'),
      extractStringField(query, 'user_id'),
      extractStringField(query, 'ownerId'),
      extractStringField(query, 'owner_id'),
      extractStringField(req.body, 'userId'),
      extractStringField(req.body, 'user_id'),
      extractStringField(req.body, 'ownerId'),
      extractStringField(req.body, 'owner_id'),
      extractStringField(req.body, 'supabaseUserId'),
      extractStringField(req.body, 'supabase_user_id'),
    ];
    for (const candidate of userCandidates) {
      if (candidate && candidate !== user.userId) {
        void reply.code(403).send({
          error: 'FORBIDDEN_PROFILE_ACCESS',
          message: 'Authenticated students can only read or modify their own profile.',
        });
        return null;
      }
    }

    // Ownership identity comes strictly from the verified server-side session token.
    return {
      user,
      userId: user.userId,
      syncSubjectId: user.syncSubjectId,
    };
  };

  type StudentProfileRow = {
    sync_subject_id: string;
    full_name: string | null;
    email: string | null;
    date_of_birth: string | Date | null;
    age: number | null;
    state_code: string | null;
    domicile_state: string | null;
    district: string | null;
    annual_household_income_inr: string | number | null;
    family_income_range: string | null;
    education_level: string | null;
    course_type: string | null;
    course_name: string | null;
    institution_name: string | null;
    social_category: string | null;
    eligibility_categories: string[] | null;
    scholarship_interests: string[] | null;
    gender: string | null;
    academic_score_percent: string | number | null;
    disability_status: boolean | null;
    disability_percent: number | null;
    disability_type: string | null;
    consent_granted: boolean;
    is_minor: boolean | null;
    guardian_consent_granted: boolean | null;
    guardian_consent_at: string | Date | null;
    guardian_relation: string | null;
    guardian_occupation: string | null;
    family_members_count: number | null;
    preferred_language: string | null;
    contact_phone: string | null;
    academic_year: string | null;
    board_or_university: string | null;
    family_circumstances: string[] | null;
    document_readiness: Record<string, string> | string | null;
    data_processing_consent: boolean | null;
    ai_assistance_consent: boolean | null;
    document_processing_consent: boolean | null;
    profile_completion_percent: number | null;
    onboarding_step: number;
    onboarding_completed: boolean;
    updated_at: string | Date;
  };

  const handleReadStudentProfile = async (req: FastifyRequest, reply: FastifyReply) => {
    const owner = await resolveAuthenticatedProfileOwner(req, reply);
    if (!owner) return;

    const subjectId = owner.syncSubjectId;
    const res = await db.withRlsContext(
      { role: 'authenticated', syncSubjectId: owner.syncSubjectId, userId: owner.userId },
      async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        return tx.query<StudentProfileRow>(
          `SELECT * FROM student_profiles WHERE sync_subject_id = $1 LIMIT 1`,
          [subjectId],
        );
      },
    );
    const r = res.rows[0];
    if (!r) {
      return { profile: null, syncSubjectId: subjectId };
    }
    const parsedDocReadiness =
      typeof r.document_readiness === 'string'
        ? (JSON.parse(r.document_readiness) as Record<string, string>)
        : (r.document_readiness ?? {});
    const formattedDob = r.date_of_birth
      ? new Date(r.date_of_birth).toISOString().slice(0, 10)
      : null;
    const eligibilityCats = Array.isArray(r.eligibility_categories) ? r.eligibility_categories : [];
    const interestsList = Array.isArray(r.scholarship_interests) ? r.scholarship_interests : [];
    const familyCircs = Array.isArray(r.family_circumstances) ? r.family_circumstances : [];
    const computedCompletion =
      typeof r.profile_completion_percent === 'number' && r.profile_completion_percent > 0
        ? r.profile_completion_percent
        : computeProfileCompletionPercent({
            fullName: r.full_name,
            dateOfBirth: formattedDob,
            age: r.age,
            stateCode: r.state_code,
            domicileState: r.domicile_state,
            district: r.district,
            preferredLanguage: r.preferred_language,
            educationLevel: r.education_level,
            institutionName: r.institution_name,
            courseType: r.course_type,
            courseName: r.course_name,
            academicYear: r.academic_year,
            boardOrUniversity: r.board_or_university,
            academicScorePercent:
              r.academic_score_percent !== null ? Number(r.academic_score_percent) : null,
            familyIncomeRange: r.family_income_range,
            annualHouseholdIncomeInr:
              r.annual_household_income_inr !== null ? Number(r.annual_household_income_inr) : null,
            familyCircumstances: familyCircs,
            socialCategory: r.social_category,
            eligibilityCategories: eligibilityCats,
            scholarshipInterests: interestsList,
            documentReadiness: parsedDocReadiness,
            consentGranted: r.consent_granted,
            dataProcessingConsent: Boolean(r.data_processing_consent ?? r.consent_granted),
            isMinor: Boolean(r.is_minor),
            guardianConsentGranted: Boolean(r.guardian_consent_granted),
          });
    return {
      syncSubjectId: r.sync_subject_id,
      profile: {
        fullName: r.full_name,
        email: r.email,
        contactPhone: r.contact_phone,
        preferredLanguage: (r.preferred_language as 'en' | 'ta' | 'hi') ?? 'en',
        dateOfBirth: formattedDob,
        age: r.age,
        stateCode: r.state_code,
        domicileState: r.domicile_state,
        district: r.district,
        annualHouseholdIncomeInr: r.annual_household_income_inr !== null ? Number(r.annual_household_income_inr) : null,
        familyIncomeRange: r.family_income_range,
        educationLevel: r.education_level,
        courseType: r.course_type,
        courseName: r.course_name,
        academicYear: r.academic_year,
        boardOrUniversity: r.board_or_university,
        institutionName: r.institution_name,
        socialCategory: r.social_category,
        eligibilityCategories: eligibilityCats,
        scholarshipInterests: interestsList,
        familyCircumstances: familyCircs,
        documentReadiness: parsedDocReadiness,
        gender: r.gender,
        academicScorePercent: r.academic_score_percent !== null ? Number(r.academic_score_percent) : null,
        disabilityStatus: r.disability_status,
        disabilityPercent: r.disability_percent,
        disabilityType: r.disability_type,
        consentGranted: r.consent_granted,
        dataProcessingConsent: Boolean(r.data_processing_consent ?? r.consent_granted),
        aiAssistanceConsent: Boolean(r.ai_assistance_consent),
        documentProcessingConsent: Boolean(r.document_processing_consent),
        isMinor: Boolean(r.is_minor),
        guardianConsentGranted: Boolean(r.guardian_consent_granted),
        guardianConsentAt: r.guardian_consent_at
          ? new Date(r.guardian_consent_at).toISOString()
          : null,
        guardianRelation: r.guardian_relation,
        guardianOccupation: r.guardian_occupation,
        familyMembersCount: r.family_members_count,
        profileCompletionPercent: computedCompletion,
        onboardingStep: r.onboarding_step,
        onboardingCompleted: r.onboarding_completed,
        updatedAt: new Date(r.updated_at).toISOString(),
      },
    };
  };

  app.get('/api/v1/student/profile', handleReadStudentProfile);
  app.get('/api/v1/student/profile/:subjectId', handleReadStudentProfile);

  const handleUpsertStudentProfile = async (req: FastifyRequest, reply: FastifyReply) => {
    const owner = await resolveAuthenticatedProfileOwner(req, reply);
    if (!owner) return;

    const privilegedField = findPrivilegedFieldInPayload(req.body, {
      allowTopLevelSyncSubjectId: true,
    });
    if (privilegedField) {
      return reply.code(403).send({
        error: 'PRIVILEGED_FIELD_MODIFICATION_FORBIDDEN',
        message: 'Students cannot modify privileged fields including role, permissions, ownership identifiers, or account status.',
      });
    }

    const parsed = OnboardingPayloadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_ONBOARDING_INPUT', issues: parsed.error.issues });
    }
    const subjectId = owner.syncSubjectId;

    const d = parsed.data;
    const rawBodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const explicitConsentFalse = rawBodyObj.consentGranted === false;
    const effectiveDataConsent = d.dataProcessingConsent ?? d.consentGranted;
    const hasSensitiveFields =
      d.annualHouseholdIncomeInr !== undefined ||
      d.familyIncomeRange !== undefined ||
      d.familyMembersCount !== undefined ||
      d.guardianOccupation !== undefined ||
      d.socialCategory !== undefined ||
      (d.familyCircumstances && d.familyCircumstances.length > 0) ||
      (d.eligibilityCategories && d.eligibilityCategories.length > 0) ||
      d.disabilityStatus !== undefined ||
      d.disabilityPercent !== undefined ||
      d.disabilityType !== undefined;

    let computedAge = d.age ?? null;
    if (computedAge === null && d.dateOfBirth) {
      const dobYear = Number(d.dateOfBirth.slice(0, 4));
      const nowYear = new Date().getFullYear();
      if (dobYear > 1900 && nowYear - dobYear >= 5 && nowYear - dobYear <= 100) {
        computedAge = nowYear - dobYear;
      }
    }

    const upsertOutcome = await db.withRlsContext(
      { role: 'authenticated', syncSubjectId: owner.syncSubjectId, userId: owner.userId },
      async (tx) => {
        await tx.exec('SET LOCAL ROLE ananta_authenticated');
        const existingRowRes = await tx.query<{
          full_name: string | null;
          email: string | null;
          date_of_birth: string | Date | null;
          age: number | null;
          state_code: string | null;
          domicile_state: string | null;
          district: string | null;
          preferred_language: string | null;
          education_level: string | null;
          institution_name: string | null;
          course_type: string | null;
          course_name: string | null;
          academic_year: string | null;
          board_or_university: string | null;
          academic_score_percent: string | number | null;
          family_income_range: string | null;
          annual_household_income_inr: string | number | null;
          family_circumstances: string[] | null;
          social_category: string | null;
          eligibility_categories: string[] | null;
          scholarship_interests: string[] | null;
          document_readiness: Record<string, string> | string | null;
          consent_granted: boolean;
          data_processing_consent: boolean | null;
          is_minor: boolean | null;
          guardian_consent_granted: boolean | null;
          onboarding_step: number;
          onboarding_completed: boolean;
        }>(
          `SELECT * FROM student_profiles WHERE sync_subject_id = $1 LIMIT 1`,
          [subjectId],
        );
        const prev = existingRowRes.rows[0];
        const prevConsentReady = Boolean(prev?.consent_granted && prev?.data_processing_consent);
        const requestConsentReady = Boolean(d.consentGranted && effectiveDataConsent);
        const canMutateSensitive =
          requestConsentReady ||
          (prevConsentReady && !explicitConsentFalse && d.dataProcessingConsent !== false);

        if (hasSensitiveFields && !canMutateSensitive) {
          return { blocked: 'CONSENT_REQUIRED' as const };
        }

        const effectiveAge = computedAge ?? prev?.age ?? null;
        const isMinor = effectiveAge !== null ? effectiveAge < 18 : Boolean(prev?.is_minor);
        const effectiveGuardianConsent = Boolean(
          prev?.guardian_consent_granted || d.guardianConsentGranted,
        );

        if (
          isMinor &&
          (hasSensitiveFields || d.markComplete) &&
          (!effectiveGuardianConsent || !canMutateSensitive)
        ) {
          return { blocked: 'GUARDIAN_CONSENT_REQUIRED' as const };
        }

        const effectiveFullName = d.fullName ?? prev?.full_name ?? owner.user.displayName ?? null;
        const effectiveEmail = d.email ?? prev?.email ?? owner.user.email ?? null;
        const mergedDocReadiness = {
          ...(typeof prev?.document_readiness === 'string'
            ? (JSON.parse(prev.document_readiness) as Record<string, string>)
            : (prev?.document_readiness ?? {})),
          ...(d.documentReadiness ?? {}),
        };
        const mergedDob =
          d.dateOfBirth ??
          (prev?.date_of_birth ? new Date(prev.date_of_birth).toISOString().slice(0, 10) : null);

        const completionPercent = computeProfileCompletionPercent({
          fullName: effectiveFullName,
          dateOfBirth: mergedDob,
          age: effectiveAge,
          stateCode: d.stateCode ?? prev?.state_code,
          domicileState: d.domicileState ?? prev?.domicile_state,
          district: d.district ?? prev?.district,
          preferredLanguage: d.preferredLanguage ?? prev?.preferred_language ?? 'en',
          educationLevel: d.educationLevel ?? prev?.education_level,
          institutionName: d.institutionName ?? prev?.institution_name,
          courseType: d.courseType ?? prev?.course_type,
          courseName: d.courseName ?? prev?.course_name,
          academicYear: d.academicYear ?? prev?.academic_year,
          boardOrUniversity: d.boardOrUniversity ?? prev?.board_or_university,
          academicScorePercent:
            d.academicScorePercent ??
            (prev?.academic_score_percent !== null && prev?.academic_score_percent !== undefined
              ? Number(prev.academic_score_percent)
              : null),
          familyIncomeRange: d.familyIncomeRange ?? prev?.family_income_range,
          annualHouseholdIncomeInr:
            d.annualHouseholdIncomeInr ??
            (prev?.annual_household_income_inr !== null && prev?.annual_household_income_inr !== undefined
              ? Number(prev.annual_household_income_inr)
              : null),
          familyCircumstances:
            d.familyCircumstances && d.familyCircumstances.length > 0
              ? d.familyCircumstances
              : (prev?.family_circumstances ?? []),
          socialCategory: d.socialCategory ?? prev?.social_category,
          eligibilityCategories:
            d.eligibilityCategories && d.eligibilityCategories.length > 0
              ? d.eligibilityCategories
              : (prev?.eligibility_categories ?? []),
          scholarshipInterests:
            d.scholarshipInterests && d.scholarshipInterests.length > 0
              ? d.scholarshipInterests
              : (prev?.scholarship_interests ?? []),
          documentReadiness: mergedDocReadiness,
          consentGranted: Boolean(prev?.consent_granted || d.consentGranted),
          dataProcessingConsent: Boolean(prev?.data_processing_consent || effectiveDataConsent),
          isMinor,
          guardianConsentGranted: effectiveGuardianConsent,
        });

        await tx.query(
          `INSERT INTO student_profiles (
             sync_subject_id, user_id, full_name, email, contact_phone, preferred_language,
             date_of_birth, age, is_minor,
             guardian_consent_granted, guardian_consent_at, guardian_relation, guardian_occupation, family_members_count,
             state_code, domicile_state, district,
             annual_household_income_inr, family_income_range, family_circumstances,
             education_level, course_type, course_name, academic_year, board_or_university, institution_name,
             social_category, eligibility_categories, scholarship_interests, document_readiness,
             gender, academic_score_percent, disability_status, disability_percent, disability_type,
             consent_granted, data_processing_consent, ai_assistance_consent, document_processing_consent,
             profile_completion_percent, onboarding_step, onboarding_completed, onboarding_completed_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $32, COALESCE($33, 'en'),
             $5::date, $6, $27,
             $28, CASE WHEN $28 THEN NOW() ELSE NULL END, $29, $30, $31,
             $7, $8, $9,
             $10, $11, $34::text[],
             $12, $13, $14, $35, $36, $15,
             $16, $17::text[], $18::text[], $37::jsonb,
             $19, $20, $21, $22, $23,
             $24, $38, $39, $40,
             $41, $25, $26, CASE WHEN $26 THEN NOW() ELSE NULL END, NOW()
           )
           ON CONFLICT (sync_subject_id) DO UPDATE SET
             user_id = COALESCE(student_profiles.user_id, $2),
             full_name = COALESCE($3, student_profiles.full_name),
             email = COALESCE($4, student_profiles.email),
             contact_phone = COALESCE($32, student_profiles.contact_phone),
             preferred_language = COALESCE($33, student_profiles.preferred_language),
             date_of_birth = COALESCE($5::date, student_profiles.date_of_birth),
             age = COALESCE($6, student_profiles.age),
             is_minor = CASE WHEN $6 IS NOT NULL THEN ($6 < 18) ELSE student_profiles.is_minor END,
             guardian_consent_granted = student_profiles.guardian_consent_granted OR $28,
             guardian_consent_at = COALESCE(student_profiles.guardian_consent_at, CASE WHEN $28 THEN NOW() ELSE NULL END),
             guardian_relation = COALESCE($29, student_profiles.guardian_relation),
             guardian_occupation = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($30, student_profiles.guardian_occupation) ELSE student_profiles.guardian_occupation END,
             family_members_count = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($31, student_profiles.family_members_count) ELSE student_profiles.family_members_count END,
             state_code = COALESCE($7, student_profiles.state_code),
             domicile_state = COALESCE($8, student_profiles.domicile_state),
             district = COALESCE($9, student_profiles.district),
             annual_household_income_inr = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($10, student_profiles.annual_household_income_inr) ELSE student_profiles.annual_household_income_inr END,
             family_income_range = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($11, student_profiles.family_income_range) ELSE student_profiles.family_income_range END,
             family_circumstances = CASE WHEN $42 AND (NOT $27 OR $28) AND $34::text[] IS NOT NULL AND cardinality($34::text[]) > 0 THEN $34::text[] ELSE student_profiles.family_circumstances END,
             education_level = COALESCE($12, student_profiles.education_level),
             course_type = COALESCE($13, student_profiles.course_type),
             course_name = COALESCE($14, student_profiles.course_name),
             academic_year = COALESCE($35, student_profiles.academic_year),
             board_or_university = COALESCE($36, student_profiles.board_or_university),
             institution_name = COALESCE($15, student_profiles.institution_name),
             social_category = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($16, student_profiles.social_category) ELSE student_profiles.social_category END,
             eligibility_categories = CASE WHEN $42 AND (NOT $27 OR $28) AND $17::text[] IS NOT NULL AND cardinality($17::text[]) > 0 THEN $17::text[] ELSE student_profiles.eligibility_categories END,
             scholarship_interests = CASE WHEN $18::text[] IS NOT NULL AND cardinality($18::text[]) > 0 THEN $18::text[] ELSE student_profiles.scholarship_interests END,
             document_readiness = COALESCE(student_profiles.document_readiness, '{}'::jsonb) || $37::jsonb,
             gender = COALESCE($19, student_profiles.gender),
             academic_score_percent = COALESCE($20, student_profiles.academic_score_percent),
             disability_status = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($21, student_profiles.disability_status) ELSE student_profiles.disability_status END,
             disability_percent = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($22, student_profiles.disability_percent) ELSE student_profiles.disability_percent END,
             disability_type = CASE WHEN $42 AND (NOT $27 OR $28) THEN COALESCE($23, student_profiles.disability_type) ELSE student_profiles.disability_type END,
             consent_granted = student_profiles.consent_granted OR $24,
             data_processing_consent = student_profiles.data_processing_consent OR $38,
             ai_assistance_consent = student_profiles.ai_assistance_consent OR $39,
             document_processing_consent = student_profiles.document_processing_consent OR $40,
             profile_completion_percent = $41,
             onboarding_step = GREATEST(student_profiles.onboarding_step, $25),
             onboarding_completed = student_profiles.onboarding_completed OR $26,
             onboarding_completed_at = COALESCE(student_profiles.onboarding_completed_at, CASE WHEN $26 THEN NOW() ELSE NULL END),
             updated_at = NOW()`,
          [
            subjectId,
            owner.userId,
            effectiveFullName,
            effectiveEmail,
            d.dateOfBirth ?? null,
            computedAge,
            d.stateCode ?? null,
            d.domicileState ?? null,
            d.district ?? null,
            d.annualHouseholdIncomeInr ?? null,
            d.familyIncomeRange ?? null,
            d.educationLevel ?? null,
            d.courseType ?? null,
            d.courseName ?? null,
            d.institutionName ?? null,
            d.socialCategory ?? null,
            d.eligibilityCategories ?? [],
            d.scholarshipInterests ?? [],
            d.gender ?? null,
            d.academicScorePercent ?? null,
            d.disabilityStatus ?? null,
            d.disabilityPercent ?? null,
            d.disabilityType ?? null,
            d.consentGranted,
            d.step,
            d.markComplete,
            isMinor,
            effectiveGuardianConsent,
            d.guardianRelation ?? null,
            d.guardianOccupation ?? null,
            d.familyMembersCount ?? null,
            d.contactPhone ?? null,
            d.preferredLanguage ?? null,
            d.familyCircumstances ?? [],
            d.academicYear ?? null,
            d.boardOrUniversity ?? null,
            JSON.stringify(d.documentReadiness ?? {}),
            effectiveDataConsent,
            Boolean(d.aiAssistanceConsent),
            Boolean(d.documentProcessingConsent),
            completionPercent,
            canMutateSensitive,
          ],
        );

        return {
          blocked: null,
          completionPercent,
          isMinor,
          guardianConsentGranted: effectiveGuardianConsent,
          effectiveStep: Math.max(prev?.onboarding_step ?? 1, d.step),
          effectiveOnboardingCompleted: Boolean(prev?.onboarding_completed || d.markComplete),
        };
      },
    );

    if (upsertOutcome.blocked === 'CONSENT_REQUIRED') {
      return reply.code(403).send({
        error: 'CONSENT_REQUIRED',
        message: 'Explicit data-processing consent is required before saving sensitive family, income, category, or disability details.',
      });
    }

    if (upsertOutcome.blocked === 'GUARDIAN_CONSENT_REQUIRED') {
      return reply.code(403).send({
        error: 'GUARDIAN_CONSENT_REQUIRED',
        message:
          'Parental or legal guardian consent is required for underage students (under 18) before storing sensitive profile or family details.',
      });
    }

    let reassessmentSummary: { assessedCount: number; historyRecordedCount: number } | null = null;
    if (upsertOutcome.completionPercent >= 35 || upsertOutcome.effectiveOnboardingCompleted) {
      const reEval = await eligibilityRepo.evaluateAndPersistForStudent({
        syncSubjectId: subjectId,
        userId: owner.userId,
        triggerEvent: 'profile_updated',
      });
      reassessmentSummary = {
        assessedCount: reEval.assessedCount,
        historyRecordedCount: reEval.historyRecordedCount,
      };
    }

    return {
      saved: true,
      syncSubjectId: subjectId,
      step: upsertOutcome.effectiveStep,
      onboardingCompleted: upsertOutcome.effectiveOnboardingCompleted,
      profileCompletionPercent: upsertOutcome.completionPercent,
      isMinor: upsertOutcome.isMinor,
      guardianConsentGranted: upsertOutcome.guardianConsentGranted,
      reassessment: reassessmentSummary,
    };
  };

  app.post('/api/v1/student/onboarding', handleUpsertStudentProfile);
  app.patch('/api/v1/student/profile', handleUpsertStudentProfile);
  app.put('/api/v1/student/profile', handleUpsertStudentProfile);

  app.get('/api/v1/student/recommendations', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    const signals = await eligibilityRepo.loadStudentSignalsFromDb(owner.syncSubjectId);
    if (!signals.found || (!signals.onboardingCompleted && signals.profileCompletionPercent < 35)) {
      return {
        onboardingRequired: true,
        onboardingCompleted: signals.onboardingCompleted,
        onboardingStep: signals.onboardingStep,
        profileCompletionPercent: signals.profileCompletionPercent,
        eligibleCount: 0,
        possiblyEligibleCount: 0,
        moreInfoRequiredCount: 0,
        notEligibleCount: 0,
        recommendations: [],
      };
    }

    const evaluated = await eligibilityRepo.evaluateAndPersistForStudent({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId ?? signals.userId,
      triggerEvent: 'recommendation_sync',
    });

    let eligibleCount = 0;
    let possiblyEligibleCount = 0;
    let moreInfoRequiredCount = 0;
    let notEligibleCount = 0;

    for (const item of evaluated.results) {
      if (item.evaluation.status === 'eligible') eligibleCount += 1;
      else if (item.evaluation.status === 'possibly_eligible') possiblyEligibleCount += 1;
      else if (item.evaluation.status === 'more_information_required') moreInfoRequiredCount += 1;
      else notEligibleCount += 1;
    }

    const interests = signals.scholarshipInterests.map((i) => i.toLowerCase());
    const combined = evaluated.results
      .filter((r) => r.evaluation.status !== 'not_eligible')
      .map(({ opportunity, evaluation }) => {
        let interestBoost = 0;
        const haystack = `${opportunity.category} ${opportunity.title} ${opportunity.summary}`.toLowerCase();
        for (const tag of interests) {
          const keywords = tag.split('_').filter((k) => k.length > 2);
          if (keywords.some((kw) => haystack.includes(kw))) {
            interestBoost += 0.35;
          }
        }
        return {
          opportunityId: opportunity.id,
          title: opportunity.title,
          provider: opportunity.provider,
          category: opportunity.category,
          sector: opportunity.sector,
          benefitSummary: opportunity.benefitSummary,
          officialApplicationUrl: evaluation.officialSource.applicationUrl,
          eligibilityStatus: evaluation.status,
          eligibilityLabel: evaluation.label,
          whyQualifies: evaluation.whyQualifies,
          eligibilityReasons: [
            ...evaluation.satisfiedConditions,
            ...evaluation.unverifiedConditions,
          ],
          satisfiedConditions: evaluation.satisfiedConditions,
          unmetConditions: evaluation.unmetConditions,
          unverifiedConditions: evaluation.unverifiedConditions,
          missingProfileFields: evaluation.missingFields,
          missingDocumentTypes: evaluation.missingDocumentLabels,
          missingDocuments: evaluation.missingDocuments,
          applicationPeriodStatus: evaluation.applicationPeriodStatus,
          officialSource: evaluation.officialSource,
          score: Math.round((evaluation.matchScore + interestBoost) * 100) / 100,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 24);

    return {
      onboardingRequired: false,
      onboardingCompleted: signals.onboardingCompleted,
      onboardingStep: signals.onboardingStep,
      profileCompletionPercent: signals.profileCompletionPercent,
      eligibleCount,
      possiblyEligibleCount,
      moreInfoRequiredCount,
      notEligibleCount,
      recommendations: combined,
    };
  });

  app.post('/api/v1/eligibility/evaluate', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    const parsed = z
      .object({
        opportunityId: z.string().uuid().optional(),
        availableDocTypes: z.array(z.string()).optional(),
        recordHistory: z.boolean().default(true),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_ELIGIBILITY_REQUEST', issues: parsed.error.issues });
    }

    const out = await eligibilityRepo.evaluateAndPersistForStudent({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      opportunityId: parsed.data.opportunityId,
      availableDocTypesOverride: parsed.data.availableDocTypes,
      triggerEvent: 'manual_evaluation',
      recordAllHistory: parsed.data.recordHistory,
    });

    const summary = {
      eligible: 0,
      possibly_eligible: 0,
      more_information_required: 0,
      not_eligible: 0,
      eligibility_cannot_be_verified: 0,
    };
    for (const r of out.results) {
      summary[r.evaluation.status] += 1;
    }

    return {
      syncSubjectId: owner.syncSubjectId,
      assessedCount: out.assessedCount,
      historyRecordedCount: out.historyRecordedCount,
      profileSnapshotHash: out.profileSnapshotHash,
      counts: summary,
      items: out.results.slice(0, parsed.data.opportunityId ? 1 : 60).map((r) => ({
        opportunityId: r.opportunity.id,
        title: r.opportunity.title,
        provider: r.opportunity.provider,
        category: r.opportunity.category,
        regionCode: r.opportunity.regionCode,
        benefitSummary: r.opportunity.benefitSummary,
        ...r.evaluation,
      })),
    };
  });

  app.get('/api/v1/eligibility/assessments', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    const queryParsed = z
      .object({
        status: z
          .enum(['eligible', 'possibly_eligible', 'more_information_required', 'not_eligible'])
          .optional(),
        limit: z.coerce.number().int().min(1).max(600).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .safeParse(req.query ?? {});
    if (!queryParsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: queryParsed.error.issues });
    }
    return eligibilityRepo.listSavedAssessments(owner.syncSubjectId, queryParsed.data);
  });

  app.get('/api/v1/eligibility/history', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    const queryParsed = z
      .object({
        opportunityId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(250).optional(),
      })
      .safeParse(req.query ?? {});
    if (!queryParsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: queryParsed.error.issues });
    }
    const history = await eligibilityRepo.listMatchHistory(owner.syncSubjectId, queryParsed.data);
    return { syncSubjectId: owner.syncSubjectId, history };
  });

  // Student-Owned Saved Scholarships & Application Lifecycle CRUD (Strictly Authenticated/Subject-Isolated)
  const requireVerifiedSession =
    env.REQUIRE_SESSION_AUTH === 'true' ||
    (env.REQUIRE_SESSION_AUTH === 'auto' && env.NODE_ENV === 'production');

  const resolveOwnedSubject = async (
    req: FastifyRequest,
    reply: FastifyReply,
    explicitSubjectId?: string | null,
  ): Promise<{ syncSubjectId: string; userId: string | null } | null> => {
    const user = await resolveOptionalUser(req);
    const headerRaw = req.headers['x-sync-subject-id'];
    const headerSubject =
      typeof headerRaw === 'string' && z.string().uuid().safeParse(headerRaw).success
        ? headerRaw
        : null;
    const querySubjectRaw = (req.query as { syncSubjectId?: string } | undefined)?.syncSubjectId;
    const querySubject =
      querySubjectRaw && z.string().uuid().safeParse(querySubjectRaw).success ? querySubjectRaw : null;
    const requestedSubject = explicitSubjectId ?? querySubject ?? headerSubject;

    if (requireVerifiedSession && !user) {
      void reply.code(401).send({
        error: 'SESSION_AUTH_REQUIRED',
        message: 'Authenticated bearer session is required in production mode.',
      });
      return null;
    }

    if (user && requestedSubject && requestedSubject !== user.syncSubjectId && user.role !== 'admin') {
      void reply.code(403).send({
        error: 'FORBIDDEN_SUBJECT_ACCESS',
        message: 'Authenticated students can only access or modify their own records.',
      });
      return null;
    }

    const effectiveSubject = user?.syncSubjectId ?? requestedSubject;
    if (!effectiveSubject) {
      void reply.code(401).send({
        error: 'SYNC_SUBJECT_OR_LOGIN_REQUIRED',
        message: 'Valid login session or syncSubjectId is required.',
      });
      return null;
    }
    return { syncSubjectId: effectiveSubject, userId: user?.userId ?? null };
  };

  app.get('/api/v1/student/saved-opportunities', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const items = await appRepo.listSavedOpportunities(owner.syncSubjectId);
    return { syncSubjectId: owner.syncSubjectId, items };
  });

  app.post('/api/v1/student/saved-opportunities', async (req, reply) => {
    const parsed = z
      .object({
        syncSubjectId: z.string().uuid().optional(),
        opportunityId: z.string().uuid(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_SAVED_OPPORTUNITY_PAYLOAD', issues: parsed.error.issues });
    }
    const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
    if (!owner) return;
    const out = await appRepo.upsertSavedOpportunity({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      opportunityId: parsed.data.opportunityId,
    });
    return reply.code(201).send(out);
  });

  app.delete('/api/v1/student/saved-opportunities/:opportunityId', async (req, reply) => {
    const oppParsed = z.string().uuid().safeParse((req.params as { opportunityId: string }).opportunityId);
    if (!oppParsed.success) {
      return reply.code(400).send({ error: 'INVALID_OPPORTUNITY_ID' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const deleted = await appRepo.removeSavedOpportunity(owner.syncSubjectId, oppParsed.data);
    return { deleted, opportunityId: oppParsed.data };
  });

  app.get('/api/v1/student/applications', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const items = await appRepo.listSubmissionsForSubject(owner.syncSubjectId);
    return { syncSubjectId: owner.syncSubjectId, items };
  });

  app.post('/api/v1/student/applications', async (req, reply) => {
    const parsed = z
      .object({
        syncSubjectId: z.string().uuid().optional(),
        opportunityId: z.string().uuid(),
        stage: z.enum([
          'discovered',
          'eligibility_evaluated',
          'document_gap_check',
          'gathering_documents',
          'ready_to_apply',
          'in_progress',
          'submitted',
          'outcome_pending',
          'awarded_or_active',
          'rejected_or_archived',
          'renewal_watch',
        ]),
        portalStatus: z
          .enum([
            'drafting',
            'awaiting_final_confirmation',
            'missing_documents',
            'defective_application',
            'institute_verification',
            'department_verification',
            'renewal_due',
            'submission_failed',
            'draft',
            'preparing',
            'ready_for_review',
            'submitted',
            'under_review',
            'additional_information_required',
            'approved',
            'rejected',
            'withdrawn',
          ])
          .optional(),
        cycleLabel: z.string().min(1).max(80).optional(),
        notes: z.string().max(400).optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_APPLICATION_PAYLOAD', issues: parsed.error.issues });
    }
    const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
    if (!owner) return;
    const out = await appRepo.upsertStudentApplication({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      opportunityId: parsed.data.opportunityId,
      stage: parsed.data.stage,
      portalStatus: parsed.data.portalStatus,
      cycleLabel: parsed.data.cycleLabel,
      notes: parsed.data.notes,
      actorId: owner.userId ?? owner.syncSubjectId,
    });
    return reply.code(201).send(out);
  });

  app.patch('/api/v1/student/applications/:applicationId', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    const bodyParsed = z
      .object({
        portalStatus: z.enum([
          'drafting',
          'awaiting_final_confirmation',
          'missing_documents',
          'defective_application',
          'institute_verification',
          'department_verification',
          'renewal_due',
          'submission_failed',
          'draft',
          'preparing',
          'ready_for_review',
          'submitted',
          'under_review',
          'additional_information_required',
          'approved',
          'rejected',
          'withdrawn',
        ]),
        notes: z.string().max(400).optional(),
        nextActionDateIso: z.string().datetime().nullable().optional(),
        renewalDateIso: z.string().datetime().nullable().optional(),
        receiptReference: z.string().min(3).max(120).optional(),
        confirmationEvidence: z
          .object({
            evidenceType: z.enum([
              'official_api_receipt',
              'partner_confirmation',
              'student_receipt_reference',
              'portal_acknowledgement',
            ]),
            receiptReference: z.string().min(3).max(120),
            evidenceUrl: z.string().url().nullable().optional(),
            attachmentDocId: z.string().uuid().nullable().optional(),
            capturedAtIso: z.string().datetime().optional(),
            providerName: z.string().max(160).nullable().optional(),
            notes: z.string().max(400).nullable().optional(),
          })
          .optional(),
      })
      .safeParse(req.body ?? {});
    if (!appIdParsed.success || !bodyParsed.success) {
      return reply.code(400).send({ error: 'INVALID_APPLICATION_UPDATE' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const existingList = await appRepo.listSubmissionsForSubject(owner.syncSubjectId);
    if (!existingList.some((a) => a.applicationId === appIdParsed.data)) {
      return reply.code(404).send({ error: 'APPLICATION_NOT_FOUND' });
    }
    try {
      return await appRepo.updateApplicationTrackingStatus(appIdParsed.data, {
        portalStatus: bodyParsed.data.portalStatus,
        notes: bodyParsed.data.notes,
        nextActionDateIso: bodyParsed.data.nextActionDateIso,
        renewalDateIso: bodyParsed.data.renewalDateIso,
        receiptReference: bodyParsed.data.receiptReference,
        confirmationEvidence: bodyParsed.data.confirmationEvidence
          ? {
              ...bodyParsed.data.confirmationEvidence,
              capturedAtIso:
                bodyParsed.data.confirmationEvidence.capturedAtIso ?? new Date().toISOString(),
            }
          : null,
        actorType: 'student',
        actorId: owner.userId ?? owner.syncSubjectId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update application status.';
      return reply.code(422).send({
        error: msg.includes('INVALID_STATUS_TRANSITION')
          ? 'INVALID_STATUS_TRANSITION'
          : 'EVIDENCE_REQUIRED_FOR_SUBMISSION',
        message: msg,
      });
    }
  });

  app.delete('/api/v1/student/applications/:applicationId', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    if (!appIdParsed.success) {
      return reply.code(400).send({ error: 'INVALID_APPLICATION_ID' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const deleted = await appRepo.deleteStudentApplication(owner.syncSubjectId, appIdParsed.data);
    if (!deleted) {
      return reply.code(404).send({ error: 'APPLICATION_NOT_FOUND' });
    }
    return { deleted: true, applicationId: appIdParsed.data };
  });

  app.get('/api/v1/student/applications/:applicationId/history', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    if (!appIdParsed.success) {
      return reply.code(400).send({ error: 'INVALID_APPLICATION_ID' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const history = await appRepo.getApplicationStatusHistory(owner.syncSubjectId, appIdParsed.data);
    return { applicationId: appIdParsed.data, history };
  });

  app.get('/api/v1/sources', async () => {
    const cacheKey = 'sources:list';
    const cached = publicCache.get<{ sources: Awaited<ReturnType<typeof repo.listSources>> }>(cacheKey);
    if (cached) return cached;
    const sources = await repo.listSources();
    const payload = { sources };
    publicCache.set(cacheKey, payload);
    return payload;
  });

  app.get('/api/v1/sources/portals', async () => {
    const cacheKey = 'sources:list';
    let cached = publicCache.get<{ sources: Awaited<ReturnType<typeof repo.listSources>> }>(cacheKey);
    if (!cached) {
      cached = { sources: await repo.listSources() };
      publicCache.set(cacheKey, cached);
    }
    return {
      portals: OFFICIAL_PORTAL_CAPABILITIES,
      registeredSourcesCount: cached.sources.length,
    };
  });

  app.post('/api/v1/sources/probe-live', { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = z
      .object({
        sourceIds: z.array(z.string().min(1)).max(20).optional(),
        performNetworkCheck: z.boolean().default(false),
        timeoutMs: z.number().int().min(1000).max(10000).default(4500),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_PROBE_PAYLOAD', issues: parsed.error.issues });
    }
    const sources = await repo.listSources();
    const targets = parsed.data.sourceIds?.length
      ? sources.filter((s) => parsed.data.sourceIds!.includes(s.sourceId))
      : sources;
    const registry = new OfficialSourceAdapterRegistry(db);
    const checks = [];
    for (const src of targets) {
      const res = await registry.runSyncWithAudit(src, {
        performNetworkCheck: parsed.data.performNetworkCheck,
        timeoutMs: parsed.data.timeoutMs,
      });
      if (res.httpStatus !== null) {
        await db.query(
          `UPDATE opportunities
           SET last_url_check_at = NOW(), last_url_http_status = $2, updated_at = NOW()
           WHERE source_id = $1`,
          [src.sourceId, res.httpStatus],
        );
      }
      checks.push(res);
    }
    return {
      checkedCount: checks.length,
      networkProbed: parsed.data.performNetworkCheck,
      checks,
    };
  });

  app.get('/api/v1/catalog/stats', async () => {
    return repo.getCatalogStats();
  });

  const ListOppsQuerySchema = z.object({
    category: z.string().optional(),
    regionCode: z.string().optional(),
    targetRole: z.string().optional(),
    academicYear: z.string().optional(),
    scholarshipSubCategory: z.string().optional(),
    educationLevel: z.string().optional(),
    provider: z.string().optional(),
    sortBy: z.enum(['verified_recent', 'award_desc', 'deadline_asc', 'title_asc']).optional(),
    verifiedOnly: z.coerce.boolean().optional(),
    verificationStatus: z
      .enum(['officially_verified', 'awaiting_verification', 'expired'])
      .optional(),
    limit: z.coerce.number().int().min(1).max(1000).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  });

  app.get('/api/v1/opportunities', async (req, reply) => {
    const parsed = ListOppsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: parsed.error.issues });
    }
    const cacheKey = `opportunities:${JSON.stringify(parsed.data)}`;
    const cached = publicCache.get<Awaited<ReturnType<typeof repo.listOpportunities>>>(cacheKey);
    if (cached) {
      return cached;
    }
    const data = await repo.listOpportunities(parsed.data);
    publicCache.set(cacheKey, data);
    return data;
  });

  app.get('/api/v1/opportunities/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const uuidParsed = z.string().uuid().safeParse(id);
    if (!uuidParsed.success) {
      return reply.code(400).send({ error: 'INVALID_OPPORTUNITY_ID' });
    }
    const detail = await repo.getOpportunityDetail(uuidParsed.data);
    if (!detail) {
      return reply.code(404).send({ error: 'NOT_FOUND' });
    }
    return detail;
  });

  app.post(
    '/api/v1/discovery/query',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = DiscoveryQueryRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      return core.runDiscovery(parsed.data, '/api/v1/discovery/query');
    },
  );

  // ANANTA CORE Education Statistics Intelligence (Grounded Historical Q&A)
  app.post(
    '/api/v1/intelligence/education-stats/query',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z.object({ question: z.string().min(2).max(400) }).safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_QUESTION', issues: parsed.error.issues });
      }
      return core.runEducationStatsQuestion(
        parsed.data.question,
        '/api/v1/intelligence/education-stats/query',
      );
    },
  );

  // ANANTA AI Unified Conversational Assistant & Consent-Gated Session Persistence
  app.post(
    '/api/v1/assistant/chat',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = AssistantChatRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_CHAT_REQUEST', issues: parsed.error.issues });
      }
      const user = await resolveOptionalUser(req);
      const rawSubject = req.headers['x-sync-subject-id'];
      const headerSubject =
        typeof rawSubject === 'string' && z.string().uuid().safeParse(rawSubject).success
          ? rawSubject
          : null;
      const subjectId = user?.syncSubjectId ?? headerSubject;

      const guard = detectAndSanitizePromptInjection(parsed.data.message);
      if (guard.blocked) {
        await geminiProvider.recordAgentAuditLog({
          agentName: 'assistant_chat',
          capability: 'prompt_injection_guard',
          syncSubjectId: subjectId,
          inputSummary: { matchedRule: guard.matchedRule },
          outcomeSummary: { blocked: true },
          blockedByAuthGuard: true,
          status: 'blocked',
          latencyMs: 0,
        });
        return {
          traceId: `guard_${Date.now()}`,
          reply:
            parsed.data.language === 'ta'
              ? 'பாதுகாப்புக் காரணங்களால் இந்தக் கோரிக்கை தடுக்கப்பட்டது.'
              : `Request blocked by ANANTA AI safety guardrails (${guard.matchedRule}). Please ask about verified scholarships, documents, or deadlines.`,
          blockedByGuardrail: true,
          extractedSignals: {},
          guidedQuestions: [],
          matchedOpportunities: [],
          missingProfilePromptFields: [],
          citations: [],
          geminiUsed: false,
          geminiModel: geminiProvider.model,
          sessionId: parsed.data.sessionId ?? null,
        };
      }

      const requireAuthForSavedApps =
        env.REQUIRE_SESSION_AUTH === 'true' ||
        (env.REQUIRE_SESSION_AUTH === 'auto' && env.NODE_ENV === 'production');
      const chatOutcome = await core.runAssistantChat(
        { ...parsed.data, message: guard.sanitizedText },
        '/api/v1/assistant/chat',
        requireAuthForSavedApps ? (user?.syncSubjectId ?? null) : subjectId,
      );
      let sessionId: string | undefined = parsed.data.sessionId;

      if (subjectId && parsed.data.persistHistory && parsed.data.aiConsentGranted) {
        const session = await notifChatRepo.createOrGetChatSession({
          syncSubjectId: subjectId,
          userId: user?.userId ?? null,
          sessionId: parsed.data.sessionId,
          consentGranted: true,
        });
        sessionId = session.sessionId;
        await notifChatRepo.appendChatMessage({
          sessionId,
          role: 'user',
          content: parsed.data.message,
        });
        await notifChatRepo.appendChatMessage({
          sessionId,
          role: 'assistant',
          content: chatOutcome.reply,
          metadata: {
            traceId: chatOutcome.traceId,
            citations: chatOutcome.citations,
            matchedCount: chatOutcome.matchedOpportunities.length,
          },
        });
      }

      return {
        ...chatOutcome,
        sessionId: sessionId ?? null,
      };
    },
  );

  app.get('/api/v1/chat/sessions/:sessionId/messages', async (req, reply) => {
    const idParsed = z.string().uuid().safeParse((req.params as { sessionId: string }).sessionId);
    if (!idParsed.success) {
      return reply.code(400).send({ error: 'INVALID_SESSION_ID' });
    }
    const user = await resolveOptionalUser(req);
    const rawSubject = req.headers['x-sync-subject-id'];
    const headerSubject =
      typeof rawSubject === 'string' && z.string().uuid().safeParse(rawSubject).success
        ? rawSubject
        : null;
    const subjectId = user?.syncSubjectId ?? headerSubject;
    if (!subjectId) {
      return reply.code(401).send({ error: 'SUBJECT_OR_LOGIN_REQUIRED' });
    }
    const messages = await notifChatRepo.listChatMessages(subjectId, idParsed.data);
    return { sessionId: idParsed.data, messages };
  });

  // Notifications & Preferences (Deduplicated In-App Alerts + Honest SMTP Status)
  const resolveNotificationSubject = async (
    req: FastifyRequest,
    reply?: FastifyReply,
  ): Promise<string | null> => {
    const user = await resolveOptionalUser(req);
    if (user) return user.syncSubjectId;
    if (requireVerifiedSession) {
      if (reply) {
        void reply.code(401).send({
          error: 'SESSION_AUTH_REQUIRED',
          message: 'Authenticated bearer session is required in production mode.',
        });
      }
      return null;
    }
    const querySubject = (req.query as { syncSubjectId?: string })?.syncSubjectId;
    if (querySubject && z.string().uuid().safeParse(querySubject).success) return querySubject;
    const headerSubject = req.headers['x-sync-subject-id'];
    if (typeof headerSubject === 'string' && z.string().uuid().safeParse(headerSubject).success) {
      return headerSubject;
    }
    return null;
  };

  app.get('/api/v1/notifications', async (req, reply) => {
    const subjectId = await resolveNotificationSubject(req, reply);
    if (!subjectId) {
      if (reply.sent) return;
      return reply.code(400).send({ error: 'SYNC_SUBJECT_ID_OR_AUTH_REQUIRED' });
    }
    await stage9Engine.syncAllRemindersForSubject(subjectId);
    await stage9Engine.dispatchDueScheduledEvents(new Date(), 20);
    const [items, preferences] = await Promise.all([
      notifChatRepo.listNotifications(subjectId),
      notifChatRepo.getNotificationPreferences(subjectId),
    ]);
    return {
      items,
      preferences,
      unreadCount: items.filter((i) => !i.isRead).length,
      emailConfigured: Boolean(env.SMTP_HOST.trim() && env.SMTP_FROM.trim()),
      pushSupported: true,
    };
  });

  app.post('/api/v1/notifications/preferences', async (req, reply) => {
    const bodySchema = z.object({
      syncSubjectId: z.string().uuid().optional(),
      preferences: NotificationPreferencesSchema,
    });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_PREFERENCES', issues: parsed.error.issues });
    }
    const user = await resolveOptionalUser(req);
    if (user && parsed.data.syncSubjectId && parsed.data.syncSubjectId !== user.syncSubjectId && user.role !== 'admin') {
      return reply.code(403).send({
        error: 'FORBIDDEN_SUBJECT_ACCESS',
        message: 'Authenticated students can only update their own notification preferences.',
      });
    }
    let subjectId = user?.syncSubjectId ?? parsed.data.syncSubjectId;
    if (requireVerifiedSession) {
      const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
      if (!owner) return;
      subjectId = owner.syncSubjectId;
    }
    if (!subjectId) {
      return reply.code(400).send({ error: 'SYNC_SUBJECT_ID_OR_AUTH_REQUIRED' });
    }
    const saved = await notifChatRepo.saveNotificationPreferences(
      subjectId,
      parsed.data.preferences,
      user?.userId ?? null,
    );
    return {
      preferences: saved,
      emailConfigured: Boolean(env.SMTP_HOST.trim() && env.SMTP_FROM.trim()),
    };
  });

  app.post('/api/v1/notifications/:notificationId/read', async (req, reply) => {
    const idParsed = z
      .string()
      .uuid()
      .safeParse((req.params as { notificationId: string }).notificationId);
    const subjectId = await resolveNotificationSubject(req, reply);
    if (reply.sent) return;
    if (!idParsed.success || !subjectId) {
      return reply.code(400).send({ error: 'INVALID_NOTIFICATION_REQUEST' });
    }
    const updated = await notifChatRepo.markNotificationRead(subjectId, idParsed.data);
    return { updated };
  });

  // Admin & Verification Queue Endpoints (RBAC Protected)
  app.get(
    '/api/v1/admin/verification-queue',
    { preHandler: requireDataManagerOrAdmin },
    async () => {
      const queue = await repo.listVerificationQueue();
      return { items: queue };
    },
  );

  app.post(
    '/api/v1/admin/opportunities/ingest-draft',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const parsed = DraftOpportunityInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_DRAFT', issues: parsed.error.issues });
      }
      try {
        const outcome = await repo.upsertIngestedDraft(parsed.data, {
          mode: 'manual_document_import',
          actorId: 'admin_manual_curator',
        });
        publicCache.invalidateAll();
        return reply.code(201).send(outcome);
      } catch (err) {
        return reply.code(422).send({
          error: 'COMPLIANCE_OR_VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to ingest draft',
        });
      }
    },
  );

  const VerifyDecisionSchema = z.object({
    decision: z.enum(['officially_verified', 'rejected']),
    evidenceUrl: z.string().url(),
    actorId: z.string().min(2).max(100),
    notes: z.string().max(1000).optional(),
  });

  app.post(
    '/api/v1/admin/opportunities/:id/verify',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const idParsed = z.string().uuid().safeParse((req.params as { id: string }).id);
      const bodyParsed = VerifyDecisionSchema.safeParse(req.body);
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: 'INVALID_VERIFICATION_REQUEST' });
      }
      try {
        const verified = await repo.verifyOrRejectOpportunity(idParsed.data, bodyParsed.data);
        publicCache.invalidateAll();
        return verified;
      } catch (err) {
        return reply.code(422).send({
          error: 'VERIFICATION_FAILED',
          message: err instanceof Error ? err.message : 'Verification failed',
        });
      }
    },
  );

  app.post(
    '/api/v1/admin/sources/:sourceId/sync',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const sourceId = (req.params as { sourceId: string }).sourceId;
      if (sourceId === 'data_gov_in') {
        const resourceIds = env.DATA_GOV_IN_RESOURCE_IDS.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return pipeline.syncDataGovIn({
          apiKey: env.DATA_GOV_IN_API_KEY,
          resourceIds,
        });
      }
      const source = await repo.getSourceById(sourceId);
      if (!source) {
        return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
      }
      const result = await pipeline.syncFromDraftBatch(sourceId, [], {
        mode: source.accessMethod === 'manual_document' ? 'manual_document_import' : 'automated_sync',
      });
      publicCache.invalidateAll();
      return result;
    },
  );

  app.post(
    '/api/v1/admin/maintenance/sweep-expired',
    { preHandler: requireAdmin },
    async () => {
      const transitionedCount = await repo.sweepExpiredDeadlines();
      publicCache.invalidateAll();
      return { transitionedCount };
    },
  );

  // Scholarship Auto-Application Execution, Receipt Tracking & Zero-PII Telemetry
  const ExecuteSubmissionSchema = z.object({
    syncSubjectId: z.string().uuid(),
    opportunityId: z.string().uuid(),
    cycleLabel: z.string().min(1).max(80).default('Current Cycle'),
    explicitFinalConfirmation: z.boolean(),
    acceptedDeclarations: z.boolean(),
    mappedFields: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
      .default({}),
  });

  app.post(
    '/api/v1/submissions/execute',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = ExecuteSubmissionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_SUBMISSION_REQUEST', issues: parsed.error.issues });
      }
      const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
      if (!owner) return;
      try {
        const result = await appRepo.executeSubmission({
          ...parsed.data,
          syncSubjectId: owner.syncSubjectId,
          userId: owner.userId,
        });
        if (result.duplicateBlocked) {
          return reply.code(409).send(result);
        }
        return result;
      } catch (err) {
        return reply.code(422).send({
          error: 'SUBMISSION_ERROR',
          message: err instanceof Error ? err.message : 'Submission execution failed.',
        });
      }
    },
  );

  const RecordReceiptSchema = z.object({
    syncSubjectId: z.string().uuid(),
    opportunityId: z.string().uuid(),
    cycleLabel: z.string().min(1).max(80).default('Current Cycle'),
    receiptReference: z.string().min(3).max(120),
    portalName: z.string().min(2).max(160),
    nextActionDateIso: z.string().datetime().nullable().optional(),
  });

  app.post(
    '/api/v1/submissions/record-receipt',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = RecordReceiptSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_RECEIPT_REQUEST' });
      }
      const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
      if (!owner) return;
      try {
        return await appRepo.recordGuidedPortalReceipt({
          ...parsed.data,
          syncSubjectId: owner.syncSubjectId,
          userId: owner.userId,
        });
      } catch (err) {
        return reply.code(409).send({
          error: 'RECEIPT_RECORD_FAILED',
          message: err instanceof Error ? err.message : 'Unable to record receipt.',
        });
      }
    },
  );

  app.get('/api/v1/submissions/:syncSubjectId', async (req, reply) => {
    const idParsed = z.string().uuid().safeParse((req.params as { syncSubjectId: string }).syncSubjectId);
    if (!idParsed.success) {
      return reply.code(400).send({ error: 'INVALID_SUBJECT_ID' });
    }
    const owner = await resolveOwnedSubject(req, reply, idParsed.data);
    if (!owner) return;
    return { items: await appRepo.listSubmissionsForSubject(owner.syncSubjectId) };
  });

  const PrepTelemetrySchema = z.object({
    syncSubjectId: z.string().min(4).max(100),
    opportunityId: z.string().uuid(),
    eventType: z.enum([
      'notification_shown',
      'notification_dismissed',
      'consent_granted',
      'consent_revoked',
      'draft_prepared',
      'final_confirmation_pending',
    ]),
    integrationMode: z.enum(['official_api', 'authorised_portal', 'guided_portal']).optional(),
  });

  app.post(
    '/api/v1/telemetry/events',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = PrepTelemetrySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_EVENT' });
      }
      const optionalUser = await resolveOptionalUser(req);
      if (optionalUser && parsed.data.syncSubjectId !== optionalUser.syncSubjectId && optionalUser.role !== 'admin') {
        return reply.code(403).send({
          error: 'FORBIDDEN_SUBJECT_ACCESS',
          message: 'Authenticated users can only emit telemetry for their own account.',
        });
      }
      let subjectId = optionalUser?.syncSubjectId ?? parsed.data.syncSubjectId;
      if (requireVerifiedSession) {
        const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
        if (!owner) return;
        subjectId = owner.syncSubjectId;
      }
      await appRepo.recordPrepEvent({ ...parsed.data, syncSubjectId: subjectId });
      return { recorded: true };
    },
  );

  // Admin Dashboard (Phase 10 — RBAC Protected)
  app.get(
    '/api/v1/admin/dashboard',
    { preHandler: requireAdmin },
    async () => {
      return appRepo.getAdminDashboardSummary();
    },
  );

  // Admin Data Intelligence Centre — Historical Education Statistics (Strictly Separate from Opportunities)
  app.get(
    '/api/v1/admin/data-intelligence',
    { preHandler: requireDataManagerOrAdmin },
    async () => {
      const configuredIds = env.DATA_GOV_IN_RESOURCE_IDS.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const summary = await statsRepo.getDataIntelligenceSummary(Boolean(env.DATA_GOV_IN_API_KEY.trim()));
      return {
        ...summary,
        configuredResourceIds: configuredIds,
      };
    },
  );

  app.get(
    '/api/v1/admin/data-intelligence/:resourceId',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const resourceId = (req.params as { resourceId: string }).resourceId.trim();
      if (!/^[a-f0-9-]{8,64}$/i.test(resourceId)) {
        return reply.code(400).send({ error: 'INVALID_RESOURCE_ID' });
      }
      const summary = await statsRepo.getDataIntelligenceSummary(Boolean(env.DATA_GOV_IN_API_KEY.trim()));
      const dataset = summary.datasets.find((d) => d.resourceId === resourceId) ?? null;
      const records = summary.historicalRecords.filter((r) => r.resourceId === resourceId);
      const history = await statsRepo.getResourceHistoryAndDetail(resourceId);
      if (!dataset) {
        return reply.code(404).send({ error: 'RESOURCE_NOT_FOUND' });
      }
      return { dataset, records, history };
    },
  );

  app.get(
    '/api/v1/admin/data-intelligence/:resourceId/history',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const resourceId = (req.params as { resourceId: string }).resourceId.trim();
      if (!/^[a-f0-9-]{8,64}$/i.test(resourceId)) {
        return reply.code(400).send({ error: 'INVALID_RESOURCE_ID' });
      }
      const history = await statsRepo.getResourceHistoryAndDetail(resourceId);
      return { resourceId, history };
    },
  );

  app.post(
    '/api/v1/admin/data-intelligence/:resourceId/test',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const resourceId = (req.params as { resourceId: string }).resourceId.trim();
      if (!/^[a-f0-9-]{8,64}$/i.test(resourceId)) {
        return reply.code(400).send({ error: 'INVALID_RESOURCE_ID' });
      }
      return pipeline.testDataGovInDatasetConnection(resourceId, env.DATA_GOV_IN_API_KEY);
    },
  );

  app.post(
    '/api/v1/admin/data-intelligence/:resourceId/sync',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const resourceId = (req.params as { resourceId: string }).resourceId.trim();
      if (!/^[a-f0-9-]{8,64}$/i.test(resourceId)) {
        return reply.code(400).send({ error: 'INVALID_RESOURCE_ID' });
      }
      return pipeline.syncHistoricalEducationDataset({
        resourceId,
        apiKey: env.DATA_GOV_IN_API_KEY,
        offset: 0,
        limit: 10,
      });
    },
  );

  app.get('/api/v1/intelligence/overview', async () => {
    const cacheKey = 'intelligence:overview';
    const cached = publicCache.get<Awaited<ReturnType<typeof intelligenceSuite.getEnterpriseOverview>>>(cacheKey);
    if (cached) return cached;
    const overview = await intelligenceSuite.getEnterpriseOverview();
    publicCache.set(cacheKey, overview);
    return overview;
  });

  app.get('/api/v1/intelligence/duplicates', async () => {
    const clusters = await intelligenceSuite.duplicateDetection.findDuplicates();
    return { clusters };
  });

  app.get('/api/v1/intelligence/changes', async () => {
    const res = await db.query<{
      change_id: string;
      opportunity_id: string;
      change_type: string;
      field_name: string;
      previous_value: string | null;
      new_value: string | null;
      detected_by: string;
      detected_at: string | Date;
    }>(
      `SELECT change_id, opportunity_id, change_type, field_name, previous_value, new_value, detected_by, detected_at
       FROM opportunity_change_logs
       ORDER BY detected_at DESC
       LIMIT 50`,
    );
    return { changes: res.rows };
  });

  const ResolveDuplicateSchema = z.object({
    duplicateOpportunityId: z.string().uuid(),
    canonicalOpportunityId: z.string().uuid(),
    reason: z.string().min(4).max(300),
    similarityScore: z.number().min(0).max(1).default(0.95),
  });

  app.post(
    '/api/v1/admin/data-intelligence/resolve-duplicate',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const parsed = ResolveDuplicateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const actorId = (req as FastifyRequest & { authUser?: AuthUser }).authUser?.userId ?? 'admin_reviewer';
      await intelligenceSuite.duplicateDetection.archiveDuplicateWithAudit({
        primaryId: parsed.data.canonicalOpportunityId,
        duplicateId: parsed.data.duplicateOpportunityId,
        resolvedBy: actorId,
        similarityScore: parsed.data.similarityScore,
        details: parsed.data.reason,
      });
      publicCache.invalidateAll();
      return {
        archived: true,
        duplicateOpportunityId: parsed.data.duplicateOpportunityId,
        canonicalOpportunityId: parsed.data.canonicalOpportunityId,
      };
    },
  );

  app.post(
    '/api/v1/admin/sources/check-connectors',
    { preHandler: requireAdmin },
    async (req) => {
      const body = (req.body as { performNetworkCheck?: boolean; sourceIds?: string[]; timeoutMs?: number }) ?? {};
      const allSources = await repo.listSources();
      const targetSources = body.sourceIds?.length
        ? allSources.filter((s) => body.sourceIds!.includes(s.sourceId))
        : allSources;
      const results = [];
      for (const src of targetSources) {
        results.push(
          await autonomousAgent.runConnectorAudit(src, {
            performNetworkCheck: Boolean(body.performNetworkCheck),
            timeoutMs: body.timeoutMs ?? 4500,
          }),
        );
      }
      return {
        checkedAt: new Date().toISOString(),
        checkedCount: results.length,
        accessibleCount: results.filter((r) => r.accessible).length,
        rateLimitedCount: results.filter((r) => r.rateLimited).length,
        results,
      };
    },
  );

  app.post(
    '/api/v1/admin/sources/sync-all',
    { preHandler: requireDataManagerOrAdmin },
    async (req) => {
      const body = (req.body as { performNetworkCheck?: boolean; respectBackoff?: boolean; timeoutMs?: number }) ?? {};
      const allSources = await repo.listSources();
      const { OfficialSourceAdapterRegistry } = await import('./ingestion/sourceAdapters.js');
      const registry = new OfficialSourceAdapterRegistry(db);
      const summary = await registry.syncAllOfficialSources(allSources, {
        performNetworkCheck: Boolean(body.performNetworkCheck),
        respectBackoff: body.respectBackoff ?? true,
        timeoutMs: body.timeoutMs ?? 4500,
      });
      publicCache.invalidateAll();
      return {
        ...summary,
        mySchemeApi: registry.checkMySchemeApiStatus(env),
      };
    },
  );

  app.get('/api/v1/data-quality/summary', async () => {
    const ov = await intelligenceSuite.getEnterpriseOverview();
    return {
      totalScholarships: ov.totals.totalOpportunities,
      verifiedScholarships: ov.totals.verifiedOpportunities,
      activeScholarships: ov.totals.activeOpportunities,
      upcomingScholarships: ov.totals.upcomingOpportunities,
      expiredScholarships: ov.totals.expiredOpportunities,
      upcomingDeadlines: ov.totals.upcomingDeadlinesCount,
      governmentSourcesCount: ov.totals.governmentSourcesCount,
      lastSuccessfulSync: ov.lastSynchronization,
      awaitingVerification: ov.totals.pendingVerification,
      duplicateRecordsDetected: ov.totals.duplicateRecordsDetected,
      sampleFixturesDisplayedAsVerified: false,
    };
  });

  app.get('/api/v1/agent/activities', async () => {
    const activities = await autonomousAgent.listAgentActivities(30);
    return { activities };
  });

  const EligibilityPortfolioSchema = z.object({
    profile: z.object({
      age: z.number().int().min(5).max(100).optional(),
      gender: z.enum(['female', 'male', 'other']).optional(),
      regionCode: z.string().max(32).optional(),
      domicileState: z.string().max(32).optional(),
      annualHouseholdIncomeInr: z.number().nonnegative().optional(),
      educationLevel: z.string().max(64).optional(),
      courseType: z.string().max(64).optional(),
      institutionName: z.string().max(160).optional(),
      socialCategory: z.string().max(32).optional(),
      academicScorePercent: z.number().min(0).max(100).optional(),
      hasDisabilityCertificate: z.boolean().optional(),
      disabilityPercent: z.number().int().min(0).max(100).optional(),
      isOrphanOrDefenseWard: z.boolean().optional(),
      attendedGovtSchool: z.boolean().optional(),
    }),
    availableDocTypes: z.array(z.string()).max(20).default([]),
    userAuthorized: z.boolean().default(false),
    syncSubjectId: z.string().uuid().optional(),
  });

  app.post('/api/v1/agent/eligibility-portfolio', async (req, reply) => {
    const parsed = EligibilityPortfolioSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_ELIGIBILITY_REQUEST', issues: parsed.error.issues });
    }
    return autonomousAgent.checkEligibility(parsed.data.profile, parsed.data.availableDocTypes, {
      syncSubjectId: parsed.data.syncSubjectId,
      userAuthorized: parsed.data.userAuthorized,
    });
  });

  app.post('/api/v1/agent/personalized-report', async (req, reply) => {
    const parsed = EligibilityPortfolioSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_REPORT_REQUEST', issues: parsed.error.issues });
    }
    return autonomousAgent.generatePersonalizedReport(
      parsed.data.profile,
      parsed.data.availableDocTypes,
      {
        syncSubjectId: parsed.data.syncSubjectId,
        userAuthorized: parsed.data.userAuthorized,
      },
    );
  });

  const AgentChecklistSchema = z.object({
    opportunityId: z.string().uuid(),
    profile: EligibilityPortfolioSchema.shape.profile.default({}),
    availableDocTypes: z.array(z.string()).max(20).default([]),
    persist: z.boolean().default(false),
    userAuthorized: z.boolean().default(false),
    syncSubjectId: z.string().uuid().optional(),
  });

  app.post('/api/v1/agent/checklist', async (req, reply) => {
    const parsed = AgentChecklistSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_CHECKLIST_REQUEST', issues: parsed.error.issues });
    }
    try {
      return await autonomousAgent.generatePersonalizedChecklist(
        parsed.data.opportunityId,
        parsed.data.profile,
        parsed.data.availableDocTypes,
        {
          syncSubjectId: parsed.data.syncSubjectId,
          persist: parsed.data.persist,
          userAuthorized: parsed.data.userAuthorized,
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checklist error';
      return reply.code(msg.includes('AUTHORIZATION_REQUIRED') ? 403 : 404).send({
        error: msg.includes('AUTHORIZATION_REQUIRED') ? 'AUTHORIZATION_REQUIRED' : 'CHECKLIST_ERROR',
        message: msg,
      });
    }
  });

  const CsvImportRequestSchema = z.object({
    mode: z.enum(['local_datasets', 'raw_csv']).default('local_datasets'),
    fileName: z.string().min(1).max(180).optional(),
    csvContent: z.string().min(1).max(5 * 1024 * 1024).optional(),
    sourceId: z.string().max(64).optional(),
    allowDuplicateFileReplay: z.boolean().default(false),
  });

  app.post(
    '/api/v1/admin/data-intelligence/import-csv',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const parsed = CsvImportRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_CSV_IMPORT_REQUEST', issues: parsed.error.issues });
      }
      if (parsed.data.mode === 'raw_csv') {
        if (!parsed.data.fileName || !parsed.data.csvContent) {
          return reply.code(400).send({ error: 'CSV_FILENAME_AND_CONTENT_REQUIRED' });
        }
        const importer = await import('./ingestion/csvImporter.js');
        const inst = new importer.CsvDatasetImporter(db);
        const report = await inst.importCsvContent(parsed.data.fileName, parsed.data.csvContent, {
          allowDuplicateFileReplay: parsed.data.allowDuplicateFileReplay,
          sourceId: parsed.data.sourceId,
        });
        publicCache.invalidateAll();
        return { totalFiles: 1, reports: [report] };
      }
      const bulkOut = await intelligenceSuite.databaseIngestion.ingestAllDatasets();
      publicCache.invalidateAll();
      return bulkOut;
    },
  );

  app.post(
    '/api/v1/admin/data-intelligence/run-agents',
    { preHandler: requireAdmin },
    async (req) => {
      const performNetwork = Boolean((req.body as { performNetworkHeadCheck?: boolean })?.performNetworkHeadCheck);
      const sweepOut = await intelligenceSuite.runFullMaintenanceSweep({ performNetworkHeadCheck: performNetwork });
      publicCache.invalidateAll();
      return sweepOut;
    },
  );

  app.post(
    '/api/v1/admin/data-intelligence/refresh-sources',
    { preHandler: requireAdmin },
    async (req) => {
      const performNetwork = (req.body as { performNetworkHeadCheck?: boolean })?.performNetworkHeadCheck ?? true;
      const results = await intelligenceSuite.sourceVerification.refreshOfficialSources({
        performNetworkHeadCheck: Boolean(performNetwork),
      });
      publicCache.invalidateAll();
      return {
        checkedAt: new Date().toISOString(),
        totalSources: results.length,
        accessibleCount: results.filter((r) => r.accessible).length,
        results,
      };
    },
  );

  const UpdateTrackingSchema = z.object({
    portalStatus: z.enum([
      'drafting',
      'awaiting_final_confirmation',
      'submitted',
      'missing_documents',
      'defective_application',
      'institute_verification',
      'department_verification',
      'approved',
      'rejected',
      'renewal_due',
      'submission_failed',
    ]),
    notes: z.string().max(400).optional(),
    nextActionDateIso: z.string().datetime().nullable().optional(),
    renewalDateIso: z.string().datetime().nullable().optional(),
  });

  app.post(
    '/api/v1/admin/submissions/:applicationId/status',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const idParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
      const bodyParsed = UpdateTrackingSchema.safeParse(req.body ?? {});
      if (!idParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: 'INVALID_TRACKING_UPDATE' });
      }
      try {
        const actor = (req as FastifyRequest & { authUser?: AuthUser }).authUser;
        return await appRepo.updateApplicationTrackingStatus(idParsed.data, {
          ...bodyParsed.data,
          actorType: 'admin',
          actorId: actor?.userId ?? 'admin_reviewer',
        });
      } catch (err) {
        return reply.code(404).send({
          error: 'APPLICATION_NOT_FOUND',
          message: err instanceof Error ? err.message : 'Not found',
        });
      }
    },
  );

  // ANANTA UNIVERSAL INTELLIGENCE (Gemini Multimodal + 8-Agent Orchestrator + Function Calling)
  const resolveUniversalSubject = async (req: FastifyRequest): Promise<string> => {
    const user = await resolveOptionalUser(req);
    if (user) return user.syncSubjectId;
    if (requireVerifiedSession) {
      return crypto.randomUUID();
    }
    const rawHeader = req.headers['x-sync-subject-id'];
    if (typeof rawHeader === 'string' && z.string().uuid().safeParse(rawHeader).success) {
      return rawHeader;
    }
    return '00000000-0000-4000-8000-000000000099';
  };

  app.get('/api/v1/universal/status', async (req) => {
    const query = (req.query as { probe?: string; refresh?: string }) ?? {};
    const probe = query.probe === 'true';
    const refresh = query.refresh === 'true';
    const connectivity = probe
      ? await geminiService.checkConnectivity({ forceRefresh: refresh, includeLiveCheck: true })
      : null;
    return {
      geminiConfigured: geminiService.isConfigured(),
      model: geminiService.model,
      liveModel: geminiService.liveModel,
      tools: GEMINI_FUNCTION_DECLARATIONS.map((f) => f.name),
      domains: UNIVERSAL_DOMAIN_MODULES,
      connectivity,
    };
  });

  app.post(
    '/api/v1/universal/process',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = UniversalProcessRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_UNIVERSAL_INPUT', issues: parsed.error.issues });
      }
      const subjectId = await resolveUniversalSubject(req);
      try {
        return await universalOrchestrator.process(parsed.data, subjectId);
      } catch (err) {
        return reply.code(422).send({
          error: 'UNIVERSAL_PROCESSING_FAILED',
          message: err instanceof Error ? err.message : 'Unable to process multimodal input.',
        });
      }
    },
  );

  app.post(
    '/api/v1/universal/process/stream',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = UniversalProcessRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_UNIVERSAL_INPUT', issues: parsed.error.issues });
      }
      const subjectId = await resolveUniversalSubject(req);

      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });

      const writeSse = (event: string, data: unknown) => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const result = await universalOrchestrator.process(parsed.data, subjectId, (evt) => {
          writeSse(evt.type, evt);
        });
        writeSse('final', result);
      } catch (err) {
        writeSse('error', {
          error: 'UNIVERSAL_STREAM_ERROR',
          message: err instanceof Error ? err.message : 'Stream processing failed.',
        });
      } finally {
        reply.raw.end();
      }
    },
  );

  app.post(
    '/api/v1/universal/execute-tool',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = ExecuteToolRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_TOOL_REQUEST', issues: parsed.error.issues });
      }
      const userTools = new Set([
        'saveScholarship',
        'createReminder',
        'updateApplicationProgress',
        'getSavedApplications',
      ]);
      let subjectId: string;
      if (requireVerifiedSession && userTools.has(parsed.data.toolName)) {
        const owner = await resolveOwnedSubject(req, reply);
        if (!owner) return;
        subjectId = owner.syncSubjectId;
      } else {
        subjectId = await resolveUniversalSubject(req);
      }
      return universalOrchestrator.getToolRegistry().execute({
        toolName: parsed.data.toolName,
        args: parsed.data.args,
        syncSubjectId: subjectId,
        userConfirmed: parsed.data.userConfirmed,
        sessionId: parsed.data.sessionId,
      });
    },
  );

  app.post('/api/v1/universal/demo', async (req) => {
    const subjectId = await resolveUniversalSubject(req);
    const demo = getHackathonSampleScenario();
    const result = await universalOrchestrator.process(
      {
        text: demo.text,
        files: demo.sampleDocuments.map((d) => ({
          name: d.name,
          mimeType: d.mimeType,
          base64: Buffer.from(d.content, 'utf8').toString('base64'),
          byteSize: Buffer.byteLength(d.content, 'utf8'),
        })),
        language: 'en',
        documentConsentGranted: true,
        aiConsentGranted: true,
        persistSession: false,
        sampleDemoMode: true,
        scrubbedProfile: demo.scrubbedProfile,
      },
      subjectId,
    );
    return {
      demoBanner: demo.sampleLabel,
      demoStudent: demo.studentName,
      result,
    };
  });

  app.get('/api/v1/universal/history', async (req, reply) => {
    let subjectId: string;
    if (requireVerifiedSession) {
      const owner = await resolveOwnedSubject(req, reply);
      if (!owner) return;
      subjectId = owner.syncSubjectId;
    } else {
      subjectId = await resolveUniversalSubject(req);
    }
    const res = await db.query<{
      session_id: string;
      detected_intent: string;
      detected_domain: string;
      user_goal: string;
      gemini_used: boolean;
      confidence: string | number;
      created_at: string | Date;
    }>(
      `SELECT session_id, detected_intent, detected_domain, user_goal, gemini_used, confidence, created_at
       FROM universal_sessions
       WHERE sync_subject_id = $1
       ORDER BY created_at DESC
       LIMIT 15`,
      [subjectId],
    );
    return {
      items: res.rows.map((r) => ({
        sessionId: r.session_id,
        detectedIntent: r.detected_intent,
        detectedDomain: r.detected_domain,
        userGoal: r.user_goal,
        geminiUsed: Boolean(r.gemini_used),
        confidence: Number(r.confidence),
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });

  app.get('/api/v1/agents/architecture', async () => {
    return {
      totalAgents: SEVEN_AGENT_ROSTER.length,
      geminiConfigured: geminiService.isConfigured(),
      agents: SEVEN_AGENT_ROSTER,
    };
  });

  const SevenAgentPipelineSchema = z.object({
    query: z.string().min(2).max(1000),
    profile: EligibilityPortfolioSchema.shape.profile.optional(),
    availableDocTypes: z.array(z.string()).max(20).optional(),
    syncSubjectId: z.string().uuid().optional(),
    persistChecklistForOpportunityId: z.string().uuid().optional(),
    userAuthorized: z.boolean().default(false),
  });

  app.post('/api/v1/agents/pipeline', async (req, reply) => {
    const parsed = SevenAgentPipelineSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_PIPELINE_REQUEST', issues: parsed.error.issues });
    }
    return sevenAgentCoordinator.runPipeline({
      query: parsed.data.query,
      profile: parsed.data.profile,
      availableDocTypes: parsed.data.availableDocTypes,
      aiProvider,
      syncSubjectId: parsed.data.syncSubjectId,
      persistChecklistForOpportunityId: parsed.data.persistChecklistForOpportunityId,
      userAuthorized: parsed.data.userAuthorized,
    });
  });

  app.get('/api/v1/agents/roster-12', async () => {
    return {
      totalAgents: TWELVE_AGENT_ROSTER.length,
      geminiConfigured: geminiService.isConfigured(),
      agents: TWELVE_AGENT_ROSTER,
    };
  });

  app.post('/api/v1/agents/pipeline-12', async (req, reply) => {
    const parsed = SevenAgentPipelineSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_PIPELINE_REQUEST', issues: parsed.error.issues });
    }
    return sevenAgentCoordinator.runTwelveAgentPipeline({
      query: parsed.data.query,
      profile: parsed.data.profile,
      availableDocTypes: parsed.data.availableDocTypes,
      aiProvider,
      syncSubjectId: parsed.data.syncSubjectId,
      persistChecklistForOpportunityId: parsed.data.persistChecklistForOpportunityId,
      userAuthorized: parsed.data.userAuthorized,
    });
  });

  // Stage 8: Consented Document Intelligence Extraction & Metadata Confirmation (Zero Raw File Storage)
  const ExtractDocMetaSchema = z.object({
    fileName: z.string().min(1).max(180),
    mimeType: z.string().min(3).max(120),
    base64Content: z.string().min(4).max(8 * 1024 * 1024),
    consentGranted: z.boolean(),
    docTypeHint: z.string().max(48).optional(),
  });

  app.post(
    '/api/v1/documents/extract-metadata',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
    const parsed = ExtractDocMetaSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_DOCUMENT_PAYLOAD', issues: parsed.error.issues });
    }
    if (!parsed.data.consentGranted) {
      return reply.code(403).send({
        error: 'DOCUMENT_CONSENT_REQUIRED',
        message: 'Explicit user consent is required before extracting document metadata.',
      });
    }

    const byteSize = Buffer.byteLength(parsed.data.base64Content, 'base64');
    return geminiDocAnalyzer.analyzeDocument({
      traceId: `doc_${Date.now()}`,
      file: {
        name: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        base64: parsed.data.base64Content,
        byteSize,
      },
      consentGranted: parsed.data.consentGranted,
      docTypeHint: parsed.data.docTypeHint,
    });
  });

  // Centralized Google Gemini Provider, Research, Eligibility & OAuth Status Routes
  app.get('/api/v1/gemini/status', async (req) => {
    const query = (req.query as { probe?: string; refresh?: string; live?: string }) ?? {};
    const skipProbe = query.probe === 'false';
    const forceRefresh = query.refresh === 'true';
    const includeLiveCheck = query.live === 'true' || query.probe === 'true';
    const envCheck = validateGeminiEnv(env);
    const publicStatus = geminiProvider.getPublicStatus();

    const connectivity = !skipProbe
      ? await geminiService.checkConnectivity({
          forceRefresh,
          includeLiveCheck,
        })
      : {
          geminiConfigured: publicStatus.configured,
          connected: false,
          status: envCheck.missing.includes('GEMINI_API_KEY')
            ? ('API_KEY_MISSING' as const)
            : !envCheck.valid
              ? ('MODEL_NOT_SUPPORTED' as const)
              : ('SERVICE_UNAVAILABLE' as const),
          model: publicStatus.model,
          liveModel: publicStatus.liveModel,
          liveApiVersion: publicStatus.liveApiVersion,
          error: envCheck.valid ? null : envCheck.errorMessage,
          checkedAt: new Date().toISOString(),
        };

    const effectiveStatus = envCheck.missing.includes('GEMINI_API_KEY')
      ? 'API_KEY_MISSING'
      : !envCheck.valid
        ? 'MODEL_NOT_SUPPORTED'
        : connectivity.status;

    return {
      ...publicStatus,
      geminiConfigured: connectivity.geminiConfigured,
      connected: envCheck.valid ? connectivity.connected : false,
      status: effectiveStatus,
      error: envCheck.valid ? connectivity.error : envCheck.errorMessage,
      checkedAt: connectivity.checkedAt,
      liveSupported: connectivity.liveSupported,
      latencyMs: connectivity.latencyMs,
      cached: connectivity.cached ?? false,
      envValid: envCheck.valid,
      validationError: envCheck.valid ? null : envCheck.errorMessage,
      connectivity: skipProbe ? null : connectivity,
    };
  });

  app.get('/api/v1/auth/google/status', async () => {
    const status = validateGoogleOAuthEnv(env);
    const caps = authService.getAuthCapabilities();
    const rawSupaUrl = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
    const rawAnonKey = (env.SUPABASE_ANON_KEY ?? '').trim();
    const rawServiceKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    let anonIsServiceRole = false;
    const anonParts = rawAnonKey.split('.');
    if (anonParts.length === 3 && anonParts[1]) {
      try {
        const claims = JSON.parse(Buffer.from(anonParts[1], 'base64url').toString('utf8')) as {
          role?: unknown;
        };
        anonIsServiceRole = claims.role === 'service_role';
      } catch {
        // Non-JWT anon token format
      }
    }
    const hasValidSupaUrl =
      rawSupaUrl.startsWith('https://') && !rawSupaUrl.includes('your-project-ref');
    const hasNonPlaceholderAnon =
      Boolean(rawAnonKey) && !rawAnonKey.includes('your-supabase-');
    const isSecretInAnonEnv =
      rawAnonKey.startsWith('sb_secret_') ||
      (Boolean(rawServiceKey) && rawAnonKey === rawServiceKey) ||
      anonIsServiceRole;
    const publicClientConfig =
      hasValidSupaUrl && hasNonPlaceholderAnon && !isSecretInAnonEnv
        ? { supabaseUrl: rawSupaUrl, supabaseAnonKey: rawAnonKey }
        : null;
    const publicClientStatusReason = !hasValidSupaUrl
      ? 'SUPABASE_URL_MISSING'
      : !hasNonPlaceholderAnon
        ? 'ANON_KEY_MISSING'
        : isSecretInAnonEnv
          ? 'SERVICE_ROLE_KEY_IN_ANON_ENV'
          : 'READY';

    return {
      configured: status.configured,
      supabaseOAuthReady: status.supabaseOAuthReady,
      primaryProvider: caps.primaryProvider,
      missing: status.missing,
      redirectValid: status.redirectValid,
      redirectUriConfigured: Boolean((env.GOOGLE_REDIRECT_URI ?? '').trim()),
      defaultRedirectUri: caps.defaultRedirectUri,
      allowedRedirectOrigins: caps.allowedRedirectOrigins,
      supportedAccountTypes: caps.supportedAccountTypes,
      productionStrictMode: caps.productionStrictMode,
      publicClientConfig,
      publicClientStatusReason,
    };
  });

  app.get(
    '/api/v1/auth/google/url',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const redirectTo = (req.query as { redirectTo?: string })?.redirectTo;
      const out = await authService.getGoogleOAuthUrl(redirectTo);
      if (!out.available && redirectTo && out.reason?.toLowerCase().includes('redirect')) {
        return reply.code(400).send({
          error: 'INVALID_REDIRECT_URI',
          message: out.reason,
          ...out,
        });
      }
      return out;
    },
  );

  app.get(
    '/api/v1/auth/google/callback',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const query = req.query as { code?: string; error?: string; error_description?: string } | undefined;
      if (query?.error) {
        return reply.code(400).send({
          error: query.error,
          message: query.error_description ?? 'Google OAuth authorization declined or failed.',
        });
      }
      if (!query?.code) {
        return reply.code(400).send({ error: 'MISSING_OAUTH_CODE', message: 'Missing OAuth authorization code.' });
      }
      try {
        return await authService.completeGoogleOAuthCallback({ code: query.code });
      } catch (err) {
        return reply.code(401).send({
          error: 'OAUTH_CALLBACK_FAILED',
          message: err instanceof Error ? err.message : 'Unable to exchange Google OAuth code.',
        });
      }
    },
  );

  app.post(
    '/api/v1/auth/google/exchange',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          code: z.string().min(4).max(1024).optional(),
          accessToken: z.string().min(10).max(4096).optional(),
          refreshToken: z.string().min(10).max(2048).optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success || (!parsed.data.code && !parsed.data.accessToken)) {
        return reply.code(400).send({
          error: 'INVALID_OAUTH_EXCHANGE',
          message: 'Provide an authorization code or verified Supabase accessToken.',
        });
      }
      try {
        return await authService.completeGoogleOAuthCallback(parsed.data);
      } catch (err) {
        return reply.code(401).send({
          error: 'OAUTH_EXCHANGE_FAILED',
          message: err instanceof Error ? err.message : 'OAuth session verification failed.',
        });
      }
    },
  );

  app.post(
    '/api/v1/gemini/research',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          query: z.string().min(2).max(600),
          regionCode: z.string().max(16).optional(),
          syncSubjectId: z.string().uuid().optional(),
          aiConsentGranted: z.boolean().default(false),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_RESEARCH_QUERY', issues: parsed.error.issues });
      }
      const optionalUser = await resolveOptionalUser(req);
      const subjectId = requireVerifiedSession
        ? (optionalUser?.syncSubjectId ?? crypto.randomUUID())
        : (optionalUser?.syncSubjectId ?? parsed.data.syncSubjectId ?? (await resolveUniversalSubject(req)));
      return geminiResearchAgent.researchQuery({
        traceId: `res_${Date.now()}`,
        query: parsed.data.query,
        syncSubjectId: subjectId,
        regionCode: parsed.data.regionCode,
        aiConsentGranted: parsed.data.aiConsentGranted,
      });
    },
  );

  app.post(
    '/api/v1/gemini/eligibility-explain',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          opportunityId: z.string().uuid(),
          profile: z.record(z.string(), z.unknown()).default({}),
          availableDocTypes: z.array(z.string()).default([]),
          language: z.enum(['en', 'ta']).default('en'),
          aiConsentGranted: z.boolean().default(false),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_ELIGIBILITY_REQUEST', issues: parsed.error.issues });
      }
      const optionalUser = await resolveOptionalUser(req);
      let effectiveProfile = parsed.data.profile;
      let effectiveDocs = parsed.data.availableDocTypes;
      if (optionalUser?.syncSubjectId && Object.keys(effectiveProfile).length === 0) {
        const dbSig = await eligibilityRepo.loadStudentSignalsFromDb(optionalUser.syncSubjectId);
        if (dbSig.found) {
          effectiveProfile = dbSig.profile;
          if (effectiveDocs.length === 0) effectiveDocs = dbSig.availableDocTypes;
        }
      }
      const out = await geminiEligibilityAgent.explainEligibility({
        traceId: `elig_${Date.now()}`,
        opportunityId: parsed.data.opportunityId,
        profile: effectiveProfile,
        availableDocTypes: effectiveDocs,
        syncSubjectId: optionalUser?.syncSubjectId,
        language: parsed.data.language,
        aiConsentGranted: parsed.data.aiConsentGranted,
      });
      if (!out) {
        return reply.code(404).send({ error: 'OPPORTUNITY_NOT_FOUND' });
      }
      return out;
    },
  );

  // Stage 6 Complete Gemini Intelligence Platform Routes (Unified Single Provider)
  app.get('/api/v1/gemini/agents', async () => {
    return {
      provider: geminiProvider.getPublicStatus(),
      totalAgents: STAGE6_SPECIALIZED_AGENTS.length,
      agents: STAGE6_SPECIALIZED_AGENTS,
    };
  });

  app.get('/api/v1/gemini/usage', async () => {
    return geminiProvider.getUsageMetrics();
  });

  app.post(
    '/api/v1/gemini/compare',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          opportunityIds: z.array(z.string().uuid()).min(2).max(4),
          language: z.enum(['en', 'ta']).default('en'),
          aiConsentGranted: z.boolean().default(false),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_COMPARE_REQUEST', issues: parsed.error.issues });
      }
      const optionalUser = await resolveOptionalUser(req);
      return stage6Hub.compareScholarships({
        opportunityIds: parsed.data.opportunityIds,
        syncSubjectId: optionalUser?.syncSubjectId,
        language: parsed.data.language,
        aiConsentGranted: parsed.data.aiConsentGranted,
      });
    },
  );

  app.post(
    '/api/v1/gemini/assist',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          message: z.string().min(1).max(1200),
          workspaceContext: z
            .enum(['discover', 'dashboard', 'vault', 'tracker', 'onboarding'])
            .default('discover'),
          agentHint: z
            .enum([
              'scholarship_research',
              'government_scheme',
              'private_scholarship',
              'eligibility_explanation',
              'student_guidance',
              'document_analysis',
              'application_preparation',
              'deadline_monitoring',
            ])
            .optional(),
          opportunityId: z.string().uuid().optional(),
          compareOpportunityIds: z.array(z.string().uuid()).max(4).optional(),
          regionCode: z.string().max(16).optional(),
          language: z.enum(['en', 'ta']).default('en'),
          aiConsentGranted: z.boolean().default(false),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_ASSIST_REQUEST', issues: parsed.error.issues });
      }
      const optionalUser = await resolveOptionalUser(req);
      const rawSubject = req.headers['x-sync-subject-id'];
      const headerSubject =
        typeof rawSubject === 'string' && z.string().uuid().safeParse(rawSubject).success
          ? rawSubject
          : null;
      return stage6Hub.routeContextualAssistance({
        message: parsed.data.message,
        workspaceContext: parsed.data.workspaceContext,
        agentHint: parsed.data.agentHint,
        opportunityId: parsed.data.opportunityId,
        compareOpportunityIds: parsed.data.compareOpportunityIds,
        regionCode: parsed.data.regionCode,
        syncSubjectId: requireVerifiedSession
          ? optionalUser?.syncSubjectId
          : (optionalUser?.syncSubjectId ?? headerSubject ?? undefined),
        language: parsed.data.language,
        aiConsentGranted: parsed.data.aiConsentGranted,
      });
    },
  );

  const ConfirmDocMetaSchema = z.object({
    syncSubjectId: z.string().uuid(),
    docType: z.string().min(2).max(64),
    mimeType: z.string().min(3).max(120),
    byteSize: z.number().int().min(0).max(50 * 1024 * 1024),
    issuedAtIso: z.string().nullable().optional(),
    expiresAtIso: z.string().nullable().optional(),
    extractedFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
    extractionSource: z.string().max(48).default('manual'),
    ocrConfidence: z.number().min(0).max(1).default(1),
    userConfirmed: z.boolean(),
  });

  app.post('/api/v1/documents/confirm-metadata', async (req, reply) => {
    const parsed = ConfirmDocMetaSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_CONFIRMATION_PAYLOAD', issues: parsed.error.issues });
    }
    if (!parsed.data.userConfirmed) {
      return reply.code(403).send({
        error: 'CONFIRMATION_REQUIRED',
        message: 'Student confirmation is required before storing extracted document metadata.',
      });
    }
    const optionalUser = await resolveOptionalUser(req);
    if (optionalUser && parsed.data.syncSubjectId !== optionalUser.syncSubjectId && optionalUser.role !== 'admin') {
      return reply.code(403).send({
        error: 'FORBIDDEN_SUBJECT_ACCESS',
        message: 'Authenticated students can only confirm documents for their own vault.',
      });
    }
    let effectiveSubjectId = optionalUser?.syncSubjectId ?? parsed.data.syncSubjectId;
    if (requireVerifiedSession) {
      const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
      if (!owner) return;
      effectiveSubjectId = owner.syncSubjectId;
    }
    const d = parsed.data;
    const inserted = await db.query<{ doc_id: string }>(
      `INSERT INTO student_document_metadata (
         sync_subject_id, user_id, doc_type, mime_type, byte_size,
         issued_at, expires_at, verified, extracted_fields, user_confirmed,
         confirmed_at, extraction_source, ocr_confidence
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8::jsonb, TRUE, NOW(), $9, $10)
       RETURNING doc_id`,
      [
        effectiveSubjectId,
        optionalUser?.userId ?? null,
        d.docType,
        d.mimeType,
        d.byteSize,
        d.issuedAtIso ?? null,
        d.expiresAtIso ?? null,
        JSON.stringify(d.extractedFields),
        d.extractionSource,
        d.ocrConfidence,
      ],
    );
    const reEval = await eligibilityRepo.evaluateAndPersistForStudent({
      syncSubjectId: effectiveSubjectId,
      userId: optionalUser?.userId ?? null,
      triggerEvent: 'document_updated',
    });
    return reply.code(201).send({
      saved: true,
      docId: inserted.rows[0]!.doc_id,
      reassessment: {
        assessedCount: reEval.assessedCount,
        historyRecordedCount: reEval.historyRecordedCount,
      },
    });
  });

  // Stage 7 — Production Private Document Vault (Supabase Storage + Validation + Malware Scan + Signed URLs)
  const VaultUploadSchema = z.object({
    title: z.string().min(1).max(140),
    docType: z.string().min(2).max(64),
    fileName: z.string().min(1).max(180),
    mimeType: z.string().min(3).max(120),
    base64Content: z.string().min(4).max(15 * 1024 * 1024),
    issuedAtIso: z.string().nullable().optional(),
    expiresAtIso: z.string().nullable().optional(),
    retentionDays: z.number().int().min(30).max(3650).optional(),
    consentGranted: z.boolean(),
    extractWithGemini: z.boolean().default(false),
  });

  app.get('/api/v1/documents/vault', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    return vaultRepo.listDocuments(owner.syncSubjectId);
  });

  app.get('/api/v1/documents/vault/history', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const history = await vaultRepo.listUploadHistory(owner.syncSubjectId);
    return { syncSubjectId: owner.syncSubjectId, history };
  });

  app.get('/api/v1/documents/checklists', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const qOppId = (req.query as { opportunityId?: string })?.opportunityId;
    if (qOppId && !z.string().uuid().safeParse(qOppId).success) {
      return reply.code(400).send({ error: 'INVALID_OPPORTUNITY_ID' });
    }
    const checklists = await vaultRepo.buildApplicationChecklists(owner.syncSubjectId, qOppId);
    return { syncSubjectId: owner.syncSubjectId, checklists };
  });

  app.post(
    '/api/v1/documents/vault/upload',
    { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const owner = await resolveOwnedSubject(req, reply);
      if (!owner) return;
      const parsed = VaultUploadSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_VAULT_UPLOAD', issues: parsed.error.issues });
      }
      try {
        const result = await vaultRepo.uploadDocument({
          syncSubjectId: owner.syncSubjectId,
          userId: owner.userId,
          ...parsed.data,
          docAnalyzer: parsed.data.extractWithGemini ? geminiDocAnalyzer : undefined,
        });
        return reply.code(201).send(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Vault upload failed.';
        if (msg.startsWith('DOCUMENT_CONSENT_REQUIRED:') || msg.startsWith('GUARDIAN_CONSENT_REQUIRED:')) {
          return reply.code(403).send({ error: msg.split(':')[0], message: msg });
        }
        if (msg.startsWith('UNSAFE_DOCUMENT_BLOCKED:')) {
          return reply.code(422).send({ error: 'UNSAFE_DOCUMENT_BLOCKED', message: msg });
        }
        throw err;
      }
    },
  );

  app.post('/api/v1/documents/vault/:docId/replace', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const docIdParsed = z.string().uuid().safeParse((req.params as { docId: string }).docId);
    if (!docIdParsed.success) return reply.code(400).send({ error: 'INVALID_DOC_ID' });

    const parsed = VaultUploadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_VAULT_UPLOAD', issues: parsed.error.issues });
    }
    try {
      const result = await vaultRepo.uploadDocument({
        syncSubjectId: owner.syncSubjectId,
        userId: owner.userId,
        ...parsed.data,
        docAnalyzer: parsed.data.extractWithGemini ? geminiDocAnalyzer : undefined,
        replaceDocId: docIdParsed.data,
      });
      return reply.code(201).send(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vault replacement failed.';
      if (msg.startsWith('DOCUMENT_CONSENT_REQUIRED:') || msg.startsWith('GUARDIAN_CONSENT_REQUIRED:')) {
        return reply.code(403).send({ error: msg.split(':')[0], message: msg });
      }
      if (msg.startsWith('UNSAFE_DOCUMENT_BLOCKED:')) {
        return reply.code(422).send({ error: 'UNSAFE_DOCUMENT_BLOCKED', message: msg });
      }
      throw err;
    }
  });

  app.post('/api/v1/documents/vault/:docId/confirm', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const docIdParsed = z.string().uuid().safeParse((req.params as { docId: string }).docId);
    if (!docIdParsed.success) return reply.code(400).send({ error: 'INVALID_DOC_ID' });

    const bodyParsed = z
      .object({
        docType: z.string().min(2).max(64).optional(),
        confirmedFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
        expiresAtIso: z.string().nullable().optional(),
      })
      .safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      return reply.code(400).send({ error: 'INVALID_CONFIRMATION', issues: bodyParsed.error.issues });
    }
    const updated = await vaultRepo.confirmExtractedMetadata({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      docId: docIdParsed.data,
      ...bodyParsed.data,
    });
    if (!updated) return reply.code(404).send({ error: 'DOCUMENT_NOT_FOUND' });
    return { confirmed: true, document: updated };
  });

  app.post('/api/v1/documents/vault/:docId/signed-url', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const docIdParsed = z.string().uuid().safeParse((req.params as { docId: string }).docId);
    if (!docIdParsed.success) return reply.code(400).send({ error: 'INVALID_DOC_ID' });

    const ttlParsed = z
      .object({ expiresInSeconds: z.number().int().min(30).max(600).optional() })
      .safeParse(req.body ?? {});
    const signed = await vaultRepo.createSignedDownloadUrl({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      docId: docIdParsed.data,
      expiresInSeconds: ttlParsed.success ? ttlParsed.data.expiresInSeconds : 120,
    });
    if (!signed) return reply.code(404).send({ error: 'DOCUMENT_NOT_FOUND' });
    return signed;
  });

  app.get('/api/v1/documents/vault/:docId/download', async (req, reply) => {
    const docIdParsed = z.string().uuid().safeParse((req.params as { docId: string }).docId);
    if (!docIdParsed.success) return reply.code(400).send({ error: 'INVALID_DOC_ID' });
    const token = (req.query as { token?: string })?.token ?? '';
    if (!token) return reply.code(401).send({ error: 'SIGNED_TOKEN_REQUIRED' });

    const optionalUser = await resolveOptionalUser(req);
    const out = await vaultRepo.resolveDownloadBySignedToken(
      docIdParsed.data,
      token,
      optionalUser?.syncSubjectId ?? null,
    );
    if (out === 'forbidden') return reply.code(403).send({ error: 'INVALID_OR_FORBIDDEN_DOWNLOAD_TOKEN' });
    if (!out) return reply.code(404).send({ error: 'DOCUMENT_NOT_FOUND' });

    reply.header('Content-Type', out.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${out.fileName}"`);
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(out.buffer);
  });

  app.delete('/api/v1/documents/vault/:docId', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const docIdParsed = z.string().uuid().safeParse((req.params as { docId: string }).docId);
    if (!docIdParsed.success) return reply.code(400).send({ error: 'INVALID_DOC_ID' });

    const deleted = await vaultRepo.deleteVaultDocument(
      owner.syncSubjectId,
      docIdParsed.data,
      owner.userId,
    );
    if (!deleted) return reply.code(404).send({ error: 'DOCUMENT_NOT_FOUND' });
    return { deleted: true, docId: docIdParsed.data };
  });

  // =========================================================================
  // Stage 8: Real Scholarship Application, Gemini Preparation & Tracking API
  // =========================================================================
  const STAGE8_STATUSES = [
    'not_started',
    'in_progress',
    'draft',
    'preparing',
    'ready_for_review',
    'submitted',
    'under_review',
    'additional_information_required',
    'approved',
    'rejected',
    'withdrawn',
    'drafting',
    'awaiting_final_confirmation',
    'missing_documents',
    'defective_application',
    'institute_verification',
    'department_verification',
    'renewal_due',
    'submission_failed',
  ] as const;

  const Stage8EvidenceSchema = z.object({
    evidenceType: z.enum([
      'official_api_receipt',
      'partner_confirmation',
      'student_receipt_reference',
      'portal_acknowledgement',
    ]),
    receiptReference: z.string().min(3).max(120),
    evidenceUrl: z.string().url().nullable().optional(),
    attachmentDocId: z.string().uuid().nullable().optional(),
    capturedAtIso: z.string().datetime().optional(),
    providerName: z.string().max(160).nullable().optional(),
    notes: z.string().max(400).nullable().optional(),
  });

  app.get('/api/v1/applications', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const items = await appRepo.listSubmissionsForSubject(owner.syncSubjectId);
    return { syncSubjectId: owner.syncSubjectId, items };
  });

  app.get('/api/v1/applications/:applicationId', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    if (!appIdParsed.success) return reply.code(400).send({ error: 'INVALID_APPLICATION_ID' });

    const audit = await appRepo.getApplicationAuditTrail(owner.syncSubjectId, appIdParsed.data);
    if (!audit) return reply.code(404).send({ error: 'APPLICATION_NOT_FOUND' });
    return audit;
  });

  app.post(
    '/api/v1/applications/assist-prepare',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = z
        .object({
          syncSubjectId: z.string().uuid().optional(),
          opportunityId: z.string().uuid(),
          language: z.enum(['en', 'ta']).default('en'),
          aiConsentGranted: z.boolean().default(true),
          customGoalsNote: z.string().max(500).optional(),
          existingAnswers: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
            .optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_ASSIST_PREPARE_PAYLOAD', issues: parsed.error.issues });
      }
      const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
      if (!owner) return;

      try {
        assertNoCredentialFields(parsed.data.existingAnswers);
      } catch (err) {
        return reply.code(400).send({
          error: 'SECURITY_CREDENTIAL_STORAGE_BLOCKED',
          message: err instanceof Error ? err.message : 'Portal credentials cannot be stored.',
        });
      }

      const prep = await stage6Hub.assistStage8ApplicationPreparation({
        opportunityId: parsed.data.opportunityId,
        syncSubjectId: owner.syncSubjectId,
        language: parsed.data.language,
        aiConsentGranted: parsed.data.aiConsentGranted,
        customGoalsNote: parsed.data.customGoalsNote,
        existingAnswers: parsed.data.existingAnswers,
      });
      if (!prep) return reply.code(404).send({ error: 'OPPORTUNITY_NOT_FOUND' });
      return prep;
    },
  );

  app.post('/api/v1/applications/draft', async (req, reply) => {
    const parsed = z
      .object({
        syncSubjectId: z.string().uuid().optional(),
        opportunityId: z.string().uuid(),
        portalStatus: z
          .enum(['not_started', 'in_progress', 'draft', 'preparing', 'ready_for_review'])
          .default('preparing'),
        cycleLabel: z.string().min(1).max(80).optional(),
        draftPayload: z.object({
          personalStatement: z.string().max(5000).optional(),
          applicationDescription: z.string().max(2000).optional(),
          formAnswers: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
            .optional(),
          checklistItems: z
            .array(
              z.object({
                id: z.string().min(1),
                label: z.string().min(1),
                completed: z.boolean(),
                required: z.boolean().optional(),
              }),
            )
            .optional(),
          missingInfoDetected: z.array(z.string()).optional(),
        }),
        aiAssistanceNotes: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_DRAFT_PAYLOAD', issues: parsed.error.issues });
    }
    const owner = await resolveOwnedSubject(req, reply, parsed.data.syncSubjectId);
    if (!owner) return;

    try {
      const saved = await appRepo.saveApplicationPreparationDraft({
        syncSubjectId: owner.syncSubjectId,
        userId: owner.userId,
        opportunityId: parsed.data.opportunityId,
        portalStatus: parsed.data.portalStatus,
        cycleLabel: parsed.data.cycleLabel,
        draftPayload: parsed.data.draftPayload,
        aiAssistanceNotes: parsed.data.aiAssistanceNotes,
        actorId: owner.userId ?? owner.syncSubjectId,
      });
      return reply.code(201).send(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save draft.';
      const status = msg.includes('SECURITY_CREDENTIAL_STORAGE_BLOCKED') ? 400 : 422;
      return reply.code(status).send({
        error: msg.includes('SECURITY_CREDENTIAL_STORAGE_BLOCKED')
          ? 'SECURITY_CREDENTIAL_STORAGE_BLOCKED'
          : 'DRAFT_SAVE_ERROR',
        message: msg,
      });
    }
  });

  app.post('/api/v1/applications/:applicationId/review', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    const parsed = z
      .object({
        studentConfirmedAccuracy: z.boolean(),
        reviewedPersonalStatement: z.string().max(5000).optional(),
        reviewedApplicationDescription: z.string().max(2000).optional(),
        reviewedFormAnswers: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
          .optional(),
      })
      .safeParse(req.body ?? {});
    if (!appIdParsed.success || !parsed.success) {
      return reply.code(400).send({ error: 'INVALID_REVIEW_PAYLOAD' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    try {
      return await appRepo.completeStudentReview({
        syncSubjectId: owner.syncSubjectId,
        userId: owner.userId,
        applicationId: appIdParsed.data,
        reviewedPersonalStatement: parsed.data.reviewedPersonalStatement,
        reviewedApplicationDescription: parsed.data.reviewedApplicationDescription,
        reviewedFormAnswers: parsed.data.reviewedFormAnswers,
        studentConfirmedAccuracy: parsed.data.studentConfirmedAccuracy,
        actorId: owner.userId ?? owner.syncSubjectId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Review confirmation failed.';
      const code = msg.includes('SECURITY_CREDENTIAL_STORAGE_BLOCKED')
        ? 400
        : msg.includes('not found')
          ? 404
          : 422;
      return reply.code(code).send({ error: 'STUDENT_REVIEW_ERROR', message: msg });
    }
  });

  app.post(
    '/api/v1/applications/:applicationId/submit',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
      const parsed = z
        .object({
          cycleLabel: z.string().min(1).max(80).default('Current Cycle'),
          explicitFinalConfirmation: z.boolean(),
          acceptedDeclarations: z.boolean(),
          mappedFields: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
            .default({}),
        })
        .safeParse(req.body ?? {});
      if (!appIdParsed.success || !parsed.success) {
        return reply.code(400).send({ error: 'INVALID_SUBMIT_PAYLOAD', issues: parsed.success ? [] : parsed.error.issues });
      }
      const owner = await resolveOwnedSubject(req, reply);
      if (!owner) return;

      const audit = await appRepo.getApplicationAuditTrail(owner.syncSubjectId, appIdParsed.data);
      if (!audit) return reply.code(404).send({ error: 'APPLICATION_NOT_FOUND' });

      try {
        const result = await appRepo.executeSubmission({
          syncSubjectId: owner.syncSubjectId,
          userId: owner.userId,
          opportunityId: audit.application.opportunityId,
          cycleLabel: parsed.data.cycleLabel,
          explicitFinalConfirmation: parsed.data.explicitFinalConfirmation,
          acceptedDeclarations: parsed.data.acceptedDeclarations,
          mappedFields: parsed.data.mappedFields,
        });
        if (result.duplicateBlocked) {
          return reply.code(409).send(result);
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Submission execution failed.';
        const status = msg.includes('SECURITY_CREDENTIAL_STORAGE_BLOCKED') ? 400 : 422;
        return reply.code(status).send({ error: 'SUBMISSION_ERROR', message: msg });
      }
    },
  );

  app.post('/api/v1/applications/:applicationId/evidence', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    const parsed = z
      .object({
        submissionMethod: z
          .enum(['official_api', 'authorized_partner', 'guided_portal', 'external_link'])
          .optional(),
        nextStatus: z.enum(['submitted', 'under_review']).optional(),
        evidence: Stage8EvidenceSchema,
      })
      .safeParse(req.body ?? {});
    if (!appIdParsed.success || !parsed.success) {
      return reply.code(400).send({ error: 'INVALID_EVIDENCE_PAYLOAD', issues: parsed.success ? [] : parsed.error.issues });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    try {
      return await appRepo.recordSubmissionEvidence({
        syncSubjectId: owner.syncSubjectId,
        userId: owner.userId,
        applicationId: appIdParsed.data,
        submissionMethod: parsed.data.submissionMethod,
        nextStatus: parsed.data.nextStatus,
        evidence: {
          ...parsed.data.evidence,
          capturedAtIso: parsed.data.evidence.capturedAtIso ?? new Date().toISOString(),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save submission evidence.';
      return reply.code(msg.includes('not found') ? 404 : 422).send({
        error: 'EVIDENCE_RECORD_FAILED',
        message: msg,
      });
    }
  });

  app.patch('/api/v1/applications/:applicationId/status', async (req, reply) => {
    const appIdParsed = z.string().uuid().safeParse((req.params as { applicationId: string }).applicationId);
    const parsed = z
      .object({
        portalStatus: z.enum(STAGE8_STATUSES),
        notes: z.string().max(400).optional(),
        nextActionDateIso: z.string().datetime().nullable().optional(),
        renewalDateIso: z.string().datetime().nullable().optional(),
        receiptReference: z.string().min(3).max(120).optional(),
        confirmationEvidence: Stage8EvidenceSchema.optional(),
      })
      .safeParse(req.body ?? {});
    if (!appIdParsed.success || !parsed.success) {
      return reply.code(400).send({ error: 'INVALID_STATUS_UPDATE_PAYLOAD' });
    }
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;

    const existingList = await appRepo.listSubmissionsForSubject(owner.syncSubjectId);
    if (!existingList.some((a) => a.applicationId === appIdParsed.data)) {
      return reply.code(404).send({ error: 'APPLICATION_NOT_FOUND' });
    }

    try {
      return await appRepo.updateApplicationTrackingStatus(appIdParsed.data, {
        portalStatus: parsed.data.portalStatus,
        notes: parsed.data.notes,
        nextActionDateIso: parsed.data.nextActionDateIso,
        renewalDateIso: parsed.data.renewalDateIso,
        receiptReference: parsed.data.receiptReference,
        confirmationEvidence: parsed.data.confirmationEvidence
          ? {
              ...parsed.data.confirmationEvidence,
              capturedAtIso:
                parsed.data.confirmationEvidence.capturedAtIso ?? new Date().toISOString(),
            }
          : null,
        actorType: 'student',
        actorId: owner.userId ?? owner.syncSubjectId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Status update rejected.';
      return reply.code(422).send({
        error: msg.includes('INVALID_STATUS_TRANSITION')
          ? 'INVALID_STATUS_TRANSITION'
          : 'EVIDENCE_REQUIRED_FOR_SUBMISSION',
        message: msg,
      });
    }
  });

  // =========================================================================
  // Stage 9: Smart Notification Channels, Deadline Reverification & Continuity
  // =========================================================================
  app.post('/api/v1/notifications/:notificationId/dismiss', async (req, reply) => {
    const idParsed = z.string().uuid().safeParse((req.params as { notificationId: string }).notificationId);
    const subjectId = await resolveNotificationSubject(req, reply);
    if (reply.sent) return;
    if (!idParsed.success || !subjectId) {
      return reply.code(400).send({ error: 'INVALID_NOTIFICATION_REQUEST' });
    }
    const dismissed = await notifChatRepo.dismissNotification(subjectId, idParsed.data);
    return { dismissed };
  });

  app.post('/api/v1/notifications/dispatch', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const syncStats = await stage9Engine.syncAllRemindersForSubject(owner.syncSubjectId, owner.userId);
    const dispatchStats = await stage9Engine.dispatchDueScheduledEvents(new Date(), 50);
    return {
      syncStats,
      dispatchStats,
      emailConfigured: Boolean(env.SMTP_HOST.trim() && env.SMTP_FROM.trim()),
    };
  });

  app.post('/api/v1/notifications/schedule', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const parsed = z
      .object({
        opportunityId: z.string().uuid().nullable().optional(),
        eventType: z
          .enum([
            'deadline_alert',
            'opening_soon',
            'saved_reminder',
            'application_status',
            'missing_document',
            'profile_completion',
            'new_match',
            'official_scheme_update',
            'checklist_reminder',
            'system',
          ])
          .default('saved_reminder'),
        channel: z.enum(['in_app', 'email', 'push']).default('in_app'),
        scheduledForIso: z.string().datetime(),
        timezone: z.string().min(2).max(64).default('Asia/Kolkata'),
        title: z.string().min(2).max(160),
        message: z.string().min(2).max(500),
        idempotencyKey: z.string().min(4).max(160),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_SCHEDULE_PAYLOAD', issues: parsed.error.issues });
    }
    return stage9Engine.scheduleNotificationEvent({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      opportunityId: parsed.data.opportunityId ?? null,
      eventType: parsed.data.eventType,
      channel: parsed.data.channel,
      scheduledForIso: parsed.data.scheduledForIso,
      timezone: parsed.data.timezone,
      idempotencyKey: parsed.data.idempotencyKey,
      payload: {
        title: parsed.data.title,
        message: parsed.data.message,
        dedupeKey: `sched_${parsed.data.idempotencyKey}`,
      },
    });
  });

  app.get('/api/v1/notifications/delivery-logs', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const res = await db.query<{
      log_id: string;
      channel: string;
      delivery_status: string;
      detail: string | null;
      created_at: string | Date;
    }>(
      `SELECT log_id, channel, delivery_status, detail, created_at
       FROM notification_delivery_logs
       WHERE sync_subject_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 50`,
      [owner.syncSubjectId],
    );
    return {
      logs: res.rows.map((r) => ({
        logId: r.log_id,
        channel: r.channel,
        deliveryStatus: r.delivery_status,
        detail: r.detail,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });

  app.post(
    '/api/v1/deadlines/:opportunityId/reverify',
    { preHandler: requireDataManagerOrAdmin },
    async (req, reply) => {
      const oppIdParsed = z.string().uuid().safeParse((req.params as { opportunityId: string }).opportunityId);
      const bodyParsed = z
        .object({
          newDeadlineAtIso: z.string().datetime(),
          reverificationNotes: z.string().max(400).optional(),
        })
        .safeParse(req.body ?? {});
      if (!oppIdParsed.success || !bodyParsed.success) {
        return reply.code(400).send({ error: 'INVALID_DEADLINE_REVERIFY_PAYLOAD' });
      }
      try {
        return await stage9Engine.handleDeadlineUpdateAndReverification({
          opportunityId: oppIdParsed.data,
          newDeadlineAtIso: bodyParsed.data.newDeadlineAtIso,
          reverificationNotes: bodyParsed.data.reverificationNotes,
        });
      } catch (err) {
        return reply.code(404).send({
          error: 'DEADLINE_NOT_FOUND',
          message: err instanceof Error ? err.message : 'Deadline update failed.',
        });
      }
    },
  );

  app.get('/api/v1/continuity/snapshot', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    await stage9Engine.syncAllRemindersForSubject(owner.syncSubjectId, owner.userId);
    return stage9Engine.restoreStudentContinuitySnapshot(owner.syncSubjectId);
  });

  app.post('/api/v1/continuity/recently-viewed', async (req, reply) => {
    const owner = await resolveOwnedSubject(req, reply);
    if (!owner) return;
    const parsed = z.object({ opportunityId: z.string().uuid() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_OPPORTUNITY_ID' });
    }
    await notifChatRepo.recordRecentlyViewedOpportunity({
      syncSubjectId: owner.syncSubjectId,
      userId: owner.userId,
      opportunityId: parsed.data.opportunityId,
    });
    return { recorded: true, opportunityId: parsed.data.opportunityId };
  });

    // Root route — backend status
  app.get('/', async () => {
    return {
      name: 'ANANTA AI Backend',
      status: 'running',
      message: 'ANANTA AI API is online.',
      health: '/api/v1/health',
    };
  });

  return app;
}
