import type { InterviewScript } from '../script.ts';
import type { InterviewId } from '../vocabulary.ts';
import { architectureInterview } from './architecture.ts';
import { domainInterview } from './domain.ts';
import { migrationInterview } from './migration.ts';
import { sdlcInterview } from './sdlc.ts';
import { ticketingInterview } from './ticketing.ts';

export const INTERVIEWS: Readonly<Record<InterviewId, InterviewScript>> = {
  domain: domainInterview,
  architecture: architectureInterview,
  ticketing: ticketingInterview,
  sdlc: sdlcInterview,
  migration: migrationInterview,
};
