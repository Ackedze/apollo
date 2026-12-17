'use strict';

const ENDPOINTS = {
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
      status: payload.status,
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
    const controller = new AbortController();
    let deadline, httpStatus = null, receipt, result;
    try {
      result = await Promise.race([
        (async () => {
          const response = await request(url, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + keys[name]},
            body,
            redirect: 'error',
            signal: controller.signal
          });
          httpStatus = response.status;
          try { receipt = await response.json(); } catch {}
          if (response.status === 401 || response.status === 403) return 'key-rejected';
          if (!response.ok) return 'http-' + response.status;
          if (receipt === undefined) return controller.signal.aborted ? 'timeout' : 'invalid-response-' + response.status;
          return receipt?.success === true ? 'sent' : 'unconfirmed-' + response.status;
        })(),
        new Promise(resolve => {
          deadline = setTimeout(() => { controller.abort(); resolve('timeout'); }, timeoutMs);
        })
      ]);
    } catch {
      result = controller.signal.aborted ? 'timeout' : 'network-error';
    } finally { clearTimeout(deadline); }
    const reply = {};
    if (typeof receipt?.success === 'boolean') reply.success = receipt.success;
    if (receipt?.data === null) reply.data = null;
    if (typeof receipt?.msg === 'string') {
      let msg = receipt.msg;
      for (const value of [...Object.values(keys), ...Object.values(context)]) {
        if (typeof value === 'string' && value) msg = msg.split(value).join('[скрыто]');
      }
      reply.msg = msg.slice(0, 400);
    }
    console.info('[Apollo][Alfa Hub] ' + JSON.stringify({
      environment: name, event_id: payload.event_id, http_status: httpStatus,
      result, response: Object.keys(reply).length ? reply : null
    }));
    return [name, result];
  }));
  return Object.fromEntries(results);
}

function alfaHubStatus(value) {
  const messages = {
    sent: 'отправлено', disabled: 'ключ не задан', 'key-rejected': 'ключ отклонён',
    'missing-context': 'нет данных Figma',
    timeout: 'истекло время ожидания; сохранение не подтверждено',
    'network-error': 'ошибка соединения; сохранение не подтверждено'
  };
  if (messages[value]) return messages[value];
  const http = /^(http|invalid-response|unconfirmed)-(\d{3})$/.exec(value);
  if (http) {
    const reason = http[1] === 'invalid-response' ? 'некорректный ответ сервера'
      : http[1] === 'unconfirmed' ? 'сохранение не подтверждено'
      : Number(http[2]) >= 500 ? 'ошибка сервера' : 'запрос отклонён';
    return reason + ' (HTTP ' + http[2] + ')';
  }
  return 'сохранение не подтверждено';
}

module.exports = {deliverAlfaHub, alfaHubStatus};
