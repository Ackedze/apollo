async function openPersonalGeneration(page) {
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    source: parent,
    data: { pluginMessage: { type: 'generation-access', available: true } },
  })));
  await page.getByRole('button', { name: 'Открыть настройки Apollo' }).click();
  await page.getByRole('dialog', { name: 'Настройки Apollo' }).getByRole('button', { name: 'Генерация', exact: true }).click();
}

module.exports = { openPersonalGeneration };
