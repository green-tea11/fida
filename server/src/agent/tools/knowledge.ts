import type { HybridSearch } from '../../rag/search';
import { truncate } from '../../util/common';
import { quoted, stringArg, type AgentTool, type CitedItem } from './types';

const SNIPPET = 220;

function clampLimit(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(Math.max(n, 1), max);
}

export function searchKnowledgeTool(search: HybridSearch): AgentTool {
  return {
    name: 'search_knowledge',
    spec: {
      name: 'search_knowledge',
      description:
        'Ищет по документам пользователя (база знаний: PDF, DOCX, заметки). Возвращает пронумерованные фрагменты. ' +
        'Формулируй запрос ключевыми словами и смыслом вопроса; при необходимости вызывай несколько раз с разными запросами.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Поисковый запрос' },
          limit: { type: 'integer', description: 'Сколько фрагментов вернуть (1–10), по умолчанию 6' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    label: (args) => `Ищу в документах: ${quoted(stringArg(args, 'query'))}`,
    async run(args, context) {
      const query = stringArg(args, 'query');
      if (!query) return { output: 'Пустой запрос.' };
      const results = await search.search(context.userId, context.scope, query, clampLimit(args.limit, 6, 10), context.signal);
      if (results.length === 0) return { output: 'В документах ничего не найдено по этому запросу.' };
      const cited: CitedItem[] = results.map((hit) => ({
        source: {
          type: 'document',
          title: hit.documentName,
          documentId: hit.documentId,
          chunkIndex: hit.chunkIndex,
          snippet: truncate(hit.text, SNIPPET),
        },
        body: `Документ «${hit.documentName}», фрагмент ${hit.chunkIndex + 1}:\n${hit.text}`,
      }));
      return { cited };
    },
  };
}
