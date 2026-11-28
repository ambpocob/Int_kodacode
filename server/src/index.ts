import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth.js';
import { config } from './config.js';
import { describeProvider, providerDiagnostics } from './rewrite/index.js';
import { describeVk, startVkBot, stopVkBot } from './vk/index.js';

const app = createApp();

purgeExpiredSessions();

const server = app.listen(config.port, () => {
  console.log(`  Текст по-человечески — API на http://localhost:${config.port}`);
  console.log(`  Провайдер рерайта: ${describeProvider()}`);
  for (const line of providerDiagnostics()) console.log(line);
  console.log(`  База данных: ${config.dbPath}`);

  const vkInfo = describeVk(config);
  if (vkInfo) {
    console.log(`  ${vkInfo}`);
  } else if (config.vkEnabled) {
    console.log('  Бот ВК: выключен — добавьте VK_GROUP_TOKEN и VK_GROUP_ID в .env и перезапустите сервер.');
  }

  startVkBot(config);
});

/** Аккуратно останавливаем Long Poll, чтобы не держать соединение. */
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n  Получен ${signal}, останавливаем сервер…`);
  await stopVkBot().catch(() => undefined);
  server.close(() => process.exit(0));
  // Если соединения не закрываются — не висим бесконечно.
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
