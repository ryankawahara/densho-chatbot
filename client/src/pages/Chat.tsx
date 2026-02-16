import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { Sidebar } from "@/components/Sidebar";
import { ChatInput } from "@/components/ChatInput";
import { ChatMessage } from "@/components/ChatMessage";
import { useConversation, useSendMessage } from "@/hooks/use-chat";
import { Loader2, Menu } from "lucide-react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";

interface Source {
  id: string;
  title: string;
  description?: string;
  url?: string;
  narrator?: string;
  narratorBio?: string | null; // Raw bio from API
  narratorSummary?: string | null; // AI-generated brief intro about the narrator
  videoUrl?: string;
  duration?: string;
  thumbnailUrl?: string;
  transcriptText?: string | null;
  extractedQuote?: string | null; // AI-extracted relevant quote (first one)
  extractedQuotes?: string[] | null; // All AI-extracted relevant quotes
  matchedQuestions?: string[] | null; // Interviewer questions that led to these quotes
  matchedFullAnswers?: string[] | null; // Full answers for "see more" feature
  relevanceScore?: number; // 1-10 relevance score
  relevanceReason?: string | null; // Brief reason from Stage 1 scoring
  relevanceExplanation?: string | null; // Detailed explanation (first one)
  relevanceExplanations?: string[] | null; // All relevance explanations
}

export default function Chat() {
  const [match, params] = useRoute("/chat/:id");
  const id = match ? parseInt(params!.id) : null;
  
  const { data, isLoading: isChatLoading, error } = useConversation(id);
  const sendMutation = useSendMessage();
  const bottomRef = useRef<HTMLDivElement>(null);
  
  // Store sources by message index to persist them
  const [sourcesMap, setSourcesMap] = useState<Record<number, Source[]>>({});

  const messages = data?.messages || [];
  
  // When mutation succeeds, store the sources for the last assistant message
  useEffect(() => {
    if (sendMutation.data?.sources && messages.length > 0) {
      const lastAssistantIndex = messages.length - 1;
      setSourcesMap(prev => ({
        ...prev,
        [lastAssistantIndex]: sendMutation.data!.sources as Source[]
      }));
    }
  }, [sendMutation.data, messages.length]);

  // Scroll to bottom on new message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sendMutation.isPending]);

  const handleSend = (message: string) => {
    if (!id) return;
    sendMutation.mutate({ message, conversationId: id });
  };

  if (isChatLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !id) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-destructive">
        Error loading chat. Please try again.
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-background overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden md:block w-80 h-full shrink-0">
        <Sidebar className="h-full w-full" />
      </div>

      {/* Mobile Sidebar Sheet */}
      <div className="md:hidden fixed top-4 left-4 z-50">
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" className="bg-background/80 backdrop-blur-md shadow-sm">
              <Menu className="w-5 h-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-0 w-80">
            <Sidebar className="h-full w-full border-none" />
          </SheetContent>
        </Sheet>
      </div>

      <div className="flex-1 flex flex-col h-full min-w-0 relative">
        {/* Header */}
        <div className="h-16 border-b border-border/40 flex items-center px-6 md:px-8 bg-background/80 backdrop-blur-sm z-10 sticky top-0">
          <h2 className="font-serif font-bold text-lg text-foreground truncate">
            {data?.conversation?.title || "New Conversation"}
          </h2>
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-4 py-8 scroll-smooth">
          <div className="max-w-4xl mx-auto">
            {messages.length === 0 ? (
              <div className="text-center py-20 opacity-60">
                <div className="w-20 h-20 bg-secondary rounded-full mx-auto mb-6 flex items-center justify-center">
                  <span className="text-4xl">🌸</span>
                </div>
                <h3 className="font-serif text-2xl font-medium mb-3">Welcome to Densho Explorer</h3>
                <p className="text-muted-foreground max-w-md mx-auto">
                  Ask me about Japanese American history, the incarceration camps, or specific personal stories from the archives.
                </p>
              </div>
            ) : (
              messages.map((msg, i) => (
                <ChatMessage 
                  key={i} 
                  role={msg.role as "user" | "assistant"} 
                  content={msg.content}
                  sources={msg.role === "assistant" ? sourcesMap[i] : undefined}
                />
              ))
            )}

            {/* Loading State */}
            {sendMutation.isPending && (
              <div className="flex gap-4 p-8 rounded-2xl bg-white border border-border/40 shadow-sm mb-6 animate-pulse">
                <div className="shrink-0 w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                </div>
                <div className="space-y-3 w-full max-w-md">
                  <div className="h-4 bg-muted rounded w-3/4" />
                  <div className="h-4 bg-muted rounded w-1/2" />
                </div>
              </div>
            )}
            
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input Area */}
        <div className="shrink-0 z-20 bg-gradient-to-t from-background via-background/95 to-transparent pt-10 pb-2">
          <ChatInput 
            onSend={handleSend} 
            isLoading={sendMutation.isPending} 
          />
        </div>
      </div>
    </div>
  );
}
