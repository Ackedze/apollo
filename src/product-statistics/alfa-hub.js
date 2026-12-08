'use strict';

const ENDPOINTS = {
  dev: 'https://dev.alfa-hub.ru/api/v1/figma/apollo/stats',
  prod: 'https://alfa-hub.ru/api/v1/figma/apollo/stats'
};

async function deliverAlfaHub(event, keys, request, timeoutMs) {
  const {payload, ...context} = event;
  const {figma_file_key: fileKey, page_id: pageId} = context;
  const complete = Object.values(context).every(value => typeof value === 'string' && value.trim());
  const body = JSON.stringify(Object.assign(context, {
    payload: {
      event: 'editorial_skill_completed',
      event_id: payload.event_id,
      skill_id: payload.feature_id,
      skill_version: payload.skill_version,
      plugin_version: payload.plugin_version,
      proxy_version: payload.proxy_version,
      started_at: payload.started_at,
      duration_ms: payload.duration_ms,
      figma_page_url: complete
        ? 'https://www.figma.com/design/' + encodeURIComponent(fileKey) + '?node-id=' + encodeURIComponent(pageId.replace(':', '-'))
        : null
    }
  }));
  const results = await Promise.all(Object.entries(ENDPOINTS).map(async ([name, url]) => {
    if (!keys?.[name]) return [name, 'disabled'];
    if (!complete) return [name, 'missing-context'];
    try {
      const response = await request(url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + keys[name]},
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (response.status === 401 || response.status === 403) return [name, 'key-rejected'];
      return [name, response.ok && (await response.json()).success === true ? 'sent' : 'failed'];
    } catch {
      return [name, 'failed'];
    }
  }));
  return Object.fromEntries(results);
}

module.exports = {deliverAlfaHub};
