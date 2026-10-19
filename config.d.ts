export interface Config {
  semanticSearch?: {
    ollama?: {
      /** Ollama base URL, e.g. http://localhost:11434. Unset disables semantic search. */
      baseUrl?: string;
      /** Embedding model. Must produce 1024-dim vectors. Default bge-m3. */
      model?: string;
      /** Threads per request. Must equal the Ollama pod CPU limit. Default 2. */
      numThread?: number;
    };
    /** Search document types to embed. Default techdocs, adr, announcements. */
    types?: string[];
    /** UI/REST search (and the search.query MCP tool): fuse semantic hits into keyword results. */
    hybrid?: {
      /** Default false. */
      enabled?: boolean;
      /** Queries with fewer words stay keyword-only: names and IDs match better by keyword. Default 3. */
      minWords?: number;
      /** Query-embedding timeout in ms; on timeout the search serves keyword results. Default 1000. */
      timeoutMs?: number;
      /**
       * Cosine similarity floor (1 = identical) for semantic hits; without it any query gets the
       * nearest documents however unrelated. Default 0.5; calibrate against real data.
       */
      minScore?: number;
    };
  };
}
