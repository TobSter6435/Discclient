import type { ExternalPluginInfo, Message } from "../lib/api";

export interface PluginSlashCommand {
  pluginId: string;
  name: string;
  description: string;
  run: (args: string) => string | void | Promise<string | void>;
}

export interface PluginComposerButton {
  pluginId: string;
  id: string;
  label: string;
  title: string;
  onClick: () => void;
}

export interface PluginContextMenuItem {
  pluginId: string;
  id: string;
  label: string;
  onClick: (payload: unknown) => void;
}

export interface PluginSettingsPanel {
  pluginId: string;
  id: string;
  title: string;
  description?: string;
}

export interface DiscclientPluginAPI {
  version: string;
  onMessageReceive: (cb: (msg: Message) => void) => void;
  onMessageSend: (cb: (content: string) => string | void) => void;
  registerSlashCommand: (cmd: Omit<PluginSlashCommand, "pluginId">) => void;
  registerComposerButton: (btn: Omit<PluginComposerButton, "pluginId">) => void;
  registerContextMenuItem: (
    item: Omit<PluginContextMenuItem, "pluginId">
  ) => void;
  registerSettingsPanel: (panel: Omit<PluginSettingsPanel, "pluginId">) => void;
  showToast: (text: string) => void;
}

declare global {
  interface Window {
    DiscclientAPI?: DiscclientPluginAPI;
  }
}

class PluginRuntime {
  private messageReceiveHooks: Array<{ pluginId: string; cb: (m: Message) => void }> = [];
  private messageSendHooks: Array<{
    pluginId: string;
    cb: (c: string) => string | void;
  }> = [];
  private slashCommands: PluginSlashCommand[] = [];
  private composerButtons: PluginComposerButton[] = [];
  private contextMenuItems: PluginContextMenuItem[] = [];
  private settingsPanels: PluginSettingsPanel[] = [];
  private pluginErrors = new Map<string, string>();
  private toastHandler: ((msg: string) => void) | null = null;
  private activePluginId = "unknown";

  public setToastHandler(fn: (msg: string) => void) {
    this.toastHandler = fn;
  }

  public installGlobalApi() {
    window.DiscclientAPI = {
      version: "1.0.0",
      onMessageReceive: (cb) => {
        this.messageReceiveHooks.push({ pluginId: this.activePluginId, cb });
      },
      onMessageSend: (cb) => {
        this.messageSendHooks.push({ pluginId: this.activePluginId, cb });
      },
      registerSlashCommand: (cmd) => {
        this.slashCommands.push({ ...cmd, pluginId: this.activePluginId });
      },
      registerComposerButton: (btn) => {
        this.composerButtons.push({ ...btn, pluginId: this.activePluginId });
      },
      registerContextMenuItem: (item) => {
        this.contextMenuItems.push({ ...item, pluginId: this.activePluginId });
      },
      registerSettingsPanel: (panel) => {
        this.settingsPanels.push({ ...panel, pluginId: this.activePluginId });
      },
      showToast: (text) => {
        this.toastHandler?.(String(text));
      },
    };
  }

  public reloadAll(
    plugins: ExternalPluginInfo[],
    enabledMap: Record<string, boolean>
  ): Map<string, string> {
    this.messageReceiveHooks = [];
    this.messageSendHooks = [];
    this.slashCommands = [];
    this.composerButtons = [];
    this.contextMenuItems = [];
    this.settingsPanels = [];
    this.pluginErrors.clear();
    this.installGlobalApi();

    for (const plugin of plugins) {
      if (!enabledMap[plugin.id]) continue;
      this.activePluginId = plugin.id;
      try {
        // Isolated Function wrapper + error boundary so buggy plugins can never crash Discclient.
        const fn = new Function("DiscclientAPI", plugin.source);
        fn(window.DiscclientAPI);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[discclient::plugin:${plugin.id}] runtime error:`, err);
        this.pluginErrors.set(plugin.id, msg);
      }
    }
    this.activePluginId = "unknown";
    return new Map(this.pluginErrors);
  }

  public dispatchMessageReceive(msg: Message) {
    for (const hook of this.messageReceiveHooks) {
      try {
        hook.cb(msg);
      } catch (err) {
        console.error(`[discclient::plugin:${hook.pluginId}] onMessageReceive error:`, err);
      }
    }
  }

  public runMessageSendHooks(content: string): string {
    let current = content;
    for (const hook of this.messageSendHooks) {
      try {
        const res = hook.cb(current);
        if (typeof res === "string") current = res;
      } catch (err) {
        console.error(`[discclient::plugin:${hook.pluginId}] onMessageSend error:`, err);
      }
    }
    return current;
  }

  public getSlashCommands(): PluginSlashCommand[] {
    return this.slashCommands;
  }

  public getComposerButtons(): PluginComposerButton[] {
    return this.composerButtons;
  }

  public getContextMenuItems(): PluginContextMenuItem[] {
    return this.contextMenuItems;
  }

  public getSettingsPanels(): PluginSettingsPanel[] {
    return this.settingsPanels;
  }

  public getErrorFor(pluginId: string): string | null {
    return this.pluginErrors.get(pluginId) ?? null;
  }
}

export const pluginRuntime = new PluginRuntime();
