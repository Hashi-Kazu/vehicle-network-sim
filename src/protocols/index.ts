import type { Protocol } from '../core/types';
import { can } from './can';
import { lin } from './lin';
import { sent } from './sent';

/** まだ作っていない方式は null。画面には「準備中」と出す */
export const PROTOCOLS: Record<'sent' | 'lin' | 'can' | 'canfd', Protocol | null> = { sent, lin, can, canfd: null };
export const NAMES = { sent: 'SENT', lin: 'LIN', can: 'CAN', canfd: 'CAN FD' };
