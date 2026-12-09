/**
 * Fixed strings the agent prompt is built with, which the request breakdown (electron/agent/request-measure.ts)
 * finds again to tell the parts of a request apart.
 */

/** The heading the coding prompt puts before the project's AGENTS.md / CLAUDE.md. */
export const PROJECT_INSTRUCTIONS_HEADING = "## Project instructions (AGENTS.md / CLAUDE.md)";

/** How each MCP server's instructions start; the engine appends them after the rest of the system prompt. */
export const MCP_INSTRUCTIONS_PREFIX = "### MCP server: ";

/** The most of one MCP server's instructions the engine puts in the system prompt; the rest is cut. */
export const MCP_INSTRUCTION_MAX_BYTES = 4_000;

/** How the skill list sent as session context starts. */
export const SKILL_LIST_PREFIX = "Skills you can load with the skill tool";
