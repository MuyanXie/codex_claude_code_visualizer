const express = require('express');
const fs = require('fs');
const path = require('path');

const claude = require('./providers/claude');
const codex = require('./providers/codex');

const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── GET /api/usage ────────────────────────────────────────────────────────────
// Query params: since (YYYYMMDD), until (YYYYMMDD), provider (claude|codex|all)
app.get('/api/usage', (req, res) => {
  const config = loadConfig();
  const aliases = config.modelAliases || {};
  const pricing = config.pricing || {};

  const { since, until, provider = 'all' } = req.query;

  let days = [];
  const errors = [];

  if ((provider === 'all' || provider === 'claude') && config.providers.claude.enabled) {
    try {
      days.push(...claude.fetchDailyUsage(config, aliases));
    } catch (e) {
      errors.push({ provider: 'claude', error: e.message });
    }
  }

  if ((provider === 'all' || provider === 'codex') && config.providers.codex.enabled) {
    try {
      days.push(...codex.fetchDailyUsage(config, aliases, pricing));
    } catch (e) {
      errors.push({ provider: 'codex', error: e.message });
    }
  }

  // Filter by date range
  if (since) days = days.filter(d => d.date >= since);
  if (until) days = days.filter(d => d.date <= until);

  // Merge same-date entries from different providers into unified day records
  const byDate = {};
  for (const d of days) {
    if (!byDate[d.date]) {
      byDate[d.date] = {
        date: d.date,
        totalCost: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        totalTokens: 0,
        providers: [],
        models: [],
      };
    }
    const entry = byDate[d.date];
    entry.totalCost += d.totalCost;
    entry.inputTokens += d.inputTokens;
    entry.outputTokens += d.outputTokens;
    entry.cacheCreationTokens += d.cacheCreationTokens;
    entry.cacheReadTokens += d.cacheReadTokens;
    entry.totalTokens += d.totalTokens;
    entry.providers.push(d.provider);
    entry.models.push(...(d.models || []).map(m => ({ ...m, provider: d.provider })));
  }

  const result = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  res.json({ days: result, errors });
});

// ── GET /api/config ───────────────────────────────────────────────────────────
app.get('/api/config', (_req, res) => {
  res.json(loadConfig());
});

// ── PUT /api/config/aliases ───────────────────────────────────────────────────
// Only model aliases are editable at runtime. Provider commands and data paths
// must be changed in config.json directly to prevent command/path injection.
app.put('/api/config/aliases', (req, res) => {
  const { modelAliases } = req.body;
  if (!modelAliases || typeof modelAliases !== 'object' || Array.isArray(modelAliases)) {
    return res.status(400).json({ error: 'modelAliases must be an object' });
  }
  // Validate each alias entry is a string → string mapping
  for (const [k, v] of Object.entries(modelAliases)) {
    if (typeof k !== 'string' || typeof v !== 'string') {
      return res.status(400).json({ error: 'alias keys and values must be strings' });
    }
  }

  const current = loadConfig();
  current.modelAliases = modelAliases;
  saveConfig(current);
  res.json({ ok: true, config: current });
});

const PORT = process.env.PORT || 3737;
app.listen(PORT, () => {
  console.log(`llm-spend running at http://localhost:${PORT}`);
});
