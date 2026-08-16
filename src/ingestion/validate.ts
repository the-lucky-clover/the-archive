/**
 * Validation stage. Rejects malformed conversations before they ever reach
 * storage. Every rejection is logged to the ledger by the caller (pipeline.ts).
 */

import { PROVIDERS, type Conversation } from '../../shared/types';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateConversation(conv: Conversation): ValidationResult {
  const errors: string[] = [];

  if (!conv.provider || !PROVIDERS.includes(conv.provider)) {
    errors.push(`Unknown provider: ${conv.provider}`);
  }
  if (!conv.accountId) errors.push('Missing accountId');
  if (!conv.providerConversationId) errors.push('Missing providerConversationId');
  if (!Array.isArray(conv.messages)) {
    errors.push('messages must be an array');
  } else if (conv.messages.length === 0) {
    errors.push('conversation has zero messages');
  } else {
    conv.messages.forEach((m, i) => {
      if (!m.id) errors.push(`message[${i}] missing id`);
      if (!m.role) errors.push(`message[${i}] missing role`);
      if (typeof m.content !== 'string') errors.push(`message[${i}] content must be a string`);
      if (!m.timestamp || isNaN(Date.parse(m.timestamp))) {
        errors.push(`message[${i}] invalid timestamp: ${m.timestamp}`);
      }
    });
  }
  if (!conv.createdAt || isNaN(Date.parse(conv.createdAt))) {
    errors.push('invalid createdAt');
  }
  if (!conv.updatedAt || isNaN(Date.parse(conv.updatedAt))) {
    errors.push('invalid updatedAt');
  }

  return { valid: errors.length === 0, errors };
}
