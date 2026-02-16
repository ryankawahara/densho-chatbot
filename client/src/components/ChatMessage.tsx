import { cn } from "@/lib/utils";
import ReactMarkdown from "react-markdown";
import { User, Bot, ExternalLink, BookOpen } from "lucide-react";
import { motion } from "framer-motion";

interface Source {
  id: string;
  title: string;
  description?: string;
  url?: string;
}

interface ChatMessageProps {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
}

export function ChatMessage({ role, content, sources }: ChatMessageProps) {
  const isUser = role === "user";

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className={cn(
        "flex w-full gap-4 p-6 md:p-8 rounded-2xl mb-6 transition-colors",
        isUser ? "bg-secondary/40" : "bg-white border border-border/40 shadow-sm"
      )}
    >
      <div className={cn(
        "shrink-0 w-10 h-10 rounded-full flex items-center justify-center shadow-sm",
        isUser ? "bg-accent/10 text-accent" : "bg-primary/10 text-primary"
      )}>
        {isUser ? <User className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-sm font-bold font-serif text-foreground">
            {isUser ? "You" : "Historian"}
          </span>
        </div>
        
        <div className="prose prose-sm md:prose-base max-w-none text-foreground/90">
          <ReactMarkdown>{content}</ReactMarkdown>
        </div>

        {sources && sources.length > 0 && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="mt-6 pt-4 border-t border-dashed border-border"
          >
            <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-3 flex items-center gap-2">
              <BookOpen className="w-3 h-3" /> Sources from Densho Repository
            </h4>
            <div className="grid gap-3 sm:grid-cols-2">
              {sources.map((source, idx) => (
                <a 
                  key={idx}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group block p-3 rounded-lg border border-border bg-secondary/20 hover:bg-secondary/50 hover:border-accent/30 transition-all duration-200"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-sm text-primary group-hover:text-accent transition-colors line-clamp-2">
                      {source.title}
                    </span>
                    <ExternalLink className="w-3 h-3 text-muted-foreground shrink-0 mt-1" />
                  </div>
                  {source.description && (
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                      {source.description}
                    </p>
                  )}
                </a>
              ))}
            </div>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}
