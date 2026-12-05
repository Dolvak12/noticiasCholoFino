import { existsSync, readFileSync } from 'node:fs';

export interface TelegramChannelPublishInput {
  title: string;
  summary: string;
  keyPoints: string[];
  zone: string;
  categoryLabel: string;
  articleUrl: string;
  imagePath?: string;
  dryRun: boolean;
}

export interface TelegramChannelPublishResult {
  published: boolean;
  messageId?: number;
  reason?: string;
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTelegramHtmlMessage(input: TelegramChannelPublishInput): string {
  const keys = (input.keyPoints || [])
    .slice(0, 3)
    .map((k) => `• ${escapeHtml(k.trim())}`)
    .join('\n');

  const lines = [
    `<b>${escapeHtml(input.title.trim())}</b>`,
    `<i>${escapeHtml(input.zone)} · ${escapeHtml(input.categoryLabel)}</i>`,
    '',
    escapeHtml(input.summary.trim()),
    ...(keys ? ['', keys] : []),
    '',
    `<a href="${escapeHtml(input.articleUrl)}">Lee la nota completa en Cholofino →</a>`,
  ];

  return lines.join('\n');
}

/**
 * Publica automáticamente la noticia en el Canal oficial de Telegram (@CholofinoNoticias o ID -100...)
 * cuando TELEGRAM_BOT_TOKEN y TELEGRAM_CHANNEL_ID están configurados.
 */
export async function publishToTelegramChannel(
  input: TelegramChannelPublishInput
): Promise<TelegramChannelPublishResult> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const channelId = process.env.TELEGRAM_CHANNEL_ID?.trim();

  if (input.dryRun || !botToken || !channelId) {
    return {
      published: false,
      reason: input.dryRun ? 'dry-run' : 'missing-telegram-channel-credentials',
    };
  }

  const htmlMessage = buildTelegramHtmlMessage(input);

  if (input.imagePath && existsSync(input.imagePath) && htmlMessage.length <= 1000) {
    try {
      const imgBytes = readFileSync(input.imagePath);
      const isJpeg = /\.jpe?g$/i.test(input.imagePath);
      const form = new FormData();
      form.append('chat_id', channelId);
      form.append(
        'photo',
        new Blob([imgBytes], { type: isJpeg ? 'image/jpeg' : 'image/png' }),
        isJpeg ? 'cholofino-telegram.jpg' : 'cholofino-telegram.png'
      );
      form.append('caption', htmlMessage);
      form.append('parse_mode', 'HTML');

      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        body: form,
      });
      if (res.ok) {
        const json = (await res.json()) as { result?: { message_id?: number } };
        return {
          published: true,
          messageId: json.result?.message_id,
        };
      }
      console.warn(`[Telegram Canal] sendPhoto falló HTTP ${res.status}; intentando sendMessage...`);
    } catch (err) {
      console.warn(`[Telegram Canal] sendPhoto falló (${(err as Error).message}); intentando sendMessage...`);
    }
  }

  const textRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      chat_id: channelId,
      text: htmlMessage,
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    }),
  });

  if (!textRes.ok) {
    throw new Error(`Telegram sendMessage HTTP ${textRes.status}: ${await textRes.text()}`);
  }

  const textJson = (await textRes.json()) as { result?: { message_id?: number } };
  return {
    published: true,
    messageId: textJson.result?.message_id,
  };
}
