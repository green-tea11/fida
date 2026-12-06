import type { FilesRepo } from '../../db/repositories/files';
import type { MemoriesRepo } from '../../db/repositories/memories';
import type { TaskInput, TaskRow } from '../../db/repositories/tasks';
import type { ImageService, ImageSize } from '../../llm/types';
import type { FileStorage } from '../../media/storage';
import { describeCron } from '../../scheduler/cron';
import { newId, truncate, type Clock } from '../../util/common';
import { quoted, stringArg, type AgentTool } from './types';

const IMAGE_SIZES: readonly ImageSize[] = ['1024x1024', '1536x1024', '1024x1536'];
const MAX_MEMORY_CHARS = 500;
/** Each picture is paid for with the server's key: a cap per account per 24 hours. */
export const IMAGES_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TaskCreator {
  create(userId: string, input: TaskInput): TaskRow;
}

function imageSize(value: unknown): ImageSize {
  return IMAGE_SIZES.find((size) => size === value) ?? '1024x1024';
}

function extensionFor(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

export function generateImageTool(images: ImageService, files: FilesRepo, storage: FileStorage, clock: Clock, perDay = IMAGES_PER_DAY): AgentTool {
  return {
    name: 'generate_image',
    spec: {
      name: 'generate_image',
      description:
        'Создаёт изображение по текстовому описанию. Пиши подробный промпт на английском: объект, стиль, композиция, свет, цвета. ' +
        'Изображение автоматически показывается пользователю.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Подробное описание изображения на английском' },
          size: { type: 'string', enum: [...IMAGE_SIZES], description: 'Квадрат, горизонталь или вертикаль' },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
    },
    label: () => 'Рисую изображение',
    async run(args, context) {
      const prompt = stringArg(args, 'prompt');
      if (!prompt) return { output: 'Пустое описание изображения.' };
      const since = new Date(clock().getTime() - DAY_MS);
      if (files.countGeneratedImagesSince(context.userId, since) >= perDay) {
        return { output: `Лимит: не больше ${perDay} изображений за сутки на аккаунт. Скажи пользователю, что лимит исчерпан и можно попробовать позже.` };
      }
      const size = imageSize(args.size);
      const image = await images.generate(prompt, size);
      const [width, height] = size.split('x').map(Number);
      const id = newId();
      await storage.write(id, image.data);
      files.insert({
        id,
        userId: context.userId,
        kind: 'image',
        name: `image.${extensionFor(image.mime)}`,
        mime: image.mime,
        size: image.data.length,
        width: width ?? null,
        height: height ?? null,
        meta: { generated: true },
      });
      return {
        output: 'Изображение создано и уже показано пользователю. Не вставляй ссылку на него, просто коротко опиши, что получилось.',
        attachmentIds: [id],
      };
    },
  };
}

export function rememberTool(memories: MemoriesRepo): AgentTool {
  return {
    name: 'remember',
    spec: {
      name: 'remember',
      description:
        'Сохраняет устойчивый факт о пользователе в долговременную память (имя, работа, предпочтения, цели, важные даты). ' +
        'Одна короткая формулировка в третьем лице, например «Работает аналитиком в банке».',
      parameters: {
        type: 'object',
        properties: { fact: { type: 'string', description: 'Факт о пользователе' } },
        required: ['fact'],
        additionalProperties: false,
      },
    },
    label: (args) => `Запоминаю: ${quoted(stringArg(args, 'fact'), 50)}`,
    async run(args, context) {
      const fact = truncate(stringArg(args, 'fact'), MAX_MEMORY_CHARS);
      if (!fact) return { output: 'Пустой факт — ничего не сохранено.' };
      const result = memories.add(context.userId, fact, context.chatId);
      if (result.kind === 'full') {
        return { output: 'Память заполнена — ничего не сохранено. Предложи пользователю удалить лишние факты в разделе «Память».' };
      }
      return { output: result.kind === 'created' ? 'Сохранено в память.' : 'Это уже есть в памяти.' };
    },
  };
}

export function scheduleTaskTool(tasks: () => TaskCreator): AgentTool {
  return {
    name: 'schedule_task',
    spec: {
      name: 'schedule_task',
      description:
        'Создаёт задачу, которую ассистент будет выполнять сам по расписанию и присылать результат в отдельный чат. ' +
        'Расписание — cron из 5 полей в часовом поясе пользователя, не чаще раза в 15 минут. Примеры: "0 9 * * *" — каждый день в 9:00, ' +
        '"30 8 * * 1-5" — по будням в 8:30, "0 10 * * 1" — по понедельникам в 10:00.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Короткое название задачи' },
          prompt: { type: 'string', description: 'Что именно делать при каждом запуске — полная самостоятельная инструкция' },
          cron: { type: 'string', description: 'Cron из 5 полей' },
          web_search: { type: 'boolean', description: 'Нужен ли задаче поиск в интернете' },
        },
        required: ['title', 'prompt', 'cron'],
        additionalProperties: false,
      },
    },
    label: (args) => `Создаю задачу: ${quoted(stringArg(args, 'title'), 50)}`,
    async run(args, context) {
      const task = tasks().create(context.userId, {
        title: stringArg(args, 'title') || 'Задача',
        prompt: stringArg(args, 'prompt'),
        cron: stringArg(args, 'cron'),
        timezone: context.timezone,
        enabled: true,
        webSearch: args.web_search !== false,
        projectId: context.projectId,
      });
      return {
        output: `Задача «${task.title}» создана: ${describeCron(task.cron).toLowerCase()} (${task.timezone}). Результаты будут приходить в чат задачи, их видно в разделе «Задачи».`,
      };
    },
  };
}
