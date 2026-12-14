import "dotenv/config";
import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type Part,
  type Schema,
} from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your API key in the Settings > Secrets panel."
    );
  }
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAiClient;
}

function mapThinkingLevel(level?: string): ThinkingLevel {
  switch (level) {
    case "LOW":
      return ThinkingLevel.LOW;
    case "MEDIUM":
      return ThinkingLevel.MEDIUM;
    case "XHIGH":
      return ThinkingLevel.XHIGH;
    case "HIGH":
    default:
      return ThinkingLevel.HIGH;
  }
}

interface IncomingSchemaField {
  name: string;
  type: "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN" | "ARRAY";
  description?: string;
}

function buildResponseSchema(fields: IncomingSchemaField[]): Schema | undefined {
  const validFields = fields.filter((f) => f.name && f.name.trim().length > 0);
  if (validFields.length === 0) return undefined;

  const properties: Record<string, Schema> = {};
  const required: string[] = [];

  for (const field of validFields) {
    const cleanName = field.name.trim();
    required.push(cleanName);
    if (field.type === "ARRAY") {
      properties[cleanName] = {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: field.description?.trim() || undefined,
      };
    } else {
      const schemaType =
        field.type === "NUMBER"
          ? Type.NUMBER
          : field.type === "INTEGER"
          ? Type.INTEGER
          : field.type === "BOOLEAN"
          ? Type.BOOLEAN
          : Type.STRING;
      properties[cleanName] = {
        type: schemaType,
        description: field.description?.trim() || undefined,
      };
    }
  }

  return {
    type: Type.OBJECT,
    properties,
    required,
  };
}

function compileSystemInstruction(config: {
  systemInstruction?: string;
  tone?: string;
  responseStyle?: string;
}): string {
  const sections: string[] = [];
  if (config.systemInstruction?.trim()) {
    sections.push(config.systemInstruction.trim());
  }
  const directives: string[] = [];
  if (config.tone?.trim()) {
    directives.push(`Tone: ${config.tone.trim()}.`);
  }
  if (config.responseStyle?.trim()) {
    directives.push(`Response format preference: ${config.responseStyle.trim()}.`);
  }
  if (directives.length > 0) {
    sections.push(directives.join(" "));
  }
  return sections.join("\n\n");
}

function buildContents(
  fewShotExamples: Array<{ user: string; assistant: string }> | undefined,
  messages: Array<{
    role: "user" | "model";
    text?: string;
    attachments?: Array<{ mimeType: string; data: string }>;
  }>
): Content[] {
  const contents: Content[] = [];

  if (Array.isArray(fewShotExamples)) {
    for (const ex of fewShotExamples) {
      if (ex.user?.trim() && ex.assistant?.trim()) {
        contents.push({
          role: "user",
          parts: [{ text: ex.user.trim() }],
        });
        contents.push({
          role: "model",
          parts: [{ text: ex.assistant.trim() }],
        });
      }
    }
  }

  for (const msg of messages) {
    const parts: Part[] = [];
    if (Array.isArray(msg.attachments)) {
      for (const att of msg.attachments) {
        if (att.mimeType && att.data) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.data,
            },
          });
        }
      }
    }
    if (msg.text && msg.text.trim().length > 0) {
      parts.push({ text: msg.text });
    } else if (parts.length > 0) {
      parts.push({ text: "Analyze the attached input." });
    }

    if (parts.length > 0) {
      contents.push({
        role: msg.role,
        parts,
      });
    }
  }

  return contents;
}

function hasUrlInMessages(
  messages: Array<{ text?: string }>
): boolean {
  const urlRegex = /https?:\/\/[^\s]+/i;
  return messages.some((m) => typeof m.text === "string" && urlRegex.test(m.text));
}

function isQuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota")
  );
}

function isTransientError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("timeout")
  );
}

function isQuotaOrTransientError(err: unknown): boolean {
  return isQuotaError(err) || isTransientError(err);
}

// Short cooldown circuit breaker so rate-limited models skip wasted failed round-trips
const modelCooldownUntil = new Map<string, number>();

function isModelOnCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() > until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function markModelCooldown(model: string, durationMs = 5 * 60_000): void {
  modelCooldownUntil.set(model, Date.now() + durationMs);
}

function isAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("permission_denied") ||
    msg.includes("403") ||
    msg.includes("gemini_api_key is not configured")
  );
}

function formatGeminiError(
  err: unknown,
  context?: { usedGoogleSearch?: boolean }
): { status: number; message: string } {
  let raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    if (parsed?.error?.message) raw = parsed.error.message;
    else if (parsed?.message) raw = parsed.message;
  } catch {
    // raw is plain text
  }
  const lower = raw.toLowerCase();

  if (isAuthError(err)) {
    return {
      status: 403,
      message:
        "The Gemini API key appears invalid or lacks permission. Please verify your key in the Settings > Secrets panel.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    if (context?.usedGoogleSearch) {
      return {
        status: 429,
        message:
          "Google Search Grounding exceeded quota on your current Gemini API key. Turn off Google Search Grounding in Parameters (or upgrade your API key in Settings > Secrets) and try again.",
      };
    }
    return {
      status: 429,
      message:
        "Rate limit or quota reached for your Gemini API key. Please wait a moment or check your quota in Settings > Secrets.",
    };
  }
  if (lower.includes("503") || lower.includes("unavailable") || lower.includes("high demand")) {
    return {
      status: 503,
      message:
        "The image generation engine is temporarily busy. Please try again in a moment.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      message: "Requested Gemini model was not found or is unavailable.",
    };
  }
  if (lower.includes("400") || lower.includes("invalid_argument")) {
    return {
      status: 400,
      message: `Invalid request configuration: ${raw}`,
    };
  }
  return {
    status: 500,
    message: raw || "Failed to generate model response.",
  };
}

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      // Never sleep/retry on auth or 429 quota errors; fail fast so fallback runs immediately
      if (isAuthError(err) || isQuotaError(err) || !isTransientError(err) || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function buildModelConfig(params: {
  model: string;
  reasoningLevel: string;
  compiledSystem: string;
  responseFormat: string;
  jsonSchemaFields: IncomingSchemaField[];
  enableGoogleSearch: boolean;
  enableUrlContext: boolean;
  hasUrls: boolean;
}): { config: Record<string, unknown>; usedTools: boolean } {
  const config: Record<string, unknown> = {};
  if (params.compiledSystem) {
    config.systemInstruction = params.compiledSystem;
  }

  if (params.model === "gemini-4-hydrogen") {
    config.thinkingConfig = {
      thinkingLevel: mapThinkingLevel(params.reasoningLevel),
    };
  }

  let usedTools = false;
  if (params.responseFormat === "json") {
    config.responseMimeType = "application/json";
    const schema = buildResponseSchema(params.jsonSchemaFields);
    if (schema) {
      config.responseSchema = schema;
    }
  } else {
    const tools: Array<Record<string, unknown>> = [];
    if (params.enableGoogleSearch) {
      tools.push({ googleSearch: {} });
    }
    if (params.enableUrlContext && params.hasUrls) {
      tools.push({ urlContext: {} });
    }
    if (tools.length > 0) {
      config.tools = tools;
      usedTools = true;
    }
  }

  return { config, usedTools };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "25mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Synthesize a full custom AI model blueprint from natural language
  app.post("/api/model/architect", async (req: Request, res: Response) => {
    try {
      const { goal } = req.body as { goal?: string };
      if (!goal || typeof goal !== "string" || goal.trim().length < 4) {
        res.status(400).json({ error: "Please provide a clear description of the AI model you want to build." });
        return;
      }

      const ai = getAiClient();
      const requestSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: "Concise, distinctive model name (2-4 words)." },
          category: { type: Type.STRING, description: "Short domain category (e.g. Engineering, Research, Writing)." },
          description: { type: Type.STRING, description: "Clear 1-sentence summary of what the model does." },
          systemInstruction: { type: Type.STRING, description: "Detailed system prompt defining role, rules, workflow, and output format." },
          tone: { type: Type.STRING, description: "Tone descriptor, e.g. Analytical & Direct, Warm & Socratic." },
          responseStyle: { type: Type.STRING, description: "Formatting style, e.g. Structured Markdown with code diffs." },
          reasoningLevel: {
            type: Type.STRING,
            description: "One of LOW, MEDIUM, HIGH, XHIGH.",
          },
          enableGoogleSearch: { type: Type.BOOLEAN },
          enableUrlContext: { type: Type.BOOLEAN },
          fewShotExamples: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                user: { type: Type.STRING },
                assistant: { type: Type.STRING },
              },
              required: ["user", "assistant"],
            },
          },
          starterPrompts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: [
          "name",
          "category",
          "description",
          "systemInstruction",
          "tone",
          "responseStyle",
          "reasoningLevel",
          "enableGoogleSearch",
          "enableUrlContext",
          "fewShotExamples",
          "starterPrompts",
        ],
      };

      const promptText = `Design a specialized, production-grade custom AI model configuration based on this user goal:\n\n"${goal.trim()}"\n\nCreate a crisp name, concise category (1-2 words), clear 1-sentence description, comprehensive and disciplined systemInstruction with explicit reasoning steps, constraints, and formatting standards, recommended tone, responseStyle, recommended reasoning level (LOW, MEDIUM, HIGH, or XHIGH), set enableGoogleSearch to false unless live web search is strictly necessary for the task, set enableUrlContext appropriately, 2 realistic few-shot examples demonstrating ideal input/output behavior, and 3 starter prompts to test the model immediately.`;

      let response;
      const architectPrimary = isModelOnCooldown("gemini-4-hydrogen")
        ? "gemini-3.5-flash-lite"
        : "gemini-3.5-flash-lite";
      response = await withRetry(() =>
        ai.models.generateContent({
          model: architectPrimary,
          contents: promptText,
          config: {
            systemInstruction:
              "You are an expert AI Systems Architect. Produce well-structured, practical, unambiguous model blueprints without fluff or buzzwords.",
            responseMimeType: "application/json",
            responseSchema: requestSchema,
          },
        })
      );

      const rawText = (response.text ?? "{}").trim();
      const blueprint = JSON.parse(rawText);
      res.json({ blueprint });
    } catch (err) {
      const formatted = formatGeminiError(err, {
        usedGoogleSearch: Boolean(
          req.body?.enableGoogleSearch && req.body?.responseFormat !== "json"
        ),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

function sanitizeSvgMarkup(rawSvg: string, w: number, h: number): string | null {
  const match = rawSvg.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) return null;

  let sanitizedSvg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[^>]*>/gi, "")
    .replace(/<image[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .replace(/(href|xlink:href)\s*=\s*["']https?:\/\/[^"']*["']/gi, "")
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;");

  if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(sanitizedSvg)) {
    sanitizedSvg = sanitizedSvg.replace(
      /<svg\b/i,
      '<svg xmlns="http://www.w3.org/2000/svg"'
    );
  }
  if (!/viewBox\s*=/i.test(sanitizedSvg)) {
    sanitizedSvg = sanitizedSvg.replace(
      /<svg\b/i,
      `<svg viewBox="0 0 ${w} ${h}"`
    );
  }

  return sanitizedSvg;
}

  // Generate or edit crisp, sanitized vector illustrations & photo overlays (renderable & downloadable as PNG/SVG)
  app.post("/api/model/generate-image", async (req: Request, res: Response) => {
    try {
      const {
        prompt,
        aspectRatio = "1:1",
        style = "Detailed Illustration",
        referenceImage,
        editMode = "auto",
        imageWidth,
        imageHeight,
      } = req.body as {
        prompt?: string;
        aspectRatio?: string;
        style?: string;
        referenceImage?: { mimeType?: string; data?: string };
        editMode?: "auto" | "overlay" | "restyle";
        imageWidth?: number;
        imageHeight?: number;
      };

      if (!prompt || typeof prompt !== "string" || prompt.trim().length < 2) {
        res.status(400).json({ error: "Please enter a prompt describing the image you want to create or edit." });
        return;
      }

      const ratioDims: Record<string, { w: number; h: number }> = {
        "1:1": { w: 1024, h: 1024 },
        "16:9": { w: 1280, h: 720 },
        "4:3": { w: 1024, h: 768 },
        "9:16": { w: 720, h: 1280 },
      };
      const safeRatio = Object.prototype.hasOwnProperty.call(ratioDims, aspectRatio)
        ? aspectRatio
        : "1:1";
      const hasRefImage = Boolean(referenceImage?.data && referenceImage?.mimeType);
      const w =
        hasRefImage && Number.isFinite(imageWidth) && Number(imageWidth) > 0
          ? Math.round(Number(imageWidth))
          : ratioDims[safeRatio].w;
      const h =
        hasRefImage && Number.isFinite(imageHeight) && Number(imageHeight) > 0
          ? Math.round(Number(imageHeight))
          : ratioDims[safeRatio].h;

      const ai = getAiClient();
      const startedAt = Date.now();

      const imagePrompt = hasRefImage
        ? `Analyze the attached reference image carefully (${w}x${h} coordinate space) and apply the user's edit request:\n\nEdit Instruction: "${prompt.trim()}"\nStyle Preference: ${style}\nRequested Edit Mode: ${editMode}\n\nChoose the best approach:\n1) If Requested Edit Mode is "overlay" OR (it is "auto" and the user wants to keep their photo while adding accessories/objects/text/captions/frames/stickers/lighting/sparkles/color adjustments):\n   - Set preserveBaseImage = true.\n   - Set imageFilter (brightness, contrast, saturate around 0.6..1.6; sepia 0..1; hueRotate -180..180) for any requested lighting/color tone changes.\n   - Set svg to a TRANSPARENT-background overlay (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">) containing ONLY the added/edited elements accurately positioned over the subjects/areas you see in the attached image (do NOT draw a solid opaque background rectangle).\n2) If Requested Edit Mode is "restyle" OR (it is "auto" and the user wants to redraw, transform into an illustration/cartoon/logo/poster/watercolor, or replace the entire scene):\n   - Set preserveBaseImage = false.\n   - Set svg to a complete, richly detailed full-scene illustration (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">) faithful to the subject and composition of the attached image with the requested edits applied.\n\nUse pure inline SVG shapes only—never <script>, <foreignObject>, <image>, or external URLs.`
        : `Create a high-craft, visually rich, layered SVG illustration for:\n\nPrompt: "${prompt.trim()}"\nStyle: ${style}\nCanvas viewBox: "0 0 ${w} ${h}" (width="${w}" height="${h}")\n\nRequirements:\n- Set preserveBaseImage = false.\n- Include xmlns="http://www.w3.org/2000/svg" and viewBox="0 0 ${w} ${h}".\n- Compose a complete, harmonious scene with background gradients, lighting, atmospheric depth, shadows, foreground focal subject, and crisp geometric/organic paths (<defs>, <linearGradient>, <radialGradient>, <path>, <circle>, <rect>, <polygon>, <g>).\n- Use pure inline SVG shapes only—never <script>, <foreignObject>, <image>, or external URLs.\n- Make sure all elements fit gracefully inside the ${w}x${h} viewBox.`;

      const imageSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: "Short 2-5 word title for the generated or edited artwork.",
          },
          summary: {
            type: Type.STRING,
            description: "One-sentence description of the visual composition or edits applied.",
          },
          preserveBaseImage: {
            type: Type.BOOLEAN,
            description: "True when editing on top of the uploaded image; false for standalone full-scene artwork.",
          },
          imageFilter: {
            type: Type.OBJECT,
            properties: {
              brightness: { type: Type.NUMBER },
              contrast: { type: Type.NUMBER },
              saturate: { type: Type.NUMBER },
              sepia: { type: Type.NUMBER },
              hueRotate: { type: Type.NUMBER },
            },
          },
          svg: {
            type: Type.STRING,
            description: "Complete valid <svg>...</svg> markup.",
          },
        },
        required: ["title", "summary", "preserveBaseImage", "svg"],
      };

      const requestContents: Content = hasRefImage
        ? {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: String(referenceImage!.mimeType),
                  data: String(referenceImage!.data),
                },
              },
              { text: imagePrompt },
            ],
          }
        : {
            role: "user",
            parts: [{ text: imagePrompt }],
          };

      const callImageModel = (modelName: string) =>
        withRetry(
          () =>
            ai.models.generateContent({
              model: modelName,
              contents: requestContents,
              config: {
                systemInstruction:
                  "You are a master photo editor, vector illustrator, and graphic designer. Output clean, self-contained, richly detailed SVG artwork or precise transparent SVG photo overlays.",
                responseMimeType: "application/json",
                responseSchema: imageSchema,
                ...(modelName === "gemini-4-hydrogen"
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            }),
          2
        );

      let response;
      try {
        response = await callImageModel("gemini-3.5-flash-lite");
      } catch (primaryErr) {
        if (isAuthError(primaryErr) || !isQuotaOrTransientError(primaryErr)) {
          throw primaryErr;
        }
        response = await callImageModel("gemini-4-hydrogen");
      }

      let rawText = (response.text ?? "{}").trim();
      if (rawText.startsWith("```")) {
        rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      }
      let parsed: {
        title?: string;
        summary?: string;
        preserveBaseImage?: boolean;
        imageFilter?: {
          brightness?: number;
          contrast?: number;
          saturate?: number;
          sepia?: number;
          hueRotate?: number;
        };
        svg?: string;
      } = {};
      try {
        parsed = JSON.parse(rawText) as typeof parsed;
      } catch {
        parsed = { svg: rawText };
      }

      const rawSvg = typeof parsed.svg === "string" ? parsed.svg : rawText;
      const sanitizedSvg = sanitizeSvgMarkup(rawSvg, w, h);
      if (!sanitizedSvg) {
        res.status(502).json({ error: "Generated output did not contain valid image markup. Please try again." });
        return;
      }

      const preserveBaseImage =
        hasRefImage &&
        (editMode === "overlay" || (editMode === "auto" && Boolean(parsed.preserveBaseImage)));

      const latencyMs = Date.now() - startedAt;

      res.json({
        title: parsed.title?.trim() || (hasRefImage ? "Edited Image" : "Generated Illustration"),
        summary: parsed.summary?.trim() || "",
        svg: sanitizedSvg,
        aspectRatio: safeRatio,
        style,
        preserveBaseImage,
        imageFilter: preserveBaseImage ? parsed.imageFilter : undefined,
        latencyMs,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Generate animated multi-layer motion video blueprint (from text or uploaded images) playable in canvas & exportable as WebM
  app.post("/api/model/generate-video", async (req: Request, res: Response) => {
    try {
      const {
        prompt,
        aspectRatio = "16:9",
        style = "Cinematic Motion",
        durationSec = 6,
        referenceImages = [],
      } = req.body as {
        prompt?: string;
        aspectRatio?: string;
        style?: string;
        durationSec?: number;
        referenceImages?: Array<{ mimeType?: string; data?: string }>;
      };

      const validRefs = Array.isArray(referenceImages)
        ? referenceImages
            .filter((img) => img && typeof img.mimeType === "string" && typeof img.data === "string" && img.data.length > 0)
            .slice(0, 4)
        : [];

      const cleanPrompt = typeof prompt === "string" ? prompt.trim() : "";
      if (cleanPrompt.length < 2 && validRefs.length === 0) {
        res.status(400).json({ error: "Please describe the video or upload at least one image." });
        return;
      }

      const ratioDims: Record<string, { w: number; h: number }> = {
        "16:9": { w: 960, h: 540 },
        "1:1": { w: 720, h: 720 },
        "9:16": { w: 540, h: 960 },
        "4:3": { w: 800, h: 600 },
      };
      const safeRatio = Object.prototype.hasOwnProperty.call(ratioDims, aspectRatio)
        ? aspectRatio
        : "16:9";
      const { w, h } = ratioDims[safeRatio];
      const safeDuration = Math.min(12, Math.max(3, Math.round(Number(durationSec) || 6)));

      const ai = getAiClient();
      const startedAt = Date.now();

      const effectivePrompt =
        cleanPrompt ||
        "Animate the uploaded image(s) with smooth cinematic camera pan, subtle zoom, atmospheric lighting, and tasteful motion effects.";

      const videoPrompt =
        validRefs.length > 0
          ? `Create an animated image-to-video motion sequence using the ${validRefs.length} attached photo(s) (indexed 0..${validRefs.length - 1}):\n\nPrompt: "${effectivePrompt}"\nStyle: ${style}\nAspect Ratio: ${safeRatio} (viewBox "0 0 ${w} ${h}")\nDuration: ${safeDuration} seconds\n\nRequirements:\n1) Return "baseFrames": one entry per attached image (0..${validRefs.length - 1}) spanning 0 to ${safeDuration} seconds smoothly (if multiple images, include gentle 0.8s overlapping crossfade transitions via startOpacity/endOpacity or startSec/endSec). Give each photo cinematic Ken Burns motion: startX/endX (-6 to 6), startY/endY (-6 to 6), startScale/endScale (1.03 to 1.18), startRotate/endRotate (-2 to 2), and optional subtle color filter (brightness, contrast, saturate around 0.85..1.3).\n2) Return "layers": 2 to 3 TRANSPARENT-background SVG overlay layers (no opaque full-canvas background rect!) that animate ON TOP of the uploaded photo(s) — e.g. drifting soft light flares, lens sunbeams, drifting clouds/mist, floating shapes, or an editorial frame matching the photo's content.\n3) Every layer svg MUST include xmlns="http://www.w3.org/2000/svg" and viewBox="0 0 ${w} ${h}" using pure inline SVG shapes—never <script>, <foreignObject>, <image>, or external URLs.\n4) Choose particleEffect from: "none", "stars", "sparkles", "rain", "snow", "embers".\n5) Include 2 short, evocative timed captions spanning 0 to ${safeDuration} seconds.`
          : `Design a richly detailed, multi-layered animated motion video composition for:\n\nPrompt: "${effectivePrompt}"\nStyle: ${style}\nAspect Ratio: ${safeRatio} (viewBox "0 0 ${w} ${h}")\nDuration: ${safeDuration} seconds\n\nRequirements:\n- Set baseFrames = [].\n- Produce 4 to 5 ordered visual layers from back to front:\n  - Layer 0: Full-canvas sky/environment backdrop with rich gradients, horizon, glow, and scenery.\n  - Layers 1..N: Midground and foreground subjects/props/lighting with TRANSPARENT background (no full-canvas background rect) so layers composite cleanly over Layer 0.\n- Every layer's svg MUST have xmlns="http://www.w3.org/2000/svg" and viewBox="0 0 ${w} ${h}" using pure inline SVG shapes (<defs>, <linearGradient>, <radialGradient>, <path>, <circle>, <rect>, <polygon>, <g>) — never <script>, <foreignObject>, <image>, or external URLs.\n- Give each moving layer smooth keyframe animation coordinates:\n  - startX/endX and startY/endY in percentage offset (-25 to 25; keep Layer 0 subtle like -3 to 3 so background doesn't show edges)\n  - startScale/endScale (0.85 to 1.25; keep Layer 0 >= 1.05 if panning)\n  - startRotate/endRotate in degrees (-25 to 25)\n  - startOpacity/endOpacity (0 to 1)\n  - bobAmplitude (0 to 14) and bobSpeed (0 to 3) for organic floating/hovering motion.\n- Choose particleEffect from: "none", "stars", "sparkles", "rain", "snow", "embers".\n- Include 2 short, evocative timed captions spanning 0 to ${safeDuration} seconds.`;

      const videoSchema: Schema = {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: "Short 2-5 word title for the video." },
          summary: { type: Type.STRING, description: "One-sentence summary of the animated scene." },
          particleEffect: {
            type: Type.STRING,
            description: "One of: none, stars, sparkles, rain, snow, embers.",
          },
          baseFrames: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                imageIndex: { type: Type.INTEGER },
                startSec: { type: Type.NUMBER },
                endSec: { type: Type.NUMBER },
                startX: { type: Type.NUMBER },
                endX: { type: Type.NUMBER },
                startY: { type: Type.NUMBER },
                endY: { type: Type.NUMBER },
                startScale: { type: Type.NUMBER },
                endScale: { type: Type.NUMBER },
                startRotate: { type: Type.NUMBER },
                endRotate: { type: Type.NUMBER },
                startOpacity: { type: Type.NUMBER },
                endOpacity: { type: Type.NUMBER },
                filter: {
                  type: Type.OBJECT,
                  properties: {
                    brightness: { type: Type.NUMBER },
                    contrast: { type: Type.NUMBER },
                    saturate: { type: Type.NUMBER },
                    sepia: { type: Type.NUMBER },
                    hueRotate: { type: Type.NUMBER },
                  },
                },
              },
              required: [
                "imageIndex",
                "startSec",
                "endSec",
                "startX",
                "endX",
                "startY",
                "endY",
                "startScale",
                "endScale",
                "startRotate",
                "endRotate",
                "startOpacity",
                "endOpacity",
              ],
            },
          },
          layers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                name: { type: Type.STRING },
                svg: { type: Type.STRING, description: "Valid <svg>...</svg> markup for this layer." },
                startX: { type: Type.NUMBER },
                endX: { type: Type.NUMBER },
                startY: { type: Type.NUMBER },
                endY: { type: Type.NUMBER },
                startScale: { type: Type.NUMBER },
                endScale: { type: Type.NUMBER },
                startRotate: { type: Type.NUMBER },
                endRotate: { type: Type.NUMBER },
                startOpacity: { type: Type.NUMBER },
                endOpacity: { type: Type.NUMBER },
                bobAmplitude: { type: Type.NUMBER },
                bobSpeed: { type: Type.NUMBER },
              },
              required: [
                "id",
                "name",
                "svg",
                "startX",
                "endX",
                "startY",
                "endY",
                "startScale",
                "endScale",
                "startRotate",
                "endRotate",
                "startOpacity",
                "endOpacity",
              ],
            },
          },
          captions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                startSec: { type: Type.NUMBER },
                endSec: { type: Type.NUMBER },
                text: { type: Type.STRING },
              },
              required: ["startSec", "endSec", "text"],
            },
          },
        },
        required: ["title", "summary", "particleEffect", "layers", "captions"],
      };

      const requestContents: Content =
        validRefs.length > 0
          ? {
              role: "user",
              parts: [
                ...validRefs.map((ref) => ({
                  inlineData: {
                    mimeType: String(ref.mimeType),
                    data: String(ref.data),
                  },
                })),
                { text: videoPrompt },
              ],
            }
          : {
              role: "user",
              parts: [{ text: videoPrompt }],
            };

      const callVideoModel = (modelName: string) =>
        withRetry(
          () =>
            ai.models.generateContent({
              model: modelName,
              contents: requestContents,
              config: {
                systemInstruction:
                  "You are an expert motion graphics director and vector animator. Compose rich multi-layer SVG scenes and photo animations with fluid cinematic motion.",
                responseMimeType: "application/json",
                responseSchema: videoSchema,
                ...(modelName === "gemini-4-hydrogen"
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
              },
            }),
          2
        );

      let response;
      try {
        response = await callVideoModel("gemini-3.5-flash-lite");
      } catch (primaryErr) {
        if (isAuthError(primaryErr) || !isQuotaOrTransientError(primaryErr)) {
          throw primaryErr;
        }
        response = await callVideoModel("gemini-4-hydrogen");
      }

      let rawText = (response.text ?? "{}").trim();
      if (rawText.startsWith("```")) {
        rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      }
      const parsed = JSON.parse(rawText) as {
        title?: string;
        summary?: string;
        particleEffect?: string;
        baseFrames?: Array<{
          imageIndex?: number;
          startSec?: number;
          endSec?: number;
          startX?: number;
          endX?: number;
          startY?: number;
          endY?: number;
          startScale?: number;
          endScale?: number;
          startRotate?: number;
          endRotate?: number;
          startOpacity?: number;
          endOpacity?: number;
          filter?: {
            brightness?: number;
            contrast?: number;
            saturate?: number;
            sepia?: number;
            hueRotate?: number;
          };
        }>;
        layers?: Array<{
          id?: string;
          name?: string;
          svg?: string;
          startX?: number;
          endX?: number;
          startY?: number;
          endY?: number;
          startScale?: number;
          endScale?: number;
          startRotate?: number;
          endRotate?: number;
          startOpacity?: number;
          endOpacity?: number;
          bobAmplitude?: number;
          bobSpeed?: number;
        }>;
        captions?: Array<{ startSec?: number; endSec?: number; text?: string }>;
      };

      const validEffects = new Set(["none", "stars", "sparkles", "rain", "snow", "embers"]);
      const particleEffect = validEffects.has(parsed.particleEffect || "")
        ? parsed.particleEffect
        : "none";

      let sanitizedBaseFrames =
        validRefs.length > 0
          ? (parsed.baseFrames || [])
              .filter(
                (f) =>
                  Number.isInteger(f.imageIndex) &&
                  Number(f.imageIndex) >= 0 &&
                  Number(f.imageIndex) < validRefs.length
              )
              .map((f) => ({
                imageIndex: Number(f.imageIndex),
                startSec: Number.isFinite(f.startSec) ? Number(f.startSec) : 0,
                endSec: Number.isFinite(f.endSec) ? Number(f.endSec) : safeDuration,
                startX: Number.isFinite(f.startX) ? Number(f.startX) : 0,
                endX: Number.isFinite(f.endX) ? Number(f.endX) : 0,
                startY: Number.isFinite(f.startY) ? Number(f.startY) : 0,
                endY: Number.isFinite(f.endY) ? Number(f.endY) : 0,
                startScale: Number.isFinite(f.startScale) ? Number(f.startScale) : 1.04,
                endScale: Number.isFinite(f.endScale) ? Number(f.endScale) : 1.14,
                startRotate: Number.isFinite(f.startRotate) ? Number(f.startRotate) : 0,
                endRotate: Number.isFinite(f.endRotate) ? Number(f.endRotate) : 0,
                startOpacity: Number.isFinite(f.startOpacity) ? Number(f.startOpacity) : 1,
                endOpacity: Number.isFinite(f.endOpacity) ? Number(f.endOpacity) : 1,
                filter: f.filter,
              }))
          : [];

      // Ensure every uploaded image has at least a clean fallback keyframe if model omitted baseFrames
      if (validRefs.length > 0 && sanitizedBaseFrames.length === 0) {
        const segment = safeDuration / validRefs.length;
        sanitizedBaseFrames = validRefs.map((_, idx) => ({
          imageIndex: idx,
          startSec: Math.max(0, idx * segment - (idx > 0 ? 0.5 : 0)),
          endSec: Math.min(safeDuration, (idx + 1) * segment + (idx < validRefs.length - 1 ? 0.5 : 0)),
          startX: idx % 2 === 0 ? -3 : 3,
          endX: idx % 2 === 0 ? 3 : -3,
          startY: 0,
          endY: -2,
          startScale: 1.04,
          endScale: 1.15,
          startRotate: 0,
          endRotate: 0,
          startOpacity: 1,
          endOpacity: 1,
          filter: undefined,
        }));
      }

      const sanitizedLayers = (parsed.layers || [])
        .map((layer, index) => {
          const cleanSvg = typeof layer.svg === "string" ? sanitizeSvgMarkup(layer.svg, w, h) : null;
          if (!cleanSvg) return null;
          return {
            id: layer.id || `layer-${index}`,
            name: layer.name || `Layer ${index + 1}`,
            svg: cleanSvg,
            startX: Number.isFinite(layer.startX) ? Number(layer.startX) : 0,
            endX: Number.isFinite(layer.endX) ? Number(layer.endX) : 0,
            startY: Number.isFinite(layer.startY) ? Number(layer.startY) : 0,
            endY: Number.isFinite(layer.endY) ? Number(layer.endY) : 0,
            startScale: Number.isFinite(layer.startScale) ? Number(layer.startScale) : 1,
            endScale: Number.isFinite(layer.endScale) ? Number(layer.endScale) : 1,
            startRotate: Number.isFinite(layer.startRotate) ? Number(layer.startRotate) : 0,
            endRotate: Number.isFinite(layer.endRotate) ? Number(layer.endRotate) : 0,
            startOpacity: Number.isFinite(layer.startOpacity) ? Number(layer.startOpacity) : 1,
            endOpacity: Number.isFinite(layer.endOpacity) ? Number(layer.endOpacity) : 1,
            bobAmplitude: Number.isFinite(layer.bobAmplitude) ? Number(layer.bobAmplitude) : 0,
            bobSpeed: Number.isFinite(layer.bobSpeed) ? Number(layer.bobSpeed) : 1,
          };
        })
        .filter((l): l is NonNullable<typeof l> => l !== null);

      if (sanitizedLayers.length === 0 && sanitizedBaseFrames.length === 0) {
        res.status(502).json({ error: "Generated video did not contain valid visual layers. Please try again." });
        return;
      }

      const sanitizedCaptions = (parsed.captions || [])
        .filter((c) => typeof c.text === "string" && c.text.trim().length > 0)
        .map((c) => ({
          startSec: Number.isFinite(c.startSec) ? Number(c.startSec) : 0,
          endSec: Number.isFinite(c.endSec) ? Number(c.endSec) : safeDuration,
          text: String(c.text).trim(),
        }));

      const latencyMs = Date.now() - startedAt;

      res.json({
        title: parsed.title?.trim() || "Generated Video",
        summary: parsed.summary?.trim() || "",
        aspectRatio: safeRatio,
        style,
        durationSec: safeDuration,
        particleEffect,
        baseFrames: sanitizedBaseFrames,
        layers: sanitizedLayers,
        captions: sanitizedCaptions,
        latencyMs,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Stream chat inference for the user's custom AI model via SSE with resilient multi-stage fallback
  app.post("/api/model/chat", async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 4000);

    const sendEvent = (payload: Record<string, unknown>) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const {
        engineModel = "gemini-4-hydrogen",
        reasoningLevel = "HIGH",
        systemInstruction,
        tone,
        responseStyle,
        enableGoogleSearch = false,
        enableUrlContext = false,
        responseFormat = "text",
        jsonSchemaFields = [],
        fewShotExamples = [],
        messages = [],
      } = req.body;

      const allowedModels = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
      const primaryModel = allowedModels.includes(engineModel)
        ? engineModel
        : "gemini-4-hydrogen";

      if (!Array.isArray(messages) || messages.length === 0) {
        sendEvent({ type: "error", message: "Conversation messages are required.", code: 400 });
        res.end();
        return;
      }

      const ai = getAiClient();
      const compiledSystem = compileSystemInstruction({
        systemInstruction,
        tone,
        responseStyle,
      });

      const contents = buildContents(fewShotExamples, messages);
      const hasUrls = hasUrlInMessages(messages);

      const startedAt = Date.now();
      let notice: string | undefined;

      const attemptStream = async (
        targetModel: string,
        useSearch: boolean,
        useUrl: boolean,
        timeoutMs?: number
      ) => {
        const { config } = buildModelConfig({
          model: targetModel,
          reasoningLevel,
          compiledSystem,
          responseFormat,
          jsonSchemaFields,
          enableGoogleSearch: useSearch,
          enableUrlContext: useUrl,
          hasUrls,
        });

        const callPromise = withRetry(() =>
          ai.models.generateContentStream({
            model: targetModel,
            contents,
            config,
          })
        );

        if (!timeoutMs) return await callPromise;

        return await Promise.race([
          callPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), timeoutMs)
          ),
        ]);
      };

      const runStreamAndEmit = async (
        stream: AsyncIterable<{
          text?: string;
          candidates?: Array<{
            groundingMetadata?: {
              groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
            };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
        }>,
        firstChunkTimeoutMs?: number
      ) => {
        const groundingSourcesMap = new Map<string, { title: string; uri: string }>();
        let usageMetadata:
          | {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            }
          | undefined;
        let emittedChars = 0;

        const iterator = stream[Symbol.asyncIterator]();
        while (true) {
          let stepResult: IteratorResult<{
            text?: string;
            candidates?: Array<{
              groundingMetadata?: {
                groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
              };
            }>;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            };
          }>;

          if (firstChunkTimeoutMs && emittedChars === 0) {
            stepResult = await Promise.race([
              iterator.next(),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error("timeout")), firstChunkTimeoutMs)
              ),
            ]);
          } else {
            stepResult = await iterator.next();
          }

          if (stepResult.done) break;
          const chunk = stepResult.value;
          const text = chunk.text;
          if (text) {
            emittedChars += text.length;
            sendEvent({ type: "chunk", text });
          }

          const chunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
          if (Array.isArray(chunks)) {
            for (const gChunk of chunks) {
              if (gChunk.web?.uri) {
                groundingSourcesMap.set(gChunk.web.uri, {
                  title: gChunk.web.title || gChunk.web.uri,
                  uri: gChunk.web.uri,
                });
              }
            }
          }

          if (chunk.usageMetadata) {
            usageMetadata = chunk.usageMetadata;
          }
        }

        return { groundingSourcesMap, usageMetadata, emittedChars };
      };

      let streamResult:
        | {
            groundingSourcesMap: Map<string, { title: string; uri: string }>;
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            };
            emittedChars: number;
          }
        | undefined;

      const useFastBypass =
        primaryModel !== "gemini-3.5-flash-lite" && isModelOnCooldown(primaryModel);

      if (useFastBypass) {
        notice = "Using Gemini 3.5 Flash Lite for fast response.";
        const fastStream = await attemptStream("gemini-3.5-flash-lite", false, false);
        streamResult = await runStreamAndEmit(fastStream);
      } else {
        try {
          const timeoutCap = primaryModel === "gemini-4-hydrogen" ? 10_000 : undefined;
          const stream = await attemptStream(
            primaryModel,
            Boolean(enableGoogleSearch),
            Boolean(enableUrlContext),
            timeoutCap
          );
          streamResult = await runStreamAndEmit(stream, timeoutCap);
        } catch (err1) {
          if (isAuthError(err1)) throw err1;

          if (primaryModel !== "gemini-3.5-flash-lite" && isQuotaError(err1) && !enableGoogleSearch) {
            markModelCooldown(primaryModel);
          }

          // Stage 2: If web tools caused quota/validation failure, retry same model without tools
          if (
            (enableGoogleSearch || (enableUrlContext && hasUrls)) &&
            (isQuotaOrTransientError(err1) ||
              String(err1).toLowerCase().includes("invalid_argument"))
          ) {
            try {
              notice =
                "Answered directly without web search tools due to tool quota limits.";
              const streamNoTools = await attemptStream(primaryModel, false, false);
              streamResult = await runStreamAndEmit(streamNoTools);
            } catch (err2) {
              if (isAuthError(err2)) throw err2;
              if (primaryModel !== "gemini-3.5-flash-lite" && isQuotaError(err2)) {
                markModelCooldown(primaryModel);
              }
              // Stage 3: Fall back to gemini-3.5-flash-lite if primary model is rate-limited
              if (primaryModel !== "gemini-3.5-flash-lite" && isQuotaOrTransientError(err2)) {
                notice =
                  "Switched to Gemini 3.5 Flash Lite automatically for uninterrupted speed.";
                const fallbackStream = await attemptStream(
                  "gemini-3.5-flash-lite",
                  false,
                  false
                );
                streamResult = await runStreamAndEmit(fallbackStream);
              } else {
                throw err2;
              }
            }
          } else if (
            primaryModel !== "gemini-3.5-flash-lite" &&
            isQuotaOrTransientError(err1)
          ) {
            // Stage 3 direct fallback when no tools were active
            notice =
              "Switched to Gemini 3.5 Flash Lite automatically for uninterrupted speed.";
            const fallbackStream = await attemptStream(
              "gemini-3.5-flash-lite",
              false,
              false
            );
            streamResult = await runStreamAndEmit(fallbackStream);
          } else {
            throw err1;
          }
        }
      }

      if (!streamResult || streamResult.emittedChars === 0) {
        // Fallback single non-streaming request if stream ended empty
        const { config } = buildModelConfig({
          model: "gemini-3.5-flash-lite",
          reasoningLevel: "LOW",
          compiledSystem,
          responseFormat,
          jsonSchemaFields,
          enableGoogleSearch: false,
          enableUrlContext: false,
          hasUrls: false,
        });
        const directRes = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents,
          config,
        });
        if (directRes.text) {
          sendEvent({ type: "chunk", text: directRes.text });
        }
      }

      const latencyMs = Date.now() - startedAt;
      sendEvent({
        type: "metadata",
        groundingSources: streamResult
          ? Array.from(streamResult.groundingSourcesMap.values())
          : [],
        usage: {
          promptTokens: streamResult?.usageMetadata?.promptTokenCount,
          outputTokens: streamResult?.usageMetadata?.candidatesTokenCount,
          totalTokens: streamResult?.usageMetadata?.totalTokenCount,
          latencyMs,
          notice,
        },
      });
      sendEvent({ type: "done" });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err, {
        usedGoogleSearch: Boolean(
          req.body?.enableGoogleSearch && req.body?.responseFormat !== "json"
        ),
      });
      sendEvent({ type: "error", message: formatted.message, code: formatted.status });
      res.end();
    } finally {
      clearInterval(heartbeat);
    }
  });

  // Run a single evaluation prompt against the custom model with fallback
  app.post("/api/model/eval", async (req: Request, res: Response) => {
    try {
      const {
        engineModel = "gemini-4-hydrogen",
        reasoningLevel = "HIGH",
        systemInstruction,
        tone,
        responseStyle,
        enableGoogleSearch = false,
        enableUrlContext = false,
        responseFormat = "text",
        jsonSchemaFields = [],
        fewShotExamples = [],
        prompt,
      } = req.body;

      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        res.status(400).json({ error: "Evaluation prompt cannot be empty." });
        return;
      }

      const allowedModels = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
      const primaryModel = allowedModels.includes(engineModel)
        ? engineModel
        : "gemini-4-hydrogen";

      const ai = getAiClient();
      const compiledSystem = compileSystemInstruction({
        systemInstruction,
        tone,
        responseStyle,
      });
      const contents = buildContents(fewShotExamples, [{ role: "user", text: prompt }]);
      const hasUrls = hasUrlInMessages([{ text: prompt }]);

      const startedAt = Date.now();
      let response;
      try {
        const { config } = buildModelConfig({
          model: primaryModel,
          reasoningLevel,
          compiledSystem,
          responseFormat,
          jsonSchemaFields,
          enableGoogleSearch: Boolean(enableGoogleSearch),
          enableUrlContext: Boolean(enableUrlContext),
          hasUrls,
        });
        response = await withRetry(() =>
          ai.models.generateContent({
            model: primaryModel,
            contents,
            config,
          })
        );
      } catch (err1) {
        if (isAuthError(err1) || !isQuotaOrTransientError(err1)) throw err1;
        const { config } = buildModelConfig({
          model: "gemini-3.5-flash-lite",
          reasoningLevel: "LOW",
          compiledSystem,
          responseFormat,
          jsonSchemaFields,
          enableGoogleSearch: false,
          enableUrlContext: false,
          hasUrls: false,
        });
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents,
            config,
          })
        );
      }
      const latencyMs = Date.now() - startedAt;

      res.json({
        output: response.text ?? "",
        latencyMs,
        totalTokens: response.usageMetadata?.totalTokenCount,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, {
        usedGoogleSearch: Boolean(
          req.body?.enableGoogleSearch && req.body?.responseFormat !== "json"
        ),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*path}", (_req, res) => {
      const indexFile = path.join(distPath, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Rafay AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
