/** Один ответ на чат за раз: общий замок для пользовательских сообщений и запусков планировщика. */
export class ChatLocks {
  private readonly held = new Set<string>();

  /** Занимает чат; false, если он уже занят. */
  tryAcquire(chatId: string): boolean {
    if (this.held.has(chatId)) return false;
    this.held.add(chatId);
    return true;
  }

  release(chatId: string): void {
    this.held.delete(chatId);
  }

  isHeld(chatId: string): boolean {
    return this.held.has(chatId);
  }
}
