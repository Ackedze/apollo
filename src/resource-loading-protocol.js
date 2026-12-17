const RESOURCE_IDLE_MS = 45000;
const RESOURCE_STAGES = Object.freeze({
  'athena-read': 'Получаю athena-audit.json',
  'athena-verify': 'Проверяю athena-audit.json',
  'athena-index': 'Подготавливаю каталог Athena',
  'liquid-glass-read': 'Получаю liquid-glass-registry.json',
  'liquid-glass-verify': 'Проверяю liquid-glass-registry.json',
  'glassur-verify': 'Подготавливаю данные Glassur',
});
module.exports = { RESOURCE_IDLE_MS, RESOURCE_STAGES };
