import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage
} from '@whiskeysockets/baileys';
import { GoogleGenAI } from '@google/genai';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';

const execFileAsync = promisify(execFile);

const BOT_VERSION = '1.2.6';
const BOT_START_TIME = Date.now();
const ENV_FILE_PATH = path.resolve('./.env');
const AUTH_FOLDER = path.resolve('./auth_info');
const TEMP_YT_FOLDER = path.resolve('./temp_yt');
if (!fs.existsSync(TEMP_YT_FOLDER)) {
  fs.mkdirSync(TEMP_YT_FOLDER, { recursive: true });
}

const MENU_IMAGE_PATH = path.resolve('./menu.jpg');
const BOT_CONFIG_PATH = path.resolve('./bot_settings.json');
const UPDATE_MANIFEST_PATH = path.resolve('./update_info.json');

const WINDOWS_FFMPEG_PATH =
  'C:\\Users\\THIS PC\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffmpeg.exe';

const FFMPEG_PATH = fs.existsSync(WINDOWS_FFMPEG_PATH)
  ? WINDOWS_FFMPEG_PATH
  : 'ffmpeg';

const DEFAULT_UPDATE_URL =
  'https://raw.githubusercontent.com/danujaya2006/black-queen-bot/main/update.json';

const WATERMARK_TEXT = '©️ᴘᴏᴡᴇʀᴅ ʙʏ ʙʟᴀᴄᴋ Qᴜᴇᴇɴ';
const WATERMARK = `\n\n> ${WATERMARK_TEXT}`;

const BOT_SYSTEM_INSTRUCTION = `
You are BLACK QUEEN, a helpful WhatsApp assistant.
Your creator and developer is Danu (Danujaya).
Whenever asked who made you, who your developer is, or who Danu is, clearly mention that you were developed by Danu.
Keep answers clear, friendly, and helpful. Match the user's language (Sinhala or English).
`.trim();

const AI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash'
];

const QUOTES = [
  '“Success is not final, failure is not fatal: it is the courage to continue that counts.” — Winston Churchill',
  '“Code, test, debug, repeat — every bug you fix makes you a sharper builder.” — Danu',
  '“Small consistent steps every single day beat occasional bursts of effort.”',
  '“ජීවිතයේ ලොකුම ජයග්‍රහණ එන්නේ අමාරුම වෙලාවලදී අත්නොහැර ඉදිරියට යන අයටයි.”',
  '“Simplicity is the soul of efficiency.” — Austin Freeman'
];

function ensureEnvFile() {
  if (fs.existsSync(ENV_FILE_PATH)) return;
  const template =
    `OWNER_NUMBER=\n` +
    `GEMINI_API_KEY=\n` +
    `UPDATE_URL=${DEFAULT_UPDATE_URL}\n`;
  try {
    fs.writeFileSync(ENV_FILE_PATH, template, 'utf8');
  } catch {}
}

ensureEnvFile();

function updateEnvKey(keyName, value) {
  ensureEnvFile();
  const safeVal = String(value ?? '').replace(/[\r\n]/g, '').trim();
  let content = '';
  try {
    content = fs.readFileSync(ENV_FILE_PATH, 'utf8');
  } catch {
    content = '';
  }

  const lines = content.split(/\r?\n/);
  let found = false;
  const updatedLines = lines.map((line) => {
    if (new RegExp(`^\\s*${keyName}\\s*=`).test(line)) {
      found = true;
      return `${keyName}=${safeVal}`;
    }
    return line;
  });

  if (!found) {
    if (updatedLines.length > 0 && updatedLines[updatedLines.length - 1] === '') {
      updatedLines.splice(updatedLines.length - 1, 0, `${keyName}=${safeVal}`);
    } else {
      updatedLines.push(`${keyName}=${safeVal}`);
    }
  }

  fs.writeFileSync(ENV_FILE_PATH, updatedLines.join('\n'), 'utf8');
  process.env[keyName] = safeVal;
}

function withWatermark(text = '') {
  const clean = String(text).trimEnd();
  if (clean.endsWith(WATERMARK_TEXT)) return clean;
  return `${clean}${WATERMARK}`;
}

function normalizeDigits(val = '') {
  return String(val).replace(/\D/g, '');
}

let ownerDigits = normalizeDigits(process.env.OWNER_NUMBER || '');
function getOwnerJid() {
  return ownerDigits ? `${ownerDigits}@s.whatsapp.net` : '';
}

function getFormattedOwnerNumber() {
  return ownerDigits ? `+${ownerDigits}` : '+94750753053';
}

let geminiKey = (process.env.GEMINI_API_KEY || '').trim();
let ai = geminiKey ? new GoogleGenAI({ apiKey: geminiKey }) : null;

function setRuntimeGeminiKey(newKey) {
  const clean = String(newKey || '').trim();
  updateEnvKey('GEMINI_API_KEY', clean);
  geminiKey = clean;
  ai = geminiKey ? new GoogleGenAI({ apiKey: geminiKey }) : null;
}

function setRuntimeOwnerNumber(rawNum) {
  const digits = normalizeDigits(rawNum);
  updateEnvKey('OWNER_NUMBER', digits);
  ownerDigits = digits;
}

const UPDATE_MANIFEST_URL = (process.env.UPDATE_URL || DEFAULT_UPDATE_URL).trim();

let activeSock = null;
const recentOwnerAlerts = new Map();

async function sendOwnerAlert(rawMessage, options = {}) {
  const { dedupeKey = '', cooldownMs = 15000 } = options;
  const text = String(rawMessage || '').trim();
  if (!text) return;

  if (dedupeKey) {
    const lastSent = recentOwnerAlerts.get(dedupeKey) || 0;
    if (Date.now() - lastSent < cooldownMs) {
      return;
    }
    recentOwnerAlerts.set(dedupeKey, Date.now());
    if (recentOwnerAlerts.size > 200) {
      const oldestKey = recentOwnerAlerts.keys().next().value;
      recentOwnerAlerts.delete(oldestKey);
    }
  }

  const selfDigits = activeSock?.user?.id?.split(':')[0] || '';
  const targetJid = getOwnerJid() || (selfDigits ? `${selfDigits}@s.whatsapp.net` : '');
  if (!activeSock || !targetJid) return;

  try {
    await activeSock.sendMessage(targetJid, {
      text: withWatermark(text.slice(0, 1800))
    });
  } catch {}
}

function loadBotSettings() {
  try {
    if (fs.existsSync(BOT_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(BOT_CONFIG_PATH, 'utf8'));
      return {
        isPublic: typeof parsed.isPublic === 'boolean' ? parsed.isPublic : true,
        welcomeEnabled:
          typeof parsed.welcomeEnabled === 'boolean' ? parsed.welcomeEnabled : true,
        antiLinkEnabled:
          typeof parsed.antiLinkEnabled === 'boolean' ? parsed.antiLinkEnabled : false
      };
    }
  } catch {}
  return {
    isPublic: true,
    welcomeEnabled: true,
    antiLinkEnabled: false
  };
}

function saveBotSettings(settings) {
  try {
    fs.writeFileSync(BOT_CONFIG_PATH, JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('Failed to save bot_settings.json:', err?.message || err);
  }
}

let botSettings = loadBotSettings();

function loadLocalUpdateInfo() {
  try {
    if (fs.existsSync(UPDATE_MANIFEST_PATH)) {
      return JSON.parse(fs.readFileSync(UPDATE_MANIFEST_PATH, 'utf8'));
    }
  } catch {}
  return null;
}

function saveLocalUpdateInfo(info) {
  try {
    fs.writeFileSync(UPDATE_MANIFEST_PATH, JSON.stringify(info, null, 2));
  } catch {}
}

async function checkRemoteUpdate() {
  if (!UPDATE_MANIFEST_URL) {
    return {
      available: false,
      currentVersion: BOT_VERSION,
      note: 'UPDATE_URL is not configured.'
    };
  }

  const res = await fetch(UPDATE_MANIFEST_URL);
  if (!res.ok) {
    throw new Error(`Update manifest fetch failed (${res.status})`);
  }
  const manifest = await res.json();
  const latestVersion = String(manifest?.version || BOT_VERSION).trim();
  const hasUpdate = latestVersion !== BOT_VERSION;

  return {
    available: hasUpdate,
    currentVersion: BOT_VERSION,
    latestVersion,
    notes: String(manifest?.notes || 'Bug fixes & improvements').trim(),
    codeUrl: String(manifest?.codeUrl || '').trim()
  };
}

async function applyRemoteUpdate(codeUrl) {
  if (!codeUrl) {
    throw new Error('No codeUrl provided in update manifest');
  }
  const res = await fetch(codeUrl);
  if (!res.ok) {
    throw new Error(`Failed to download update code (${res.status})`);
  }
  const newCode = await res.text();
  if (!newCode.includes('makeWASocket') || newCode.length < 500) {
    throw new Error('Downloaded update file looks invalid or incomplete');
  }
  const targetFile = path.resolve('./index.js');
  fs.writeFileSync(targetFile, newCode, 'utf8');
}

function getSenderDigits(msg) {
  const rawJid = msg?.key?.participant || msg?.key?.remoteJid || '';
  const beforeAt = rawJid.split('@')[0] || '';
  const beforeColon = beforeAt.split(':')[0] || '';
  return normalizeDigits(beforeColon);
}

function isOwnerMessage(msg) {
  if (msg?.key?.fromMe) return true;
  if (!ownerDigits) return false;
  const senderDigits = getSenderDigits(msg);
  return Boolean(senderDigits && senderDigits === ownerDigits);
}

function formatUptime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function getGreetingByHour() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good Morning 🌅';
  if (hour >= 12 && hour < 17) return 'Good Afternoon ☀️';
  if (hour >= 17 && hour < 21) return 'Good Evening 🌇';
  return 'Good Night 🌌';
}

process.on('unhandledRejection', (err) => {
  const msg = err?.message || String(err);
  console.error('Unhandled Rejection:', msg);

  if (msg.includes('Unable to resolve LID for PN JID')) {
    return;
  }

  sendOwnerAlert(`🚨 *Unhandled Rejection*\n${msg}`, {
    dedupeKey: `rejection:${msg.slice(0, 80)}`
  });
});

process.on('uncaughtException', (err) => {
  const msg = err?.message || String(err);
  console.error('Uncaught Exception:', msg);
  sendOwnerAlert(`💥 *Uncaught Exception*\n${msg}`, {
    dedupeKey: `exception:${msg.slice(0, 80)}`
  });
});

const messageStore = new Map();
const pendingYtRequests = new Map();
const pendingMenuRequests = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fastDelay = () => sleep(200);

const reactions = ['🔥', '👍', '❤️', '⚡', '😎', '🙌'];
const pickReaction = () => reactions[Math.floor(Math.random() * reactions.length)];

async function sendButtonMessage(sock, from, options = {}, quotedMsg = null) {
  const {
    text = '',
    imageBuffer = null,
    buttons = []
  } = options;

  const formattedButtons = buttons.map((btn, idx) => ({
    buttonId: btn.id || `btn_${idx + 1}`,
    buttonText: { displayText: btn.text },
    type: 1
  }));

  try {
    if (imageBuffer) {
      await sock.sendMessage(
        from,
        {
          image: imageBuffer,
          caption: text,
          footer: WATERMARK_TEXT,
          buttons: formattedButtons,
          headerType: 4
        },
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
    } else {
      await sock.sendMessage(
        from,
        {
          text,
          footer: WATERMARK_TEXT,
          buttons: formattedButtons,
          headerType: 1
        },
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
    }
  } catch {
    if (imageBuffer) {
      await sock.sendMessage(
        from,
        { image: imageBuffer, caption: withWatermark(text) },
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
    } else {
      await sock.sendMessage(
        from,
        { text: withWatermark(text) },
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
    }
  }
}

async function askGeminiWithFallback(contents) {
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  let lastError = null;

  for (const modelName of AI_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents,
          config: {
            systemInstruction: BOT_SYSTEM_INSTRUCTION
          }
        });

        const text = response?.text?.trim();
        if (text) {
          return text;
        }
        lastError = new Error(`Empty response from ${modelName}`);
        break;
      } catch (err) {
        lastError = err;
        const msg = err?.message || String(err);
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('429') ||
          msg.includes('high demand') ||
          msg.includes('overloaded');

        if (isTransient && attempt < 2) {
          await sleep(800);
          continue;
        }
        break;
      }
    }
  }

  throw lastError || new Error('All Gemini models failed');
}

const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

async function ensureMenuImage() {
  if (fs.existsSync(MENU_IMAGE_PATH)) {
    return fs.readFileSync(MENU_IMAGE_PATH);
  }

  const width = 640;
  const height = 320;
  const canvas = Buffer.alloc(width * height * 3);

  function setPixel(x, y, [r, g, b]) {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = (y * width + x) * 3;
    canvas[idx] = r;
    canvas[idx + 1] = g;
    canvas[idx + 2] = b;
  }

  function fillRect(x0, y0, w, h, color) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        setPixel(x, y, color);
      }
    }
  }

  function drawRectBorder(x0, y0, w, h, thickness, color) {
    fillRect(x0, y0, w, thickness, color);
    fillRect(x0, y0 + h - thickness, w, thickness, color);
    fillRect(x0, y0, thickness, h, color);
    fillRect(x0 + w - thickness, y0, thickness, h, color);
  }

  fillRect(0, 0, width, height, [15, 23, 42]);
  fillRect(0, 0, 18, height, [168, 85, 247]);
  fillRect(18, 0, 6, height, [250, 204, 21]);
  drawRectBorder(36, 24, width - 60, height - 48, 2, [51, 65, 85]);

  const title = 'BLACK QUEEN MENU';
  const scale = 5;
  const charAdvance = 6 * scale;
  const totalW = title.length * charAdvance - scale;
  const startX = Math.floor((width - totalW) / 2) + 8;
  const startY = Math.floor((height - 7 * scale) / 2) - 8;

  for (let i = 0; i < title.length; i++) {
    const glyph = FONT_5X7[title[i]] || FONT_5X7[' '];
    const gx = startX + i * charAdvance;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === '1') {
          const px = gx + c * scale;
          const py = startY + r * scale;
          fillRect(px + 2, py + 2, scale, scale, [0, 0, 0]);
          fillRect(px, py, scale, scale, [233, 213, 255]);
        }
      }
    }
  }

  fillRect(140, startY + 7 * scale + 18, width - 280, 4, [168, 85, 247]);

  const rowStride = (width * 3 + 3) & ~3;
  const pixelDataSize = rowStride * height;
  const headerSize = 54;
  const fileSize = headerSize + pixelDataSize;
  const bmp = Buffer.alloc(fileSize);

  bmp.write('BM', 0);
  bmp.writeUInt32LE(fileSize, 2);
  bmp.writeUInt32LE(headerSize, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(pixelDataSize, 34);

  for (let y = 0; y < height; y++) {
    const srcRow = height - 1 - y;
    const dstOffset = headerSize + y * rowStride;
    for (let x = 0; x < width; x++) {
      const srcIdx = (srcRow * width + x) * 3;
      const dstIdx = dstOffset + x * 3;
      bmp[dstIdx] = canvas[srcIdx + 2];
      bmp[dstIdx + 1] = canvas[srcIdx + 1];
      bmp[dstIdx + 2] = canvas[srcIdx];
    }
  }

  const tmpBmp = path.join(TEMP_YT_FOLDER, `menu_gen_${Date.now()}.bmp`);
  try {
    fs.writeFileSync(tmpBmp, bmp);
    await execFileAsync(FFMPEG_PATH, ['-y', '-i', tmpBmp, MENU_IMAGE_PATH], {
      timeout: 30000
    });
    if (fs.existsSync(MENU_IMAGE_PATH)) {
      return fs.readFileSync(MENU_IMAGE_PATH);
    }
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(tmpBmp)) fs.unlinkSync(tmpBmp);
    } catch {}
  }

  return null;
}

function buildAliveCardText() {
  const modeLabel = botSettings.isPublic ? 'PUBLIC' : 'PRIVATE';
  const greeting = getGreetingByHour();
  const ownerDisplay = getFormattedOwnerNumber();

  return (
    `╭─❖🎀*BLACK QUEEN🎀*❖─╮\n` +
    `│\n` +
    `│ ✦ *⏳ Greets*   : ${greeting}\n` +
    `│ ✦ *🤖 Bot* : BLACK QUEEN\n` +
    `│ ✦ *🦠version*  \`v${BOT_VERSION}\`\n` +
    `│ ✦ *🤍 Status* : \`\`\`Active\`\`\`\n` +
    `│ ✦ *👨‍💻 Owner* : ${ownerDisplay}\n` +
    `│ ✦ *🎛️ Mode* : ${modeLabel}\n` +
    `│ ✦ *🔋 Run Time* : ${formatUptime(Date.now() - BOT_START_TIME)}\n` +
    `╰─────────────╯\n\n` +
    `▸ 🔮Tap a button or type *.menu* to open command categories.`
  );
}

function buildMainMenuCardText() {
  const modeLabel = botSettings.isPublic ? 'PUBLIC' : 'PRIVATE';
  const greeting = getGreetingByHour();
  const ownerDisplay = getFormattedOwnerNumber();

  return (
    `╭─❖🎀*BLACK QUEEN*🎀❖─╮\n` +
    `│\n` +
    `│ ✦ *⏳ Greets*   : ${greeting}\n` +
    `│ ✦ *🤖 Bot* : BLACK QUEEN\n` +
    `│ ✦ *🦠version*  \`v${BOT_VERSION}\`\n` +
    `│ ✦ *🤍 Status* : \`\`\`Online\`\`\`\n` +
    `│ ✦ *👨‍💻 Owner* : ${ownerDisplay}\n` +
    `│ ✦ *🎛️ Mode* : ${modeLabel}\n` +
    `│ ✦ *🔋 Run Time* : ${formatUptime(Date.now() - BOT_START_TIME)}\n` +
    `╰─────────────╯\n\n` +
    `╭─❖🔮*COMMAND CATEGORIES*🔮❖─╮\n` +
    `│\n` +
    `│ *1.* 🤖 AI & General Menu\n` +
    `│ *2.* 📥 Download & Media Menu\n` +
    `│ *3.* 🛠️ Convert & Utility Menu\n` +
    `│ *4.* 👥 Group Controls Menu\n` +
    `│ *5.* 🛡️ Owner Panel Menu\n` +
    `╰─────────────╯\n\n` +
    `▸ 🔘 Tap a button below or reply *1–5*.`
  );
}

function buildSubMenuText(choice) {
  if (choice === '1') {
    return (
      `╭─❖🤖*AI & GENERAL MENU*🤖❖─╮\n` +
      `│\n` +
      `│ ✦ *.menu* — Main menu card\n` +
      `│ ✦ *.alive* — Bot status & runtime\n` +
      `│ ✦ *.ping* — Response speed (ms)\n` +
      `│ ✦ *.ai <text/photo>* — Gemini AI\n` +
      `│ ✦ *.quote* — Daily inspiration quote\n` +
      `╰─────────────╯`
    );
  }

  if (choice === '2') {
    return (
      `╭─❖📥*DOWNLOAD & MEDIA*📥❖─╮\n` +
      `│\n` +
      `│ ✦ *.yt <link>* — YouTube MP3\n` +
      `│   ↳ Tap button or *1* Audio / *2* Doc\n` +
      `│ ✦ *Auto-Status* — View & react\n` +
      `│ ✦ *Anti-Delete* — Restore deleted\n` +
      `╰─────────────╯`
    );
  }

  if (choice === '3') {
    return (
      `╭─❖🛠️*CONVERT & UTILITY*🛠️❖─╮\n` +
      `│\n` +
      `│ ✦ *.s / .sticker* — Photo ➡️ Sticker\n` +
      `│ ✦ *.toimg* — Sticker ➡️ Image\n` +
      `│ ✦ *.qr <text>* — QR card image\n` +
      `│ ✦ *.tts <text>* — Text to speech MP3\n` +
      `│ ✦ *.calc <expr>* — Math calculator\n` +
      `│ ✦ *.weather <city>* — City weather\n` +
      `╰─────────────╯`
    );
  }

  if (choice === '4') {
    return (
      `╭─❖👥*GROUP CONTROLS*👥❖─╮\n` +
      `│\n` +
      `│ ✦ *.tagall <msg>* — Mention all\n` +
      `│ ✦ *.hidetag <msg>* — Hidden tag\n` +
      `│ ✦ *.kick* — Remove member\n` +
      `│ ✦ *.promote* — Make admin\n` +
      `│ ✦ *.demote* — Remove admin\n` +
      `╰─────────────╯`
    );
  }

  return buildOwnerMenuText();
}

function buildOwnerMenuText() {
  const modeLabel = botSettings.isPublic ? 'PUBLIC' : 'PRIVATE';
  const apiStatus = geminiKey ? '\`\`\`Configured\`\`\`' : '\`\`\`Not Set\`\`\`';
  const ownerDisplay = getFormattedOwnerNumber();

  return (
    `╭─❖🛡️*OWNER PANEL*🛡️❖─╮\n` +
    `│\n` +
    `│ ✦ *🦠version*  \`v${BOT_VERSION}\`\n` +
    `│ ✦ *🎛️ Mode* : ${modeLabel}\n` +
    `│ ✦ *🔑 Gemini* : ${apiStatus}\n` +
    `│ ✦ *👨‍💻 Owner* : ${ownerDisplay}\n` +
    `│ ✦ *👋 Welcome* : ${botSettings.welcomeEnabled ? 'ON' : 'OFF'}\n` +
    `│ ✦ *🚫 AntiLink* : ${botSettings.antiLinkEnabled ? 'ON' : 'OFF'}\n` +
    `│ ✦ *🔋 Run Time* : ${formatUptime(Date.now() - BOT_START_TIME)}\n` +
    `╰─────────────╯\n\n` +
    `╭─❖⚙️*OWNER COMMANDS*⚙️❖─╮\n` +
    `│\n` +
    `│ ✦ *.setowner <num>* — Set owner\n` +
    `│ ✦ *.setkey <key>* — Set Gemini key\n` +
    `│ ✦ *.public* / *.private* / *.mode*\n` +
    `│ ✦ *.welcome on/off*\n` +
    `│ ✦ *.antilink on/off*\n` +
    `│ ✦ *.stats* — System stats\n` +
    `│ ✦ *.block / .unblock <num/reply>*\n` +
    `│ ✦ *.checkupdate* / *.update*\n` +
    `│ ✦ *.restart* — Restart socket\n` +
    `│ ✦ *.owner* — Show this panel\n` +
    `╰─────────────╯`
  );
}

function extractText(msg) {
  const m = msg?.message;
  if (!m) return '';

  // Handle button responses (Buttons, Template Buttons, List, Interactive)
  if (m.buttonsResponseMessage?.selectedButtonId) {
    return m.buttonsResponseMessage.selectedButtonId.trim();
  }
  if (m.templateButtonReplyMessage?.selectedId) {
    return m.templateButtonReplyMessage.selectedId.trim();
  }
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) {
    return m.listResponseMessage.singleSelectReply.selectedRowId.trim();
  }
  if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
    try {
      const parsed = JSON.parse(
        m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson
      );
      if (parsed?.id) return String(parsed.id).trim();
    } catch {}
  }

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function cacheMessage(msg) {
  const key = msg?.key;
  if (!key?.id || !key?.remoteJid) return;
  if (key.remoteJid === 'status@broadcast') return;

  const text = extractText(msg);
  messageStore.set(`${key.remoteJid}:${key.id}`, {
    key,
    sender: key.participant || key.remoteJid,
    text,
    raw: msg,
    timestamp: Date.now()
  });

  if (messageStore.size > 500) {
    const firstKey = messageStore.keys().next().value;
    messageStore.delete(firstKey);
  }
}

function cleanupTempFilesByPrefix(prefix) {
  try {
    for (const file of fs.readdirSync(TEMP_YT_FOLDER)) {
      if (file.startsWith(prefix)) {
        try {
          fs.unlinkSync(path.join(TEMP_YT_FOLDER, file));
        } catch {}
      }
    }
  } catch {}
}

function extractYouTubeUrl(rawText) {
  const cleaned = rawText.replace(/^\.yt\b/i, '').trim();
  const match = cleaned.match(/https?:\/\/[^\s]+/i);
  if (!match) return '';
  return match[0].trim();
}

function extractTargetImageMessage(msg) {
  if (msg?.message?.imageMessage) {
    return msg.message.imageMessage;
  }

  const quoted = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (quoted?.imageMessage) {
    return quoted.imageMessage;
  }

  return null;
}

function extractTargetStickerMessage(msg) {
  const quoted = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (quoted?.stickerMessage) {
    return quoted.stickerMessage;
  }
  if (msg?.message?.stickerMessage) {
    return msg.message.stickerMessage;
  }
  return null;
}

function extractTargetUserJid(msg, rawArgs = '') {
  const mentioned = msg?.message?.extendedTextMessage?.contextInfo?.mentionedJid;
  if (Array.isArray(mentioned) && mentioned.length > 0) {
    return mentioned[0];
  }
  const participant = msg?.message?.extendedTextMessage?.contextInfo?.participant;
  if (participant) {
    return participant;
  }
  const digits = normalizeDigits(rawArgs);
  if (digits.length >= 7) {
    return `${digits}@s.whatsapp.net`;
  }
  return '';
}

function safeEvalMath(expr) {
  const trimmed = String(expr || '').trim();
  if (!trimmed) throw new Error('Empty expression');
  if (!/^[0-9+\-*/().%\s^]+$/.test(trimmed)) {
    throw new Error('Invalid characters in math expression');
  }
  const normalized = trimmed.replace(/\^/g, '**');
  const result = Function(`"use strict"; return (${normalized});`)();
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new Error('Result is not a finite number');
  }
  return result;
}

function containsLink(text = '') {
  return /(https?:\/\/[^\s]+|chat\.whatsapp\.com\/[^\s]+|whatsapp\.com\/channel\/[^\s]+|t\.me\/[^\s]+)/i.test(
    text
  );
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function convertImageToStickerWebp(imageMessage) {
  const stream = await downloadContentFromMessage(imageMessage, 'image');
  const inputBuffer = await streamToBuffer(stream);

  const id = `stk_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const inPath = path.join(TEMP_YT_FOLDER, `${id}_in.jpg`);
  const outPath = path.join(TEMP_YT_FOLDER, `${id}_out.webp`);

  try {
    fs.writeFileSync(inPath, inputBuffer);

    await execFileAsync(
      FFMPEG_PATH,
      [
        '-y',
        '-i',
        inPath,
        '-vf',
        'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-compression_level',
        '4',
        '-q:v',
        '80',
        '-loop',
        '0',
        '-preset',
        'picture',
        outPath
      ],
      { timeout: 30000 }
    );

    if (!fs.existsSync(outPath)) {
      throw new Error('Sticker WebP file not created');
    }

    return fs.readFileSync(outPath);
  } finally {
    try {
      if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
    } catch {}
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {}
  }
}

async function convertStickerToPngBuffer(stickerMessage) {
  const stream = await downloadContentFromMessage(stickerMessage, 'sticker');
  const inputBuffer = await streamToBuffer(stream);

  const id = `toimg_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const inPath = path.join(TEMP_YT_FOLDER, `${id}_in.webp`);
  const outPath = path.join(TEMP_YT_FOLDER, `${id}_out.png`);

  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync(FFMPEG_PATH, ['-y', '-i', inPath, outPath], {
      timeout: 30000
    });
    if (!fs.existsSync(outPath)) {
      throw new Error('PNG output file not created');
    }
    return fs.readFileSync(outPath);
  } finally {
    try {
      if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
    } catch {}
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {}
  }
}

async function generateQrImageBuffer(qrText) {
  const id = `qr_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const outPath = path.join(TEMP_YT_FOLDER, `${id}.png`);

  try {
    const safeEscaped = String(qrText)
      .slice(0, 1200)
      .replace(/:/g, '\\:')
      .replace(/'/g, "\\'")
      .replace(/\n/g, ' ');

    await execFileAsync(
      FFMPEG_PATH,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=white:s=480x200:d=1',
        '-vf',
        `drawtext=text='${safeEscaped}':fontcolor=black:fontsize=20:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=white@0.9:boxborderw=10`,
        '-frames:v',
        '1',
        outPath
      ],
      { timeout: 30000 }
    );

    if (fs.existsSync(outPath)) {
      return fs.readFileSync(outPath);
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {}
  }
}

async function generateTtsMp3Buffer(textToSpeak) {
  if (process.platform !== 'win32') {
    throw new Error('Windows speech synthesizer is only supported on Windows hosts');
  }

  const id = `tts_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const wavPath = path.join(TEMP_YT_FOLDER, `${id}.wav`);
  const mp3Path = path.join(TEMP_YT_FOLDER, `${id}.mp3`);
  const txtPath = path.join(TEMP_YT_FOLDER, `${id}.txt`);

  try {
    const cleanText = String(textToSpeak).trim().slice(0, 400);
    fs.writeFileSync(txtPath, cleanText, 'utf8');

    const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$txt = Get-Content -Path "${txtPath.replace(/\\/g, '\\\\')}" -Raw -Encoding UTF8
$synth.SetOutputToWaveFile("${wavPath.replace(/\\/g, '\\\\')}")
$synth.Speak($txt)
$synth.Dispose()
`;

    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 30000 }
    );

    if (!fs.existsSync(wavPath) || fs.statSync(wavPath).size < 200) {
      throw new Error('Speech synthesis WAV was not created');
    }

    await execFileAsync(
      FFMPEG_PATH,
      [
        '-y',
        '-i',
        wavPath,
        '-acodec',
        'libmp3lame',
        '-ab',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        mp3Path
      ],
      { timeout: 30000 }
    );

    if (!fs.existsSync(mp3Path)) {
      throw new Error('Converted TTS MP3 file not created');
    }

    return { buffer: fs.readFileSync(mp3Path), label: cleanText };
  } finally {
    try {
      if (fs.existsSync(txtPath)) fs.unlinkSync(txtPath);
    } catch {}
    try {
      if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    } catch {}
    try {
      if (fs.existsSync(mp3Path)) fs.unlinkSync(mp3Path);
    } catch {}
  }
}

async function fetchWeatherSummary(cityName) {
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    cityName
  )}&count=1&language=en&format=json`;
  const geoRes = await fetch(geoUrl);
  if (!geoRes.ok) throw new Error('Geocoding request failed');
  const geoData = await geoRes.json();
  const place = geoData?.results?.[0];
  if (!place) throw new Error(`City not found: ${cityName}`);

  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`;
  const wRes = await fetch(weatherUrl);
  if (!wRes.ok) throw new Error('Weather request failed');
  const wData = await wRes.json();
  const cur = wData?.current;
  if (!cur) throw new Error('No current weather data');

  return (
    `╭─❖🌤️*WEATHER — ${place.name.toUpperCase()}*🌤️❖─╮\n` +
    `│\n` +
    `│ ✦ *🌡️ Temp* : ${cur.temperature_2m}°C\n` +
    `│ ✦ *💧 Humidity* : ${cur.relative_humidity_2m}%\n` +
    `│ ✦ *💨 Wind* : ${cur.wind_speed_10m} km/h\n` +
    `│ ✦ *🧭 Code* : ${cur.weather_code}\n` +
    `╰─────────────╯`
  );
}

async function processYtToMp3(sock, from, msg, url, mode) {
  const jobId = `${Date.now()}`;
  const rawPrefix = `${jobId}_raw`;
  const rawTemplate = path.join(TEMP_YT_FOLDER, `${rawPrefix}.%(ext)s`);
  const finalMp3Path = path.join(TEMP_YT_FOLDER, `${jobId}_audio.mp3`);
  const ffmpegArgsBase =
    FFMPEG_PATH !== 'ffmpeg' ? ['--ffmpeg-location', path.dirname(FFMPEG_PATH)] : [];

  try {
    await sock.sendPresenceUpdate('composing', from);
    await sock.sendMessage(
      from,
      {
        text: withWatermark(
          mode === 'doc' ? '⏳ Preparing MP3 document...' : '⏳ Downloading MP3...'
        )
      },
      { quoted: msg }
    );

    await execFileAsync(
      'yt-dlp',
      [
        ...ffmpegArgsBase,
        '--js-runtimes',
        'node',
        '-f',
        'bestaudio/best',
        '--no-playlist',
        '-o',
        rawTemplate,
        url
      ],
      { timeout: 180000 }
    );

    const downloadedFile = fs
      .readdirSync(TEMP_YT_FOLDER)
      .find(
        (f) =>
          f.startsWith(rawPrefix) &&
          !f.endsWith('.part') &&
          !f.endsWith('.ytdl') &&
          !f.endsWith('.temp')
      );

    if (!downloadedFile) {
      throw new Error('Downloaded audio file not found');
    }

    const downloadedPath = path.join(TEMP_YT_FOLDER, downloadedFile);

    await execFileAsync(
      FFMPEG_PATH,
      [
        '-y',
        '-i',
        downloadedPath,
        '-vn',
        '-acodec',
        'libmp3lame',
        '-ab',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        finalMp3Path
      ],
      { timeout: 240000 }
    );

    if (!fs.existsSync(finalMp3Path)) {
      throw new Error('Converted MP3 file not found');
    }

    const stats = fs.statSync(finalMp3Path);
    if (stats.size < 1024) {
      throw new Error('Converted MP3 file is empty or too small');
    }

    if (stats.size > 32 * 1024 * 1024) {
      cleanupTempFilesByPrefix(jobId);
      await sock.sendPresenceUpdate('paused', from);
      await sock.sendMessage(
        from,
        { text: withWatermark('⚠️ Audio file size එක ලොකු වැඩියි. කෙටි link එකක් try කරන්න.') },
        { quoted: msg }
      );
      return;
    }

    await sock.sendPresenceUpdate('paused', from);

    const fileBuffer = fs.readFileSync(finalMp3Path);

    if (mode === 'doc') {
      await sock.sendMessage(
        from,
        {
          document: fileBuffer,
          mimetype: 'audio/mpeg',
          fileName: `black_queen_audio_${jobId}.mp3`,
          caption: withWatermark('✅ MP3 Document ready!')
        },
        { quoted: msg }
      );
    } else {
      await sock.sendMessage(
        from,
        {
          audio: fileBuffer,
          mimetype: 'audio/mpeg',
          ptt: false
        },
        { quoted: msg }
      );
      await sock.sendMessage(
        from,
        { text: withWatermark('✅ MP3 ready!') },
        { quoted: msg }
      );
    }

    cleanupTempFilesByPrefix(jobId);
  } catch (err) {
    try {
      await sock.sendPresenceUpdate('paused', from);
    } catch {}
    const errMsg = err?.message || String(err);
    console.error('YT MP3 error:', errMsg);
    cleanupTempFilesByPrefix(jobId);

    sendOwnerAlert(`⚠️ *YT MP3 Error*\nURL: ${url}\nError: ${errMsg}`, {
      dedupeKey: `yt:${errMsg.slice(0, 80)}`
    });

    try {
      await sock.sendMessage(
        from,
        { text: withWatermark('❌ MP3 download කරන්න බැරි වුණා (link/network check කරන්න).') },
        { quoted: msg }
      );
    } catch {}
  }
}

let isRestartingSocket = false;

async function restartBotSocket(notifyChatJid = '', quotedMsg = null) {
  if (isRestartingSocket) return;
  isRestartingSocket = true;

  try {
    if (activeSock) {
      try {
        activeSock.end(new Error('Manual socket restart'));
      } catch {}
      activeSock = null;
    }
    await sleep(1000);
    await startBot();

    if (notifyChatJid && activeSock) {
      await activeSock.sendMessage(
        notifyChatJid,
        { text: withWatermark(`✅ BLACK QUEEN (\`v${BOT_VERSION}\`) bot socket restarted & online!`) },
        quotedMsg ? { quoted: quotedMsg } : undefined
      );
    }
  } finally {
    isRestartingSocket = false;
  }
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['BLACK QUEEN', 'Chrome', '1.0.0'],
    markOnlineOnConnect: true
  });

  activeSock = sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('\n📱 Scan this QR code with WhatsApp:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      console.log(`✅ BLACK QUEEN (v${BOT_VERSION}) Button Bot Connected Successfully!`);
      await sendOwnerAlert(
        `╭─❖🎀*BLACK QUEEN*🎀❖─╮\n` +
          `│ ✦ *🤍 Status* : \`\`\`Connected\`\`\`\n` +
          `│ ✦ *🦠version*  \`v${BOT_VERSION}\`\n` +
          `│ ✦ *🎛️ Mode* : ${botSettings.isPublic ? 'PUBLIC' : 'PRIVATE'}\n` +
          `╰─────────────╯`,
        { dedupeKey: 'conn:open', cooldownMs: 10000 }
      );

      if (UPDATE_MANIFEST_URL) {
        try {
          const info = await checkRemoteUpdate();
          const lastNotified = loadLocalUpdateInfo();
          if (info.available && lastNotified?.notifiedVersion !== info.latestVersion) {
            saveLocalUpdateInfo({ notifiedVersion: info.latestVersion, checkedAt: Date.now() });
            await sendOwnerAlert(
              `🆕 *BLACK QUEEN — NEW UPDATE AVAILABLE!*\n` +
                `───────────────\n` +
                `• *Current:* v${info.currentVersion}\n` +
                `• *Latest:* *v${info.latestVersion}*\n\n` +
                `📝 *Changelog:*\n${info.notes}\n\n` +
                `👇 *Action Required:*\n` +
                `• Update කරන්න: *\`.update\`*\n` +
                `• Status බලන්න: *\`.checkupdate\`*`,
              { dedupeKey: `update:${info.latestVersion}`, cooldownMs: 60000 }
            );
          }
        } catch {}
      }
    }

    if (connection === 'close') {
      if (isRestartingSocket) return;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`⚠️ Connection closed. Reconnect: ${shouldReconnect} (Code: ${statusCode})`);

      if (shouldReconnect) {
        await sendOwnerAlert(
          `🔄 *Bot Reconnecting / Restarting*\nConnection closed (Code: ${statusCode}). Reconnecting in 3s...`,
          { dedupeKey: `conn:reconnect:${statusCode}`, cooldownMs: 15000 }
        );
        await sleep(3000);
        startBot();
      } else {
        console.log('❌ Logged out. Delete auth_info folder and scan QR again.');
        await sendOwnerAlert(
          `❌ *Bot Logged Out*\nSession logged out (Code: ${statusCode}). Scan QR again.`,
          { dedupeKey: 'conn:logged_out', cooldownMs: 30000 }
        );
      }
    }
  });

  sock.ev.on('group-participants.update', async (event) => {
    try {
      if (!botSettings.welcomeEnabled) return;
      if (event?.action !== 'add') return;
      const groupJid = event?.id;
      const participants = event?.participants || [];
      if (!groupJid || participants.length === 0) return;

      const meta = await sock.groupMetadata(groupJid).catch(() => null);
      const groupName = meta?.subject || 'Group';

      for (const userJid of participants) {
        const num = String(userJid).split('@')[0];
        await fastDelay();
        await sock.sendMessage(groupJid, {
          text: withWatermark(
            `👋 *Welcome to ${groupName}!*\nආයුබෝවන් @${num}! සාදරයෙන් පිළිගනිමු.`
          ),
          mentions: [userJid]
        });
      }
    } catch (err) {
      console.error('Welcome handler error:', err?.message || err);
    }
  });

  sock.ev.on('messages.update', async (updates) => {
    for (const item of updates) {
      const protocolMsg = item?.update?.message?.protocolMessage;
      const isDeleted =
        protocolMsg?.type === 0 ||
        protocolMsg?.type === 'REVOKE' ||
        item?.update?.messageStubType === 7;

      if (!isDeleted) continue;

      const targetId = protocolMsg?.key?.id || item?.key?.id;
      const chatJid = item?.key?.remoteJid;
      if (!targetId || !chatJid || chatJid === 'status@broadcast') continue;

      const cached = messageStore.get(`${chatJid}:${targetId}`);
      if (!cached) continue;

      const senderNum = (cached.sender || '').split('@')[0];
      const infoText = cached.text
        ? `🗑️ *Anti-Delete*\nFrom: @${senderNum}\nMessage: ${cached.text}`
        : `🗑️ *Anti-Delete*\nFrom: @${senderNum}\nMedia/Message deleted.`;

      try {
        await sock.sendMessage(chatJid, {
          text: withWatermark(infoText),
          mentions: cached.sender ? [cached.sender] : []
        });
      } catch (err) {
        console.error('Anti-delete send error:', err?.message || err);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (!msg?.message || !msg?.key?.remoteJid) continue;
      const from = msg.key.remoteJid;

      if (from === 'status@broadcast') {
        try {
          await sock.readMessages([msg.key]);
          if (msg.key.participant) {
            sock
              .sendMessage(
                from,
                { react: { text: '❤️', key: msg.key } },
                { statusJidList: [msg.key.participant] }
              )
              .catch(() => {});
          }
        } catch {}
        continue;
      }

      const isOwner = isOwnerMessage(msg);
      if (msg.key.fromMe && !isOwner) continue;

      cacheMessage(msg);

      const text = extractText(msg);
      const lower = text.toLowerCase();
      const isGroup = from.endsWith('@g.us');

      if (isGroup && botSettings.antiLinkEnabled && !isOwner && containsLink(text)) {
        try {
          await sock.sendMessage(from, { delete: msg.key });
          const senderJid = msg.key.participant || from;
          const senderNum = String(senderJid).split('@')[0];
          await sock.sendMessage(from, {
            text: withWatermark(
              `🚫 *Anti-Link Active*\n@${senderNum}, links මෙම group එකේ share කිරීමට අවසර නැත.`
            ),
            mentions: [senderJid]
          });
        } catch {}
        continue;
      }

      sock
        .sendMessage(from, {
          react: { text: pickReaction(), key: msg.key }
        })
        .catch(() => {});

      if (!text) continue;

      // Direct Button ID mappings
      if (lower.startsWith('menu_cat_')) {
        const cat = lower.replace('menu_cat_', '').trim();
        if (['1', '2', '3', '4', '5'].includes(cat)) {
          if (cat === '5' && !isOwner) {
            await sock.sendMessage(
              from,
              { text: withWatermark('🔒 *5. Owner Panel* Owner ට පමණක් වලංගුයි.') },
              { quoted: msg }
            );
            continue;
          }
          await fastDelay();
          const menuImgBuffer = await ensureMenuImage();
          await sendButtonMessage(
            sock,
            from,
            {
              text: buildSubMenuText(cat),
              imageBuffer: menuImgBuffer,
              buttons: [
                { id: '.menu', text: '🔙 Main Menu' },
                { id: '.alive', text: '🎀 Alive' }
              ]
            },
            msg
          );
          continue;
        }
      }

      if (lower === 'yt_mode_audio' || lower === 'yt_mode_doc') {
        const pendingYt = pendingYtRequests.get(from);
        if (pendingYt && Date.now() - pendingYt.createdAt < 180000) {
          pendingYtRequests.delete(from);
          await processYtToMp3(
            sock,
            from,
            msg,
            pendingYt.url,
            lower === 'yt_mode_doc' ? 'doc' : 'audio'
          );
        } else {
          await sock.sendMessage(
            from,
            { text: withWatermark('⚠️ Link එක expire වෙලා. ආයෙත් `.yt <link>` ගහන්න.') },
            { quoted: msg }
          );
        }
        continue;
      }

      const isOwnerCtrl =
        lower === '.public' ||
        lower === '.private' ||
        lower === '.mode' ||
        lower === '.owner' ||
        lower === '.stats' ||
        lower === '.restart' ||
        lower === '.checkupdate' ||
        lower === '.update' ||
        lower.startsWith('.setowner') ||
        lower.startsWith('.setkey') ||
        lower.startsWith('.welcome') ||
        lower.startsWith('.antilink') ||
        lower.startsWith('.block') ||
        lower.startsWith('.unblock');

      if (isOwnerCtrl) {
        if (!isOwner) {
          await fastDelay();
          await sock.sendMessage(
            from,
            { text: withWatermark('🔒 මේ command එක Owner ට පමණක් වලංගුයි.') },
            { quoted: msg }
          );
          continue;
        }

        await fastDelay();

        if (lower.startsWith('.setowner')) {
          const arg = text.replace(/^\.setowner\b/i, '').trim();
          const digits = normalizeDigits(arg);
          if (digits.length < 7) {
            await sock.sendMessage(
              from,
              { text: withWatermark('⚠️ වලංගු phone number එකක් දෙන්න. උදා: `.setowner 94750753053`') },
              { quoted: msg }
            );
            continue;
          }
          setRuntimeOwnerNumber(digits);
          await sock.sendMessage(
            from,
            { text: withWatermark(`✅ Owner number updated to *+${digits}* (.env saved).`) },
            { quoted: msg }
          );
        } else if (lower.startsWith('.setkey')) {
          const newKey = text.replace(/^\.setkey\b/i, '').trim();
          if (newKey.length < 10) {
            await sock.sendMessage(
              from,
              { text: withWatermark('⚠️ වලංගු Gemini API key එකක් දෙන්න. උදා: `.setkey AIzaSy...`') },
              { quoted: msg }
            );
            continue;
          }
          setRuntimeGeminiKey(newKey);
          await sock.sendMessage(
            from,
            { text: withWatermark('✅ Gemini API key updated & active (.env saved).') },
            { quoted: msg }
          );
        } else if (lower === '.public') {
          botSettings.isPublic = true;
          saveBotSettings(botSettings);
          await sock.sendMessage(
            from,
            { text: withWatermark('🌐 Bot Mode set to *PUBLIC* (සියලුම users ලට open).') },
            { quoted: msg }
          );
        } else if (lower === '.private') {
          botSettings.isPublic = false;
          saveBotSettings(botSettings);
          await sock.sendMessage(
            from,
            { text: withWatermark('🔒 Bot Mode set to *PRIVATE* (Owner ට පමණයි).') },
            { quoted: msg }
          );
        } else if (lower === '.mode') {
          const modeText = botSettings.isPublic
            ? '🌐 Current Mode: *PUBLIC* (All users allowed)'
            : '🔒 Current Mode: *PRIVATE* (Owner only)';
          await sock.sendMessage(
            from,
            { text: withWatermark(modeText) },
            { quoted: msg }
          );
        } else if (lower.startsWith('.welcome')) {
          const arg = lower.replace(/^\.welcome\b/, '').trim();
          if (arg === 'on') {
            botSettings.welcomeEnabled = true;
            saveBotSettings(botSettings);
            await sock.sendMessage(
              from,
              { text: withWatermark('👋 Welcome Message set to *ON*.') },
              { quoted: msg }
            );
          } else if (arg === 'off') {
            botSettings.welcomeEnabled = false;
            saveBotSettings(botSettings);
            await sock.sendMessage(
              from,
              { text: withWatermark('🔕 Welcome Message set to *OFF*.') },
              { quoted: msg }
            );
          } else {
            await sock.sendMessage(
              from,
              {
                text: withWatermark(
                  `👋 Welcome Status: *${
                    botSettings.welcomeEnabled ? 'ON' : 'OFF'
                  }*\nUse: *.welcome on* or *.welcome off*`
                )
              },
              { quoted: msg }
            );
          }
        } else if (lower.startsWith('.antilink')) {
          const arg = lower.replace(/^\.antilink\b/, '').trim();
          if (arg === 'on') {
            botSettings.antiLinkEnabled = true;
            saveBotSettings(botSettings);
            await sock.sendMessage(
              from,
              { text: withWatermark('🛡️ Anti-Link set to *ON*.') },
              { quoted: msg }
            );
          } else if (arg === 'off') {
            botSettings.antiLinkEnabled = false;
            saveBotSettings(botSettings);
            await sock.sendMessage(
              from,
              { text: withWatermark('🔓 Anti-Link set to *OFF*.') },
              { quoted: msg }
            );
          } else {
            await sock.sendMessage(
              from,
              {
                text: withWatermark(
                  `🛡️ Anti-Link Status: *${
                    botSettings.antiLinkEnabled ? 'ON' : 'OFF'
                  }*\nUse: *.antilink on* or *.antilink off*`
                )
              },
              { quoted: msg }
            );
          }
        } else if (lower === '.checkupdate') {
          try {
            const info = await checkRemoteUpdate();
            if (info.available) {
              await sendButtonMessage(
                sock,
                from,
                {
                  text: `🆕 *Update Available!*\nCurrent: *v${info.currentVersion}* ➡️ Latest: *v${info.latestVersion}*\nNotes: ${info.notes}`,
                  buttons: [
                    { id: '.update', text: '⬇️ Update Now' },
                    { id: '.owner', text: '🛡️ Owner Panel' }
                  ]
                },
                msg
              );
            } else {
              await sock.sendMessage(
                from,
                { text: withWatermark(`✅ *Bot Up-to-Date!*\nCurrent Version: *v${info.currentVersion}*`) },
                { quoted: msg }
              );
            }
          } catch (err) {
            await sock.sendMessage(
              from,
              { text: withWatermark(`❌ Update check fail වුණා: ${err?.message || err}`) },
              { quoted: msg }
            );
          }
        } else if (lower === '.update') {
          try {
            const info = await checkRemoteUpdate();
            if (!info.available || !info.codeUrl) {
              await sock.sendMessage(
                from,
                {
                  text: withWatermark(
                    `ℹ️ දැනට *v${info.currentVersion}* latest version එකේ තියෙන්නේ.`
                  )
                },
                { quoted: msg }
              );
              continue;
            }
            await sock.sendMessage(
              from,
              { text: withWatermark(`⬇️ Downloading & applying *v${info.latestVersion}*...`) },
              { quoted: msg }
            );
            await applyRemoteUpdate(info.codeUrl);
            saveLocalUpdateInfo({ notifiedVersion: info.latestVersion, updatedAt: Date.now() });
            await sock.sendMessage(
              from,
              { text: withWatermark(`✅ Updated to *v${info.latestVersion}*! Restarting socket...`) },
              { quoted: msg }
            );
            await restartBotSocket(from, msg);
          } catch (err) {
            await sock.sendMessage(
              from,
              { text: withWatermark(`❌ Update fail වුණා: ${err?.message || err}`) },
              { quoted: msg }
            );
          }
        } else if (lower === '.stats') {
          const procMem = process.memoryUsage();
          const freeMem = os.freemem();
          const totalMem = os.totalmem();
          const statsText =
            `╭─❖📊*SYSTEM STATS*📊❖─╮\n` +
            `│\n` +
            `│ ✦ *🦠version*  \`v${BOT_VERSION}\`\n` +
            `│ ✦ *🎛️ Mode* : ${botSettings.isPublic ? 'PUBLIC' : 'PRIVATE'}\n` +
            `│ ✦ *🔋 Run Time* : ${formatUptime(Date.now() - BOT_START_TIME)}\n` +
            `│ ✦ *💾 RSS* : ${formatBytes(procMem.rss)}\n` +
            `│ ✦ *🧠 RAM* : ${formatBytes(totalMem - freeMem)} / ${formatBytes(totalMem)}\n` +
            `│ ✦ *💬 Cached* : ${messageStore.size} msgs\n` +
            `╰─────────────╯`;
          await sendButtonMessage(
            sock,
            from,
            {
              text: statsText,
              buttons: [
                { id: '.owner', text: '🛡️ Owner Panel' },
                { id: '.menu', text: '📜 Menu' }
              ]
            },
            msg
          );
        } else if (lower.startsWith('.block')) {
          const arg = text.replace(/^\.block\b/i, '').trim();
          const targetJid = extractTargetUserJid(msg, arg);
          if (!targetJid) {
            await sock.sendMessage(
              from,
              { text: withWatermark('⚠️ User කෙනෙක්ට reply කරන්න හෝ number එක දෙන්න.') },
              { quoted: msg }
            );
            continue;
          }
          await sock.updateBlockStatus(targetJid, 'block');
          await sock.sendMessage(
            from,
            { text: withWatermark(`🚫 Blocked @${targetJid.split('@')[0]}`), mentions: [targetJid] },
            { quoted: msg }
          );
        } else if (lower.startsWith('.unblock')) {
          const arg = text.replace(/^\.unblock\b/i, '').trim();
          const targetJid = extractTargetUserJid(msg, arg);
          if (!targetJid) {
            await sock.sendMessage(
              from,
              { text: withWatermark('⚠️ User කෙනෙක්ට reply කරන්න හෝ number එක දෙන්න.') },
              { quoted: msg }
            );
            continue;
          }
          await sock.updateBlockStatus(targetJid, 'unblock');
          await sock.sendMessage(
            from,
            { text: withWatermark(`✅ Unblocked @${targetJid.split('@')[0]}`), mentions: [targetJid] },
            { quoted: msg }
          );
        } else if (lower === '.restart') {
          await sock.sendMessage(
            from,
            { text: withWatermark('🔄 Restarting BLACK QUEEN socket...') },
            { quoted: msg }
          );
          await restartBotSocket(from, msg);
        } else if (lower === '.owner') {
          try {
            const menuImgBuffer = await ensureMenuImage();
            await sendButtonMessage(
              sock,
              from,
              {
                text: buildOwnerMenuText(),
                imageBuffer: menuImgBuffer,
                buttons: [
                  {
                    id: botSettings.isPublic ? '.private' : '.public',
                    text: botSettings.isPublic ? '🔒 Set Private' : '🌐 Set Public'
                  },
                  { id: '.stats', text: '📊 Stats' },
                  { id: '.checkupdate', text: '🔄 Check Update' }
                ]
              },
              msg
            );
          } catch (err) {
            console.error('Owner menu error:', err?.message || err);
          }
        }
        continue;
      }

      const isCommand =
        lower === '.ping' ||
        lower === '.alive' ||
        lower === '.menu' ||
        lower === '.quote' ||
        lower.startsWith('.ai') ||
        /^\.yt\b/i.test(text) ||
        /^\.(s|sticker)\b/i.test(text) ||
        /^\.toimg\b/i.test(text) ||
        /^\.qr\b/i.test(text) ||
        /^\.tts\b/i.test(text) ||
        /^\.calc\b/i.test(text) ||
        /^\.weather\b/i.test(text) ||
        /^\.tagall\b/i.test(text) ||
        /^\.hidetag\b/i.test(text) ||
        /^\.(kick|promote|demote)\b/i.test(text);

      if (!botSettings.isPublic && !isOwner) {
        if (isCommand) {
          await fastDelay();
          await sock.sendMessage(
            from,
            {
              text: withWatermark(
                '🔒 *BLACK QUEEN* දැනට *PRIVATE* mode එකේ පවතී. Owner ට පමණක් commands ක්‍රියාත්මක වේ.'
              )
            },
            { quoted: msg }
          );
        }
        continue;
      }

      const pendingMenu = pendingMenuRequests.get(from);
      if (pendingMenu && Date.now() - pendingMenu.createdAt < 120000) {
        if (['1', '2', '3', '4', '5'].includes(lower)) {
          pendingMenuRequests.delete(from);
          if (lower === '5' && !isOwner) {
            await sock.sendMessage(
              from,
              { text: withWatermark('🔒 *5. Owner Panel* Owner ට පමණක් වලංගුයි.') },
              { quoted: msg }
            );
            continue;
          }
          await fastDelay();
          try {
            const menuImgBuffer = await ensureMenuImage();
            await sendButtonMessage(
              sock,
              from,
              {
                text: buildSubMenuText(lower),
                imageBuffer: menuImgBuffer,
                buttons: [
                  { id: '.menu', text: '🔙 Main Menu' },
                  { id: '.alive', text: '🎀 Alive' }
                ]
              },
              msg
            );
          } catch (err) {
            console.error('Sub-menu send error:', err?.message || err);
          }
          continue;
        }
      } else if (pendingMenu) {
        pendingMenuRequests.delete(from);
      }

      const pendingYt = pendingYtRequests.get(from);
      if (pendingYt && Date.now() - pendingYt.createdAt < 180000) {
        if (lower === '1' || lower === 'mp3' || lower === 'audio') {
          pendingYtRequests.delete(from);
          await processYtToMp3(sock, from, msg, pendingYt.url, 'audio');
          continue;
        }
        if (lower === '2' || lower === 'doc' || lower === 'document') {
          pendingYtRequests.delete(from);
          await processYtToMp3(sock, from, msg, pendingYt.url, 'doc');
          continue;
        }
      } else if (pendingYt) {
        pendingYtRequests.delete(from);
      }

      if (lower === '.alive') {
        await fastDelay();
        try {
          const menuImgBuffer = await ensureMenuImage();
          await sendButtonMessage(
            sock,
            from,
            {
              text: buildAliveCardText(),
              imageBuffer: menuImgBuffer,
              buttons: [
                { id: '.menu', text: '📜 Menu' },
                { id: '.ping', text: '⚡ Ping' },
                { id: '.owner', text: '🛡️ Owner' }
              ]
            },
            msg
          );
        } catch (err) {
          console.error('Alive send error:', err?.message || err);
        }
        continue;
      }

      if (lower === '.ping') {
        const start = Date.now();
        await fastDelay();
        const speed = Date.now() - start;
        try {
          await sendButtonMessage(
            sock,
            from,
            {
              text: `⚡ Pong — *${speed}ms*`,
              buttons: [
                { id: '.alive', text: '🎀 Alive' },
                { id: '.menu', text: '📜 Menu' }
              ]
            },
            msg
          );
        } catch (err) {
          console.error('Ping send error:', err?.message || err);
        }
        continue;
      }

      if (lower === '.menu') {
        await fastDelay();
        pendingMenuRequests.set(from, { createdAt: Date.now() });
        try {
          const menuImgBuffer = await ensureMenuImage();
          await sendButtonMessage(
            sock,
            from,
            {
              text: buildMainMenuCardText(),
              imageBuffer: menuImgBuffer,
              buttons: [
                { id: 'menu_cat_1', text: '1️⃣ AI & General' },
                { id: 'menu_cat_2', text: '2️⃣ Download & Media' },
                { id: 'menu_cat_3', text: '3️⃣ Convert & Utility' }
              ]
            },
            msg
          );
        } catch (err) {
          console.error('Menu send error:', err?.message || err);
        }
        continue;
      }

      if (lower === '.quote') {
        await fastDelay();
        const pick = QUOTES[Math.floor(Math.random() * QUOTES.length)];
        await sendButtonMessage(
          sock,
          from,
          {
            text: `💬 ${pick}`,
            buttons: [
              { id: '.quote', text: '🔁 Next Quote' },
              { id: '.menu', text: '📜 Menu' }
            ]
          },
          msg
        );
        continue;
      }

      if (/^\.calc\b/i.test(text)) {
        const expr = text.replace(/^\.calc\b/i, '').trim();
        await fastDelay();
        try {
          const ans = safeEvalMath(expr);
          await sock.sendMessage(
            from,
            { text: withWatermark(`🧮 *Calc*\n\`${expr}\` = *${ans}*`) },
            { quoted: msg }
          );
        } catch {
          await sock.sendMessage(
            from,
            { text: withWatermark('❌ වලංගු math expression එකක් දෙන්න. උදා: `.calc (25*4)+10`') },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.weather\b/i.test(text)) {
        const city = text.replace(/^\.weather\b/i, '').trim();
        if (!city) {
          await sock.sendMessage(
            from,
            { text: withWatermark('🌤️ නගරයක නමක් දෙන්න. උදා: `.weather Colombo`') },
            { quoted: msg }
          );
          continue;
        }
        try {
          await sock.sendPresenceUpdate('composing', from);
          const summary = await fetchWeatherSummary(city);
          await sock.sendPresenceUpdate('paused', from);
          await sock.sendMessage(
            from,
            { text: withWatermark(summary) },
            { quoted: msg }
          );
        } catch (err) {
          try {
            await sock.sendPresenceUpdate('paused', from);
          } catch {}
          await sock.sendMessage(
            from,
            { text: withWatermark(`❌ Weather ගන්න බැරි වුණා: ${err?.message || city}`) },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.qr\b/i.test(text)) {
        const qrPayload = text.replace(/^\.qr\b/i, '').trim();
        if (!qrPayload) {
          await sock.sendMessage(
            from,
            { text: withWatermark('🔳 QR card එකකට text/link එකක් දෙන්න. උදා: `.qr Danu Sound`') },
            { quoted: msg }
          );
          continue;
        }
        try {
          const qrBuf = await generateQrImageBuffer(qrPayload);
          if (qrBuf) {
            await sock.sendMessage(
              from,
              { image: qrBuf, caption: withWatermark(`🔳 *QR Card:* ${qrPayload}`) },
              { quoted: msg }
            );
          } else {
            await sock.sendMessage(
              from,
              { text: withWatermark(`🔳 *Text:* ${qrPayload}`) },
              { quoted: msg }
            );
          }
        } catch (err) {
          await sock.sendMessage(
            from,
            { text: withWatermark(`❌ QR card හදන්න බැරි වුණා: ${err?.message || err}`) },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.tts\b/i.test(text)) {
        const ttsText = text.replace(/^\.tts\b/i, '').trim();
        if (!ttsText) {
          await sock.sendMessage(
            from,
            { text: withWatermark('🔊 Audio clip එකකට text එකක් දෙන්න. උදා: `.tts Hello Danu`') },
            { quoted: msg }
          );
          continue;
        }
        try {
          await sock.sendPresenceUpdate('composing', from);
          const { buffer, label } = await generateTtsMp3Buffer(ttsText);
          await sock.sendPresenceUpdate('paused', from);
          await sock.sendMessage(
            from,
            { audio: buffer, mimetype: 'audio/mpeg', ptt: false },
            { quoted: msg }
          );
          await sock.sendMessage(
            from,
            { text: withWatermark(`🔊 *TTS:* ${label}`) },
            { quoted: msg }
          );
        } catch (err) {
          try {
            await sock.sendPresenceUpdate('paused', from);
          } catch {}
          await sock.sendMessage(
            from,
            { text: withWatermark(`❌ TTS audio හදන්න බැරි වුණා: ${err?.message || err}`) },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.toimg\b/i.test(text)) {
        const stkMsg = extractTargetStickerMessage(msg);
        if (!stkMsg) {
          await sock.sendMessage(
            from,
            { text: withWatermark('🖼️ Sticker එකකට reply කරලා `.toimg` ගහන්න.') },
            { quoted: msg }
          );
          continue;
        }
        try {
          const pngBuf = await convertStickerToPngBuffer(stkMsg);
          await sock.sendMessage(
            from,
            { image: pngBuf, caption: withWatermark('✅ Sticker converted to image!') },
            { quoted: msg }
          );
        } catch (err) {
          await sock.sendMessage(
            from,
            { text: withWatermark(`❌ Image එකට හරවන්න බැරි වුණා: ${err?.message || err}`) },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.(tagall|hidetag|kick|promote|demote)\b/i.test(text)) {
        if (!isGroup) {
          await sock.sendMessage(
            from,
            { text: withWatermark('👥 මේ commands WhatsApp Group එකක විතරයි වැඩ කරන්නේ.') },
            { quoted: msg }
          );
          continue;
        }

        const cmdMatch = text.match(/^\.(tagall|hidetag|kick|promote|demote)\b/i);
        const grpCmd = cmdMatch?.[1]?.toLowerCase();
        const restArg = text.replace(/^\.(tagall|hidetag|kick|promote|demote)\b/i, '').trim();

        try {
          const meta = await sock.groupMetadata(from);
          const participants = meta?.participants || [];
          const memberJids = participants.map((p) => p.id).filter(Boolean);

          if (grpCmd === 'tagall') {
            const header = restArg ? `📢 *${restArg}*\n\n` : `📢 *TAG ALL*\n\n`;
            const list = memberJids.map((j) => `• @${j.split('@')[0]}`).join('\n');
            await sock.sendMessage(
              from,
              { text: withWatermark(`${header}${list}`), mentions: memberJids },
              { quoted: msg }
            );
          } else if (grpCmd === 'hidetag') {
            const body = restArg || '📢 Announcement';
            await sock.sendMessage(
              from,
              { text: withWatermark(body), mentions: memberJids }
            );
          } else {
            const targetJid = extractTargetUserJid(msg, restArg);
            if (!targetJid) {
              await sock.sendMessage(
                from,
                { text: withWatermark(`⚠️ Member කෙනෙක්ට reply කරන්න හෝ tag/number දෙන්න.`) },
                { quoted: msg }
              );
              continue;
            }
            if (grpCmd === 'kick') {
              await sock.groupParticipantsUpdate(from, [targetJid], 'remove');
              await sock.sendMessage(
                from,
                { text: withWatermark(`👢 Removed @${targetJid.split('@')[0]}`), mentions: [targetJid] },
                { quoted: msg }
              );
            } else if (grpCmd === 'promote') {
              await sock.groupParticipantsUpdate(from, [targetJid], 'promote');
              await sock.sendMessage(
                from,
                { text: withWatermark(`⬆️ Promoted @${targetJid.split('@')[0]} to Admin`), mentions: [targetJid] },
                { quoted: msg }
              );
            } else if (grpCmd === 'demote') {
              await sock.groupParticipantsUpdate(from, [targetJid], 'demote');
              await sock.sendMessage(
                from,
                { text: withWatermark(`⬇️ Demoted @${targetJid.split('@')[0]}`), mentions: [targetJid] },
                { quoted: msg }
              );
            }
          }
        } catch (err) {
          await sock.sendMessage(
            from,
            { text: withWatermark(`❌ Group action fail වුණා (Bot Admin ද බලන්න): ${err?.message || err}`) },
            { quoted: msg }
          );
        }
        continue;
      }

      if (/^\.ai\b/i.test(text)) {
        const prompt = text.replace(/^\.ai\b/i, '').trim() || 'Describe this image clearly.';
        if (!ai) {
          await sock.sendMessage(
            from,
            {
              text: withWatermark(
                '⚠️ GEMINI_API_KEY set කරලා නැහැ. Owner විසින් `.setkey <api_key>` ගහලා key එක දෙන්න.'
              )
            },
            { quoted: msg }
          );
          continue;
        }

        try {
          await sock.sendPresenceUpdate('composing', from);
          const targetImg = extractTargetImageMessage(msg);
          let contentsPayload = prompt;

          if (targetImg) {
            const stream = await downloadContentFromMessage(targetImg, 'image');
            const imgBuf = await streamToBuffer(stream);
            contentsPayload = [
              {
                inlineData: {
                  mimeType: targetImg.mimetype || 'image/jpeg',
                  data: imgBuf.toString('base64')
                }
              },
              prompt
            ];
          }

          const replyText = await askGeminiWithFallback(contentsPayload);
          await sock.sendPresenceUpdate('paused', from);
          await sock.sendMessage(
            from,
            { text: withWatermark(replyText) },
            { quoted: msg }
          );
        } catch (err) {
          try {
            await sock.sendPresenceUpdate('paused', from);
          } catch {}
          const errMsg = err?.message || String(err);
          console.error('AI error:', errMsg);
          sendOwnerAlert(`⚠️ *Gemini AI Error*\nPrompt: ${prompt}\nError: ${errMsg}`, {
            dedupeKey: `ai:${errMsg.slice(0, 80)}`
          });
          try {
            await sock.sendMessage(
              from,
              {
                text: withWatermark(
                  '⚠️ AI server එකේ දැන් load එක වැඩියි. ටික වේලාවකින් නැවත උත්සාහ කරන්න.'
                )
              },
              { quoted: msg }
            );
          } catch {}
        }
        continue;
      }

      if (/^\.yt\b/i.test(text)) {
        const url = extractYouTubeUrl(text);
        const isYtUrl =
          url.includes('youtube.com/watch') ||
          url.includes('youtu.be/') ||
          url.includes('youtube.com/shorts/');

        if (!isYtUrl) {
          await sock.sendMessage(
            from,
            {
              text: withWatermark(
                '❌ වලංගු YouTube link එකක් දෙන්න. උදා: `.yt https://youtu.be/...`'
              )
            },
            { quoted: msg }
          );
          continue;
        }

        pendingYtRequests.set(from, { url, createdAt: Date.now() });
        await fastDelay();
        await sendButtonMessage(
          sock,
          from,
          {
            text:
              `╭─❖🎵*SELECT FORMAT*🎵❖─╮\n` +
              `│\n` +
              `│ *1.* 🎧 MP3 Audio\n` +
              `│ *2.* 📄 MP3 Document\n` +
              `╰─────────────╯\n\n` +
              `▸ Tap a button below or reply *1* / *2*.`,
            buttons: [
              { id: 'yt_mode_audio', text: '🎧 MP3 Audio' },
              { id: 'yt_mode_doc', text: '📄 MP3 Document' }
            ]
          },
          msg
        );
        continue;
      }

      if (/^\.(s|sticker)\b/i.test(text)) {
        const targetImg = extractTargetImageMessage(msg);
        if (!targetImg) {
          await sock.sendMessage(
            from,
            {
              text: withWatermark(
                '🖼️ Photo එකකට reply කරලා `.s` හෝ `.sticker` ගහන්න (නැත්නම් photo caption එකේ `.s` දාලා යවන්න).'
              )
            },
            { quoted: msg }
          );
          continue;
        }

        try {
          await sock.sendPresenceUpdate('composing', from);
          const stickerBuffer = await convertImageToStickerWebp(targetImg);
          await sock.sendPresenceUpdate('paused', from);
          await sock.sendMessage(
            from,
            { sticker: stickerBuffer },
            { quoted: msg }
          );
        } catch (err) {
          try {
            await sock.sendPresenceUpdate('paused', from);
          } catch {}
          const errMsg = err?.message || String(err);
          console.error('Sticker convert error:', errMsg);
          sendOwnerAlert(`⚠️ *Sticker Error*\nError: ${errMsg}`, {
            dedupeKey: `sticker:${errMsg.slice(0, 80)}`
          });
          await sock.sendMessage(
            from,
            { text: withWatermark('❌ Sticker එක හදන්න බැරි වුණා.') },
            { quoted: msg }
          );
        }
        continue;
      }

      if (lower === 'hi' || lower === 'hello' || lower === 'hey') {
        await fastDelay();
        try {
          await sendButtonMessage(
            sock,
            from,
            {
              text: 'හලෝ! කොහොමද? 😊 පහළ button එක tap කරන්න හෝ *.menu* ගහන්න.',
              buttons: [
                { id: '.menu', text: '📜 Open Menu' },
                { id: '.alive', text: '🎀 Bot Status' }
              ]
            },
            msg
          );
        } catch (err) {
          console.error('Greeting send error:', err?.message || err);
        }
      }
    }
  });
}

startBot();
