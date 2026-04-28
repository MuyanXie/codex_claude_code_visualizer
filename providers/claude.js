const { execSync } = require('child_process');

/**
 * Fetch daily Claude Code usage via ccusage.
 * Returns normalized DayRecord[].
 */
function fetchDailyUsage(config, modelAliases) {
  const cmd = config.providers.claude.command;
  let raw;
  try {
    raw = execSync(cmd, { encoding: 'utf8', timeout: 30000 });
  } catch (err) {
    throw new Error(`ccusage failed: ${err.message}`);
  }

  const parsed = JSON.parse(raw);
  const days = parsed.daily || [];

  return days.map(day => ({
    date: day.date,
    provider: 'claude',
    totalCost: day.totalCost ?? 0,
    inputTokens: day.inputTokens ?? 0,
    outputTokens: day.outputTokens ?? 0,
    cacheCreationTokens: day.cacheCreationTokens ?? 0,
    cacheReadTokens: day.cacheReadTokens ?? 0,
    totalTokens: day.totalTokens ?? 0,
    models: (day.modelBreakdowns || []).map(m => {
      const resolvedName = modelAliases[m.modelName] || m.modelName;
      return {
        originalName: m.modelName,
        modelName: resolvedName,
        inputTokens: m.inputTokens ?? 0,
        outputTokens: m.outputTokens ?? 0,
        cacheCreationTokens: m.cacheCreationTokens ?? 0,
        cacheReadTokens: m.cacheReadTokens ?? 0,
        cost: m.cost ?? 0,
      };
    }),
  }));
}

module.exports = { fetchDailyUsage };
