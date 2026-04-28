const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Parse Codex CLI JSONL usage files.
 *
 * The OpenAI Codex CLI (github.com/openai/codex) stores sessions as JSONL in
 * ~/.codex/  Each line may carry a `usage` object with input_tokens /
 * output_tokens, a `model` field, and a `timestamp` / `created_at` field.
 *
 * Because the exact schema varies across CLI versions this parser is lenient:
 * it accepts any line that has both a usable timestamp and token counts.
 */
function fetchDailyUsage(config, modelAliases, pricing) {
  const codexCfg = config.providers.codex;
  const dataDir = path.resolve(codexCfg.dataDir.replace(/^~/, os.homedir()));

  // Reject paths that escape the user's home directory
  const home = os.homedir();
  if (!dataDir.startsWith(home + path.sep) && dataDir !== home) {
    throw new Error(`codex dataDir must be within home directory (got: ${dataDir})`);
  }

  if (!fs.existsSync(dataDir)) {
    return [];
  }

  const pattern = codexCfg.filePattern || '*.jsonl';
  const ext = pattern.replace('*', '');

  const files = collectFiles(dataDir, ext);
  const byDate = {};

  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }

      const usage = obj.usage || obj.token_usage;
      if (!usage) continue;

      const inputTokens = usage.input_tokens ?? usage.prompt_tokens ?? 0;
      const outputTokens = usage.output_tokens ?? usage.completion_tokens ?? 0;
      if (!inputTokens && !outputTokens) continue;

      const ts = obj.timestamp || obj.created_at || obj.time;
      if (!ts) continue;
      const date = new Date(ts).toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

      const rawModel = obj.model || obj.model_id || 'codex-unknown';
      const resolvedModel = modelAliases[rawModel] || rawModel;
      const cacheReadTokens = usage.cached_tokens ?? usage.cache_read_tokens ?? 0;
      const cacheCreationTokens = usage.cache_creation_tokens ?? 0;

      const cost = computeCost(
        pricing, resolvedModel,
        inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens
      );

      if (!byDate[date]) {
        byDate[date] = {
          date,
          provider: 'codex',
          totalCost: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          totalTokens: 0,
          _models: {},
        };
      }

      const day = byDate[date];
      day.totalCost += cost;
      day.inputTokens += inputTokens;
      day.outputTokens += outputTokens;
      day.cacheCreationTokens += cacheCreationTokens;
      day.cacheReadTokens += cacheReadTokens;
      day.totalTokens += inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens;

      if (!day._models[resolvedModel]) {
        day._models[resolvedModel] = {
          originalName: rawModel,
          modelName: resolvedModel,
          inputTokens: 0, outputTokens: 0,
          cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0,
        };
      }
      const m = day._models[resolvedModel];
      m.inputTokens += inputTokens;
      m.outputTokens += outputTokens;
      m.cacheCreationTokens += cacheCreationTokens;
      m.cacheReadTokens += cacheReadTokens;
      m.cost += cost;
    }
  }

  return Object.values(byDate)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(day => {
      const { _models, ...rest } = day;
      return { ...rest, models: Object.values(_models) };
    });
}

function computeCost(pricing, model, input, output, cacheRead, cacheWrite) {
  const p = pricing[model];
  if (!p) return 0;
  const unit = p.unit || 1_000_000;
  return (
    (input / unit) * (p.input || 0) +
    (output / unit) * (p.output || 0) +
    (cacheRead / unit) * (p.cacheRead || 0) +
    (cacheWrite / unit) * (p.cacheWrite || p.input || 0)
  );
}

function collectFiles(dir, ext) {
  const results = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...collectFiles(full, ext));
      } else if (entry.isFile() && entry.name.endsWith(ext)) {
        results.push(full);
      }
    }
  } catch { /* skip unreadable dirs */ }
  return results;
}

module.exports = { fetchDailyUsage };
