import { useLocation } from "wouter";
import { useCreateConversation } from "@/hooks/use-chat";
import { Loader2, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function Home() {
  const [_, setLocation] = useLocation();
  const createMutation = useCreateConversation();

  const handleStart = () => {
    createMutation.mutate(undefined, {
      onSuccess: (newChat) => {
        setLocation(`/chat/${newChat.id}`);
      },
    });
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-secondary/30 p-4">
      <div className="max-w-2xl w-full text-center space-y-8">
        
        {/* Hero Image / Placeholder */}
        <div className="relative w-full h-64 md:h-80 rounded-3xl overflow-hidden shadow-2xl shadow-primary/10 mb-8 border border-white/50">
          {/* Using a solid color gradient fallback since we don't have stock photos yet */}
          <div className="absolute inset-0 bg-gradient-to-br from-primary/80 to-slate-900 mix-blend-multiply" />
          <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1528164344705-47542687000d?q=80&w=2992&auto=format&fit=crop')] bg-cover bg-center opacity-40 mix-blend-overlay" />
          {/* HTML comment for Unsplash: scenic minimalist japanese aesthetic texture */}
          
          <div className="absolute inset-0 flex items-center justify-center">
             <h1 className="text-4xl md:text-6xl font-serif font-bold text-white tracking-tight drop-shadow-md">
              Densho Explorer
            </h1>
          </div>
        </div>

        <div className="space-y-4">
          <h2 className="text-2xl font-medium text-foreground">
            Explore Japanese American History
          </h2>
          <p className="text-muted-foreground text-lg max-w-lg mx-auto leading-relaxed">
            Discover stories, oral histories, and verified records from the Densho Digital Repository through an interactive AI historian.
          </p>
        </div>

        <div className="pt-4">
          <Button 
            onClick={handleStart}
            disabled={createMutation.isPending}
            size="lg"
            className="rounded-full px-8 py-6 text-lg font-serif bg-primary hover:bg-primary/90 shadow-xl shadow-primary/20 hover:shadow-2xl hover:-translate-y-1 transition-all duration-300"
          >
            {createMutation.isPending ? (
              <Loader2 className="w-5 h-5 mr-2 animate-spin" />
            ) : (
              <>
                Start Conversation <ArrowRight className="w-5 h-5 ml-2" />
              </>
            )}
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-12 text-left">
          <div className="p-4 bg-white rounded-xl shadow-sm border border-border/50">
            <h3 className="font-serif font-bold text-primary mb-2">Verified Sources</h3>
            <p className="text-sm text-muted-foreground">Every answer is backed by documents from the Densho archives.</p>
          </div>
          <div className="p-4 bg-white rounded-xl shadow-sm border border-border/50">
            <h3 className="font-serif font-bold text-primary mb-2">Oral Histories</h3>
            <p className="text-sm text-muted-foreground">Access thousands of personal interviews and firsthand accounts.</p>
          </div>
          <div className="p-4 bg-white rounded-xl shadow-sm border border-border/50">
            <h3 className="font-serif font-bold text-primary mb-2">Interactive Learning</h3>
            <p className="text-sm text-muted-foreground">Ask follow-up questions to dive deeper into specific topics.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
