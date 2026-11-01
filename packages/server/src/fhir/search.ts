// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { FhirFilterExpression, Filter, SearchRequest, SortRule, WithId } from '@medplum/core';
import {
  AccessPolicyInteraction,
  badRequest,
  DEFAULT_MAX_SEARCH_COUNT,
  DEFAULT_SEARCH_COUNT,
  deriveIdentifierSearchParameter,
  EMPTY,
  FhirFilterComparison,
  FhirFilterConnective,
  FhirFilterNegation,
  flatMapFilter,
  forbidden,
  formatSearchQuery,
  getDataType,
  getSearchParameter,
  invalidSearchOperator,
  isUUID,
  OperationOutcomeError,
  Operator,
  parseFhirPath,
  parseFilterParameter,
  parseParameter,
  SearchParameterType,
  serverError,
  splitN,
  splitSearchOnComma,
  subsetResource,
  toPeriod,
  validateResourceType,
} from '@medplum/core';
import type { IncludeOptions } from '@medplum/fhir-router';
import { getExtraEntries } from '@medplum/fhir-router';
import type { Bundle, BundleEntry, BundleLink, Resource, ResourceType, SearchParameter } from '@medplum/fhirtypes';
import { getConfig } from '../config/loader';
import { systemResourceProjectId } from '../constants';
import { isChainedSearchDisabled } from './lookups/reference';
import { clamp } from './operations/utils/parameters';
import { isPresenceOperator, shouldSearchParameterExist } from './presence';
import { addRangeColumnsOrderBy, buildRangeColumnsSearchFilter } from './range-column';
import type { Repository } from './repo';
import { repoAccess } from './repository/access-tracker';
import { parseHistoryContent } from './repository/row-builder';
import { getFullUrl } from './response';
import type { ColumnSearchParameterImplementation } from './searchparameter';
import { getSearchParameterImplementation, SearchStrategies } from './searchparameter';
import type { Expression, Operator as SQL } from './sql';
import {
  ArraySubquery,
  Column,
  ColumnType,
  Condition,
  Conjunction,
  Disjunction,
  escapeLikeString,
  getSearchParamColumnType,
  Negation,
  periodToRangeString,
  SelectQuery,
  SqlFunction,
  Union,
  UnionAllBuilder,
} from './sql';
import { addTokenColumnsOrderBy, buildTokenColumnsSearchFilter } from './token-column';

/**
 * Defines the maximum number of resources returned in a single search result.
 */
const maxSearchResults = DEFAULT_MAX_SEARCH_COUNT;

/**
 * Defines the minimum page size for cursor-based pagination that accommodates resources with the same lastUpdated. This value
 * is relevant primarily to the deprecated v1 cursor format, but is enforced for v2 cursors as well.
 */
export const minCursorBasedSearchPageSize = 20;

type SearchRequestWithCountAndOffset<T extends Resource = Resource> = SearchRequest<T> & {
  count: number;
  offset: number;
};

interface Cursor {
  version: string;
  nextInstant: string;
  excludedIds?: string[];
}

type TrackedResourceTypes = Set<ResourceType>;

/** Linking direction for chained search. */
export const Direction = {
  FORWARD: 1,
  REVERSE: -1,
} as const;

export interface ChainedSearchLink {
  originType: string;
  targetType: string;
  code: string;
  implementation: ColumnSearchParameterImplementation;
  direction: (typeof Direction)['FORWARD'] | (typeof Direction)['REVERSE'];
}

interface ChainedSearchParameter {
  chain: ChainedSearchLink[];
  filter: Filter;
}

export interface SearchOptions extends Pick<GetBaseSelectQueryOptions, 'maxResourceVersion'> {}

export async function searchImpl<T extends Resource>(
  repo: Repository,
  searchRequest: SearchRequest<T>,
  options?: SearchOptions
): Promise<Bundle<WithId<T>>> {
  validateSearchResourceTypes(repo, searchRequest);
  applyCountAndOffsetLimits(searchRequest);

  let entry = undefined;
  let rowCount = undefined;
  let nextResource: T | undefined;
  if (searchRequest.count > 0) {
    const trackedResourceTypes = new Set<ResourceType>();
    const builder = getSelectQueryForSearch(repo, searchRequest, { ...options, trackedResourceTypes });
    ({ entry, rowCount, nextResource } = await getSearchEntries<T>(repo, searchRequest, builder, trackedResourceTypes));
  }

  let total = undefined;
  if (searchRequest.total === 'accurate' || searchRequest.total === 'estimate') {
    const countResult = await getCount(repo, searchRequest, { rowCount });
    total = countResult.accurate ?? countResult.estimate;
  }

  return {
    resourceType: 'Bundle',
    type: 'searchset',
    entry,
    total,
    link: getSearchLinks(searchRequest, entry, nextResource),
  };
}

export async function searchByReferenceImpl<T extends Resource>(
  repo: Repository,
  searchRequest: SearchRequest<T>,
  referenceField: string,
  referenceValues: string[]
): Promise<Record<string, WithId<T>[]>> {
  validateSearchResourceTypes(repo, searchRequest);

  // Hold on to references to parts of the SelectQuery that need to be modified per reference value
  const referenceConditions: Condition[] = [];
  const referenceColumns: Column[] = [];
  const trackedResourceTypes = new Set<ResourceType>();

  const searchQuery = getSelectQueryForSearch(repo, searchRequest, {
    addColumns: true,
    limitModifier: 0,
    trackedResourceTypes,
    resourceTypeQueryCallback: (resourceType, builder) => {
      const param = getSearchParameter(resourceType, referenceField);
      if (param?.type !== 'reference') {
        throw new OperationOutcomeError(
          badRequest(`Invalid reference search parameter on ${resourceType}: ${referenceField}`)
        );
      }
      const impl = getSearchParameterImplementation(resourceType, param);
      if (impl.searchStrategy !== 'column') {
        throw new OperationOutcomeError(
          badRequest(`Invalid reference search parameter on ${resourceType}: ${referenceField}`)
        );
      }
      const expr = buildReferenceEqualsCondition(builder.effectiveTableName, impl, referenceValues[0]);
      referenceConditions.push(expr);
      builder.whereExpr(expr);

      const column = new Column(undefined, `'${referenceValues[0]}'`, true, 'ref');
      referenceColumns.push(column);
      builder.column(column);
    },
  });

  const unionAllBuilder = new UnionAllBuilder();
  for (const refValue of referenceValues) {
    // Update each condition with the current reference value
    for (const cond of referenceConditions) {
      cond.parameter = refValue;
    }
    // Update each column with the current reference value literal
    for (const column of referenceColumns) {
      column.actualColumnName = `'${refValue}'`;
    }
    unionAllBuilder.add(searchQuery);
  }

  const rows: {
    content: string;
    ref: string;
  }[] = await repo.executeSql(
    unionAllBuilder,
    repoAccess.sqlRead(trackedResourceTypes, { source: 'search.searchByReference' })
  );

  const results: Record<string, WithId<T>[]> = Object.create(null);
  for (const ref of referenceValues) {
    results[ref] = [];
  }
  for (const row of rows) {
    const resource = JSON.parse(row.content) as WithId<T>;
    removeResourceFields(resource, repo, searchRequest);
    results[row.ref].push(resource);
  }

  return results;
}

function applyCountAndOffsetLimits<T extends Resource>(
  searchRequest: SearchRequest
): asserts searchRequest is SearchRequestWithCountAndOffset<T> {
  if (searchRequest.count === undefined) {
    searchRequest.count = DEFAULT_SEARCH_COUNT;
  } else if (searchRequest.count > maxSearchResults) {
    searchRequest.count = maxSearchResults;
  }

  if (searchRequest.offset === undefined) {
    searchRequest.offset = 0;
  } else {
    const maxOffset = getConfig().maxSearchOffset;
    if (maxOffset !== undefined && searchRequest.offset > maxOffset) {
      throw new OperationOutcomeError(
        badRequest(`Search offset exceeds maximum (got ${searchRequest.offset}, max ${maxOffset})`)
      );
    }
  }
}

// old implementation, keep for reference
//       cond.parameter = refValue;
//     }
//     // Update each column with the current reference value literal
//     for (const column of referenceColumns) {
//       column.actualColumnName = `'${refValue}'`;
//     }
//     unionAllBuilder.add(searchQuery);
//   }
// 
//   const rows: {
//     content: string;
//     ref: string;
//   }[] = await repo.executeSql(
//     unionAllBuilder,
//     repoAccess.sqlRead(trackedResourceTypes, { source: 'search.searchByReference' })
//   );
// 
//   const results: Record<string, WithId<T>[]> = Object.create(null);
//   for (const ref of referenceValues) {
//     results[ref] = [];
//   }
//   for (const row of rows) {
//     const resource = JSON.parse(row.content) as WithId<T>;
//     removeResourceFields(resource, repo, searchRequest);
//     results[row.ref].push(resource);
//   }
// 
//   return results;
// }
// 
// function applyCountAndOffsetLimits<T extends Resource>(
//   searchRequest: SearchRequest
// ): asserts searchRequest is SearchRequestWithCountAndOffset<T> {
//   if (searchRequest.count === undefined) {
//     searchRequest.count = DEFAULT_SEARCH_COUNT;
//   } else if (searchRequest.count > maxSearchResults) {
//     searchRequest.count = maxSearchResults;
//   }
// 
//   if (searchRequest.offset === undefined) {
//     searchRequest.offset = 0;
//   } else {
//     const maxOffset = getConfig().maxSearchOffset;
//     if (maxOffset !== undefined && searchRequest.offset > maxOffset) {
//       throw new OperationOutcomeError(
//         badRequest(`Search offset exceeds maximum (got ${searchRequest.offset}, max ${maxOffset})`)
//       );
//     }
//   }
// }

/**
 * Validates that the resource type(s) are valid and that the user has permission to read them.
 * @param repo - The user's repository.
 * @param searchRequest - The incoming search request.
 */
function validateSearchResourceTypes(repo: Repository, searchRequest: SearchRequest): void {
  if (searchRequest.types) {
    for (const resourceType of searchRequest.types) {
      validateSearchResourceType(repo, resourceType);
    }
  } else {
    validateSearchResourceType(repo, searchRequest.resourceType);
  }
  for (const include of searchRequest.include ?? EMPTY) {
    validateSearchResourceType(repo, include.resourceType as ResourceType);
  }
  for (const include of searchRequest.revInclude ?? EMPTY) {
    validateSearchResourceType(repo, include.resourceType as ResourceType);
  }
}

/**
 * Validates that the resource type is valid and that the user has permission to read it.
 * @param repo - The user's repository.
 * @param resourceType - The resource type to validate.
 */
function validateSearchResourceType(repo: Repository, resourceType: ResourceType): void {
  validateResourceType(resourceType);
  if (resourceType === 'Binary') {
    throw new OperationOutcomeError(badRequest('Cannot search on Binary resource type'));
  }
  if (!repo.supportsInteraction(AccessPolicyInteraction.SEARCH, resourceType)) {
    throw new OperationOutcomeError(forbidden);
  }
}

interface GetSelectQueryForSearchOptions extends GetBaseSelectQueryOptions {
  /** Number added to `searchRequest.count` when specifying the query LIMIT. Default is 1 */
  limitModifier?: number;
}

export function getSelectQueryForSearch<T extends Resource>(
  repo: Repository,
  searchRequest: SearchRequest<T>,
  options?: GetSelectQueryForSearchOptions
): SelectQuery {
  applyCountAndOffsetLimits(searchRequest);

  const builder = getBaseSelectQuery(repo, searchRequest, options);
  addSortRules(repo, builder, searchRequest);
  const count = searchRequest.count;
  builder.limit(count + (options?.limitModifier ?? 1)); // Request one extra to test if there are more results
  if (searchRequest.offset > 0) {
    if (searchRequest.cursor) {
      throw new OperationOutcomeError(badRequest('Cannot use both offset and cursor'));
    }
    builder.offset(searchRequest.offset);
  } else if (searchRequest.cursor) {
    const cursor = parseCursor(searchRequest.cursor);
    if (cursor) {
      builder.orderBy(new Column(builder.effectiveTableName, 'lastUpdated', false));
      builder.whereExpr(new Condition(new Column(builder.effectiveTableName, 'lastUpdated'), '>=', cursor.nextInstant));

      if (cursor.excludedIds?.length) {
        builder.whereExpr(new Negation(new Condition('id', 'IN', cursor.excludedIds)));
      }
    }
  }
  return builder;
}

/**
 * Returns the bundle entries for a search request.
 * @param repo - The repository.
 * @param searchRequest - The search request.
 * @param builder - The `SelectQuery` builder that is ready to execute.
 * @param trackedResourceTypes - Resource types involved in the logical query.
 * @returns The bundle entries for the search result.
 */
async function getSearchEntries<T extends Resource>(
  repo: Repository,
  searchRequest: SearchRequestWithCountAndOffset<T>,
  builder: SelectQuery,
  trackedResourceTypes: TrackedResourceTypes
): Promise<{ entry: BundleEntry<WithId<T>>[]; rowCount: number; nextResource?: T }> {
  const config = getConfig();
  const originalLimit = builder.limit_;

  if (config.fhirSearchMinLimit !== undefined && config.fhirSearchMinLimit > builder.limit_) {
    builder.limit(config.fhirSearchMinLimit);
  }

  let rows: { id: string; content: string; lastUpdated?: Date }[];
  try {
    if (config.fhirSearchDiscourageSeqScan) {
      // Despite the name, this doesn't truly remove the possibility of a sequential scan,
      // just massively inflates the cost of a sequential scan to the planner.
      await repo.executeRawSql(
        'SET enable_seqscan = off',
        undefined,
        repoAccess.sqlReadConfig(trackedResourceTypes, { source: 'search.getSearchEntries.setSeqScan' })
      );
    }
    rows = await repo.sqlRead<(typeof rows)[number]>(builder, trackedResourceTypes, {
      source: 'search.getSearchEntries',
    });
  } finally {
    if (config.fhirSearchDiscourageSeqScan) {
      await repo.executeRawSql(
        'RESET enable_seqscan',
        undefined,
        repoAccess.sqlReadConfig(trackedResourceTypes, { source: 'search.getSearchEntries.resetSeqScan' })
      );
    }
  }

  const rowCount = Math.min(rows.length, originalLimit);
  const resources: WithId<T>[] = [];
  for (let i = 0; i < rowCount; i++) {
    const row = rows[i];
    const parsed = parseHistoryContent(row.content);
    if (!parsed.meta?.deleted) {
      resources.push(parsed as WithId<T>);
    } else {
      // Handle missing or tombstone content for soft-deleted resources.
      resources.push({
        resourceType: searchRequest.resourceType,
        id: row.id,
        meta: { lastUpdated: row.lastUpdated?.toISOString() },
      } as WithId<T>);
    }
  }
  let nextResource: T | undefined;
  if (resources.length > searchRequest.count) {
    nextResource = resources.pop();
  }
  const entries = resources.map((resource): BundleEntry<WithId<T>> => ({
    fullUrl: getFullUrl(resource.resourceType, resource.id),
    search: { mode: 'match' },
    resource,
  }));

  if (searchRequest.include || searchRequest.revInclude) {
    await getExtraEntries(repo, searchRequest, resources, entries, getIncludeOptions(repo));
  }

  for (const entry of entries) {
    if (!entry.resource) {
      continue;
    }
    removeResourceFields(entry.resource, repo, searchRequest);
  }

  return {
    entry: entries,
    rowCount,
    nextResource,
  };
}

interface GetBaseSelectQueryOptions {
  /** If `true`, the "id" and "content" columns are selected. Defaults to `true`. */
  addColumns?: boolean;
  /** Callback invoked for each resource type and  its `SelectQuery` after all filters are applied. */
  resourceTypeQueryCallback?: (resourceType: SearchRequest['resourceType'], builder: SelectQuery) => void;
  /** The maximum resource version to include in the search. If zero is specified, only resources with a NULL version are included. */
  maxResourceVersion?: number;
  /** Resource types involved in the logical search query. */
  trackedResourceTypes?: TrackedResourceTypes;
}
function getBaseSelectQuery(
  repo: Repository,
  searchRequest: SearchRequest,
  opts?: GetBaseSelectQueryOptions
): SelectQuery {
  let builder: SelectQuery;
  if (searchRequest.types) {
    const queries: SelectQuery[] = [];
    for (const resourceType of searchRequest.types) {
      const query = getBaseSelectQueryForResourceType(repo, resourceType, searchRequest, opts);
      queries.push(query);
    }
    builder = new SelectQuery('combined', new Union(...queries));
    if (opts?.addColumns ?? true) {
      builder.raw('*');
    }
  } else {
    builder = getBaseSelectQueryForResourceType(repo, searchRequest.resourceType, searchRequest, opts);
  }
  return builder;
}

function getBaseSelectQueryForResourceType(
  repo: Repository,
  resourceType: ResourceType,
  searchRequest: SearchRequest,
  opts?: GetBaseSelectQueryOptions
): SelectQuery {
  opts?.trackedResourceTypes?.add(resourceType);
  const builder = new SelectQuery(resourceType);
  const addColumns = opts?.addColumns !== false;
  const idColumn = new Column(resourceType, 'id');
  if (addColumns) {
    builder
      .column(idColumn)
      .column(new Column(resourceType, 'lastUpdated'))
      .column(new Column(resourceType, 'content'));
  }
  if (opts?.maxResourceVersion !== undefined) {
    builder.whereExpr(new Condition(new Column(resourceType, '__version'), '<=', opts.maxResourceVersion));
  }
  if (!searchRequest.filters?.some((f) => f.code === '_deleted')) {
    repo.addDeletedFilter(builder);
  }
  repo.addSecurityFilters(builder, resourceType, AccessPolicyInteraction.SEARCH);
  addSearchFilters(repo, builder, resourceType, searchRequest, opts?.trackedResourceTypes);
  if (opts?.resourceTypeQueryCallback) {
    opts.resourceTypeQueryCallback(resourceType, builder);
  }

  if (addColumns && builder.joins.length > 0) {
    builder.distinctOn(idColumn);
  }
  return builder;
}

function removeResourceFields(resource: Resource, repo: Repository, searchRequest: SearchRequest): void {
  repo.removeHiddenFields(resource);
  if (searchRequest.fields) {
    const schema = getDataType(resource.resourceType);
    subsetResource(
      resource,
      schema.mandatoryProperties ? [...schema.mandatoryProperties, ...searchRequest.fields] : searchRequest.fields
    );
  } else if (searchRequest.summary) {
    const schema = getDataType(resource.resourceType);
    if (searchRequest.summary === 'data') {
      subsetResource(
        resource,
        Object.keys(resource).filter((k) => k !== 'text')
      );
    } else if (searchRequest.summary === 'text') {
      subsetResource(resource, schema.mandatoryProperties ? ['text', ...schema.mandatoryProperties] : ['text']);
    } else if (searchRequest.summary === 'true') {
      subsetResource(resource, schema.summaryProperties ? [...schema.summaryProperties] : []);
    }
  }
}

// old implementation, keep for reference
// }
// 
// function getBaseSelectQueryForResourceType(
//   repo: Repository,
//   resourceType: ResourceType,
//   searchRequest: SearchRequest,
//   opts?: GetBaseSelectQueryOptions
// ): SelectQuery {
//   opts?.trackedResourceTypes?.add(resourceType);
//   const builder = new SelectQuery(resourceType);
//   const addColumns = opts?.addColumns !== false;
//   const idColumn = new Column(resourceType, 'id');
//   if (addColumns) {
//     builder
//       .column(idColumn)
//       .column(new Column(resourceType, 'lastUpdated'))
//       .column(new Column(resourceType, 'content'));
//   }
//   if (opts?.maxResourceVersion !== undefined) {
//     builder.whereExpr(new Condition(new Column(resourceType, '__version'), '<=', opts.maxResourceVersion));
//   }
//   if (!searchRequest.filters?.some((f) => f.code === '_deleted')) {
//     repo.addDeletedFilter(builder);
//   }
//   repo.addSecurityFilters(builder, resourceType, AccessPolicyInteraction.SEARCH);
//   addSearchFilters(repo, builder, resourceType, searchRequest, opts?.trackedResourceTypes);
//   if (opts?.resourceTypeQueryCallback) {
//     opts.resourceTypeQueryCallback(resourceType, builder);
//   }
// 
//   if (addColumns && builder.joins.length > 0) {
//     builder.distinctOn(idColumn);
//   }
//   return builder;
// }
// 
// function removeResourceFields(resource: Resource, repo: Repository, searchRequest: SearchRequest): void {
//   repo.removeHiddenFields(resource);
//   if (searchRequest.fields) {
//     const schema = getDataType(resource.resourceType);
//     subsetResource(
//       resource,
//       schema.mandatoryProperties ? [...schema.mandatoryProperties, ...searchRequest.fields] : searchRequest.fields
//     );
//   } else if (searchRequest.summary) {
//     const schema = getDataType(resource.resourceType);
//     if (searchRequest.summary === 'data') {
//       subsetResource(
//         resource,
//         Object.keys(resource).filter((k) => k !== 'text')
//       );
//     } else if (searchRequest.summary === 'text') {
//       subsetResource(resource, schema.mandatoryProperties ? ['text', ...schema.mandatoryProperties] : ['text']);
//     } else if (searchRequest.summary === 'true') {
//       subsetResource(resource, schema.summaryProperties ? [...schema.summaryProperties] : []);
//     }
//   }
// }

/**
 * Builds the server-specific behavior for the shared `_include` / `_revinclude` implementation.
 *
 * The include logic itself lives in `@medplum/fhir-router` so that it is shared with
 * `MemoryRepository`. Only two things are server-specific: how a `fullUrl` is built, and how
 * the sub-searches are executed.
 * @param repo - The FHIR repository.
 * @returns The include options for this repository.
 */
function getIncludeOptions(repo: Repository): IncludeOptions {
  return {
    fullUrl: getFullUrl,
    // Run sub-searches through the query pipeline directly rather than re-entering
    // `Repository.search()`, which would additionally build bundle links for every sub-search.
    executeSearch: async (searchRequest: SearchRequest): Promise<WithId<Resource>[]> => {
      const trackedResourceTypes = new Set<ResourceType>();
      const query = getSelectQueryForSearch(repo, searchRequest, { trackedResourceTypes });
      const result = await getSearchEntries(
        repo,
        searchRequest as SearchRequestWithCountAndOffset,
        query,
        trackedResourceTypes
      );
      return result.entry.map((entry) => entry.resource as WithId<Resource>);
    },
  };
}

/**
 * Returns the search bundle links for a search request.
 * At minimum, the 'self' link will be returned.
 * If "count" does not equal zero, then 'first', 'next', and 'previous' links will be included.
 * @param searchRequest - The search request.
 * @param entries - The search bundle entries.
 * @param nextResource - The next resource in the search results, which fell outside of the current page.
 * @returns The search bundle links.
 */
function getSearchLinks(
  searchRequest: SearchRequestWithCountAndOffset,
  entries: BundleEntry[] | undefined,
  nextResource?: Resource
): BundleLink[] {
  const result: BundleLink[] = [
    {
      relation: 'self',
      url: getSearchUrl(searchRequest),
    },
  ];

  if (searchRequest.count > 0 && entries?.length) {
    if (canUseCursorLinks(searchRequest)) {
      // In order to make progress, the lastUpdated timestamp must change from the first entry of the current page
      // to the first entry of the next page; otherwise we'd make the exact same request in a loop
      if (entries[0].resource?.meta?.lastUpdated === nextResource?.meta?.lastUpdated) {
        throw new OperationOutcomeError(serverError(new Error('Cursor fails to make progress')));
      }

      // Exclude resources that would appear on the next page, but have already been given on this one
      const excludedIds = flatMapFilter(entries, (entry) =>
        entry.resource?.meta?.lastUpdated === nextResource?.meta?.lastUpdated ? entry.resource?.id : undefined
      );
      buildSearchLinksWithCursor(searchRequest, nextResource, excludedIds, result);
    } else {
      buildSearchLinksWithOffset(searchRequest, nextResource, result);
    }
  }

  return result;
}

/**
 * Returns true if the search request can use cursor links.
 * Cursor links are more efficient than offset links for large result sets.
 * A search request can use cursor links if:
 *   1. Not using offset pagination
 *   2. Exactly one sort rule using _lastUpdated ascending
 *   3. It uses a page size that can accommodate resources with the same lastUpdated
 * @param searchRequest - The candidate search request.
 * @returns True if the search request can use cursor links.
 */
function canUseCursorLinks(searchRequest: SearchRequestWithCountAndOffset): boolean {
  return (
    searchRequest.offset === 0 &&
    searchRequest.count >= minCursorBasedSearchPageSize &&
    searchRequest.sortRules?.length === 1 &&
    searchRequest.sortRules[0].code === '_lastUpdated' &&
    !searchRequest.sortRules[0].descending
  );
}

/**
 * Builds the "first", "next", and "previous" links for a search request using cursor pagination.
 * @param searchRequest - The search request.
 * @param nextResource - The next resource in the search results, which fell outside of the current page.
 * @param excludedIds - Resource IDs to exclude from the next page because they were already shown on the current one.
 * @param result - The search bundle links.
 */
function buildSearchLinksWithCursor(
  searchRequest: SearchRequestWithCountAndOffset,
  nextResource: Resource | undefined,
  excludedIds: string[],
  result: BundleLink[]
): void {
  result.push({
    relation: 'first',
    url: getSearchUrl({ ...searchRequest, cursor: undefined, offset: undefined }),
  });

  if (nextResource) {
    result.push({
      relation: 'next',
      url: getSearchUrl({
        ...searchRequest,
        cursor: formatCursor({
          version: '2',
          nextInstant: nextResource?.meta?.lastUpdated as string,
          excludedIds,
        }),
        offset: undefined,
      }),
    });
  }
}

/**
 * Parses a cursor string into a Cursor object.
 * @param cursor - The cursor string.
 * @returns The Cursor object or undefined if the cursor string is invalid.
 */
function parseCursor(cursor: string): Cursor | undefined {
  const version = cursor.slice(0, cursor.indexOf('-'));
  switch (version) {
    case '1':
      return parseV1Cursor(cursor);
    case '2':
      return parseV2Cursor(cursor);
    default:
      return undefined;
  }
}

/**
 * Parses a V1 cursor string of the format {version}-{nextInstant}-{nextId}
 * NOTE: The nextId field is no longer used.
 * @param cursor - The cursor string to parse.
 * @returns The parsed cursor object.
 */
function parseV1Cursor(cursor: string): Cursor | undefined {
  const [version, nextInstant, nextId] = splitN(cursor, '-', 3);
  if (!nextId) {
    return undefined;
  }
  const date = new Date(Number.parseInt(nextInstant, 10));
  return { version, nextInstant: date.toISOString() };
}

/**
 * Parses a V2 cursor string of the format {version}-{nextInstant}-{excludedIds}
 * NOTE: The excludedIds field is optional, and contains comma-separated IDs
 * @param cursor - The cursor string to parse.
 * @returns The parsed cursor object.
 */
function parseV2Cursor(cursor: string): Cursor | undefined {
  const [version, nextInstant, excludedIds] = splitN(cursor, '-', 3);
  if (!nextInstant) {
    return undefined;
  }
  const date = new Date(Number.parseInt(nextInstant, 10));
  return { version, nextInstant: date.toISOString(), excludedIds: excludedIds?.split(',') };
}

/**
 * Formats a cursor object into a cursor string.
 * @param cursor - The cursor object.
 * @returns The cursor string.
 */
function formatCursor(cursor: Cursor): string {
  const date = new Date(cursor.nextInstant);
  let str = `${cursor.version}-${date.getTime()}`;
  if (cursor.excludedIds?.length) {
    str += '-' + cursor.excludedIds.join(',');
  }
  return str;
}

/**
 * Adds the "first", "next", and "previous" links to the result array using offset pagination.
 * Offset pagination is slow, and should be avoided if possible.
 * @param searchRequest - The search request.
 * @param nextResource - The next resource in the search results, which fell outside of the current page.
 * @param result - The search bundle links.
 */
function buildSearchLinksWithOffset(
  searchRequest: SearchRequestWithCountAndOffset,
  nextResource: Resource | undefined,
  result: BundleLink[]
): void {
  const count = searchRequest.count;
  const offset = searchRequest.offset;

  result.push({
    relation: 'first',
    url: getSearchUrl({ ...searchRequest, offset: 0 }),
  });

  if (nextResource) {
    result.push({
      relation: 'next',
      url: getSearchUrl({ ...searchRequest, offset: offset + count }),
    });
  }

  if (offset > 0) {
    result.push({
      relation: 'previous',
      url: getSearchUrl({ ...searchRequest, offset: offset - count }),
    });
  }
}

function getSearchUrl(searchRequest: SearchRequest): string {
  return `${getConfig().baseUrl}fhir/R4/${searchRequest.resourceType}${formatSearchQuery(searchRequest)}`;
}

// TODO: add logging
export interface CountResult {
  estimate: number;
  accurate?: number;
}

export interface GetCountOptions {
  /** The number of matching results if found. Used to clamp the estimate count. */
  rowCount?: number;
  /** If true, always compute the accurate count regardless of the estimate threshold. */
  forceAccurate?: boolean;
}

/**
 * Returns the count for a search request.
 * This ignores page number and page size.
 * We always start with an "estimate" count to protect against expensive queries.
 * If the estimate is less than the "accurateCountThreshold" config setting (default 1,000,000), then we run an accurate count.
 * @param repo - The repository.
 * @param searchRequest - The search request.
 * @param options - Options for controlling count behavior.
 * @returns The count result with estimate and optionally accurate count.
 */
export async function getCount(
  repo: Repository,
  searchRequest: SearchRequest,
  options?: GetCountOptions
): Promise<CountResult> {
  // When the data query returned fewer rows than the page size and we're not
  // using cursor pagination, we already know the exact total: offset + rowCount.
  // Skip both the EXPLAIN and COUNT(*) queries.
  if (
    options?.rowCount !== undefined && // We actually fetched results
    !options.forceAccurate && // Caller isn't explicitly requesting a DB count
    !searchRequest.cursor && // Cursor adds WHERE clauses the count query won't have, so rowCount isn't representative
    options.rowCount <= (searchRequest.count ?? DEFAULT_SEARCH_COUNT) && // Fewer results than requested means we've seen them all
    (options.rowCount > 0 || (searchRequest.offset ?? 0) === 0) // With offset + zero rows, total could be 0..offset
  ) {
    const exact = (searchRequest.offset ?? 0) + options.rowCount;
    return { estimate: exact, accurate: exact };
  }

  let estimate = await getEstimateCount(repo, searchRequest);
  estimate = clampEstimateCount(searchRequest, estimate, options?.rowCount);

  const shouldGetAccurate = options?.forceAccurate || estimate < getConfig().accurateCountThreshold;

  if (shouldGetAccurate) {
    const accurate = await getAccurateCount(repo, searchRequest);
    return { estimate, accurate };
  }

  return { estimate };
}

/**
 * Returns the total number of matching results for a search request.
 * This ignores page number and page size.
 * @param repo - The repository.
 * @param searchRequest - The search request.
 * @returns The total number of matching results.
 */
async function getAccurateCount(repo: Repository, searchRequest: SearchRequest): Promise<number> {
  const trackedResourceTypes = new Set<ResourceType>();
  const builder = getBaseSelectQuery(repo, searchRequest, { addColumns: false, trackedResourceTypes });

  if (builder.joins.length > 0) {
    builder.raw(`COUNT (DISTINCT "${searchRequest.resourceType}"."id")::int AS "count"`);
  } else {
    builder.raw('COUNT(*)::int AS "count"');
  }

  const rows = await repo.executeSql<{ count: number }>(
    builder,
    repoAccess.sqlRead(trackedResourceTypes, { source: 'search.getAccurateCount' })
  );
  return rows[0].count;
}

/**
 * Returns the estimated number of matching results for a search request.
 * This ignores page number and page size.
 * This uses the estimated row count technique as described here: https://wiki.postgresql.org/wiki/Count_estimate
 * @param repo - The repository.
 * @param searchRequest - The search request.
 * @returns The total number of matching results.
 */
async function getEstimateCount(repo: Repository, searchRequest: SearchRequest): Promise<number> {
  const trackedResourceTypes = new Set<ResourceType>();
  const builder = getBaseSelectQuery(repo, searchRequest, { trackedResourceTypes });
  builder.explain = true;

  // See: https://wiki.postgresql.org/wiki/Count_estimate
  // This parses the query plan to find the estimated number of rows.
  const rows = await repo.executeSql<{ 'QUERY PLAN': string }>(
    builder,
    repoAccess.sqlRead(trackedResourceTypes, { source: 'search.getEstimateCount' })
  );
  for (const row of rows) {
    const queryPlan = row['QUERY PLAN'];
    const match = /rows=(\d+)/.exec(queryPlan);
    if (match) {
      return Number.parseInt(match[1], 10);
    }
  }
  return 0;
}

/**
 * Returns a "clamped" estimate count based on the actual row count.
 * @param searchRequest - The search request.
 * @param estimateCount - The estimated number of matching results.
 * @param rowCount - The number of matching results if found. Value can be up to one more than the requested count.
 * @returns The clamped estimate count.
 */
export function clampEstimateCount(searchRequest: SearchRequest, estimateCount: number, rowCount?: number): number {
  if (searchRequest.count === 0 || rowCount === undefined) {
    // If "count only" or rowCount is undefined, then the estimate is the best we can do
    return estimateCount;
  }

  const pageSize = searchRequest.count ?? DEFAULT_SEARCH_COUNT;
  const startIndex = searchRequest.offset ?? 0;
  const minCount = rowCount > 0 ? startIndex + rowCount : 0;
  const maxCount = rowCount <= pageSize ? startIndex + rowCount : Number.MAX_SAFE_INTEGER;
  return clamp(minCount, estimateCount, maxCount);
}

/**
 * Adds all search filters as "WHERE" clauses to the query builder.
 * @param repo - The repository.
 * @param selectQuery - The select query builder.
 * @param resourceType - The type of resources requested.
 * @param searchRequest - The search request.
 * @param trackedResourceTypes - Resource types involved in the logical query.
 */
function addSearchFilters(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  searchRequest: SearchRequest,
  trackedResourceTypes?: TrackedResourceTypes
): void {
  const expr = buildSearchExpression(repo, selectQuery, resourceType, searchRequest, trackedResourceTypes);
  if (expr) {
    selectQuery.predicate.expressions.push(expr);
  }
}

export function isChainedSearchFilter(filter: Filter): boolean {
  return filter.code.startsWith('_has:') || filter.code.includes('.');
}

export function buildSearchExpression(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  searchRequest: SearchRequest,
  trackedResourceTypes?: TrackedResourceTypes
): Expression | undefined {
  const expressions: Expression[] = [];
  for (const filter of searchRequest.filters ?? EMPTY) {
    const expr = buildSearchFilterExpression(
      repo,
      selectQuery,
      resourceType,
      resourceType,
      filter,
      trackedResourceTypes
    );
    expressions.push(expr);
  }
  if (expressions.length === 0) {
    return undefined;
  }
  if (expressions.length === 1) {
    return expressions[0];
  }
  return new Conjunction(expressions);
}

/**
 * Builds a single search filter as "WHERE" clause to the query builder.
 * @param repo - The repository.
 * @param selectQuery - The select query builder.
 * @param resourceType - The type of resources requested.
 * @param table - The resource table.
 * @param filter - The search filter.
 * @param trackedResourceTypes - Resource types involved in the logical query.
 * @returns The search query where expression
 */
function buildSearchFilterExpression(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  table: string,
  filter: Filter,
  trackedResourceTypes?: TrackedResourceTypes
): Expression {
  if (typeof filter.value !== 'string') {
    throw new OperationOutcomeError(badRequest('Search filter value must be a string'));
  }

  if (filter.value.includes('\0')) {
    throw new OperationOutcomeError(badRequest('Search filter value cannot contain null bytes'));
  }

  if (isChainedSearchFilter(filter)) {
    const chain = parseChainedParameter(resourceType, filter);
    return buildChainedSearch(repo, selectQuery, resourceType, chain, trackedResourceTypes);
  }

  const specialParamExpression = trySpecialSearchParameter(
    repo,
    selectQuery,
    resourceType,
    table,
    filter,
    trackedResourceTypes
  );
  if (specialParamExpression) {
    return specialParamExpression;
  }

  let param = getSearchParameter(resourceType, filter.code);
  if (!param?.code) {
    throw new OperationOutcomeError(badRequest(`Unknown search parameter: ${filter.code}`));
  }

  if (filter.operator === Operator.IDENTIFIER) {
    param = deriveIdentifierSearchParameter(param);
    filter = {
      code: param.code,
      operator: Operator.EQUALS,
      value: filter.value,
    };
  }

  const impl = getSearchParameterImplementation(resourceType, param);
  switch (impl.searchStrategy) {
    case SearchStrategies.TOKEN_COLUMN:
      return buildTokenColumnsSearchFilter(resourceType, table, param, filter);
    case SearchStrategies.LOOKUP_TABLE:
      return impl.lookupTable.buildWhere(
        selectQuery,
        resourceType,
        table,
        param,
        filter,
        repo.getSearchProjectIds(resourceType)
      );
    case SearchStrategies.RANGE_COLUMN:
      if (!repo.supportsRangeSearch()) {
        return buildNormalSearchFilterExpression(
          resourceType,
          table,
          param,
          { ...impl, searchStrategy: 'column' },
          filter
        );
      }
      if (param.id === 'MeasureReport-period') {
        return buildNormalSearchFilterExpression(
          resourceType,
          table,
          param,
          impl as unknown as ColumnSearchParameterImplementation,
          filter
        );
      }
      return buildRangeColumnsSearchFilter(resourceType, table, param, filter);
    default:
      return buildNormalSearchFilterExpression(resourceType, table, param, impl, filter);
  }
}

/**
 * Builds a search filter expression for a normal search parameter.
 *
 * Not any special cases, just a normal search parameter.
 * @param resourceType - The FHIR resource type.
 * @param table - The resource table.
 * @param param - The FHIR search parameter.
 * @param impl - The search parameter implementation.
 * @param filter - The search filter.
 * @returns A SQL "WHERE" clause expression.
 */
function buildNormalSearchFilterExpression(
  resourceType: string,
  table: string,
  param: SearchParameter,
  impl: ColumnSearchParameterImplementation,
  filter: Filter
): Expression {
  if (filter.operator === Operator.MISSING) {
    return new Condition(new Column(table, impl.columnName), filter.value === 'true' ? '=' : '!=', null);
  } else if (filter.operator === Operator.PRESENT) {
    return new Condition(new Column(table, impl.columnName), filter.value === 'true' ? '!=' : '=', null);
  }

  switch (param.type) {
    case 'string':
      return buildStringSearchFilter(table, impl, filter.operator, splitSearchOnComma(filter.value));
    case 'token':
    case 'uri':
      if (impl.type === SearchParameterType.BOOLEAN) {
        return buildBooleanSearchFilter(table, impl, filter);
      } else {
        return buildTokenSearchFilter(table, impl, filter, splitSearchOnComma(filter.value));
      }
    case 'reference':
      return buildReferenceSearchFilter(table, impl, filter, splitSearchOnComma(filter.value));
    case 'date':
      return buildDateSearchFilter(table, impl, filter);
    case 'quantity':
      return buildQuantitySearchFilter(table, impl, filter);
    default: {
      const values = splitSearchOnComma(filter.value).map(
        (v) => new Condition(new Column(undefined, impl.columnName), fhirOperatorToSqlOperator(filter.operator), v)
      );
      const expr = new Disjunction(values);
      return impl.array ? new ArraySubquery(new Column(undefined, impl.columnName), expr) : expr;
    }
  }
}

// Shared across all queries: the build functions below treat `impl` as read-only.
const idImpl: ColumnSearchParameterImplementation = {
  columnName: 'id',
  type: SearchParameterType.UUID,
  searchStrategy: 'column',
  parsedExpression: parseFhirPath('id'),
};

const lastUpdatedImpl: ColumnSearchParameterImplementation = {
  type: SearchParameterType.DATETIME,
  columnName: 'lastUpdated',
  searchStrategy: 'column',
  parsedExpression: parseFhirPath('lastUpdated'),
};

const deletedImpl: ColumnSearchParameterImplementation = {
  type: SearchParameterType.BOOLEAN,
  columnName: 'deleted',
  searchStrategy: 'column',
  parsedExpression: parseFhirPath('deleted'),
};

const projectIdImpl: ColumnSearchParameterImplementation = {
  columnName: 'projectId',
  type: SearchParameterType.UUID,
  array: false,
  searchStrategy: 'column',
  parsedExpression: parseFhirPath('projectId'),
};

const compartmentsImpl: ColumnSearchParameterImplementation = {
  columnName: 'compartments',
  type: SearchParameterType.UUID,
  array: true,
  searchStrategy: 'column',
  parsedExpression: parseFhirPath('compartments'),
};

/**
 * Returns true if the search parameter code is a special search parameter.
 *
 * See: https://www.hl7.org/fhir/search.html#all
 * @param repo - The repository.
 * @param selectQuery - The select query builder.
 * @param resourceType - The type of resources requested.
 * @param table - The resource table.
 * @param filter - The search filter.
 * @param trackedResourceTypes - Resource types involved in the logical query.
 * @returns True if the search parameter is a special code.
 */
function trySpecialSearchParameter(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  table: string,
  filter: Filter,
  trackedResourceTypes?: TrackedResourceTypes
): Expression | undefined {
  switch (filter.code) {
    case '_id':
      return buildUuidSearchFilter(table, idImpl, filter);
    case '_lastUpdated':
      return buildDateSearchFilter(table, lastUpdatedImpl, filter);
    case '_deleted':
      return buildBooleanSearchFilter(table, deletedImpl, filter);
    case '_project': {
      if (isPresenceOperator(filter)) {
        const shouldExist = shouldSearchParameterExist(filter.operator, filter.value);
        return new Condition(new Column(table, 'projectId'), shouldExist ? '!=' : '=', systemResourceProjectId);
      }

      return buildUuidSearchFilter(table, projectIdImpl, filter);
    }
    case '_compartment': {
      return buildUuidSearchFilter(table, compartmentsImpl, filter);
    }
    case '_filter': {
      const filterExpr = parseFilterParameter(filter.value);
      return buildFilterParameterExpression(repo, selectQuery, resourceType, table, filterExpr, trackedResourceTypes);
    }

    default:
      return undefined;
  }
}

function buildFilterParameterExpression(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  table: string,
  filterExpression: FhirFilterExpression,
  trackedResourceTypes?: TrackedResourceTypes
): Expression {
  if (filterExpression instanceof FhirFilterNegation) {
    return new Negation(
      buildFilterParameterExpression(
        repo,
        selectQuery,
        resourceType,
        table,
        filterExpression.child,
        trackedResourceTypes
      )
    );
  } else if (filterExpression instanceof FhirFilterConnective) {
    return buildFilterParameterConnective(
      repo,
      selectQuery,
      resourceType,
      table,
      filterExpression,
      trackedResourceTypes
    );
  } else if (filterExpression instanceof FhirFilterComparison) {
    return buildFilterParameterComparison(
      repo,
      selectQuery,
      resourceType,
      table,
      filterExpression,
      trackedResourceTypes
    );
  } else {
    throw new OperationOutcomeError(badRequest('Unknown filter expression type'));
  }
}

function buildFilterParameterConnective(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  table: string,
  filterConnective: FhirFilterConnective,
  trackedResourceTypes?: TrackedResourceTypes
): Expression {
  const expressions = [
    buildFilterParameterExpression(repo, selectQuery, resourceType, table, filterConnective.left, trackedResourceTypes),
    buildFilterParameterExpression(
      repo,
      selectQuery,
      resourceType,
      table,
      filterConnective.right,
      trackedResourceTypes
    ),
  ];
  return filterConnective.keyword === 'and' ? new Conjunction(expressions) : new Disjunction(expressions);
}

function buildFilterParameterComparison(
  repo: Repository,
  selectQuery: SelectQuery,
  resourceType: ResourceType,
  table: string,
  filterComparison: FhirFilterComparison,
  trackedResourceTypes?: TrackedResourceTypes
): Expression {
  return buildSearchFilterExpression(
    repo,
    selectQuery,
    resourceType,
    table,
    { code: filterComparison.path, operator: filterComparison.operator, value: filterComparison.value },
    trackedResourceTypes
  );
}

/**
 * Adds a string search filter as "WHERE" clause to the query builder.
 * @param table - The table in which to search.
 * @param impl - The search parameter implementation info.
 * @param operator - The search operator.
 * @param values - The string values to search against.
 * @returns The select query condition.
 */
function buildStringSearchFilter(
  table: string,
  impl: ColumnSearchParameterImplementation,
  operator: Operator,
  values: string[]
): Expression {
  const column = new Column(impl.array ? undefined : table, impl.columnName);

  const expression = buildStringFilterExpression(column, operator, values);
  if (impl.array) {
    return new ArraySubquery(new Column(table, impl.columnName), expression);
  }
  return expression;
}

const prefixMatchOperators: Operator[] = [Operator.EQUALS, Operator.STARTS_WITH];
function buildStringFilterExpression(column: Column, operator: Operator, values: string[]): Expression {
  const conditions = values.map((v) => {
    if (operator === Operator.EXACT) {
      return new Condition(column, '=', v);
    } else if (operator === Operator.CONTAINS) {
      return new Condition(column, 'LOWER_LIKE', `%${escapeLikeString(v)}%`);
    } else if (prefixMatchOperators.includes(operator)) {
      return new Condition(column, 'LOWER_LIKE', `${escapeLikeString(v)}%`);
    } else {
      throw new OperationOutcomeError(badRequest('Unsupported string search operator: ' + operator));
    }
  });
  return new Disjunction(conditions);
}

/**
 * Builds a UUID-backed search filter as a SQL expression.
 * @param table - The resource table name or alias.
 * @param impl - The search parameter implementation info.
 * @param filter - The search filter.
 * @returns The select query condition.
 */
function buildUuidSearchFilter(table: string, impl: ColumnSearchParameterImplementation, filter: Filter): Expression {
  const column = new Column(table, impl.columnName);
  if (isPresenceOperator(filter)) {
    const shouldExist = shouldSearchParameterExist(filter.operator, filter.value);
    if (impl.array) {
      return new Condition(
        column,
        shouldExist ? 'ARRAY_NOT_EMPTY' : 'ARRAY_EMPTY',
        undefined,
        getSearchParamColumnType(impl)
      );
    }
    return new Condition(column, shouldExist ? '!=' : '=', null);
  }

  if (
    filter.operator !== Operator.EQUALS &&
    filter.operator !== Operator.EXACT &&
    filter.operator !== Operator.NOT &&
    filter.operator !== Operator.NOT_EQUALS
  ) {
    throw new OperationOutcomeError(invalidSearchOperator(filter.operator, filter.code));
  }

  const values = splitSearchOnComma(filter.value);
  for (let i = 0; i < values.length; i++) {
    if (values[i].includes('/')) {
      values[i] = values[i].split('/').pop() as string;
    }
    if (!isUUID(values[i])) {
      values[i] = '00000000-0000-0000-0000-000000000000';
    }
  }

  return buildCondition(impl, filter, values, column);
}

/**
 * Adds a token search filter as "WHERE" clause to the query builder.
 * @param table - The resource table.
 * @param impl - The search parameter implementation info.
 * @param filter - The search filter.
 * @param values - The string values to search against.
 * @returns The select query condition.
 */
function buildTokenSearchFilter(
  table: string,
  impl: ColumnSearchParameterImplementation,
  filter: Filter,
  values: string[]
): Expression {
  return buildCondition(impl, filter, values, new Column(table, impl.columnName));
}

const allowedBooleanValues = ['true', 'false'];
function buildBooleanSearchFilter(
  table: string,
  impl: ColumnSearchParameterImplementation,
  filter: Filter
): Expression {
  if (filter.operator === Operator.IN || filter.operator === Operator.NOT_IN) {
    throw new OperationOutcomeError(invalidSearchOperator(filter.operator, filter.code));
  }
  if (!allowedBooleanValues.includes(filter.value)) {
    throw new OperationOutcomeError(badRequest(`Boolean search value must be 'true' or 'false'`));
  }

  const negated = filter.operator === Operator.NOT_EQUALS || filter.operator === Operator.NOT;

  return new Condition(new Column(table, impl.columnName), negated ? 'IS_DISTINCT_FROM' : '=', filter.value);
}

/**
 * Adds a reference search filter as "WHERE" clause to the query builder.
 * @param table - The table in which to search.
 * @param impl - The search parameter implementation info.
 * @param filter - The search filter.
 * @param values - The string values to search against or a Column
 * @returns The select query condition.
 */
function buildReferenceSearchFilter(
  table: string,
  impl: ColumnSearchParameterImplementation,
  filter: Filter,
  values: string[] | Column
): Expression {
  if (filter.operator === Operator.IN || filter.operator === Operator.NOT_IN) {
    throw new OperationOutcomeError(invalidSearchOperator(filter.operator, filter.code));
  }
  const column = new Column(table, impl.columnName);
  if (Array.isArray(values)) {
    values = values.map((v) => {
      if (v.includes('/')) {
        return v;
      }
      // When the search parameter has a single target resource type (the spec's
      // default for most reference params — see FHIR R4 §3.1.1.4.12), prepend
      // that type so bare ids match the stored `Type/id` references. Gated on
      // `isUUID` because Medplum stores its own resource ids as UUIDs; this
      // avoids rewriting unrelated slashless values (e.g. URNs, identifiers).
      if (impl.singleTargetType && isUUID(v)) {
        return `${impl.singleTargetType}/${v}`;
      }
      // Back-compat: the `subject` and `patient` columns historically default
      // to `Patient/` for bare values even when the underlying SearchParameter
      // is multi-target (e.g. `Observation.subject` -> [Patient, Group,
      // Device, Location]). Preserved verbatim to avoid breaking callers that
      // rely on the implicit Patient assumption.
      if (impl.columnName === 'subject' || impl.columnName === 'patient') {
        return `Patient/${v}`;
      }
      return v;
    });
  }
  let condition: Condition;
  if (impl.array) {
    condition = new Condition(column, 'ARRAY_OVERLAPS_AND_IS_NOT_NULL', values, 'TEXT[]');
  } else if (values instanceof Column) {
    condition = new Condition(column, '=', values);
  } else if (values.length === 1) {
    condition = new Condition(column, '=', values[0]);
  } else {
    condition = new Condition(column, 'IN', values);
  }
  return filter.operator === Operator.NOT || filter.operator === Operator.NOT_EQUALS
    ? new Negation(condition)
    : condition;
}

function buildReferenceEqualsCondition(
  table: string,
  impl: ColumnSearchParameterImplementation,
  value: string | Column
): Condition {
  const column = new Column(table, impl.columnName);
  let condition: Condition;
  if (impl.array) {
    condition = new Condition(column, 'ARRAY_OVERLAPS_AND_IS_NOT_NULL', [value], 'TEXT[]');
  } else {
    condition = new Condition(column, '=', value);
  }
  return condition;
}

/**
 * From the dateTime regex on {@link https://hl7.org/fhir/R4/datatypes.html#primitive}, but with:
 * - year and month required
 * - seconds optional when minutes specified for backwards compatibility, e.g. 1985-11-30T05:05Z
 * - A space is allowed instead of a T as the date/time separator
 */
const supportedDateRegex =
  /^(\d(\d(\d[1-9]|[1-9]0)|[1-9]00)|[1-9]000)-(0[1-9]|1[0-2])-(0[1-9]|[1-2]\d|3[0-1])([T ]([01]\d|2[0-3])(:[0-5]\d(:([0-5]\d|60))?(\.\d{1,9})?)?)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00)?)?$/;

/**
 * Perform validation on date or dateTime values to ensure compatibility with Postgres timestamp parsing.
 * Throws a badRequest OperationOutcomeError if the value is invalid.
 * @param value - The date or dateTime value to validate.
 */
function validateDateValue(value: string): void {
  if (!supportedDateRegex.test(value)) {
    throw new OperationOutcomeError(badRequest(`Invalid date value: ${value}`));
  }

  const dateValue = new Date(value);
  if (Number.isNaN(dateValue.getTime())) {
    throw new OperationOutcomeError(badRequest(`Invalid date value: ${value}`));
  }
}

// TODO: implement remaining handlers
