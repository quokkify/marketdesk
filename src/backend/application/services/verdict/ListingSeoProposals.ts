import { HermesEvent } from '../../../domain/entities/HermesEvent';
import type { Product } from '../../../domain/entities/Product';
import type { Listing } from '../../../domain/entities/Listing';
import type { Workspace } from '../../../domain/entities/Workspace';
import type { IEventRepository } from '../../../domain/repositories/interfaces/IEventRepository';
import type { IAIProvider } from '../../../domain/ports/IAIProvider';
import {
  listingSeoProfile,
  listingSeoInputSchema,
  recommendationFingerprint,
  rawSeoSourceFingerprint,
  seoSourceFingerprint,
  type AgentRecommendationRecord,
} from '../../../domain/agents/MarketDeskAgentCatalog';
import {
  aiAnswersOffline,
  withOfflineNotice,
  type IdFactory,
} from '../../../domain/services/proposalSupport';
import { checkProposedCopy } from '../../../domain/services/listingCopyRules';
import type { IListingResponseRunRepository } from '../../../domain/repositories/interfaces/IListingResponseRunRepository';
import type { AIProviderSource, HermesEventType, ListingResponseRun } from '../../../../shared/types';
import { buildListingSeoInput, searchEvidenceLine, type RejectedCopy } from './listingSeoInput';

const DISMISSED_LIMIT = 20;
const DISMISSED_FIELDS: ReadonlyArray<{ type: HermesEventType; field: keyof RejectedCopy }> = [
  { type: 'suggested_better_title', field: 'title' },
  { type: 'update_description', field: 'description' },
];

type SeoLogger = { warn(context: Record<string, unknown>, message: string): void };

export interface ListingSeoProposalsDeps {
  events: IEventRepository;
  ai: Pick<IAIProvider, 'analyzeListingSeo'>;
  idFactory: IdFactory;
  responseRuns: Pick<IListingResponseRunRepository, 'findLatestCompleted'>;
  now?: () => Date;
  logger?: SeoLogger;
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

/** Latest finished search check and the seller's dismissed copy; a failed read degrades to "no evidence". */
export async function loadSeoEvidence(
  deps: {
    events: Pick<IEventRepository, 'findDismissedByProduct'>;
    responseRuns: Pick<IListingResponseRunRepository, 'findLatestCompleted'>;
    logger?: SeoLogger;
  },
  workspaceId: string,
  productId: string,
  listingId: string | null,
): Promise<{ run: ListingResponseRun | null; rejected: RejectedCopy }> {
  let run: ListingResponseRun | null = null;
  if (listingId) {
    try {
      run = await deps.responseRuns.findLatestCompleted(workspaceId, listingId);
    } catch (error) {
      deps.logger?.warn({ productId, part: 'response_run', errorName: errorName(error) }, 'Listing SEO evidence read failed');
    }
  }
  const rejected: RejectedCopy = { title: [], description: [] };
  for (const { type, field } of DISMISSED_FIELDS) {
    try {
      const dismissed = await deps.events.findDismissedByProduct(workspaceId, productId, [type], DISMISSED_LIMIT);
      for (const event of dismissed) {
        const change = event.proposedChange;
        const to = change && 'to' in change ? change.to : null;
        if (typeof to === 'string') rejected[field].push(to);
      }
    } catch (error) {
      deps.logger?.warn({ productId, part: 'dismissed', errorName: errorName(error) }, 'Listing SEO evidence read failed');
    }
  }
  return { run, rejected };
}

/** Listing SEO proposals: always review-only and never auto-applied. */
export class ListingSeoProposals {
  constructor(private readonly deps: ListingSeoProposalsDeps) {}

  async propose(workspace: Workspace, product: Product, primary: Listing | null): Promise<HermesEvent[]> {
    const now = this.deps.now?.() ?? new Date();
    const evidence = await loadSeoEvidence(this.deps, workspace.id, product.id, primary?.id ?? null);
    const rawInput = buildListingSeoInput({
      product,
      listing: primary,
      marketplaceKey: primary?.marketplaceId ?? null,
      run: evidence.run,
      rejected: evidence.rejected,
      now,
    });
    let source = rawSeoSourceFingerprint(rawInput);
    let input: ReturnType<typeof listingSeoInputSchema.parse>;
    let output: Awaited<ReturnType<IAIProvider['analyzeListingSeo']>>;
    let aiSource: AIProviderSource;
    try {
      input = listingSeoInputSchema.parse(rawInput);
      source = seoSourceFingerprint(input);
      // Asked before and after the call, as in run(): any offline answer labels the events.
      const offlineBefore = await aiAnswersOffline(this.deps.ai);
      output = await this.deps.ai.analyzeListingSeo(input, workspace.creativityPreset);
      aiSource = offlineBefore || (await aiAnswersOffline(this.deps.ai)) ? 'offline' : 'hermes';
    } catch (error) {
      await this.deps.events.recordAgentRecommendationOutcome({
        id: this.deps.idFactory(),
        workspaceId: workspace.id,
        productId: product.id,
        eventId: null,
        agentId: listingSeoProfile.id,
        agentVersion: listingSeoProfile.version,
        creativityPreset: workspace.creativityPreset,
        sourceFingerprint: source,
        recommendationFingerprint: recommendationFingerprint(
          listingSeoProfile.id,
          listingSeoProfile.version,
          source,
          'analysis_failed',
        ),
        outcome: 'failed',
        suggestedAt: new Date(),
      });
      throw error;
    }
    const events: HermesEvent[] = [];
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const windowStart = Math.floor(Date.now() / (30 * 24 * 60 * 60 * 1000));

    for (const recommendation of output.recommendations) {
      const copyReasons: string[] =
        recommendation.proposedValue.trim() === ''
          ? ['empty']
          : checkProposedCopy({
              field: recommendation.field,
              value: recommendation.proposedValue,
              current: recommendation.field === 'description' ? product.description : product.name,
              rejected: evidence.rejected[recommendation.field],
            });
      const fingerprint = recommendationFingerprint(
        listingSeoProfile.id,
        listingSeoProfile.version,
        source,
        recommendation.proposedValue
      );
      if (copyReasons.length > 0) {
        this.deps.logger?.warn(
          { productId: product.id, field: recommendation.field, reasons: copyReasons },
          'Listing SEO suggestion dropped',
        );
        await this.deps.events.recordAgentRecommendationOutcome(agentRecommendationRecord({
          id: this.deps.idFactory(),
          workspace,
          productId: product.id,
          eventId: null,
          source,
          fingerprint,
          outcome: 'suppressed',
        }));
        continue;
      }
      const duplicate = await this.deps.events.hasRecentAgentRecommendation(
        workspace.id,
        product.id,
        listingSeoProfile.id,
        listingSeoProfile.version,
        source,
        fingerprint,
        new Date(cutoff),
      );
      if (duplicate) {
        await this.deps.events.recordAgentRecommendationOutcome(agentRecommendationRecord({
          id: this.deps.idFactory(),
          workspace,
          productId: product.id,
          eventId: null,
          source,
          fingerprint,
          outcome: 'suppressed',
        }));
        continue;
      }
      const proposedChange =
        recommendation.field === 'description'
          ? {
              kind: 'description' as const,
              field: 'description' as const,
              from: product.description,
              to: recommendation.proposedValue,
            }
          : {
              kind: 'title' as const,
              field: 'title' as const,
              from: product.name,
              to: recommendation.proposedValue,
            };
      const type: HermesEventType =
        recommendation.field === 'description'
          ? 'update_description'
          : 'suggested_better_title';
      // Fingerprints, source and ids stay in the agent recommendation record, not in seller copy.
      const evidenceLine = searchEvidenceLine(input.search, recommendation.field);
      const detail = `${recommendation.rationale} Review-only suggestion from listing-seo@${listingSeoProfile.version} (${workspace.creativityPreset}). This may improve discoverability but does not guarantee a sale.${evidenceLine ? `\n${evidenceLine}` : ''}`;
      const created = HermesEvent.create({
        id: this.deps.idFactory(),
        workspaceId: workspace.id,
        productId: product.id,
        type,
        severity: 'info',
        title: `Listing SEO suggestion: ${recommendation.field}`,
        detail: aiSource === 'offline' ? withOfflineNotice(detail) : detail,
        proposedChange,
        status: 'pending_review',
        autonomyDecision: 'pending_review',
        source: aiSource,
      });
      if (created.isErr()) continue;
      const event = created.value;
      const inserted = await this.deps.events.saveAgentRecommendationIfAbsent(
        event,
        `listing-seo:${listingSeoProfile.version}:${product.id}:${source}:${fingerprint}:w${windowStart}`,
        agentRecommendationRecord({
          id: this.deps.idFactory(),
          workspace,
          productId: product.id,
          eventId: event.id,
          source,
          fingerprint,
          outcome: 'suggested',
        }),
      );
      if (inserted) {
        events.push(event);
      } else {
        await this.deps.events.recordAgentRecommendationOutcome(agentRecommendationRecord({
          id: this.deps.idFactory(),
          workspace,
          productId: product.id,
          eventId: null,
          source,
          fingerprint,
          outcome: 'suppressed',
        }));
      }
    }
    return events;
  }
}

function agentRecommendationRecord(params: {
  id: string;
  workspace: Workspace;
  productId: string;
  eventId: string | null;
  source: string;
  fingerprint: string;
  outcome: AgentRecommendationRecord['outcome'];
}): AgentRecommendationRecord {
  return {
    id: params.id,
    workspaceId: params.workspace.id,
    productId: params.productId,
    eventId: params.eventId,
    agentId: listingSeoProfile.id,
    agentVersion: listingSeoProfile.version,
    creativityPreset: params.workspace.creativityPreset,
    sourceFingerprint: params.source,
    recommendationFingerprint: params.fingerprint,
    outcome: params.outcome,
    suggestedAt: new Date(),
  };
}
