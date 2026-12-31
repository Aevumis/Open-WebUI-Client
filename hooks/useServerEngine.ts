import { useSyncExternalStore } from "react";
import type { EngineState, ServerEngine } from "../lib/server-engine";

const none = () => () => {};
const noState = () => null;

export function useEngineState(engine: ServerEngine | null): EngineState | null {
  return useSyncExternalStore(engine?.subscribe ?? none, engine?.getState ?? noState);
}
