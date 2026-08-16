import { customAlphabet } from 'nanoid';

// URL-safe, no ambiguous chars, 21 chars ~ 126 bits entropy (nanoid default-like)
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const nano = customAlphabet(alphabet, 21);

export function newId(prefix: string): string {
  return `${prefix}_${nano()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
