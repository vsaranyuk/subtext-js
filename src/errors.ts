export interface SubtextErrorDetails {
  code: string;
  status: number;
  retryable: boolean;
  requestId?: string;
  docsUrl?: string;
  retryAfter?: number;
  param?: string;
  creditsRemaining?: number;
  topupUrl?: string;
  trialExhausted?: boolean;
  availableLanguages?: string[];
  raw?: unknown;
}

export class SubtextError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly docsUrl?: string;
  readonly retryAfter?: number;
  readonly param?: string;
  readonly creditsRemaining?: number;
  readonly topupUrl?: string;
  readonly trialExhausted?: boolean;
  readonly availableLanguages?: string[];
  readonly raw?: unknown;

  constructor(message: string, details: SubtextErrorDetails) {
    super(message);
    this.name = 'SubtextError';
    this.code = details.code;
    this.status = details.status;
    this.retryable = details.retryable;
    this.requestId = details.requestId;
    this.docsUrl = details.docsUrl;
    this.retryAfter = details.retryAfter;
    this.param = details.param;
    this.creditsRemaining = details.creditsRemaining;
    this.topupUrl = details.topupUrl;
    this.trialExhausted = details.trialExhausted;
    this.availableLanguages = details.availableLanguages;
    this.raw = details.raw;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
