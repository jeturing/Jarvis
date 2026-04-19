import { html } from "lit";

type SecurityFlagEntry = {
  path: string;
  value: unknown;
};

type SecurityFlagGroup = {
  key: string;
  label: string;
  description: string;
  entries: SecurityFlagEntry[];
};

export type SecurityViewProps = {
  connected: boolean;
  loading: boolean;
  saving: boolean;
  applying: boolean;
  schemaLoading: boolean;
  onReload: () => void;
  onSave: () => void;
  onApply: () => void;
  onPatch: (path: Array<string | number>, value: unknown) => void;
};

const KILL_SWITCH_ENTRIES: SecurityFlagEntry[] = [
  { path: "gateway.controlUi.enabled", value: false },
  { path: "gateway.http.endpoints.chatCompletions.enabled", value: false },
  { path: "gateway.http.endpoints.responses.enabled", value: false },
  { path: "browser.enabled", value: false },
  { path: "browser.evaluateEnabled", value: false },
  { path: "channels.whatsapp.enabled", value: false },
  { path: "channels.telegram.enabled", value: false },
  { path: "channels.discord.enabled", value: false },
  { path: "channels.googlechat.enabled", value: false },
  { path: "channels.slack.enabled", value: false },
  { path: "channels.signal.enabled", value: false },
  { path: "channels.imessage.enabled", value: false },
  { path: "channels.bluebubbles.enabled", value: false },
  { path: "channels.msteams.enabled", value: false },
  { path: "plugins.entries.voice-call.enabled", value: false },
  { path: "skills.entries.coding-agent.enabled", value: false },
];

const FLAG_GROUPS: SecurityFlagGroup[] = [
  {
    key: "core",
    label: "Core Security",
    description: "Hardening de gateway/UI y bloqueo de endpoints HTTP LLM.",
    entries: [
      { path: "gateway.controlUi.enabled", value: true },
      { path: "gateway.controlUi.allowInsecureAuth", value: false },
      { path: "gateway.http.endpoints.chatCompletions.enabled", value: false },
      { path: "gateway.http.endpoints.responses.enabled", value: false },
      { path: "browser.evaluateEnabled", value: false },
    ],
  },
  {
    key: "browser",
    label: "Browser Automation",
    description: "Habilita navegador y evaluate para automatizacion web.",
    entries: [
      { path: "browser.enabled", value: true },
      { path: "browser.evaluateEnabled", value: true },
    ],
  },
  {
    key: "telegram",
    label: "Telegram Allowlist",
    description: "Activa Telegram con politicas DM/Group en allowlist.",
    entries: [
      { path: "channels.telegram.enabled", value: true },
      { path: "channels.telegram.dmPolicy", value: "allowlist" },
      { path: "channels.telegram.groupPolicy", value: "allowlist" },
    ],
  },
  {
    key: "channels",
    label: "All Channels",
    description: "Habilita todos los canales principales.",
    entries: [
      { path: "channels.whatsapp.enabled", value: true },
      { path: "channels.telegram.enabled", value: true },
      { path: "channels.discord.enabled", value: true },
      { path: "channels.googlechat.enabled", value: true },
      { path: "channels.slack.enabled", value: true },
      { path: "channels.signal.enabled", value: true },
      { path: "channels.imessage.enabled", value: true },
      { path: "channels.bluebubbles.enabled", value: true },
      { path: "channels.msteams.enabled", value: true },
    ],
  },
  {
    key: "voice",
    label: "Voice Plugin",
    description: "Habilita plugin voice-call.",
    entries: [{ path: "plugins.entries.voice-call.enabled", value: true }],
  },
  {
    key: "coding",
    label: "Coding Agent Skill",
    description: "Habilita skill coding-agent.",
    entries: [{ path: "skills.entries.coding-agent.enabled", value: true }],
  },
];

function parsePath(path: string): Array<string | number> {
  return path
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/^[0-9]+$/.test(part) ? Number.parseInt(part, 10) : part));
}

function applyEntries(
  entries: SecurityFlagEntry[],
  onPatch: (path: Array<string | number>, value: unknown) => void,
) {
  for (const entry of entries) {
    onPatch(parsePath(entry.path), entry.value);
  }
}

export function renderSecurity(props: SecurityViewProps) {
  const canPersist = props.connected && !props.loading && !props.schemaLoading;
  return html`
    <div class="card" style="padding: 14px; margin-bottom: 12px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <h3 style="margin:0 0 6px 0;">Security Feature Flags</h3>
          <div class="muted">Aplica presets de seguridad desde web y luego persiste con Save/Apply.</div>
        </div>
        <button
          class="btn btn--sm"
          ?disabled=${!canPersist}
          @click=${() => applyEntries(KILL_SWITCH_ENTRIES, props.onPatch)}
        >
          Kill Switch
        </button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button class="btn btn--sm" ?disabled=${!canPersist} @click=${props.onReload}>
          ${props.loading ? "Loading..." : "Reload Config"}
        </button>
        <button class="btn btn--sm primary" ?disabled=${!canPersist || props.saving} @click=${props.onSave}>
          ${props.saving ? "Saving..." : "Save"}
        </button>
        <button class="btn btn--sm" ?disabled=${!canPersist || props.applying} @click=${props.onApply}>
          ${props.applying ? "Applying..." : "Apply"}
        </button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;">
      ${FLAG_GROUPS.map(
        (group) => html`
          <div class="card" style="padding: 12px;">
            <div style="font-weight:600;margin-bottom:4px;">${group.label}</div>
            <div class="muted" style="margin-bottom:10px;min-height:36px;">${group.description}</div>
            <button
              class="btn btn--sm primary"
              ?disabled=${!canPersist}
              @click=${() => applyEntries(group.entries, props.onPatch)}
            >
              Apply ${group.key}
            </button>
          </div>
        `,
      )}
    </div>
  `;
}
