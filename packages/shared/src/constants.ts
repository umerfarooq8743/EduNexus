/** Header used by the UI to select the active campus context ("all" = all accessible campuses). */
export const CAMPUS_HEADER = 'x-campus-id';
export const ALL_CAMPUSES = 'all';

/** Cookie + header names for session auth and CSRF double-submit protection. */
export const SESSION_COOKIE = 'erp_session';
export const CSRF_COOKIE = 'erp_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 100;

export const PASSWORD_MIN_LENGTH = 10;

/** Error `code` on a 403 when the organization requires two-step sign-in and the user hasn't turned it on yet. */
export const TWO_STEP_SETUP_REQUIRED = 'TWO_STEP_SETUP_REQUIRED';
