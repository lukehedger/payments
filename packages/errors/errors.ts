// Structurally matches a Zod issue, so a failed parse passes its issues straight in without this leaf importing Zod's types.
export type ValidationIssue = {
  readonly path: readonly PropertyKey[];
  readonly message: string;
};

export class ValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    super('Request failed validation');
    this.name = 'ValidationError';
    this.issues = issues;
  }
}

// The request did not prove who sent it, such as a notification with a wrong signature.
export class AuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

// The code is the core's rejection reason, such as the invariant the command would break.
export class DecisionRejectedError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DecisionRejectedError';
    this.code = code;
  }
}

// Another write changed the state after it was read, so nothing was persisted. The caller may retry.
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class IntegrationError extends Error {
  readonly integration: string;

  constructor(integration: string, options?: ErrorOptions) {
    super(`${integration} request failed`, options);
    this.name = 'IntegrationError';
    this.integration = integration;
  }
}
