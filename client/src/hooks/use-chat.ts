import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, buildUrl } from "@shared/routes";
import { z } from "zod";

// Types derived from schema
type ConversationListResponse = z.infer<typeof api.conversations.list.responses[200]>;
type ConversationDetailResponse = z.infer<typeof api.conversations.get.responses[200]>;
type CreateConversationResponse = z.infer<typeof api.conversations.create.responses[201]>;
type SendMessageResponse = z.infer<typeof api.chat.sendMessage.responses[200]>;
type SendMessageInput = z.infer<typeof api.chat.sendMessage.input>;

export function useConversations() {
  return useQuery({
    queryKey: [api.conversations.list.path],
    queryFn: async () => {
      const res = await fetch(api.conversations.list.path);
      if (!res.ok) throw new Error("Failed to fetch conversations");
      return api.conversations.list.responses[200].parse(await res.json());
    },
  });
}

export function useConversation(id: number | null) {
  return useQuery({
    queryKey: [api.conversations.get.path, id],
    queryFn: async () => {
      if (!id) return null;
      const url = buildUrl(api.conversations.get.path, { id });
      const res = await fetch(url);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch conversation");
      return api.conversations.get.responses[200].parse(await res.json());
    },
    enabled: !!id,
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (title?: string) => {
      const res = await fetch(api.conversations.create.path, {
        method: api.conversations.create.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error("Failed to create conversation");
      return api.conversations.create.responses[201].parse(await res.json());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.conversations.list.path] });
    },
  });
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: SendMessageInput) => {
      const res = await fetch(api.chat.sendMessage.path, {
        method: api.chat.sendMessage.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to send message");
      return api.chat.sendMessage.responses[200].parse(await res.json());
    },
    onSuccess: (data) => {
      // Invalidate the specific conversation to show the new message
      if (data.conversationId) {
        queryClient.invalidateQueries({
          queryKey: [api.conversations.get.path, data.conversationId],
        });
        queryClient.invalidateQueries({
          queryKey: [api.conversations.list.path],
        });
      }
    },
  });
}
