// Cloudflare binding types for THE ARCHIVE worker.
// (Kept separate from `wrangler types` generated output so we control shape explicitly.)

export type Bindings = {
  DB: D1Database;
  KV: KVNamespace;
  R2: R2Bucket;
  AI: Ai;
  VECTORIZE: VectorizeIndex;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: {
    masterKey: CryptoKey | null;
    authenticated: boolean;
    ingestAccountId: string;
  };
};
