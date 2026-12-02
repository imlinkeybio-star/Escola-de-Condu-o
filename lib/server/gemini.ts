import { GoogleGenAI, Type } from '@google/genai';
import {
  LanguageCode,
  LANGUAGE_META_MAP,
  normalizeLanguageCode,
} from '@/lib/i18n/types';
import {
  GeneratedQuestionRaw,
  VALID_SIGN_TYPES,
  validateGeneratedQuestionsPayload,
} from './openai';

export type { GeneratedQuestionRaw };

const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const TEXT_FALLBACK_MODELS = [
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
] as const;

function getAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'O serviço de inteligência artificial (Gemini) ainda não está configurado no servidor.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ANGOLA_TRAFFIC_THEMES = [
  'Sinalização vertical de perigo, proibição e obrigação segundo o Regulamento de Sinalização de Trânsito em Angola',
  'Regras de prioridade em cruzamentos, entroncamentos, rotundas e veículos prioritários (Decreto-Lei n.º 5/08)',
  'Limites de velocidade dentro e fora das localidades, vias rápidas e condução defensiva em Angola',
  'Manobras de ultrapassagem, mudança de direção, inversão de marcha e cedência de passagem a peões nas passadeiras',
  'Paragem, estacionamento, iluminação obrigatória, triângulo de pré-sinalização e colete refletor',
  'Documentação obrigatória do condutor e do veículo (Carta de Condução, Livrete, Seguro Obrigatório, inspeção e normas da DTSER / Viação e Trânsito)',
  'Álcool, fadiga, uso do cinto de segurança, transporte de menores, uso do telemóvel e responsabilidade rodoviária',
  'Condições adversas (chuva intensa, piso escorregadio, nevoeiro, obras na via) e distância de segurança',
  'Primeiros socorros em sinistros rodoviários e sinalização do local do acidente em Angola',
  'Manutenção preventiva, travões, pneus, luzes e segurança mecânica básica',
];

function shufflePickThemes(seedSource: string): string[] {
  let hash = 0;
  for (let i = 0; i < seedSource.length; i++) {
    hash = (hash * 31 + seedSource.charCodeAt(i)) >>> 0;
  }
  const pool = [...ANGOLA_TRAFFIC_THEMES];
  for (let i = pool.length - 1; i > 0; i--) {
    hash = (hash * 1664525 + 1013904223) >>> 0;
    const j = hash % (i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, 5);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /503|429|unavailable|high demand|overloaded|resource_exhausted|timeout|fetch failed|econnreset/i.test(
    msg
  );
}

export async function generateAngolaDrivingQuestions(params: {
  count: number;
  difficulty: string;
  category: string;
  roomTitle: string;
  playerSeed?: string;
  language?: LanguageCode;
  previousQuestionPrompts?: string[];
}): Promise<{ questions: GeneratedQuestionRaw[]; model: string }> {
  const ai = getAIClient();
  const count = Math.min(Math.max(Math.round(params.count), 1), 25);
  const seed = params.playerSeed || `${Date.now()}_${Math.random()}`;
  const selectedThemes = shufflePickThemes(seed);
  const langCode = normalizeLanguageCode(params.language);
  const langMeta = LANGUAGE_META_MAP[langCode];
  const prevPrompts = Array.isArray(params.previousQuestionPrompts)
    ? params.previousQuestionPrompts
        .map((p) => String(p ?? '').trim().slice(0, 140))
        .filter(Boolean)
        .slice(0, 25)
    : [];

  const exclusionBlock =
    prevPrompts.length > 0
      ? `\nDO NOT REPEAT OR CLOSELY PARAPHRASE ANY OF THESE PREVIOUSLY PLAYED QUESTIONS IN THIS ROOM:\n- ${prevPrompts.join('\n- ')}`
      : '';

  const systemInstruction = `You are an official driving examiner in Angola for the platform ESCOLA DE CONDUÇÃO LIVE.
Generate a JSON array of EXACTLY ${count} original, randomized driving theory exam questions written STRICTLY in ${langMeta.aiLanguageName} (${langMeta.bcp47}).
Every visible text field ("questionText", all 4 "options", "explanation", "legalReference", and "category") MUST be written naturally, clearly, and accurately in ${langMeta.aiLanguageName}.

STRICT LEGAL ACCURACY RULES (ANGOLA HIGHWAY CODE):
1. Base all legal facts exclusively on Angolan road traffic legislation and the Angola Highway Code (Decreto-Lei n.º 5/08, Traffic Signs Regulation, DTSER / Viação e Trânsito rules, and the Vienna Convention applicable in Angola).
2. NEVER invent exact article numbers, fine amounts in Kwanzas, or numerical thresholds unless 100% certain. Cite the applicable principle or statute in ${langMeta.aiLanguageName} (referencing Decree-Law No. 5/08 / Angola Highway Code appropriately).
3. Each question must have:
   - "questionText": clear scenario/question (15 to 420 chars).
   - "options": array of EXACTLY 4 completely distinct, realistic options without prefixes (no A/B/C/D), max 160 chars each.
   - "correctIndex": integer 0, 1, 2, or 3 pointing to the 1 unambiguous correct answer.
   - "explanation": complete educational explanation (20 to 800 chars).
   - "legalReference": verifiable Angolan legal reference (5 to 200 chars).
   - "category": thematic category label in ${langMeta.aiLanguageName} (3 to 60 chars).
   - "signType": exact canonical identifier from [${VALID_SIGN_TYPES.join(', ')}] (do NOT translate signType). Use a specific sign whenever the question involves traffic signage or a related maneuver, or "none" for purely theoretical questions.
4. Maximize variety across urban roads, roundabouts, national highways, rain, and night driving in Angola, and make all scenarios fresh and distinct from previous rounds.`;

  const prompt = `Unique random session: ${seed}.
Target output language: ${langMeta.aiLanguageName} (${langMeta.bcp47}).
Create ${count} fresh, non-repeating questions for room "${params.roomTitle}".
Difficulty level: ${params.difficulty}.
Primary requested category: ${params.category}.
Priority subtopics for this random round:
- ${selectedThemes.join('\n- ')}${exclusionBlock}
If a specific category is requested (other than Geral), focus most questions on that topic while keeping original scenarios.`;

  const schema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        questionText: {
          type: Type.STRING,
          description: `Clear question prompt written in ${langMeta.aiLanguageName}.`,
        },
        options: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: `Exactly 4 short, distinct, realistic answer choices in ${langMeta.aiLanguageName}.`,
        },
        correctIndex: {
          type: Type.INTEGER,
          description: 'Zero-based index of the correct answer (0, 1, 2, or 3).',
        },
        explanation: {
          type: Type.STRING,
          description: `Clear educational explanation based on Angola Highway Code in ${langMeta.aiLanguageName}.`,
        },
        legalReference: {
          type: Type.STRING,
          description: `Verifiable Angolan legal reference written in ${langMeta.aiLanguageName}.`,
        },
        category: {
          type: Type.STRING,
          description: `Thematic category label in ${langMeta.aiLanguageName}.`,
        },
        signType: {
          type: Type.STRING,
          description: `Canonical visual sign ID from the allowed list: ${VALID_SIGN_TYPES.join(', ')}`,
        },
      },
      required: [
        'questionText',
        'options',
        'correctIndex',
        'explanation',
        'legalReference',
        'category',
        'signType',
      ],
    },
  };

  let lastError: unknown = null;

  // Primary: gemini-4-hydrogen (NO temperature/topP/topK), then Fallback: gemini-3.1-flash-lite
  for (const model of TEXT_FALLBACK_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents:
            attempt === 0
              ? prompt
              : `${prompt}\nIMPORTANT: Return a JSON array with EXACTLY ${count} complete items in ${langMeta.aiLanguageName}, each with 4 distinct non-empty options, integer correctIndex 0..3, and full explanation.`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          lastError = new Error('Resposta vazia do Gemini.');
          continue;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          lastError = new Error('Resposta JSON inválida do Gemini.');
          continue;
        }

        const validated = validateGeneratedQuestionsPayload(
          parsed,
          count,
          params.category
        );
        if (validated.length === count) {
          return { questions: validated, model };
        }
        lastError = new Error(
          `Gemini devolveu ${validated.length} de ${count} perguntas válidas.`
        );
      } catch (err) {
        lastError = err;
        if (attempt === 0 && isTransientGeminiError(err)) {
          await delay(650);
          continue;
        }
        if (isTransientGeminiError(err)) {
          await delay(450);
          break;
        }
      }
    }
  }

  console.error('Gemini question generation failed:', lastError);
  throw new Error(
    'O serviço Gemini está com muita procura neste momento. Tenta novamente dentro de alguns segundos.'
  );
}

async function generateTextWithFallback(params: {
  systemInstruction: string;
  prompt: string;
  jsonMode?: boolean;
}): Promise<string> {
  const ai = getAIClient();
  let lastErr: unknown = null;

  for (const model of TEXT_FALLBACK_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.prompt,
          config: {
            systemInstruction: params.systemInstruction,
            ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        });
        const text = response.text?.trim();
        if (text) return text;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && isTransientGeminiError(err)) {
          await delay(500);
          continue;
        }
        if (isTransientGeminiError(err)) {
          await delay(300);
          break;
        }
      }
    }
  }

  console.error('Gemini text generation failed:', lastErr);
  throw new Error(
    'O serviço Gemini está com muita procura neste momento. Tenta novamente dentro de alguns segundos.'
  );
}

export async function generateCompetitionSummary(params: {
  roomTitle: string;
  winnerName: string;
  winnerScore: number;
  participantCount: number;
  totalQuestions: number;
  topTopics: string[];
  language?: LanguageCode;
}): Promise<string> {
  const langMeta = LANGUAGE_META_MAP[normalizeLanguageCode(params.language)];
  const fallbackSummary = `${params.winnerName} (${params.winnerScore} pts) — ${params.roomTitle}`;

  try {
    const text = await generateTextWithFallback({
      systemInstruction: `You are the official driving examiner of Escola de Condução Live in Angola. Write concisely in ${langMeta.aiLanguageName} (${langMeta.bcp47}).`,
      prompt: `Create a motivating and educational final summary (max 90 words) written strictly in ${langMeta.aiLanguageName} (${langMeta.bcp47}) for the driving quiz competition "${params.roomTitle}".
Winner: ${params.winnerName} with ${params.winnerScore} points.
Participants: ${params.participantCount}. Total questions: ${params.totalQuestions}.
Topics covered: ${params.topTopics.join(', ')}.
Congratulate the podium and reinforce a practical road safety message for Angola.`,
    });
    return (text || fallbackSummary).slice(0, 1800);
  } catch {
    return fallbackSummary;
  }
}

export async function askVirtualExaminer(
  question: string,
  language: LanguageCode = 'pt'
): Promise<string> {
  const langMeta = LANGUAGE_META_MAP[normalizeLanguageCode(language)];
  return await generateTextWithFallback({
    systemInstruction: `You are the Virtual Driving Examiner of Escola de Condução Live in Angola.
Answer students' questions about the Angola Highway Code, road signage, right-of-way priorities, defensive driving, and official exam preparation.
Rules:
- Respond STRICTLY in ${langMeta.aiLanguageName} (${langMeta.bcp47}), clearly, structured, and pedagogically (maximum 200 words).
- Never invent exact article numbers or fine amounts unless verifiably certain; otherwise explain the practical official rule under the Angola Highway Code (Decree-Law No. 5/08).`,
    prompt: question,
  });
}

export async function generateAiBroadcastContent(params: {
  kind: string;
  topic: string;
  language?: LanguageCode;
}): Promise<{ title: string; body: string; suggestedLinkLabel: string }> {
  const langMeta = LANGUAGE_META_MAP[normalizeLanguageCode(params.language)];
  const rawJson = await generateTextWithFallback({
    systemInstruction: `You are the official copywriter for Escola de Condução Live in Angola. Write clearly and engagingly in ${langMeta.aiLanguageName}. Always reply strictly with a JSON object containing keys: "title", "body", "suggestedLinkLabel".`,
    prompt: `Create an announcement/ad STRICTLY in ${langMeta.aiLanguageName} (${langMeta.bcp47}) for the driving school quiz platform Escola de Condução Live (Angola).
Communication type: ${params.kind}
Topic / goal defined by the app owner: ${params.topic}

Rules:
- Short, clear, engaging title in ${langMeta.aiLanguageName} (max 80 characters).
- Informative and persuasive body suitable for driving students in Angola in ${langMeta.aiLanguageName} (max 240 characters).
- Short clickable button label in ${langMeta.aiLanguageName} (max 28 characters).`,
    jsonMode: true,
  });

  let parsed: { title?: string; body?: string; suggestedLinkLabel?: string } = {};
  try {
    parsed = JSON.parse(rawJson) as {
      title?: string;
      body?: string;
      suggestedLinkLabel?: string;
    };
  } catch {
    throw new Error('Não foi possível estruturar o anúncio automático. Tenta novamente.');
  }

  if (!parsed.title || !parsed.body) {
    throw new Error('Não foi possível gerar o conteúdo do anúncio. Tenta novamente.');
  }
  return {
    title: parsed.title.trim().slice(0, 110),
    body: parsed.body.trim().slice(0, 500),
    suggestedLinkLabel: (parsed.suggestedLinkLabel || 'Saber mais').trim().slice(0, 40),
  };
}

const ttsCache = new Map<string, string>();

export async function synthesizeSpeech(
  text: string,
  language: LanguageCode = 'pt'
): Promise<{ audioBase64: string; mimeType: string; provider: string }> {
  const cleanText = text.trim().slice(0, 600);
  if (!cleanText) {
    throw new Error('Texto vazio para síntese de voz.');
  }

  const langCode = normalizeLanguageCode(language);
  const langMeta = LANGUAGE_META_MAP[langCode];
  const cacheKey = `${langCode}::${cleanText}`;

  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return {
      audioBase64: cached,
      mimeType: cached.startsWith('SUQz') || cached.startsWith('//') ? 'audio/mp3' : 'audio/wav',
      provider: 'cache',
    };
  }

  // 1. Optional Google Cloud Text-to-Speech if GOOGLE_CLOUD_TTS_API_KEY is explicitly configured
  const cloudTtsKey = process.env.GOOGLE_CLOUD_TTS_API_KEY?.trim();
  if (cloudTtsKey) {
    const attemptCloudTts = async (withVoiceName: boolean) => {
      const voicePayload: Record<string, string> = {
        languageCode: langMeta.ttsLanguageCode,
        ssmlGender: 'FEMALE',
      };
      if (withVoiceName && langMeta.ttsVoiceName) {
        voicePayload.name = langMeta.ttsVoiceName;
      }
      const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(cloudTtsKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: { text: cleanText },
            voice: voicePayload,
            audioConfig: {
              audioEncoding: 'MP3',
              speakingRate: 1.0,
            },
          }),
        }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { audioContent?: string };
      return json.audioContent ?? null;
    };

    try {
      const audioContent =
        (await attemptCloudTts(true)) || (await attemptCloudTts(false));
      if (audioContent) {
        cacheTts(cacheKey, audioContent);
        return {
          audioBase64: audioContent,
          mimeType: 'audio/mp3',
          provider: 'google-cloud-tts',
        };
      }
    } catch (err) {
      console.warn('Cloud TTS falhou, a tentar Gemini TTS:', err);
    }
  }

  // 2. Built-in Gemini TTS (gemini-3.8-flash-lite-tts) with retry
  if (process.env.GEMINI_API_KEY?.trim()) {
    const ai = getAIClient();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: `Official driving school examiner, clear, professional, warm female voice speaking natively in ${langMeta.aiLanguageName}`,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Kore' },
              },
            },
          },
        });

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          cacheTts(cacheKey, base64Audio);
          return {
            audioBase64: base64Audio,
            mimeType: 'audio/wav',
            provider: 'gemini-tts',
          };
        }
      } catch (err) {
        console.warn(`Gemini TTS attempt ${attempt + 1} failed:`, err);
        if (attempt === 0) await delay(400);
      }
    }
  }

  throw new Error('Voz de alta definição temporariamente indisponível. A usar a voz do dispositivo.');
}

export async function synthesizePortugueseSpeech(text: string) {
  return synthesizeSpeech(text, 'pt');
}

function cacheTts(key: string, value: string) {
  if (ttsCache.size >= 100) {
    const firstKey = ttsCache.keys().next().value;
    if (firstKey) ttsCache.delete(firstKey);
  }
  ttsCache.set(key, value);
}
