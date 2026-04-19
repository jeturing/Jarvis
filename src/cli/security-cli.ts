import type { Command } from "commander";

import { loadConfig, readConfigFileSnapshot, writeConfigFile } from "../config/config.js";
import { upsertUserEnvVar } from "../infra/env-file.js";
import {
  addChannelAllowFromStoreEntry,
  listChannelPairingRequests,
  readChannelAllowFromStore,
  removeChannelAllowFromStoreEntry,
} from "../pairing/pairing-store.js";
import { defaultRuntime } from "../runtime.js";
import { runSecurityAudit } from "../security/audit.js";
import { fixSecurityFootguns } from "../security/fix.js";
import { formatDocsLink } from "../terminal/links.js";
import { isRich, theme } from "../terminal/theme.js";
import { shortenHomeInString, shortenHomePath } from "../utils.js";
import { formatCliCommand } from "./command-format.js";

type SecurityAuditOptions = {
  json?: boolean;
  deep?: boolean;
  fix?: boolean;
};

type ConfigSetEntry = {
  path: string;
  value: unknown;
};

type SecurityFlagGroup = {
  description: string;
  entries: ConfigSetEntry[];
};

const KILL_SWITCH_ENTRIES: ConfigSetEntry[] = [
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

const SECURITY_FLAG_GROUPS: Record<string, SecurityFlagGroup> = {
  core: {
    description: "Panel y API remota endurecida (sin endpoints HTTP de LLM)",
    entries: [
      { path: "gateway.controlUi.enabled", value: true },
      { path: "gateway.controlUi.allowInsecureAuth", value: false },
      { path: "gateway.http.endpoints.chatCompletions.enabled", value: false },
      { path: "gateway.http.endpoints.responses.enabled", value: false },
      { path: "browser.evaluateEnabled", value: false },
    ],
  },
  browser: {
    description: "Automatizacion/navegacion en browser",
    entries: [
      { path: "browser.enabled", value: true },
      { path: "browser.evaluateEnabled", value: true },
    ],
  },
  telegram: {
    description: "Canal Telegram con politicas de allowlist",
    entries: [
      { path: "channels.telegram.enabled", value: true },
      { path: "channels.telegram.dmPolicy", value: "allowlist" },
      { path: "channels.telegram.groupPolicy", value: "allowlist" },
    ],
  },
  channels: {
    description: "Canales principales habilitados",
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
  voice: {
    description: "Skill/plugin de voz",
    entries: [{ path: "plugins.entries.voice-call.enabled", value: true }],
  },
  coding: {
    description: "Skill de coding-agent",
    entries: [{ path: "skills.entries.coding-agent.enabled", value: true }],
  },
};

function parsePath(raw: string): string[] {
  return raw
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean);
}

function setAtPath(root: Record<string, unknown>, rawPath: string, value: unknown) {
  const path = parsePath(rawPath);
  if (path.length === 0) return;
  let current: Record<string, unknown> = root;
  for (let i = 0; i < path.length - 1; i += 1) {
    const segment = path[i];
    const existing = current[segment];
    if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[path[path.length - 1]] = value;
}

async function applyConfigEntries(
  entries: ConfigSetEntry[],
): Promise<{ changedPaths: string[]; path: string }> {
  const snapshot = await readConfigFileSnapshot();
  if (!snapshot.valid) {
    throw new Error(
      `Config invalid at ${shortenHomePath(snapshot.path)}. Run ${formatCliCommand("moltbot doctor")} first.`,
    );
  }
  const next = snapshot.config as Record<string, unknown>;
  const changedPaths: string[] = [];
  for (const entry of entries) {
    setAtPath(next, entry.path, entry.value);
    changedPaths.push(entry.path);
  }
  await writeConfigFile(next);
  return { changedPaths, path: snapshot.path };
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function formatSummary(summary: { critical: number; warn: number; info: number }): string {
  const rich = isRich();
  const c = summary.critical;
  const w = summary.warn;
  const i = summary.info;
  const parts: string[] = [];
  parts.push(rich ? theme.error(`${c} critical`) : `${c} critical`);
  parts.push(rich ? theme.warn(`${w} warn`) : `${w} warn`);
  parts.push(rich ? theme.muted(`${i} info`) : `${i} info`);
  return parts.join(" · ");
}

export function registerSecurityCli(program: Command) {
  const security = program
    .command("security")
    .description("Security tools (audit)")
    .addHelpText(
      "after",
      () =>
        `\n${theme.muted("Docs:")} ${formatDocsLink("/cli/security", "docs.molt.bot/cli/security")}\n`,
    );

  security
    .command("audit")
    .description("Audit config + local state for common security foot-guns")
    .option("--deep", "Attempt live Gateway probe (best-effort)", false)
    .option("--fix", "Apply safe fixes (tighten defaults + chmod state/config)", false)
    .option("--json", "Print JSON", false)
    .action(async (opts: SecurityAuditOptions) => {
      const fixResult = opts.fix ? await fixSecurityFootguns().catch((_err) => null) : null;

      const cfg = loadConfig();
      const report = await runSecurityAudit({
        config: cfg,
        deep: Boolean(opts.deep),
        includeFilesystem: true,
        includeChannelSecurity: true,
      });

      if (opts.json) {
        defaultRuntime.log(
          JSON.stringify(fixResult ? { fix: fixResult, report } : report, null, 2),
        );
        return;
      }

      const rich = isRich();
      const heading = (text: string) => (rich ? theme.heading(text) : text);
      const muted = (text: string) => (rich ? theme.muted(text) : text);

      const lines: string[] = [];
      lines.push(heading("Moltbot security audit"));
      lines.push(muted(`Summary: ${formatSummary(report.summary)}`));
      lines.push(muted(`Run deeper: ${formatCliCommand("moltbot security audit --deep")}`));

      if (opts.fix) {
        lines.push(muted(`Fix: ${formatCliCommand("moltbot security audit --fix")}`));
        if (!fixResult) {
          lines.push(muted("Fixes: failed to apply (unexpected error)"));
        } else if (
          fixResult.errors.length === 0 &&
          fixResult.changes.length === 0 &&
          fixResult.actions.every((a) => a.ok === false)
        ) {
          lines.push(muted("Fixes: no changes applied"));
        } else {
          lines.push("");
          lines.push(heading("FIX"));
          for (const change of fixResult.changes) {
            lines.push(muted(`  ${shortenHomeInString(change)}`));
          }
          for (const action of fixResult.actions) {
            if (action.kind === "chmod") {
              const mode = action.mode.toString(8).padStart(3, "0");
              if (action.ok) lines.push(muted(`  chmod ${mode} ${shortenHomePath(action.path)}`));
              else if (action.skipped)
                lines.push(
                  muted(`  skip chmod ${mode} ${shortenHomePath(action.path)} (${action.skipped})`),
                );
              else if (action.error)
                lines.push(
                  muted(`  chmod ${mode} ${shortenHomePath(action.path)} failed: ${action.error}`),
                );
              continue;
            }
            const command = shortenHomeInString(action.command);
            if (action.ok) lines.push(muted(`  ${command}`));
            else if (action.skipped) lines.push(muted(`  skip ${command} (${action.skipped})`));
            else if (action.error) lines.push(muted(`  ${command} failed: ${action.error}`));
          }
          if (fixResult.errors.length > 0) {
            for (const err of fixResult.errors) {
              lines.push(muted(`  error: ${shortenHomeInString(err)}`));
            }
          }
        }
      }

      const bySeverity = (sev: "critical" | "warn" | "info") =>
        report.findings.filter((f) => f.severity === sev);

      const render = (sev: "critical" | "warn" | "info") => {
        const list = bySeverity(sev);
        if (list.length === 0) return;
        const label =
          sev === "critical"
            ? rich
              ? theme.error("CRITICAL")
              : "CRITICAL"
            : sev === "warn"
              ? rich
                ? theme.warn("WARN")
                : "WARN"
              : rich
                ? theme.muted("INFO")
                : "INFO";
        lines.push("");
        lines.push(heading(label));
        for (const f of list) {
          lines.push(`${theme.muted(f.checkId)} ${f.title}`);
          lines.push(`  ${f.detail}`);
          if (f.remediation?.trim()) lines.push(`  ${muted(`Fix: ${f.remediation.trim()}`)}`);
        }
      };

      render("critical");
      render("warn");
      render("info");

      defaultRuntime.log(lines.join("\n"));
    });

  security
    .command("restrictions")
    .description("List active security restrictions and recommendations")
    .option("--json", "Print JSON", false)
    .action(async (opts: { json?: boolean }) => {
      const cfg = loadConfig();
      const report = await runSecurityAudit({
        config: cfg,
        deep: false,
        includeFilesystem: true,
        includeChannelSecurity: true,
      });

      if (opts.json) {
        defaultRuntime.log(JSON.stringify(report.findings, null, 2));
        return;
      }

      const lines: string[] = [];
      lines.push(theme.heading("Security restrictions"));
      for (const finding of report.findings) {
        lines.push(`${finding.severity.toUpperCase()} ${finding.checkId} - ${finding.title}`);
        lines.push(`  ${finding.detail}`);
        if (finding.remediation?.trim()) {
          lines.push(`  Fix: ${finding.remediation.trim()}`);
        }
      }
      defaultRuntime.log(lines.join("\n"));
    });

  const flags = security
    .command("flags")
    .description("Feature flags: kill-switch and grouped activation");

  flags
    .command("menu")
    .description("Show available flag groups and examples")
    .action(() => {
      const lines: string[] = [];
      lines.push(theme.heading("Security feature flags"));
      lines.push("");
      lines.push(`${theme.muted("Kill switch")} : ${formatCliCommand("moltbot security flags kill")}`);
      lines.push("");
      lines.push(theme.muted("Groups:"));
      for (const [name, group] of Object.entries(SECURITY_FLAG_GROUPS)) {
        lines.push(`- ${name}: ${group.description}`);
      }
      lines.push("");
      lines.push(
        `${theme.muted("Activate groups")} : ${formatCliCommand("moltbot security flags apply-groups --enable core,telegram")}`,
      );
      lines.push(
        `${theme.muted("Reset with kill-switch then activate groups")} : ${formatCliCommand("moltbot security flags apply-groups --enable core,browser --disable-rest")}`,
      );
      defaultRuntime.log(lines.join("\n"));
    });

  flags
    .command("kill")
    .description("Apply emergency kill-switch: disable channels, browser, and risky endpoints")
    .option("--json", "Print JSON", false)
    .action(async (opts: { json?: boolean }) => {
      const result = await applyConfigEntries(KILL_SWITCH_ENTRIES);
      if (opts.json) {
        defaultRuntime.log(
          JSON.stringify(
            {
              ok: true,
              mode: "kill",
              configPath: result.path,
              changed: result.changedPaths,
            },
            null,
            2,
          ),
        );
        return;
      }
      defaultRuntime.log(
        `${theme.success("Kill-switch applied.")} Restart the gateway to apply changes.`,
      );
    });

  flags
    .command("apply-groups")
    .description("Enable one or more feature-flag groups")
    .requiredOption("--enable <groups>", "Comma-separated group list")
    .option("--disable-rest", "Apply kill-switch first, then enable selected groups", false)
    .option("--json", "Print JSON", false)
    .action(async (opts: { enable: string; disableRest?: boolean; json?: boolean }) => {
      const requested = splitCsv(opts.enable);
      if (requested.length === 0) throw new Error("At least one group is required.");
      const unknown = requested.filter((name) => !(name in SECURITY_FLAG_GROUPS));
      if (unknown.length > 0) {
        throw new Error(`Unknown groups: ${unknown.join(", ")}`);
      }

      const merged = new Map<string, ConfigSetEntry>();
      if (opts.disableRest) {
        for (const entry of KILL_SWITCH_ENTRIES) {
          merged.set(entry.path, entry);
        }
      }
      for (const name of requested) {
        for (const entry of SECURITY_FLAG_GROUPS[name].entries) {
          merged.set(entry.path, entry);
        }
      }

      const result = await applyConfigEntries(Array.from(merged.values()));
      if (opts.json) {
        defaultRuntime.log(
          JSON.stringify(
            {
              ok: true,
              mode: "groups",
              groups: requested,
              disableRest: Boolean(opts.disableRest),
              configPath: result.path,
              changed: result.changedPaths,
            },
            null,
            2,
          ),
        );
        return;
      }
      defaultRuntime.log(
        `${theme.success("Feature flags applied.")} Groups: ${requested.join(", ")}. Restart the gateway to apply changes.`,
      );
    });

  const api = security
    .command("api")
    .description("Manage API keys in scoped env files (e.g. .env.usuarioX)");

  api
    .command("set")
    .description("Store API key in ~/.clawdbot/.env.<user>")
    .requiredOption("--user <user>", "Env user scope, e.g. usuarioX")
    .requiredOption("--key <key>", "Env key, e.g. OPENAI_API_KEY")
    .requiredOption("--value <value>", "Secret value")
    .option("--json", "Print JSON", false)
    .action(async (opts: { user: string; key: string; value: string; json?: boolean }) => {
      const key = String(opts.key ?? "").trim();
      if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
        throw new Error(`Invalid key: ${key}. Use uppercase env format (e.g. OPENAI_API_KEY).`);
      }
      const result = upsertUserEnvVar({
        user: String(opts.user ?? "").trim(),
        key,
        value: String(opts.value ?? ""),
      });
      if (opts.json) {
        defaultRuntime.log(JSON.stringify({ ok: true, ...result }, null, 2));
        return;
      }
      defaultRuntime.log(`${theme.success("API key saved")} at ${shortenHomePath(result.path)}`);
      defaultRuntime.log(
        `${theme.muted("Tip:")} set CLAWDBOT_ENV_USER=${opts.user} to auto-load this env scope on startup.`,
      );
    });

  const tg = security
    .command("telegram-devices")
    .description("Control authorized Telegram users/devices for the bot");

  tg
    .command("list")
    .description("List authorized Telegram ids/usernames")
    .option("--json", "Print JSON", false)
    .action(async (opts: { json?: boolean }) => {
      const cfg = loadConfig();
      const cfgAllow = (cfg.channels?.telegram?.allowFrom ?? [])
        .map((v) => String(v).trim())
        .filter(Boolean);
      const storeAllow = await readChannelAllowFromStore("telegram");
      const effective = Array.from(new Set([...cfgAllow, ...storeAllow]));

      if (opts.json) {
        defaultRuntime.log(
          JSON.stringify({
            configAllowFrom: cfgAllow,
            pairedAllowFromStore: storeAllow,
            effective,
          }),
        );
        return;
      }

      if (effective.length === 0) {
        defaultRuntime.log(theme.warn("No authorized Telegram devices/users configured."));
        return;
      }
      defaultRuntime.log(theme.heading("Authorized Telegram devices/users"));
      for (const entry of effective) defaultRuntime.log(`- ${entry}`);
    });

  tg
    .command("authorize")
    .description("Authorize a Telegram sender (user id or @username)")
    .argument("<entry>", "Telegram user id or @username")
    .option("--json", "Print JSON", false)
    .action(async (entry: string, opts: { json?: boolean }) => {
      const result = await addChannelAllowFromStoreEntry({ channel: "telegram", entry });
      if (opts.json) {
        defaultRuntime.log(JSON.stringify({ ok: true, ...result }, null, 2));
        return;
      }
      defaultRuntime.log(
        result.changed
          ? theme.success(`Authorized: ${entry}`)
          : theme.muted(`Already authorized: ${entry}`),
      );
    });

  tg
    .command("revoke")
    .description("Revoke authorization for a Telegram sender")
    .argument("<entry>", "Telegram user id or @username")
    .option("--json", "Print JSON", false)
    .action(async (entry: string, opts: { json?: boolean }) => {
      const result = await removeChannelAllowFromStoreEntry({ channel: "telegram", entry });
      if (opts.json) {
        defaultRuntime.log(JSON.stringify({ ok: true, ...result }, null, 2));
        return;
      }
      defaultRuntime.log(
        result.changed ? theme.success(`Revoked: ${entry}`) : theme.muted(`Not found: ${entry}`),
      );
    });

  tg
    .command("pending")
    .description("List pending Telegram pairing requests")
    .option("--json", "Print JSON", false)
    .action(async (opts: { json?: boolean }) => {
      const pending = await listChannelPairingRequests("telegram");
      if (opts.json) {
        defaultRuntime.log(JSON.stringify({ pending }, null, 2));
        return;
      }
      if (pending.length === 0) {
        defaultRuntime.log(theme.muted("No pending Telegram pairing requests."));
        return;
      }
      defaultRuntime.log(theme.heading("Pending Telegram pairing"));
      for (const item of pending) {
        defaultRuntime.log(`- code=${item.code} id=${item.id} createdAt=${item.createdAt}`);
      }
    });
}
