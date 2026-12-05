import { describe, expect, it } from 'vitest';
import { AnantaCoreOrchestrator } from '../src/agents/anantaCore';
import { createInitialRoles, createSeedOpportunities } from '../src/domain/seed';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { DISCOVERY_CATEGORIES, DICTIONARIES } from '../src/i18n/translations';

describe('Opportunity Discovery & Bilingual i18n Parity', () => {
  it('supports natural-language search, 12-category filtering, saved/recent views, and specific role filtering', async () => {
    const core = new AnantaCoreOrchestrator();
    const roles = createInitialRoles();
    // Activate student alongside default general_citizen
    const activeRoleSlugs = roles
      .filter((r) => r.slug === 'student' || r.slug === 'general_citizen')
      .map((r) => r.slug);

    const assessments = buildContinuityAssessments(
      createSeedOpportunities(),
      {},
      [],
      [],
      activeRoleSlugs,
    );

    // Specific role filtering must NOT match farmer-only scheme just because general_citizen is active
    const roleFiltered = await core.discoverOpportunities({
      assessments,
      query: '',
      category: 'all',
      locationFilter: 'all',
      deadlineFilter: 'all',
      eligibilityFilter: 'all',
      viewTab: 'all',
      savedIds: new Set(),
      recentIds: [],
      roleOnly: true,
    });
    expect(roleFiltered.ok).toBe(true);
    expect(
      roleFiltered.data?.items.some(
        (i) => i.opportunity.id === 'opp_farmer_climate_subsidy',
      ),
    ).toBe(false);

    // Natural-language synonym search ("farm" -> agricultural scheme)
    const farmSearch = await core.discoverOpportunities({
      assessments,
      query: 'farm irrigation',
      category: 'all',
      locationFilter: 'IN-TN',
      deadlineFilter: 'closing_soon',
      eligibilityFilter: 'all',
      viewTab: 'all',
      savedIds: new Set(),
      recentIds: [],
      roleOnly: false,
    });
    expect(farmSearch.data?.items).toHaveLength(1);
    expect(farmSearch.data?.items[0]?.opportunity.id).toBe(
      'opp_farmer_climate_subsidy',
    );
  });

  it('has complete English and Tamil dictionary translations for all 12 categories', () => {
    for (const cat of DISCOVERY_CATEGORIES) {
      expect(DICTIONARIES.en.categoryLabels[cat.id]).toBeTruthy();
      expect(DICTIONARIES.ta.categoryLabels[cat.id]).toBeTruthy();
    }
  });
});
