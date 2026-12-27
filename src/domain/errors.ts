export type DomainErrorCode = 'validation' | 'not_found' | 'conflict' | 'type_locked';

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const isDomainError = (e: unknown, code?: DomainErrorCode): e is DomainError =>
  e instanceof DomainError && (code === undefined || e.code === code);

/** MNY-5: an account that transactions or recurring items use can't be deleted, only archived. */
export class AccountInUseError extends DomainError {
  constructor() {
    super('conflict', 'Accounts in use by transactions, recurring items or goals can be archived instead.');
    this.name = 'AccountInUseError';
  }
}

/** MNY-17: the occurrence was recorded or skipped meanwhile (another view), so nothing was written. */
export class StaleOccurrenceError extends DomainError {
  constructor(readonly occurrence: string) {
    super('conflict', `The occurrence of ${occurrence} was already recorded or skipped.`);
    this.name = 'StaleOccurrenceError';
  }
}
