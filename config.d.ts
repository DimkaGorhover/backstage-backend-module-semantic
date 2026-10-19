export interface Config {
  semanticSearch?: {
    ollama?: {
      /** Ollama base URL, e.g. http://localhost:11434. Unset disables semantic search. */
      baseUrl?: string;
      /** Embedding model. Must produce 1024-dim vectors. Default bge-m3. */
      model?: string;
      /** Threads per request. Set it to the CPU cores available to Ollama. Default 2. */
      numThread?: number;
    };
    /** Search document types to embed; list only types that have a registered collator. Default techdocs. */
    types?: string[];
    /** Regular search (UI, REST and the search.query MCP tool): fuse semantic hits into keyword results. */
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
