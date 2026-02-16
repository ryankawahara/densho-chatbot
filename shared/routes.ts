import { z } from "zod";
import { insertMessageSchema, messages, conversations } from "./schema";

export const errorSchemas = {
  validation: z.object({
    message: z.string(),
    field: z.string().optional(),
  }),
  notFound: z.object({
    message: z.string(),
  }),
  internal: z.object({
    message: z.string(),
  }),
};

export const api = {
  conversations: {
    list: {
      method: "GET" as const,
      path: "/api/conversations" as const,
      responses: {
        200: z.array(z.custom<typeof conversations.$inferSelect>()),
      },
    },
    create: {
      method: "POST" as const,
      path: "/api/conversations" as const,
      input: z.object({ title: z.string().optional() }),
      responses: {
        201: z.custom<typeof conversations.$inferSelect>(),
      },
    },
    get: {
      method: "GET" as const,
      path: "/api/conversations/:id" as const,
      responses: {
        200: z.object({
          conversation: z.custom<typeof conversations.$inferSelect>(),
          messages: z.array(z.custom<typeof messages.$inferSelect>()),
        }),
        404: errorSchemas.notFound,
      },
    },
  },
  chat: {
    sendMessage: {
      method: "POST" as const,
      path: "/api/chat" as const,
      input: z.object({
        message: z.string(),
        conversationId: z.number().optional(),
      }),
      responses: {
        200: z.object({
          message: z.string(),
          conversationId: z.number(),
          sources: z.array(z.object({
            id: z.string(),
            title: z.string(),
            description: z.string().optional(),
            url: z.string().optional(),
            narrator: z.string().optional(),
            narratorBio: z.string().nullable().optional(), // Brief bio about the narrator
            narratorSummary: z.string().nullable().optional(), // AI-generated summary about the narrator
            allNarratorBios: z.array(z.object({ name: z.string(), bio: z.string() })).nullable().optional(), // For multi-narrator interviews
            videoUrl: z.string().optional(),
            duration: z.string().optional(),
            thumbnailUrl: z.string().optional(),
            transcriptText: z.string().nullable().optional(),
            extractedQuote: z.string().nullable().optional(), // AI-extracted relevant quote (first one, backwards compat)
            extractedQuotes: z.array(z.string()).nullable().optional(), // All AI-extracted relevant quotes
            matchedQuestions: z.array(z.string()).nullable().optional(), // Interviewer questions that led to these quotes
            matchedFullAnswers: z.array(z.string()).nullable().optional(), // Full answers for "see more" feature
            quoteSpeakers: z.array(z.string()).nullable().optional(), // Speaker names for each quote (multi-narrator)
            relevanceScore: z.number().optional(), // 1-10 relevance score from Stage 1
            relevanceReason: z.string().nullable().optional(), // Brief reason from Stage 1 scoring
            relevanceExplanation: z.string().nullable().optional(), // Detailed explanation (first one, backwards compat)
            relevanceExplanations: z.array(z.string()).nullable().optional(), // All explanations for each quote
          })).optional(),
        }),
        500: errorSchemas.internal,
      },
    },
  },
};

export function buildUrl(path: string, params?: Record<string, string | number>): string {
  let url = path;
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (url.includes(`:${key}`)) {
        url = url.replace(`:${key}`, String(value));
      }
    });
  }
  return url;
}
