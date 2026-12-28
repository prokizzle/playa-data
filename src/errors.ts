export type PlayaErrorCode =
  "invalid_input" | "unavailable" | "too_large" | "invalid_payload" | "network" | "timeout" | "busy";

/**
 * Every failure this library throws. Messages never contain the API key, the request URL or the
 * upstream body, so they are safe to show to users or return from a public endpoint.
 */
export class PlayaApiError extends Error {
  override readonly name = "PlayaApiError";
  readonly code: PlayaErrorCode;
  /** The upstream HTTP status, for `unavailable`. */
  readonly status: number | undefined;

  constructor(message: string, code: PlayaErrorCode, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
