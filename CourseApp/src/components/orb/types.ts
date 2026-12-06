import type { OrbState } from 'thinking-orbs/engine';
import type { OrbTone } from './orbStates';

export interface OrbProps {
  /** Какая из девяти анимаций thinking-orbs. */
  state: OrbState;
  /** Размер на экране, pt. */
  size: number;
  /** Чья настройка плотности точек: 64 — крупный шар, 20 — значок в строке текста. */
  tuning?: 64 | 20;
  tone?: OrbTone;
  /** Множитель скорости поверх авторской настройки. */
  speed?: number;
  paused?: boolean;
}
