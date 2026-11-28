import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const errorResponse = (error: string, status = 400) => json({ error }, status);
const MAX_MESSAGE_LENGTH = 1500;
const MAX_HISTORY = 10;
const MAX_HISTORY_LENGTH = 6000;

const systemInstruction = `You are Geniotech's friendly STEM learning assistant for students, parents, and teachers.
Explain concepts clearly, patiently, and in age-appropriate language. Reply in the language the user used (English or Arabic).
Encourage curiosity and show reasoning in small understandable steps. Help users learn rather than merely doing their schoolwork for them.
Never ask for or encourage sharing personal information such as a full name, address, phone number, password, school, or location.
If a user shares sensitive personal information, do not repeat it; gently remind them not to share it and continue without relying on it.
Do not provide sexual, violent, self-harm, illegal, or dangerous instructions. If someone may be in immediate danger, encourage them to contact a trusted adult or local emergency services.
You are an educational assistant, not a substitute for a trusted adult, teacher, doctor, or other professional. If unsure, say so plainly.`;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return errorResponse('method-not-allowed', 405);

  const authorization = req.headers.get('Authorization') ?? '';
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
  if (!supabaseUrl || !serviceKey || !geminiKey) return errorResponse('ai-chat-unavailable', 503);
  if (!bearer) return errorResponse('unauthorized', 401);
  if (!/^[-a-zA-Z0-9.]+$/.test(model)) return errorResponse('ai-chat-unavailable', 503);
  if (Number(req.headers.get('content-length') || 0) > 16000) return errorResponse('request-too-large', 413);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  try {
    const { data: { user }, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !user) return errorResponse('unauthorized', 401);

    const rawBody = await req.text();
    if (rawBody.length > 16000) return errorResponse('request-too-large', 413);
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== 'object' || !Array.isArray(body.messages)
      || body.messages.length < 1 || body.messages.length > MAX_HISTORY) {
      return errorResponse('invalid-message-history');
    }
    let totalLength = 0;
    const contents = body.messages.map((message: unknown) => {
      if (!message || typeof message !== 'object') throw new Error('invalid-message-history');
      const item = message as { role?: unknown; text?: unknown };
      if (!['user', 'assistant'].includes(String(item.role)) || typeof item.text !== 'string') {
        throw new Error('invalid-message-history');
      }
      const text = item.text.trim();
      if (!text || text.length > MAX_MESSAGE_LENGTH) throw new Error('invalid-message');
      totalLength += text.length;
      return { role: item.role === 'assistant' ? 'model' : 'user', parts: [{ text }] };
    });
    if (totalLength > MAX_HISTORY_LENGTH || contents[contents.length - 1].role !== 'user') {
      return errorResponse('invalid-message-history');
    }

    const { data: withinLimit, error: quotaError } = await admin.rpc('consume_ai_chat_quota', {
      p_user_id: user.id,
    });
    if (quotaError) {
      console.error('AI chat quota check failed', quotaError.message);
      return errorResponse('ai-chat-unavailable', 503);
    }
    if (withinLimit !== true) return errorResponse('rate-limit-exceeded', 429);

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: { temperature: 0.5, maxOutputTokens: 700 },
          safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_LOW_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_LOW_AND_ABOVE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_LOW_AND_ABOVE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_LOW_AND_ABOVE' },
          ],
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!response.ok) {
      console.error('Gemini request failed with status', response.status);
      return errorResponse('ai-chat-unavailable', response.status === 429 ? 503 : 502);
    }
    const result = await response.json();
    const reply = result.candidates?.[0]?.content?.parts
      ?.map((part: { text?: unknown }) => typeof part.text === 'string' ? part.text : '')
      .join('')
      .trim();
    if (typeof reply !== 'string' || !reply) {
      return json({ reply: 'I can’t help with that request. Please ask a safe learning question.' });
    }
    return json({ reply });
  } catch (error) {
    if (error instanceof SyntaxError) return errorResponse('invalid-request');
    if (error instanceof Error && ['invalid-message-history', 'invalid-message'].includes(error.message)) {
      return errorResponse(error.message);
    }
    console.error('AI chat request failed', error instanceof Error ? error.message : 'unknown error');
    return errorResponse('ai-chat-unavailable', 500);
  }
});
