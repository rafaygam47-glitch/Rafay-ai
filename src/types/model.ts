export type EngineModelId = 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

export type ReasoningLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export type ResponseFormat = 'text' | 'json';

export type SchemaFieldType = 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY';

export interface JsonSchemaField {
  id: string;
  name: string;
  type: SchemaFieldType;
  description: string;
}

export interface FewShotExample {
  id: string;
  user: string;
  assistant: string;
}

export interface CustomModelConfig {
  id: string;
  name: string;
  category: string;
  description: string;
  engineModel: EngineModelId;
  reasoningLevel: ReasoningLevel;
  systemInstruction: string;
  tone: string;
  responseStyle: string;
  enableGoogleSearch: boolean;
  enableUrlContext: boolean;
  responseFormat: ResponseFormat;
  jsonSchemaFields: JsonSchemaField[];
  fewShotExamples: FewShotExample[];
  starterPrompts: string[];
  updatedAt: string;
  isPreset?: boolean;
}

export interface AttachmentPart {
  id: string;
  name: string;
  mimeType: string;
  data: string; // base64 without data URL prefix
  size: number;
  previewUrl?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface UsageMetrics {
  promptTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  latencyMs?: number;
  notice?: string;
}

export interface ImageFilterConfig {
  brightness?: number;
  contrast?: number;
  saturate?: number;
  sepia?: number;
  hueRotate?: number;
}

export interface GeneratedImageData {
  title: string;
  svg: string;
  aspectRatio: '1:1' | '16:9' | '4:3' | '9:16';
  style: string;
  baseImageUrl?: string;
  imageFilter?: ImageFilterConfig;
}

export interface GeneratedImageItem extends GeneratedImageData {
  id: string;
  prompt: string;
  createdAt: string;
}

export interface GeneratedVideoLayer {
  id: string;
  name: string;
  svg: string;
  startX: number;
  endX: number;
  startY: number;
  endY: number;
  startScale: number;
  endScale: number;
  startRotate: number;
  endRotate: number;
  startOpacity: number;
  endOpacity: number;
  bobAmplitude?: number;
  bobSpeed?: number;
}

export interface GeneratedVideoBaseFrame {
  imageIndex: number;
  imageUrl?: string;
  startSec: number;
  endSec: number;
  startX: number;
  endX: number;
  startY: number;
  endY: number;
  startScale: number;
  endScale: number;
  startRotate: number;
  endRotate: number;
  startOpacity: number;
  endOpacity: number;
  filter?: ImageFilterConfig;
}

export interface GeneratedVideoCaption {
  startSec: number;
  endSec: number;
  text: string;
}

export interface GeneratedVideoData {
  title: string;
  summary: string;
  aspectRatio: '16:9' | '1:1' | '9:16' | '4:3';
  style: string;
  durationSec: number;
  particleEffect: 'none' | 'stars' | 'sparkles' | 'rain' | 'snow' | 'embers';
  baseFrames?: GeneratedVideoBaseFrame[];
  layers: GeneratedVideoLayer[];
  captions: GeneratedVideoCaption[];
}

export interface GeneratedVideoItem extends GeneratedVideoData {
  id: string;
  prompt: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  attachments?: AttachmentPart[];
  groundingSources?: GroundingSource[];
  generatedImage?: GeneratedImageData;
  generatedVideo?: GeneratedVideoData;
  usage?: UsageMetrics;
  timestamp: string;
  isError?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  modelId: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface EvalCase {
  id: string;
  label: string;
  prompt: string;
  expectedCriteria: string;
  output?: string;
  latencyMs?: number;
  totalTokens?: number;
  status: 'idle' | 'running' | 'completed' | 'error';
  error?: string;
}
