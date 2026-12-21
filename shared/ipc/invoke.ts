/**
 * The invoke half of the IPC contract: every invoke channel's argument tuple
 * and result, composed from the per-domain interfaces.
 *
 * Part of `shared/ipc/contract.ts` (a barrel). Preload passes at most one
 * argument per call, so `args` is `[]` or `[x]`.
 */
import type { AppAiContract } from "./contract/app-ai";
import type { ChatAgentContract } from "./contract/chat-agent";
import type { DataCoreContract } from "./contract/data-core";
import type { MiscContract } from "./contract/misc";
import type { PeopleTodayContract } from "./contract/people-today";
import type { RuntimeSyncContract } from "./contract/runtime-sync";
import type { ToolsGitContract } from "./contract/tools-git";

export type { PopoutAck, PopoutRefusal } from "./contract/common";

/**
 * Every invoke channel: its argument tuple and result. An entry that changes
 * workspace data sets `writes: true`, which makes the registry broadcast
 * `db:changed` after it completes (see IPC_WRITE_CHANNELS).
 */
export interface IpcContract extends
  ChatAgentContract,
  DataCoreContract,
  PeopleTodayContract,
  ToolsGitContract,
  AppAiContract,
  RuntimeSyncContract,
  MiscContract
{}

export type IpcChannel = keyof IpcContract;
export type IpcArgs<C extends IpcChannel> = IpcContract[C]["args"];
export type IpcReturn<C extends IpcChannel> = IpcContract[C]["result"];
