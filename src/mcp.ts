import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod/v4";
import { listFindings } from "./repository-findings.js";
import { getDecision, openStore, pendingDecisions, searchDecisions } from "./storage.js";

export function startMcp(repositoryEvidence = false): void {
  serveStdio(() => {
    const server = new McpServer({ name: "noesis", version: "0.0.0" });
    server.registerTool("context_search", {
      description: "Search the local knowledge base. Optionally include historical decisions.",
      inputSchema: z.object({ query: z.string().trim().min(1).max(256), include_history: z.boolean().optional() }),
      annotations: { readOnlyHint: true },
    }, ({ query, include_history }) => {
      const db = openStore();
      try {
        const result = { results: searchDecisions(db, query, include_history === true) };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } finally {
        db.close();
      }
    });
    server.registerTool("context_get", {
      description: "Read a decision version, including a pending decision, and its local evidence.",
      inputSchema: z.object({ version: z.number().int().positive() }),
      annotations: { readOnlyHint: true },
    }, ({ version }) => {
      const db = openStore();
      try {
        const result = {
          decision: getDecision(db, version),
          ...(repositoryEvidence ? { repository_findings: listFindings(db, "", version, 5, 2) } : {}),
        };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } finally {
        db.close();
      }
    });
    if (repositoryEvidence) {
      server.registerTool("context_repository_search", {
        description: "Search confirmed claims from explicitly authorized Git files. These are historical declarations, not deployed state.",
        inputSchema: z.object({ query: z.string().trim().min(1).max(256) }),
        annotations: { readOnlyHint: true },
      }, ({ query }) => {
        const db = openStore();
        try {
          const result = { results: listFindings(db, query, undefined, 5, 2) };
          return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
        } finally {
          db.close();
        }
      });
    }
    server.registerTool("context_pending", {
      description: "List pending decisions and the current alternatives. Use context_get for evidence.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    }, () => {
      const db = openStore();
      try {
        const result = { results: pendingDecisions(db) };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } finally {
        db.close();
      }
    });
    return server;
  });
}
