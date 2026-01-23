// src/lib/chain/chain.types.ts

export type ChainType = 'PERSONAL' | 'GENERAL';
export type JobStatus = 'pending' | 'sent' | 'cancelled' | 'failed';

export interface ChainTemplate {
  id: number;
  client_id: number;
  chain_type: ChainType;
  quiz_id: number | null;
  app: string | null;  // NEW
  step: number;
  delay_minutes: number;
  subject: string;
  html: string;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ChainJob {
  id: number;
  client_id: number;
  user_uuid: string;
  email: string;
  template_id: number;
  chain_type: ChainType;
  quiz_id: number | null;
  root_quiz_id: number | null;
  quiz_count: number;
  template_data: string | null;
  scheduled_at: Date;
  status: JobStatus;
  sent_at: Date | null;
  attempts: number;
  error_message: string | null;
  merge_window_expires_at: Date | null;
  created_at: Date;
}

export interface ChainSettings {
  id: number;
  client_id: number;
  default_delays: number[];
  merge_window_minutes: number;
  min_quizzes_for_general: number;
  enabled: boolean;
}

export interface TriggerChainParams {
  clientId: number;
  userUuid: string;
  email: string;
  quizId: number;
  app?: string;  // NEW
  name?: string;
  templateData?: Record<string, any>;
}

export interface CreateTemplateParams {
  clientId: number;
  chainType: ChainType;
  quizId?: number | null;
  app?: string | null;  // NEW
  step: number;
  delayMinutes?: number;
  subject: string;
  html: string;
}

export interface UpdateTemplateParams {
  delayMinutes?: number;
  subject?: string;
  html?: string;
  active?: boolean;
}

// NEW: Для upsert
export interface UpsertTemplateParams {
  clientId: number;
  chainType: ChainType;
  quizId: number | null;
  app: string | null;
  step: number;
  delayMinutes?: number;
  subject: string;
  html: string;
}