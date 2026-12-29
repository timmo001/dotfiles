// The part of Pi's extension API that pi/.pi/agent/extensions uses. mise
// installs Pi itself, so its large package is not a dependency here. These types
// are written by hand: lint won't notice when a Pi update changes its API.
declare module "@earendil-works/pi-coding-agent" {
  interface ExtensionContext {
    ui: { notify(message: string, type?: "info" | "warning" | "error"): void };
  }

  interface ExtensionCommandContext extends ExtensionContext {
    reload(): Promise<void>;
  }

  interface SessionCompactEvent {
    reason: "manual" | "threshold" | "overflow";
    willRetry: boolean;
  }

  export interface ExtensionAPI {
    on(event: "session_compact", handler: (event: SessionCompactEvent) => void): () => void;
    on(event: "agent_start" | "agent_settled" | "session_shutdown", handler: () => void): () => void;
    registerCommand(
      name: string,
      options: {
        description?: string;
        handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
      },
    ): void;
    sendUserMessage(
      content: string,
      options?: { deliverAs?: "steer" | "followUp"; expandPromptTemplates?: boolean },
    ): void;
  }
}
