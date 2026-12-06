import { defineConfig } from 'vitest/config';

/** Модульные тесты чистой логики клиента (без React Native): форматирование, расписание, разбор SSE, сообщения при стриминге. */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      include: ['src/lib/format.ts', 'src/lib/schedule.ts', 'src/api/sseParser.ts', 'src/hooks/chatMessages.ts'],
    },
  },
});
