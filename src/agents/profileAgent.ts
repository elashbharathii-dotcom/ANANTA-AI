import type {
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import { toProfileMap, type ProfileMap } from '../engine/eligibility';
import type { AgentRequest, AgentResponse } from './contracts';

export interface ProfileQueryInput {
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  requiredFields?: string[];
}

export interface ScopedProfileResult {
  activeRoleSlugs: string[];
  activeRoleLabels: string[];
  activeIntents: UserIntent[];
  scopedProfileMap: ProfileMap;
  fullProfileMap: ProfileMap;
}

export async function runProfileIntelligenceAgent(
  req: AgentRequest<ProfileQueryInput>,
): Promise<AgentResponse<ScopedProfileResult>> {
  const start = performance.now();
  const { roles, attributes, intents, requiredFields } = req.payload;

  const fullProfileMap = toProfileMap(attributes);
  const scopedProfileMap: ProfileMap = {};

  if (requiredFields && requiredFields.length > 0) {
    for (const key of requiredFields) {
      if (fullProfileMap[key]) {
        scopedProfileMap[key] = fullProfileMap[key];
      }
    }
    if (fullProfileMap.regionCode) {
      scopedProfileMap.regionCode = fullProfileMap.regionCode;
    }
  } else {
    Object.assign(scopedProfileMap, fullProfileMap);
  }

  const activeRoles = roles.filter((r) => r.isActive);
  const activeIntents = intents.filter((i) => i.status === 'active');

  return {
    traceId: req.traceId,
    agent: 'profile_intelligence',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      activeRoleSlugs: activeRoles.map((r) => r.slug),
      activeRoleLabels: activeRoles.map((r) => r.label),
      activeIntents,
      scopedProfileMap,
      fullProfileMap,
    },
  };
}
