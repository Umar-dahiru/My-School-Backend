import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_FREE_MODEL,
  AiProviderError,
  createGeminiProvider,
} from '../src/services/ai/geminiProvider.js';
import { buildReportCommentPrompt, AI_COMMENT_PROMPT_VERSION } from '../src/utils/aiReportComment.js';

test('Gemini adapter requires an API key and rejects non-approved models', () => {
  assert.throws(
    () => createGeminiProvider({ apiKey: '' }),
    (error) => error instanceof AiProviderError && error.code === 'AI_NOT_CONFIGURED'
  );
  assert.throws(
    () => createGeminiProvider({ apiKey: 'test-key', model: 'gemini-paid-model' }),
    (error) => error instanceof AiProviderError && error.code === 'AI_MODEL_NOT_ALLOWED'
  );
});

test('Gemini adapter calls only the pinned free-tier model and keeps the key in a header', async () => {
  let captured;
  const provider = createGeminiProvider({
    apiKey: 'test-secret',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'A constructive draft comment.' }] } }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8 },
        }),
      };
    },
  });

  const result = await provider.generateText({
    systemInstruction: 'Draft only.',
    prompt: 'Use the supplied performance summary.',
    maxOutputTokens: 90,
  });

  assert.equal(captured.url, `https://generativelanguage.googleapis.com/v1beta/models/${AI_FREE_MODEL}:generateContent`);
  assert.equal(captured.options.headers['x-goog-api-key'], 'test-secret');
  assert.equal(captured.options.headers['content-type'], 'application/json');
  assert.equal(captured.options.method, 'POST');
  assert.equal(result.text, 'A constructive draft comment.');
  assert.equal(result.provider, 'gemini');
  assert.equal(result.model, AI_FREE_MODEL);
  const body = JSON.parse(captured.options.body);
  assert.equal(body.generationConfig.maxOutputTokens, 90);
  assert.equal(body.system_instruction.parts[0].text, 'Draft only.');
  assert.equal(body.contents[0].parts[0].text, 'Use the supplied performance summary.');
});

test('Gemini adapter stops on free-quota exhaustion without trying another model/provider', async () => {
  let calls = 0;
  const provider = createGeminiProvider({
    apiKey: 'test-secret',
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status: 429, json: async () => ({ error: { message: 'quota details' } }) };
    },
  });

  await assert.rejects(
    provider.generateText({ systemInstruction: 'Draft only.', prompt: 'Draft a comment.' }),
    (error) => error instanceof AiProviderError && error.code === 'AI_QUOTA_EXCEEDED'
  );
  assert.equal(calls, 1);
});

test('Gemini adapter does not expose provider response bodies in errors', async () => {
  const provider = createGeminiProvider({
    apiKey: 'test-secret',
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: 'sensitive provider response' } }),
    }),
  });

  await assert.rejects(
    provider.generateText({ systemInstruction: 'Draft only.', prompt: 'Draft a comment.' }),
    (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && !error.message.includes('sensitive')
  );
});

test('report-comment prompt accepts minimal academic summaries without learner identifiers', () => {
  const result = buildReportCommentPrompt({
    educationLevel: 'Primary',
    classLabel: 'Primary 5',
    academicYear: '2026/2027',
    term: 'First Term',
    language: 'English',
    overallPerformance: 'Consistent progress across assessed subjects.',
    subjectSummaries: [{ subject: 'Mathematics', summary: 'Strong number skills.' }],
    strengths: ['Participates actively'],
    improvementAreas: ['Practise written explanations'],
    tone: 'supportive',
    maxWords: 60,
  });

  assert.equal(result.promptVersion, AI_COMMENT_PROMPT_VERSION);
  assert.match(result.systemInstruction, /unapproved draft/i);
  assert.match(result.prompt, /Mathematics: Strong number skills/);
  assert.doesNotMatch(result.prompt, /student name|admission number|guardian/i);
});

test('report-comment prompt rejects full student records and unexpected personal fields', () => {
  assert.throws(
    () => buildReportCommentPrompt({
      educationLevel: 'Primary',
      classLabel: 'Primary 5',
      academicYear: '2026/2027',
      term: 'First Term',
      overallPerformance: 'Good progress.',
      fullName: 'A real learner',
    }),
    /Unrecognized key/
  );
});
