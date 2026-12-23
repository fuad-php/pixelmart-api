import { GoogleGenAI } from '@google/genai';
import { env, features } from './env.js';
import { ApiError } from '../utils/ApiError.js';

let client = null;

export const isGeminiEnabled = () => features.gemini;

const getClient = () => {
  if (!features.gemini) {
    throw ApiError.unavailable('Pixel AI is not configured yet. Please try again later.', 'AI_NOT_CONFIGURED');
  }
  if (!client) {
    // The @google/genai SDK defaults to the v1 surface, but current flash aliases
    // (e.g. gemini-flash-latest / gemini-flash-lite-latest) are served on v1beta.
    client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, apiVersion: env.GEMINI_API_VERSION });
  }
  return client;
};

// If the primary model is overloaded or retired, try a lighter flash model before giving up.
const fallbackModels = () => [...new Set([env.GEMINI_MODEL, ...env.GEMINI_FALLBACK_MODELS])];

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), ms);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]);

const requestJson = async (ai, model, { prompt, systemInstruction, temperature, maxOutputTokens }) => {
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      temperature,
      maxOutputTokens,
      // Catalog ranking does not need a reasoning budget; disabling it keeps responses fast.
      thinkingConfig: { thinkingBudget: 0 },
    },
  });
  return response?.text ?? '';
};

/**
 * Asks Gemini for a JSON object. Returns the parsed object.
 * Throws on missing configuration, timeout, transport errors or invalid JSON.
 */
export const generateJson = async ({ prompt, systemInstruction, temperature = 0.35, timeoutMs = 15_000, maxOutputTokens = 2048 }) => {
  const ai = getClient();
  const models = fallbackModels();

  let text = '';
  let lastError = null;
  for (const model of models) {
    try {
      text = await withTimeout(
        requestJson(ai, model, { prompt, systemInstruction, temperature, maxOutputTokens }),
        timeoutMs,
      );
      if (text) break;
      lastError = new Error('AI_EMPTY_RESPONSE');
    } catch (error) {
      lastError = error;
      const message = String(error?.message || '');
      // Only walk the fallback chain on transport/quota/availability errors; a timeout is already expensive.
      if (message === 'AI_TIMEOUT') break;
    }
  }

  if (!text) throw lastError || new Error('AI_EMPTY_RESPONSE');

  // Models occasionally wrap JSON in markdown fences despite responseMimeType.
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI_INVALID_JSON');
  }
};

export default generateJson;
