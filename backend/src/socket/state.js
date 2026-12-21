export const onlineUsers = new Map();
export const activeCalls = new Map();
export const caroTurnTimers = new Map();
export const caroQuickMatchQueue = new Map();
export const memberCache = new Map();

export const CALL_RING_TIMEOUT_MS = 2 * 60 * 1000;
export const CARO_ROOM_TTL_MS = 24 * 60 * 60 * 1000;
export const CARO_GAME_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const CARO_COUNTDOWN_MS = 3 * 1000;
export const CARO_TURN_TIME_MS = 15 * 1000;
export const MEMBER_TTL = 30_000;
