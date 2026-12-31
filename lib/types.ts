/**
 * Core type definitions for the application
 */

export interface Message {
  role: "system" | "user" | "assistant";
  content: unknown; // string, or a list of parts when images are included
}

export interface ChatCompletionRequest {
  model?: string;
  messages?: Message[];
  stream?: boolean;
  [key: string]: unknown;
}

export interface ServerSettings {
  limitConversations: number;
  /** How many chats to download at once. */
  parallel: number;
  fullSyncOnLoad: boolean;
}

export interface ServerItem {
  id: string;
  url: string;
  label?: string;
}

export interface ConversationData {
  id: string;
  title?: string;
  chat?: {
    messages?: Record<string, MessageNode>;
    history?: {
      messages: Record<string, MessageNode>;
      currentId?: string;
    };
    currentId?: string;
    title?: string;
    timestamp?: number;
    models?: unknown;
    params?: unknown;
  };
  messages?: MessageNode[]; // Some API versions might use different structure
  updated_at?: number;
  updatedAt?: number;
  created_at?: number;
  timestamp?: number;
  archived?: boolean;
}

export interface MessageNode {
  id: string;
  role: "user" | "assistant" | "system";
  content: unknown;
  parentId?: string | null;
  childrenIds?: string[];
  timestamp?: number;
  done?: boolean;
  model?: string;
  models?: string[];
  files?: unknown;
  error?: unknown;
}

/** A captured API request, or just the text when we intercepted the send itself. */
export type OutboxBody = ChatCompletionRequest | { uiText: string };
