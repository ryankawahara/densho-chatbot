import { Link, useLocation } from "wouter";
import { useConversations, useCreateConversation } from "@/hooks/use-chat";
import { Plus, MessageSquare, Menu, X, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { formatDistanceToNow } from "date-fns";

interface SidebarProps {
  className?: string;
  onSelect?: () => void;
}

export function Sidebar({ className, onSelect }: SidebarProps) {
  const [location, setLocation] = useLocation();
  const { data: conversations, isLoading } = useConversations();
  const createMutation = useCreateConversation();

  // Extract current ID from location /chat/:id
  const currentId = location.startsWith("/chat/") 
    ? parseInt(location.split("/")[2]) 
    : null;

  const handleNewChat = () => {
    createMutation.mutate(undefined, {
      onSuccess: (newChat) => {
        setLocation(`/chat/${newChat.id}`);
        if (onSelect) onSelect();
      },
    });
  };

  return (
    <div className={cn("flex flex-col h-full bg-secondary/50 border-r border-border", className)}>
      <div className="p-4 border-b border-border/50">
        <Button 
          onClick={handleNewChat} 
          className="w-full justify-start gap-2 font-serif text-lg bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm"
          disabled={createMutation.isPending}
        >
          <Plus className="w-5 h-5" />
          {createMutation.isPending ? "Creating..." : "New Conversation"}
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        <h3 className="px-3 text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2 mt-2 flex items-center gap-2">
          <History className="w-3 h-3" /> History
        </h3>
        
        {isLoading ? (
          <div className="space-y-3 px-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-muted/50 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : conversations?.length === 0 ? (
          <div className="text-center p-8 text-muted-foreground text-sm">
            <p>No conversations yet.</p>
            <p>Start exploring history!</p>
          </div>
        ) : (
          conversations?.map((chat) => (
            <Link key={chat.id} href={`/chat/${chat.id}`}>
              <div 
                onClick={onSelect}
                className={cn(
                  "group flex flex-col p-3 rounded-xl transition-all duration-200 hover:bg-white hover:shadow-sm cursor-pointer border border-transparent",
                  currentId === chat.id 
                    ? "bg-white shadow-sm border-border/50 ring-1 ring-border/50" 
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span className={cn(
                  "font-medium truncate text-sm transition-colors",
                  currentId === chat.id ? "text-primary" : "text-foreground/80 group-hover:text-primary"
                )}>
                  {chat.title || "New Conversation"}
                </span>
                <span className="text-[10px] text-muted-foreground mt-1">
                  {chat.createdAt ? formatDistanceToNow(new Date(chat.createdAt), { addSuffix: true }) : 'Just now'}
                </span>
              </div>
            </Link>
          ))
        )}
      </div>

      <div className="p-4 border-t border-border/50">
        <div className="flex items-center gap-3 px-2">
          {/* Japanese American National Museum Logo or similar could go here statically */}
          <div className="w-8 h-8 rounded-full bg-accent/20 flex items-center justify-center text-accent">
            <MessageSquare className="w-4 h-4" />
          </div>
          <div className="flex flex-col">
            <span className="text-xs font-bold text-foreground">Densho Explorer</span>
            <span className="text-[10px] text-muted-foreground">Japanese American History</span>
          </div>
        </div>
      </div>
    </div>
  );
}
