import type { Express } from "express";
import type { Server } from "http";
import { storage } from "./storage";
import { api } from "@shared/routes";
import { z } from "zod";
import { searchDensho } from "./lib/densho";
import OpenAI from "openai";

// Initialize OpenAI client
const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  // --- Conversations ---

  app.get(api.conversations.list.path, async (req, res) => {
    try {
      const conversations = await storage.getAllConversations();
      res.json(conversations);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch conversations" });
    }
  });

  app.post(api.conversations.create.path, async (req, res) => {
    try {
      const { title } = req.body;
      const conversation = await storage.createConversation(title || "New Chat");
      res.status(201).json(conversation);
    } catch (error) {
      res.status(500).json({ message: "Failed to create conversation" });
    }
  });

  app.get(api.conversations.get.path, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const conversation = await storage.getConversation(id);
      if (!conversation) {
        return res.status(404).json({ message: "Conversation not found" });
      }
      const messages = await storage.getMessagesByConversation(id);
      res.json({ conversation, messages });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch conversation" });
    }
  });

  // --- Chat ---

  app.post(api.chat.sendMessage.path, async (req, res) => {
    try {
      const { message, conversationId } = req.body;

      // 1. Create conversation if not exists
      let convId = conversationId;
      if (!convId) {
        const conv = await storage.createConversation(message.substring(0, 30) + "...");
        convId = conv.id;
      }

      // 2. Save user message
      await storage.createMessage(convId, "user", message);

      // 3. Search Densho for context
      console.log(`Searching Densho for: ${message}`);
      const sources = await searchDensho(message);
      
      // 4. Construct prompt with context
      const contextText = sources.map(s => 
        `Title: ${s.title}\nDescription: ${s.description}\nLink: ${s.links?.html}`
      ).join("\n\n");

      const systemPrompt = `You are a Japanese American History Expert Assistant. 
      Your goal is to provide accurate, respectful, and detailed information using the Densho Digital Repository as your primary source.

      When answering:
      1. ALWAYS cite the specific source title and include the URL if provided in the context.
      2. If the context contains interview segments or descriptions with transcripts, use DIRECT QUOTES whenever possible to let the narrators speak for themselves. 
      3. Use a formal yet empathetic tone.
      4. If the provided context is insufficient, supplement with your internal historical knowledge but clearly distinguish between "Sources from Densho" and "General Historical Context".
      5. If no sources are found (sources list is empty), state that you are answering from general knowledge.

      Context from Densho Digital Repository:
      ${contextText}
      `;

      // 5. Call OpenAI
      const completion = await openai.chat.completions.create({
        model: "gpt-5.1",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: message }
        ],
      });

      const aiResponse = completion.choices[0]?.message?.content || "I couldn't generate a response.";

      // 6. Save AI message
      await storage.createMessage(convId, "assistant", aiResponse);

      // 7. Return response
      res.json({
        message: aiResponse,
        conversationId: convId,
        sources: sources.map(s => ({
          id: s.id,
          title: s.title,
          description: s.description,
          url: s.links?.html
        }))
      });

    } catch (error) {
      console.error("Chat error:", error);
      res.status(500).json({ message: "Failed to process chat message" });
    }
  });

  return httpServer;
}
