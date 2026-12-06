# Fida API — контракт клиент ↔ сервер

База: `http://<host>:8787`. Все пути ниже, кроме `/health` и `/files/*`, начинаются с `/api`.
Тело запросов и ответов — JSON (кроме загрузки файлов и SSE).

## Общие правила

- Авторизация: заголовок `Authorization: Bearer <token>`. Без токена — `401`.
- Успех: `{ "data": ... }`. Ошибка: `{ "error": { "code": "string", "message": "текст на русском" } }`.
  Коды: `unauthorized` 401, `forbidden` 403, `not_found` 404, `validation` 400, `conflict` 409,
  `rate_limited` 429, `unavailable` 503 (функция не настроена, например нет ключа OpenAI),
  `internal` 500.
- Даты — ISO 8601 строки в UTC (`2026-12-03T10:15:00.000Z`).
- Идентификаторы — строки (`crypto.randomUUID()`).
- Лимиты запросов: при превышении — `429 rate_limited` (сообщение для пользователя в `message`).

  | Что | Лимит | Считается |
  |---|---|---|
  | `POST /api/auth/register`, `POST /api/auth/login`, `DELETE /api/me` | 10 в минуту | на IP |
  | `POST /api/auth/login` (дополнительно) | 10 попыток за 15 минут | на email, с любых IP |
  | `POST /api/chats/:id/messages`, `/regenerate` | 30 в минуту | на пользователя |
  | `POST /api/search` | 30 в минуту | на пользователя |
  | `POST /api/files`, `POST /api/files/video`, `POST /api/documents` | по 10 в минуту на каждый | на пользователя |
  | `POST /api/tasks/:id/run` | 5 в минуту | на пользователя |

  IP берётся из `X-Forwarded-For` только если запрос пришёл от прокси на этой же машине
  (`127.0.0.1`/`::1`); иначе — адрес соединения.

## Типы

```ts
type User = { id: string; name: string; email: string; createdAt: string };

type Attachment = {
  id: string;                    // id файла
  kind: 'image' | 'document' | 'audio' | 'video';
  name: string;
  mime: string;
  size: number;                  // байты
  url: string;                   // подписанная ссылка /files/:id?exp=&sig=
  width?: number; height?: number;
  durationMs?: number;           // для video/audio
  frames?: Attachment[];         // для video: кадры (image)
  transcript?: string;           // для video/audio: расшифровка звука
  generated?: boolean;           // изображение создано моделью
};

type Source =
  | { type: 'web'; title: string; url: string; snippet?: string }
  | { type: 'document'; title: string; documentId: string; chunkIndex: number; snippet: string }
  | { type: 'chat'; title: string; chatId: string; snippet: string };

type ToolEvent = {
  id: string;
  name: 'search_knowledge' | 'search_chats' | 'recent_chats' | 'read_chat'
      | 'web_search' | 'read_webpage' | 'generate_image' | 'remember' | 'schedule_task';
  status: 'running' | 'done' | 'error';
  label: string;                 // для интерфейса: «Ищу в интернете: курс тенге»
};
// Подписи инструментов памяти о чатах: «Ищу в прошлых чатах: «…»», «Смотрю недавние чаты»,
// «Читаю чат «…»». search_chats и read_chat добавляют источники { type: 'chat', chatId }.

type Message = {
  id: string; chatId: string;
  role: 'user' | 'assistant';
  content: string;               // markdown для ассистента
  attachments: Attachment[];
  sources: Source[];
  tools: ToolEvent[];
  status: 'complete' | 'error' | 'stopped';
  createdAt: string;
};

type Chat = {
  id: string; title: string;
  projectId: string | null;
  kind: 'chat' | 'task';         // task — чат, куда пишет задача по расписанию
  pinned: boolean;
  unread: boolean;               // есть непрочитанный результат задачи
  preview: string;               // начало последнего сообщения, до 120 символов
  createdAt: string; updatedAt: string;
};

type Project = {
  id: string; name: string; description: string;
  instructions: string;          // добавляется к системному промпту чатов проекта
  chatCount: number; documentCount: number;
  createdAt: string; updatedAt: string;
};

type DocumentItem = {
  id: string; name: string; mime: string; size: number;
  projectId: string | null;
  status: 'processing' | 'ready' | 'error';
  error: string | null;
  chunkCount: number; charCount: number;
  createdAt: string;
};

type Memory = { id: string; text: string; sourceChatId: string | null; createdAt: string };

type Task = {
  id: string; title: string; prompt: string;
  cron: string;                  // 5 полей: "0 9 * * *"
  scheduleLabel: string;         // «Каждый день в 09:00»
  timezone: string;              // IANA, например "Asia/Almaty"
  enabled: boolean;
  webSearch: boolean;            // разрешён ли поиск в интернете
  projectId: string | null;
  chatId: string;                // чат, куда пишутся результаты
  lastRunAt: string | null; nextRunAt: string | null;
  lastStatus: 'success' | 'error' | 'running' | null;
  unreadRuns: number;
  createdAt: string;
};

type TaskRun = {
  id: string; taskId: string;
  status: 'running' | 'success' | 'error';
  output: string; error: string | null;
  messageId: string | null;
  startedAt: string; finishedAt: string | null;
};
```

## Эндпоинты

### Служебные
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/health` | `{ ok: true, version, provider }` (без авторизации) |
| GET | `/api/config` | `{ data: { appName, provider: 'openai'\|'openrouter'\|'ollama', features: { webSearch, imageGeneration, vision, transcription, speech, video }, chatModel, registration: boolean } }` (без авторизации; `registration: false` — сервер закрыт для новых аккаунтов, клиент прячет регистрацию) |

### Аккаунт
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/auth/register` | `{ name, email, password }` (пароль ≥ 8, буква и цифра) | `201 { data: { token, user } }`; `409 conflict` если email занят; `403 forbidden` если регистрация закрыта (`ALLOW_REGISTRATION=false`) |
| POST | `/api/auth/login` | `{ email, password }` | `{ data: { token, user } }`; `401` при неверных данных (одинаково для неизвестного email и неверного пароля); `429` после 10 попыток на email за 15 минут |
| POST | `/api/auth/logout` | — | `{ data: { ok: true } }` |
| GET | `/api/me` | — | `{ data: { user, stats: { documents, chunks, memories, chats, tasks, unreadTaskRuns } } }` |
| PATCH | `/api/me` | `{ name }` | `{ data: { user } }` |
| DELETE | `/api/me` | `{ password }` | удаляет аккаунт и все данные |

### Проекты
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/api/projects` | — | `{ data: Project[] }` (по `updatedAt` убыв.) |
| POST | `/api/projects` | `{ name, description?, instructions? }` | `201 { data: Project }` |
| GET | `/api/projects/:id` | — | `{ data: Project }` |
| PATCH | `/api/projects/:id` | любые из `name, description, instructions` | `{ data: Project }` |
| DELETE | `/api/projects/:id` | — | удаляет проект, его чаты и документы |

### Чаты
| Метод | Путь | Тело / query | Ответ |
|---|---|---|---|
| GET | `/api/chats` | `?projectId=&q=&limit=` (`projectId=none` — только вне проектов) | `{ data: Chat[] }` (закреплённые первыми, затем по `updatedAt`) |
| POST | `/api/chats` | `{ projectId?, title? }` | `201 { data: Chat }` |
| GET | `/api/chats/:id` | — | `{ data: { chat: Chat, messages: Message[] } }`; помечает чат прочитанным |
| PATCH | `/api/chats/:id` | `{ title?, pinned?, projectId? }` | `{ data: Chat }` |
| DELETE | `/api/chats/:id` | — | `{ data: { ok: true } }` |
| POST | `/api/chats/:id/messages` | `{ text, attachmentIds?: string[], options?: { webSearch?: boolean, image?: boolean, voice?: boolean } }` | **SSE**, см. ниже |
| POST | `/api/chats/:id/regenerate` | — | **SSE**: удаляет последний ответ ассистента и генерирует заново |

`options.webSearch` — пользователь включил «Поиск»: агент обязан искать в интернете.
`options.image` — пользователь включил «Изображение»: агент обязан вызвать `generate_image`.
`options.voice` — запрос из голосового режима: ответ короткий, без markdown, пригодный для озвучки.

#### SSE-поток ответа

`Content-Type: text/event-stream`. Каждое событие: `event: <тип>\ndata: <json>\n\n`.

| event | data | Когда |
|---|---|---|
| `user` | `{ message: Message }` | сохранено сообщение пользователя (не шлётся при regenerate) |
| `start` | `{ messageId }` | ассистент начал отвечать |
| `delta` | `{ text }` | очередной кусок текста ответа |
| `tool` | `ToolEvent` | инструмент запущен / завершён |
| `sources` | `{ sources: Source[] }` | накопленный список источников (заменяет предыдущий) |
| `attachment` | `{ attachment: Attachment }` | модель создала изображение |
| `title` | `{ chatId, title }` | у нового чата появилось название |
| `done` | `{ message: Message }` | ответ сохранён полностью |
| `error` | `{ message: string }` | ошибка; поток закрывается |

Если клиент разрывает соединение (кнопка «Стоп»), сервер прерывает модель и сохраняет
частичный ответ со статусом `stopped`. Каждые 15 секунд сервер шлёт комментарий `: ping`.

### Файлы
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/files` | multipart: `file` (image/*, audio/*, application/pdf, text/*, docx); до 25 МБ | `201 { data: Attachment }` |
| POST | `/api/files/video` | multipart: `file` (video/*), до 100 МБ | `201 { data: Attachment }` с `frames` (до 8 кадров) и `transcript`; `409 conflict`, пока обрабатывается предыдущее видео этого пользователя |
| GET | `/files/:id?exp=&sig=` | — | бинарный файл (без авторизации, только по подписи) |

Документ, прикреплённый к сообщению, не индексируется в базу знаний: его текст подставляется в
сообщение целиком (до 60 000 символов). Для постоянной базы знаний — раздел «Документы».

### Документы (база знаний)
| Метод | Путь | Тело / query | Ответ |
|---|---|---|---|
| GET | `/api/documents` | `?projectId=` (`none` — только общие) | `{ data: DocumentItem[] }` |
| POST | `/api/documents` | multipart: `file`, поле `projectId?`; PDF, DOCX, TXT, MD, CSV, JSON, HTML; до 50 МБ | `201 { data: DocumentItem }` (status `processing`, индексация в фоне). Если файл не удалось разобрать, документ получает status `error` и понятный текст в `error` (подробности только в логе сервера). Ограничения: DOCX — не больше 50 МБ после распаковки и сжатие не сильнее 100:1; PDF — до 1000 страниц; до 3 млн символов текста и 2000 фрагментов |
| GET | `/api/documents/:id` | — | `{ data: DocumentItem & { preview: string } }` |
| DELETE | `/api/documents/:id` | — | удаляет документ и его фрагменты |
| POST | `/api/search` | `{ query, projectId?, limit? }` | `{ data: { results: { documentId, documentName, chunkIndex, text, score }[] } }` |

### Память
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/api/memories` | — | `{ data: Memory[] }` |
| POST | `/api/memories` | `{ text }` | `201 { data: Memory }`; `409 conflict`, если уже сохранено 200 фактов (старые не вытесняются — пользователь удаляет их сам) |
| DELETE | `/api/memories/:id` | — | `{ data: { ok: true } }` |

### Задачи по расписанию
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/api/tasks` | — | `{ data: Task[] }` |
| POST | `/api/tasks` | `{ title, prompt, cron, timezone?, enabled?, webSearch?, projectId? }` | `201 { data: Task }`; `400` при неверном cron или чаще раза в 15 минут |
| GET | `/api/tasks/:id` | — | `{ data: { task: Task, runs: TaskRun[] } }` (последние 20 запусков) |
| PATCH | `/api/tasks/:id` | любые поля из POST | `{ data: Task }` |
| DELETE | `/api/tasks/:id` | — | удаляет задачу (чат с результатами остаётся) |
| POST | `/api/tasks/:id/run` | — | `202 { data: TaskRun }` (запуск сейчас, в фоне) |
| POST | `/api/tasks/:id/read` | — | помечает результаты прочитанными |

### Голос
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/voice/transcribe` | multipart: `file` (m4a, mp3, wav, webm, ogg), до 25 МБ | `{ data: { text } }` |
| POST | `/api/voice/speak` | `{ text, voice? }` (до 4000 символов) | `audio/mpeg`; `503 unavailable` если синтез не настроен (клиент озвучивает сам через expo-speech) |
