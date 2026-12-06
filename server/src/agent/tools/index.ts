import type { Repos } from '../../db/repositories';
import type { ImageService } from '../../llm/types';
import type { FileStorage } from '../../media/storage';
import type { ChatSearch } from '../../memory/chat-search';
import type { HybridSearch } from '../../rag/search';
import type { Clock } from '../../util/common';
import type { WebSearchFn } from '../../web/duckduckgo';
import { generateImageTool, rememberTool, scheduleTaskTool, type TaskCreator } from './actions';
import { readChatTool, recentChatsTool, searchChatsTool } from './chats';
import { searchKnowledgeTool } from './knowledge';
import type { AgentTool } from './types';
import { readWebpageTool, webSearchTool, type PageFetcher } from './web';

export type { AgentTool, ToolContext, ToolOutcome, CitedItem } from './types';
export type { TaskCreator } from './actions';
export type { PageFetcher } from './web';

export interface ToolDeps {
  repos: Repos;
  search: HybridSearch;
  chatSearch: ChatSearch;
  storage: FileStorage;
  images: ImageService | null;
  webSearch: WebSearchFn;
  fetchPage: PageFetcher;
  /** Late-bound: the task service itself runs the agent. */
  tasks: () => TaskCreator;
  clock: Clock;
  /** How many characters of a past chat read_chat returns; smaller for small-context models. */
  readChatChars?: number;
}

export interface ToolSelection {
  /** The provider searches the web itself (OpenAI hosted web_search). */
  hostedWebSearch: boolean;
  allowWeb: boolean;
  allowSchedule: boolean;
  allowRemember: boolean;
}

/** Tools available for one agent turn. Chat memory is offered everywhere, scheduled runs included. */
export function selectTools(deps: ToolDeps, selection: ToolSelection): AgentTool[] {
  const tools: (AgentTool | null)[] = [
    searchKnowledgeTool(deps.search),
    searchChatsTool(deps.chatSearch, deps.clock),
    recentChatsTool(deps.repos.chats, deps.clock),
    readChatTool(deps.repos, deps.clock, deps.readChatChars),
    selection.allowWeb && !selection.hostedWebSearch ? webSearchTool(deps.webSearch) : null,
    selection.allowWeb ? readWebpageTool(deps.fetchPage) : null,
    deps.images ? generateImageTool(deps.images, deps.repos.files, deps.storage, deps.clock) : null,
    selection.allowRemember ? rememberTool(deps.repos.memories) : null,
    selection.allowSchedule ? scheduleTaskTool(deps.tasks) : null,
  ];
  return tools.filter((tool): tool is AgentTool => tool !== null);
}
