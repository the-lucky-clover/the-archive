/**
 * Index stage — lexical full text index (FTS5) over message content.
 * Supports exact word/phrase/ID search.
 */

import type { Conversation } from '../../shared/types';

export async function indexConversationFts(db: D1Database, conv: Conversation): Promise<void> {
  // Remove any prior rows for this conversation (covers UPDATED dedupe case)
  await db.prepare('DELETE FROM messages_fts WHERE conversation_id = ?').bind(conv.id).run();

  const stmts = conv.messages
    .filter((m) => m.content.trim().length > 0)
    .map((m) =>
      db
        .prepare(
          `INSERT INTO messages_fts (message_id, conversation_id, content, title) VALUES (?, ?, ?, ?)`
        )
        .bind(m.id, conv.id, m.content, conv.title)
    );

  if (stmts.length > 0) await db.batch(stmts);
}

export async function removeConversationFromFts(db: D1Database, conversationId: string): Promise<void> {
  await db.prepare('DELETE FROM messages_fts WHERE conversation_id = ?').bind(conversationId).run();
}
