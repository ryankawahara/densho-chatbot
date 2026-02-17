import { cn } from "@/lib/utils";
import ReactMarkdown from "react-markdown";
import { User, Bot, ExternalLink, Play, UserCircle, Quote, ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";

interface Source {
  id: string;
  title: string;
  description?: string;
  url?: string;
  narrator?: string;
  narratorBio?: string | null; // Raw bio from API
  narratorSummary?: string | null; // AI-generated brief intro about the narrator
  narratorImgUrl?: string | null; // Narrator profile photo (fallback for thumbnail)
  allNarratorBios?: Array<{name: string; bio: string}> | null; // For multi-narrator interviews
  videoUrl?: string;
  duration?: string;
  thumbnailUrl?: string;
  transcriptText?: string | null;
  extractedQuote?: string | null; // AI-extracted relevant quote (first one)
  extractedQuotes?: string[] | null; // All AI-extracted relevant quotes
  matchedQuestions?: string[] | null; // Interviewer questions that led to these quotes
  matchedFullAnswers?: string[] | null; // Full answers for "see more" feature
  quoteSpeakers?: string[] | null; // Speaker names for each quote (multi-narrator interviews)
  relevanceScore?: number; // 1-10 relevance score
  relevanceReason?: string | null; // Brief reason from Stage 1 scoring
  relevanceExplanation?: string | null; // Detailed explanation (first one)
  relevanceExplanations?: string[] | null; // All relevance explanations
}

// Get relevance badge based on score
function getRelevanceBadge(score?: number) {
  if (!score) return null;
  if (score >= 9) return { label: "Highly Relevant", className: "bg-green-100 text-green-800" };
  if (score >= 7) return { label: "Relevant", className: "bg-blue-100 text-blue-800" };
  return null;
}

interface ChatMessageProps {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
}

function VideoEmbed({ videoUrl }: { videoUrl: string; title?: string; narrator?: string }) {
  // Video plays immediately when this component is shown
  // The "click to play" interaction is handled by the parent card's thumbnail
  return (
    <video
      src={videoUrl}
      controls
      autoPlay
      className="w-full aspect-video rounded-lg bg-black"
    >
      Your browser does not support the video tag.
    </video>
  );
}

// Individual quote with expandable interviewer question and full answer
function QuoteItem({ 
  quote, 
  interviewerQuestion, 
  fullAnswer,
  relevanceExplanation,
  speakerName,
  isFirst 
}: { 
  quote: string; 
  interviewerQuestion?: string;
  fullAnswer?: string;
  relevanceExplanation?: string;
  speakerName?: string; // For multi-narrator interviews
  isFirst: boolean;
}) {
  // For short quotes (under 150 chars), auto-show the question since context is important
  const isShortQuote = quote.length < 150;
  const [showQuestion, setShowQuestion] = useState(isShortQuote);
  const [showFullAnswer, setShowFullAnswer] = useState(false);
  
  // Check if full answer has more content than the displayed quote
  const hasMoreContent = fullAnswer && fullAnswer.length > quote.length + 20;
  
  return (
    <div className={cn("flex items-start gap-3", !isFirst && "mt-4 pt-4 border-t border-accent/10")}>
      <Quote className="w-5 h-5 text-accent shrink-0 mt-1" />
      <div className="flex-1">
        {/* Show speaker name for multi-narrator interviews */}
        {speakerName && (
          <p className="text-xs font-semibold text-accent/80 mb-1">{speakerName}:</p>
        )}
        
        {/* For short quotes, show the question prominently BEFORE the quote */}
        {isShortQuote && interviewerQuestion && (
          <p className="text-xs text-muted-foreground/80 mb-2 pl-2 border-l-2 border-accent/30">
            <span className="font-medium text-accent/70">Q:</span>{" "}
            <span className="italic">"{interviewerQuestion}"</span>
          </p>
        )}
        
        <AnimatePresence mode="wait">
          {showFullAnswer && fullAnswer ? (
            <motion.blockquote
              key="full"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-foreground/90 italic text-base leading-relaxed"
            >
              "{fullAnswer}"
            </motion.blockquote>
          ) : (
            <motion.blockquote
              key="excerpt"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-foreground/90 italic text-base leading-relaxed"
            >
              "{quote}"
            </motion.blockquote>
          )}
        </AnimatePresence>
        
        {/* Action buttons row */}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {/* See more/less toggle for full answer */}
          {hasMoreContent && (
            <button
              onClick={() => setShowFullAnswer(!showFullAnswer)}
              className="inline-flex items-center gap-1 text-xs text-accent/70 hover:text-accent transition-colors"
            >
              {showFullAnswer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              {showFullAnswer ? "See less" : "See more"}
            </button>
          )}
          
          {/* Expandable interviewer question - only show toggle for longer quotes */}
          {!isShortQuote && interviewerQuestion && (
            <button
              onClick={() => setShowQuestion(!showQuestion)}
              className="inline-flex items-center gap-1 text-xs text-accent/70 hover:text-accent transition-colors"
            >
              {showQuestion ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              What was the question?
            </button>
          )}
        </div>
        
        {/* Interviewer question expansion - only for longer quotes that weren't auto-shown */}
        <AnimatePresence>
          {!isShortQuote && showQuestion && interviewerQuestion && (
            <motion.p
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="text-xs text-muted-foreground/80 mt-2 pl-2 border-l-2 border-accent/30 overflow-hidden"
            >
              <span className="font-medium text-accent/70">Interviewer asked:</span>{" "}
              <span className="italic">"{interviewerQuestion}"</span>
            </motion.p>
          )}
        </AnimatePresence>
        
        {/* Show relevance explanation for this quote if available */}
        {relevanceExplanation && (
          <p className="text-xs text-muted-foreground mt-2 pl-2 border-l-2 border-accent/20">
            {relevanceExplanation}
          </p>
        )}
      </div>
    </div>
  );
}

// Helper to check if a URL is a valid image (not just a directory)
const isValidImageUrl = (url?: string | null): boolean => {
  if (!url) return false;
  // Check if URL ends with common image extensions or has a filename (not just a trailing slash)
  const hasExtension = /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(url);
  const hasFilename = !url.endsWith('/') && url.split('/').pop()?.includes('.');
  return hasExtension || hasFilename;
};

// Featured card for sources - shows quote + thumbnail/video together
function TranscriptCard({ source }: { source: Source }) {
  const [showVideo, setShowVideo] = useState(false);
  const [showRelevance, setShowRelevance] = useState(false);
  const [showFullBio, setShowFullBio] = useState(false);
  const hasVideo = !!source.videoUrl;
  // Use thumbnail if valid, fall back to narrator profile photo
  const validThumbnail = isValidImageUrl(source.thumbnailUrl) ? source.thumbnailUrl : null;
  const displayImage = validThumbnail || source.narratorImgUrl;
  const hasImage = !!displayImage;
  // Use extractedQuotes array if available, otherwise fall back to single extractedQuote
  const quotes = source.extractedQuotes || (source.extractedQuote ? [source.extractedQuote] : []);
  const relevanceExplanations = source.relevanceExplanations || (source.relevanceExplanation ? [source.relevanceExplanation] : []);
  const matchedQuestions = source.matchedQuestions || [];
  const matchedFullAnswers = source.matchedFullAnswers || [];
  const quoteSpeakers = source.quoteSpeakers || [];
  const hasQuotes = quotes.length > 0;
  const hasRelevanceExplanation = relevanceExplanations.length > 0;
  
  // Handle multi-narrator bios
  const isMultiNarrator = source.allNarratorBios && source.allNarratorBios.length > 1;
  const hasBio = !!source.narratorBio || isMultiNarrator;
  
  // Helper to get first N sentences from text
  const getFirstSentences = (text: string, count: number): string => {
    // Split by sentence-ending punctuation followed by space or end
    const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
    return sentences.slice(0, count).join(' ').trim();
  };
  
  // Get first 2 sentences for truncated view (single narrator)
  const truncatedBio = source.narratorBio ? getFirstSentences(source.narratorBio, 2) : '';
  // For multi-narrator, create combined truncated view (2 sentences from each)
  const multiTruncatedBio = isMultiNarrator 
    ? source.allNarratorBios!.map(nb => `**${nb.name}**: ${getFirstSentences(nb.bio, 2)}`).join(' • ')
    : '';
  
  // Check if bio needs truncation
  const bioNeedsTruncation = isMultiNarrator 
    ? true  // Multi-narrator always has more to show
    : (source.narratorBio && truncatedBio !== source.narratorBio);
  const relevanceBadge = getRelevanceBadge(source.relevanceScore);

  return (
    <div className="rounded-xl border-2 border-accent/20 bg-white shadow-md overflow-hidden hover:shadow-lg transition-shadow">
      {/* Quote Section - Most prominent, at top */}
      {hasQuotes && (
        <div className="p-4 pb-3 bg-accent/5 border-b border-accent/10">
          {/* Relevance Badge */}
          {relevanceBadge && (
            <div className="flex items-center gap-2 mb-2">
              <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium", relevanceBadge.className)}>
                <Sparkles className="w-3 h-3" />
                {relevanceBadge.label}
              </span>
            </div>
          )}
          
          {/* Display ALL quotes from this source */}
          {quotes.length > 1 && (
            <div className="text-xs text-accent/60 mb-2 italic">
              {quotes.length} quotes from this interview
            </div>
          )}
          {quotes.map((quote, quoteIndex) => (
            <QuoteItem 
              key={quoteIndex}
              quote={quote}
              interviewerQuestion={matchedQuestions[quoteIndex]}
              fullAnswer={matchedFullAnswers[quoteIndex]}
              relevanceExplanation={relevanceExplanations[quoteIndex]}
              speakerName={isMultiNarrator && quoteSpeakers[quoteIndex] ? quoteSpeakers[quoteIndex] : undefined}
              isFirst={quoteIndex === 0}
            />
          ))}
          
          {/* Narrator attribution with bio - shown once after all quotes */}
          <div className="mt-3 pt-3 border-t border-accent/10">
            <p className="text-sm text-accent font-semibold">
              — {source.narrator || 'Interview'}
            </p>
            {hasBio && (
              <div className="mt-1">
                <AnimatePresence mode="wait">
                  {showFullBio || !bioNeedsTruncation ? (
                    // Full bio view
                    <motion.div
                      key="full"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="text-xs text-muted-foreground"
                    >
                      {isMultiNarrator ? (
                        // Multi-narrator: show each bio in sequence
                        <div className="space-y-3">
                          {source.allNarratorBios!.map((nb, i) => (
                            <div key={i}>
                              <p className="font-semibold text-foreground/80 mb-1">{nb.name}</p>
                              <p>{nb.bio}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p>{source.narratorBio}</p>
                      )}
                    </motion.div>
                  ) : (
                    // Truncated bio view
                    <motion.div
                      key="truncated"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="text-xs text-muted-foreground"
                    >
                      {isMultiNarrator ? (
                        // Multi-narrator truncated: first 2 sentences of each, side by side
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {source.allNarratorBios!.map((nb, i) => (
                            <div key={i} className="flex-1 min-w-[200px]">
                              <span className="font-semibold text-foreground/80">{nb.name}: </span>
                              <span>{getFirstSentences(nb.bio, 2)}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p>{truncatedBio}</p>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
                {bioNeedsTruncation && (
                  <button
                    onClick={() => setShowFullBio(!showFullBio)}
                    className="inline-flex items-center gap-1 text-xs text-accent/70 hover:text-accent transition-colors mt-1"
                  >
                    {showFullBio ? (
                      <>
                        <ChevronUp className="w-3 h-3" />
                        less
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3 h-3" />
                        more
                      </>
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
          
        </div>
      )}
      
      {/* Video/Thumbnail Section */}
      <div className="flex flex-col sm:flex-row">
        {/* Thumbnail/Video */}
        <div className={cn("shrink-0", hasQuotes ? "sm:w-1/3" : "sm:w-2/5")}>
          {showVideo ? (
            <video
              src={source.videoUrl}
              controls
              autoPlay
              className="w-full aspect-video bg-black"
            >
              Your browser does not support the video tag.
            </video>
          ) : (
            <div 
              className="relative aspect-video bg-slate-900 cursor-pointer group"
              onClick={() => hasVideo && setShowVideo(true)}
            >
              {hasImage ? (
                <img 
                  src={displayImage} 
                  alt={source.narrator || source.title}
                  className={cn(
                    "w-full h-full",
                    // Use object-contain for profile photos (fallback), object-cover for video thumbnails
                    source.thumbnailUrl ? "object-cover" : "object-contain bg-slate-800"
                  )}
                />
              ) : (
                // Placeholder when no image available
                <div className="w-full h-full flex items-center justify-center bg-slate-800">
                  <UserCircle className="w-16 h-16 text-slate-500" />
                </div>
              )}
              {hasVideo && (
                <div className="absolute bottom-2 left-2 w-10 h-10 rounded-full bg-accent shadow-lg flex items-center justify-center group-hover:scale-110 transition-transform cursor-pointer">
                  <Play className="w-5 h-5 text-white ml-0.5" />
                </div>
              )}
              {source.duration && (
                <div className="absolute bottom-2 right-2 bg-black/80 px-2 py-1 rounded text-xs text-white font-mono">
                  {source.duration}
                </div>
              )}
            </div>
          )}
        </div>
        
        {/* Info */}
        <div className="p-3 flex-1 flex flex-col justify-center">
          {!hasQuotes && (
            <div className="flex items-center gap-2 mb-1">
              <UserCircle className="w-4 h-4 text-accent" />
              <span className="font-bold text-accent">
                {source.narrator || 'Interview'}
              </span>
            </div>
          )}
          
          <p className="text-sm font-medium text-foreground/80 mb-1">
            {source.description || source.title}
          </p>
          
          {/* Show relevance/context description under segment title */}
          {source.narratorSummary && (
            <p className="text-xs text-muted-foreground mb-2 line-clamp-2">
              {source.narratorSummary}
            </p>
          )}
          
          <a 
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-accent transition-colors"
          >
            View on Densho <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
}

// Compact card for sources WITHOUT transcript
function SourceCard({ source }: { source: Source }) {
  const [showVideo, setShowVideo] = useState(false);
  const hasVideo = !!source.videoUrl;
  // Use thumbnail if valid, fall back to narrator profile photo
  const validThumbnail = isValidImageUrl(source.thumbnailUrl) ? source.thumbnailUrl : null;
  const displayImage = validThumbnail || source.narratorImgUrl;
  const hasImage = !!displayImage;

  return (
    <div className="rounded-lg border border-border bg-secondary/20 overflow-hidden">
      {/* Video Player (when playing) */}
      {hasVideo && showVideo && (
        <div className="border-b border-border">
          <VideoEmbed 
            videoUrl={source.videoUrl!} 
            title={source.title}
            narrator={source.narrator}
          />
        </div>
      )}

      {/* Thumbnail Preview (when not playing) */}
      {!showVideo && (hasImage || hasVideo) && (
        <div 
          className="relative aspect-video bg-slate-900 cursor-pointer group"
          onClick={() => hasVideo && setShowVideo(true)}
        >
          {hasImage ? (
            <img 
              src={displayImage} 
              alt={source.title}
              className={cn(
                "w-full h-full",
                source.thumbnailUrl ? "object-cover" : "object-contain bg-slate-800"
              )}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-slate-800">
              <UserCircle className="w-12 h-12 text-slate-500" />
            </div>
          )}
          {hasVideo && (
            <div className="absolute bottom-2 left-2 w-10 h-10 rounded-full bg-white/90 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Play className="w-5 h-5 text-slate-900 ml-0.5" />
            </div>
          )}
          {source.duration && (
            <div className="absolute bottom-2 right-2 bg-black/70 px-1.5 py-0.5 rounded text-xs text-white font-mono">
              {source.duration}
            </div>
          )}
        </div>
      )}

      {/* Source Info */}
      <div className="p-3">
        {/* Narrator Name - Primary focus */}
        <div className="flex items-center gap-1.5 mb-1">
          <UserCircle className="w-4 h-4 text-accent" />
          <span className="font-bold text-sm text-accent">
            {source.narrator || 'Interview'}
          </span>
        </div>

        {/* Segment number and link */}
        <a 
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-accent transition-colors mb-1"
        >
          {/* Extract segment number from title like "Name Interview Segment 48" */}
          {source.title.match(/Segment\s*\d+/i)?.[0] || 'Interview'}
          <ExternalLink className="w-3 h-3" />
        </a>

        {/* Description/Topic */}
        {source.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">
            {source.description}
          </p>
        )}
      </div>
    </div>
  );
}

export function ChatMessage({ role, content, sources }: ChatMessageProps) {
  const isUser = role === "user";
  const hasSources = sources && sources.length > 0;
  
  // Dynamic relevance threshold based on number of quotes from the source
  // Sources with fewer quotes get a lower bar since they might have one great answer
  const getRelevanceThreshold = (source: Source): number => {
    const quoteCount = source.extractedQuotes?.length || (source.extractedQuote ? 1 : 0);
    if (quoteCount <= 1) return 6;  // Single quotes get more leniency
    if (quoteCount <= 2) return 7;  // 2 quotes = standard threshold
    return 8;  // 3+ quotes should have high overall relevance
  };
  
  // Featured: Sources that have an extracted quote AND meet their dynamic threshold
  const featuredSources = sources?.filter(s => {
    if (!s.extractedQuote) return false;
    const threshold = getRelevanceThreshold(s);
    return (s.relevanceScore ?? 0) >= threshold;
  }) || [];
  
  // More Related: Sources that don't meet the featured criteria
  const moreRelatedSources = sources?.filter(s => {
    if (!s.extractedQuote) return true;  // No quote = more related
    const threshold = getRelevanceThreshold(s);
    return (s.relevanceScore ?? 0) < threshold;
  }) || [];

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

        {/* AI Summary - At the top */}
        {content && content.trim() && (
          <div className={cn(
            "mb-4",
            featuredSources.length > 0 ? "text-foreground" : "prose prose-sm text-muted-foreground"
          )}>
            <ReactMarkdown>{content}</ReactMarkdown>
          </div>
        )}

        {/* SOURCES WITH QUOTES - Shown after summary */}
        {featuredSources.length > 0 && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="mb-4"
          >
            <div className="space-y-4">
              {featuredSources.map((source, idx) => (
                <TranscriptCard key={`featured-${idx}`} source={source} />
              ))}
            </div>
          </motion.div>
        )}

        {/* Empty state - when we have featured sources but also have lower-relevance ones */}
        {featuredSources.length === 0 && moreRelatedSources.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="mb-4 p-4 rounded-lg bg-amber-50 border border-amber-200"
          >
            <p className="text-sm text-amber-800">
              I found {moreRelatedSources.length} related interview{moreRelatedSources.length > 1 ? 's' : ''}, but couldn't find quotes that directly answer your question. 
              Browse the clips below or try rephrasing your question.
            </p>
          </motion.div>
        )}

        {/* More Related Clips - lower relevance sources at bottom */}
        {moreRelatedSources.length > 0 && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4 }}
            className="mt-4 pt-3 border-t border-border/50"
          >
            <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-3 flex items-center gap-2">
              <Play className="w-3 h-3" /> More Related Clips
            </h4>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {moreRelatedSources.map((source, idx) => (
                <SourceCard key={`related-${idx}`} source={source} />
              ))}
            </div>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}
