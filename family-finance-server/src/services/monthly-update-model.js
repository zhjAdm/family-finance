const { fail } = require('./savings-validation');
const { monthlyModelInput, monthlyModelRows } = require('./monthly-model-drafts');

const { loadModelConfig, modelConfigStatus } = require('./monthly-model-config');

async function modelEnabled() {
  return modelConfigStatus(await loadModelConfig()).enabled;
}

async function parseMonthlyUpdate(text, month, options, currentContributorId) {
  const config = await loadModelConfig();
  if (!modelConfigStatus(config).enabled) fail('服务端尚未配置智能解析，可以手动添加记录', 503);

  const { catalog, messages } = monthlyModelInput(text, month, options, currentContributorId);
  try {
    const response = await fetch(config.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + config.apiKey,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({
        model: config.model,
        messages,
      }),
    });
    if (!response.ok) throw new Error('Provider returned an error');
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content?.trim();
    return monthlyModelRows(content, catalog);
  } catch {
    fail('智能解析暂时不可用，可以重试或手动添加记录', 502);
  }
}

module.exports = { modelEnabled, parseMonthlyUpdate };
