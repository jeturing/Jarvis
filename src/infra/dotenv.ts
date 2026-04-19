import fs from "node:fs";
import path from "node:path";

import dotenv from "dotenv";

import { resolveConfigDir } from "../utils.js";

export function loadDotEnv(opts?: { quiet?: boolean }) {
  const quiet = opts?.quiet ?? true;

  // Load from process CWD first (dotenv default).
  dotenv.config({ quiet });

  // Then load global fallback: ~/.clawdbot/.env (or CLAWDBOT_STATE_DIR/.env),
  // without overriding any env vars already present.
  const globalEnvPath = path.join(resolveConfigDir(process.env), ".env");
  if (!fs.existsSync(globalEnvPath)) return;

  dotenv.config({ quiet, path: globalEnvPath, override: false });

  const envUser = String(process.env.CLAWDBOT_ENV_USER ?? "").trim();
  if (!envUser) return;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(envUser)) return;

  const scopedEnvPath = path.join(resolveConfigDir(process.env), `.env.${envUser}`);
  if (!fs.existsSync(scopedEnvPath)) return;
  dotenv.config({ quiet, path: scopedEnvPath, override: false });
}
