export type DomainErrorCode =
  | 'invalid' // the request is malformed or breaks a rule (400)
  | 'unauthorized' // not signed in (401)
  | 'forbidden' // signed in, but not allowed (403)
  | 'not-found' // does not exist, or is not visible to this person (404)
  | 'conflict' // clashes with the current state (409)
  | 'gone' // existed but has expired (410)
  | 'unavailable'; // something this request depends on is not working right now (503)

export const HTTP_STATUS: Record<DomainErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  gone: 410,
  unavailable: 503,
};

/** An expected failure with a message that is safe to show to the person who caused it. */
export class DomainError extends Error {
  readonly code: DomainErrorCode;
  /** Extra structured information that is safe to send with the message (for example, a list of problems). */
  readonly details: Record<string, unknown> | undefined;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}
