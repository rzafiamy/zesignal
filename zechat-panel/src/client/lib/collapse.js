// When a user message folds behind "View more" — the desktop's rule
// (zechat src/modules/chatLimits.js, shouldCollapseUserMessage), kept in step
// by hand because that module reads the desktop's settings.
export const COLLAPSE_CHARS = 1200;
export const COLLAPSE_HEIGHT = 220;

export function shouldCollapse({ charCount = 0, scrollHeight = 0 } = {}) {
  return charCount > COLLAPSE_CHARS || scrollHeight > COLLAPSE_HEIGHT;
}
