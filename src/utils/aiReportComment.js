import { z } from 'zod';

export const AI_COMMENT_PROMPT_VERSION = 'report-comment-v1';

const shortText = (max) => z.string().trim().min(1).max(max);

const reportCommentContextSchema = z.object({
  educationLevel: z.enum(['Nursery', 'Primary', 'JSS', 'SSS']),
  classLabel: shortText(60),
  academicYear: shortText(20),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
  language: z.string().trim().min(2).max(40).default('English'),
  overallPerformance: shortText(400),
  subjectSummaries: z.array(z.object({
    subject: shortText(50),
    summary: shortText(160),
  }).strict()).max(12).default([]),
  strengths: z.array(shortText(120)).max(5).default([]),
  improvementAreas: z.array(shortText(120)).max(5).default([]),
  tone: z.enum(['supportive', 'formal', 'concise']).default('supportive'),
  maxWords: z.number().int().min(30).max(120).default(70),
}).strict();

/**
 * Accepts only a minimal, de-identified academic summary. The strict schema
 * rejects names, admission numbers, contact details, health data, and other
 * unexpected student-record fields before anything is sent to an AI provider.
 */
export function buildReportCommentPrompt(input) {
  const context = reportCommentContextSchema.parse(input);

  const systemInstruction = [
    'You are an assistant helping a qualified school teacher draft a report-card comment.',
    'Return only one concise comment in the requested language and tone.',
    'Use only the supplied academic facts. Do not invent scores, diagnoses, family circumstances, or personal traits.',
    'Use respectful, constructive, age-appropriate language. Do not shame, label, or make deterministic predictions about a learner.',
    'Do not change or infer grades, rankings, attendance, promotion, or any official decision.',
    'The output is an unapproved draft that must be reviewed and edited by the teacher.',
    `Keep the comment at or below ${context.maxWords} words.`,
  ].join(' ');

  const prompt = [
    `Education level: ${context.educationLevel}`,
    `Class: ${context.classLabel}`,
    `Academic year: ${context.academicYear}`,
    `Term: ${context.term}`,
    `Language: ${context.language}`,
    `Tone: ${context.tone}`,
    `Overall performance summary: ${context.overallPerformance}`,
    `Subject summaries: ${context.subjectSummaries.map((item) => `${item.subject}: ${item.summary}`).join('; ') || 'Not supplied'}`,
    `Strengths: ${context.strengths.join('; ') || 'Not supplied'}`,
    `Areas for improvement: ${context.improvementAreas.join('; ') || 'Not supplied'}`,
    'Write one balanced report-card comment. Do not include a heading or the learner’s identity.',
  ].join('\n');

  return {
    promptVersion: AI_COMMENT_PROMPT_VERSION,
    systemInstruction,
    prompt,
  };
}
