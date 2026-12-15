/** What every MCP tool module shares: the per-request context and the result helpers. */
import type { Library } from "../../shared/exercise";
import type { ProgramStore } from "../programs";
import type { WorkoutStore } from "../workouts";

export type McpContext = { db: D1Database; user: string; origin: string; store: WorkoutStore; programs: ProgramStore; library: () => Promise<Library> };

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export const ok = (data: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
export const fail = (message: string, data?: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: data ? `${message}\n${JSON.stringify(data)}` : message }],
  isError: true,
});

export const READ = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

