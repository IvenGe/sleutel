'use strict';
// The settings of the API. They come from the environment and are read here once, into one plain object; this is
// the only file that knows the names of the variables and what counts when one is not set. server.js hands the
// environment in and gives every part the values it needs.

module.exports = function readConfig(env) {
  const config = {
    port: parseInt(env.PORT || '8787', 10),
    dataDir: env.DATA_DIR || '/data',
    team: (env.CF_TEAM_DOMAIN || '').replace(/\/+$/, ''),          // https://dailysurvival.cloudflareaccess.com
    auds: (env.CF_ACCESS_AUD || '').split(',').map(s => s.trim()).filter(Boolean),
    allowed: (env.ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    devEmail: (env.DEV_EMAIL || '').toLowerCase(),               // local testing only
    runnerUrl: (env.RUNNER_URL || '').replace(/\/+$/, ''), runnerToken: env.RUNNER_TOKEN || '',
    maxBody: parseInt(env.MAX_BODY_MB || '100', 10) * 1024 * 1024,
    // Where the model services are that scheduled tasks can use. One line here adds a service.
    bases: { anthropic: env.BASE_ANTHROPIC || 'https://api.anthropic.com/v1', openai: env.BASE_OPENAI || 'https://api.openai.com/v1', deepseek: env.BASE_DEEPSEEK || 'https://api.deepseek.com' },
    // Keys of the site itself: a scheduled task uses one when the user saved no key for that service.
    siteKeys: { anthropic: env.SITE_ANTHROPIC_KEY },
    // Messages to Claude a minute per person with the key of the site (lib/claude-route.js); at least one.
    anthropicPerMinute: Math.max(1, parseInt(env.SITE_ANTHROPIC_PER_MINUTE, 10) || 60),
    scheduler: !env.NO_SCHEDULER,
  };
  if (!config.devEmail && (!config.team || !config.auds.length)) throw new Error('CF_TEAM_DOMAIN and CF_ACCESS_AUD are required (or DEV_EMAIL for local testing).');
  return config;
};
