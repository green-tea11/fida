import type { Db } from '../database';
import type { Clock } from '../../util/common';
import { ChatsRepo } from './chats';
import { ChunksRepo } from './chunks';
import { DocumentsRepo } from './documents';
import { FilesRepo } from './files';
import { MemoriesRepo } from './memories';
import { MessageVectorsRepo } from './message-vectors';
import { MessagesRepo } from './messages';
import { ProjectsRepo } from './projects';
import { TasksRepo } from './tasks';
import { SessionsRepo, UsersRepo } from './users';

export interface Repos {
  users: UsersRepo;
  sessions: SessionsRepo;
  projects: ProjectsRepo;
  chats: ChatsRepo;
  messages: MessagesRepo;
  messageVectors: MessageVectorsRepo;
  files: FilesRepo;
  documents: DocumentsRepo;
  chunks: ChunksRepo;
  memories: MemoriesRepo;
  tasks: TasksRepo;
}

export function createRepos(db: Db, clock: Clock): Repos {
  return {
    users: new UsersRepo(db, clock),
    sessions: new SessionsRepo(db),
    projects: new ProjectsRepo(db, clock),
    chats: new ChatsRepo(db, clock),
    messages: new MessagesRepo(db, clock),
    messageVectors: new MessageVectorsRepo(db),
    files: new FilesRepo(db, clock),
    documents: new DocumentsRepo(db, clock),
    chunks: new ChunksRepo(db),
    memories: new MemoriesRepo(db, clock),
    tasks: new TasksRepo(db, clock),
  };
}
