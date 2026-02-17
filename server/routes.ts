import type { Express } from "express";
import type { Server } from "http";
import { storage } from "./storage";
import { api } from "@shared/routes";
import { z } from "zod";
import { searchDensho, cleanTranscriptBoilerplate } from "./lib/densho";
import OpenAI from "openai";

// Initialize OpenAI client
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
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
      
      // Helper to get initials from a name (e.g., "Mary Kageyama Nomura" -> "MKN" or "MN")
      const getInitials = (name: string): string[] => {
        if (!name) return [];
        const parts = name.split(/\s+/).filter(p => p.length > 0);
        const initials: string[] = [];
        // Full initials (all parts)
        initials.push(parts.map(p => p[0].toUpperCase()).join(''));
        // First and last initial
        if (parts.length >= 2) {
          initials.push(parts[0][0].toUpperCase() + parts[parts.length - 1][0].toUpperCase());
        }
        // Just first initial
        if (parts.length >= 1) {
          initials.push(parts[0][0].toUpperCase());
        }
        return initials;
      };

      // Extract only the interviewee's lines from a transcript
      // This filters out interviewer questions so the AI can only quote the interviewee
      // interviewerInitials: dynamic initials extracted from transcript metadata (e.g., "TI" for Tom Ikeda)
      const extractIntervieweeLines = (transcript: string, narratorName: string, interviewerInitials?: string): string => {
        if (!transcript || !narratorName) return transcript;
        
        // Handle multiple narrators (e.g., "Sachiye Okamoto, Miho Shiroishi" or "Name1 - Name2")
        const narratorSeparators = /[,\-–—]|\s+and\s+/i;
        const narratorNames = narratorName.split(narratorSeparators)
          .map(n => n.trim())
          .filter(n => n.length > 0 && !n.match(/^(Interview|Segment|Part)/i));
        
        // Build patterns that identify ALL interviewees' lines
        const intervieweePatterns: RegExp[] = [];
        const allInitials: string[] = [];
        const allFirstNames: string[] = [];
        
        for (const name of narratorNames) {
          const initials = getInitials(name);
          const firstName = name.split(/\s+/)[0];
          
          allInitials.push(...initials);
          allFirstNames.push(firstName);
          
          intervieweePatterns.push(
            ...initials.map(init => new RegExp(`^${init}:\\s*`, 'i')),
            new RegExp(`^${firstName}:\\s*`, 'i'),
            new RegExp(`^${name}:\\s*`, 'i')
          );
        }
        
        // Common interviewer patterns to identify lines to SKIP
        // Now includes dynamic interviewer initials from transcript metadata
        const interviewerPatterns = [
          /^I:\s*/i,           // "I:"
          /^Interviewer:\s*/i, // "Interviewer:"
          /^Q:\s*/i,           // "Q:"
          /^Int:\s*/i,         // "Int:"
        ];
        
        // Add dynamic interviewer initials if provided (e.g., "TI" for Tom Ikeda)
        if (interviewerInitials && interviewerInitials.length > 0) {
          interviewerPatterns.push(new RegExp(`^${interviewerInitials}:\\s*`, 'i'));
          console.log(`  Using dynamic interviewer pattern: ${interviewerInitials}:`);
        }
        
        // Split transcript into segments by speaker
        // Look for patterns like "XX:" at the start of lines or after newlines
        const speakerPattern = /(?:^|\n)([A-Z][A-Za-z]*(?:\s+[A-Z][A-Za-z]*)*|[A-Z]{1,4}):\s*/g;
        
        const segments: { speaker: string; text: string; isInterviewee: boolean }[] = [];
        let match;
        
        // Find all speaker labels
        const matches: { index: number; speaker: string; fullMatch: string }[] = [];
        while ((match = speakerPattern.exec(transcript)) !== null) {
          matches.push({
            index: match.index,
            speaker: match[1],
            fullMatch: match[0]
          });
        }
        
        // Extract segments between speaker labels
        for (let i = 0; i < matches.length; i++) {
          const current = matches[i];
          const nextIndex = i + 1 < matches.length ? matches[i + 1].index : transcript.length;
          const textStart = current.index + current.fullMatch.length;
          const text = transcript.substring(textStart, nextIndex).trim();
          
          // Check if this speaker is the interviewee
          const speaker = current.speaker;
          const isInterviewee = intervieweePatterns.some(p => p.test(speaker + ':')) ||
                               allInitials.includes(speaker.toUpperCase()) ||
                               allFirstNames.some(fn => speaker.toLowerCase() === fn.toLowerCase()) ||
                               narratorNames.some(n => speaker.toLowerCase() === n.toLowerCase());
          
          const isInterviewer = interviewerPatterns.some(p => p.test(speaker + ':'));
          
          // NEW: If speaker is not the interviewee, treat them as interviewer
          // This handles cases where interviewer initials aren't in our patterns
          const isDefinitelyNotInterviewee = !isInterviewee && segments.some(s => s.isInterviewee);
          
          if (text.length > 0) {
            segments.push({
              speaker,
              text,
              isInterviewee: isInterviewee && !isInterviewer && !isDefinitelyNotInterviewee
            });
          }
        }
        
        // If we found speaker segments, return only interviewee lines
        if (segments.length > 0) {
          const intervieweeSegments = segments.filter(s => s.isInterviewee);
          if (intervieweeSegments.length > 0) {
            // Only log when we successfully extract (reduces noise)
            console.log(`  Speaker separation: extracted ${intervieweeSegments.length}/${segments.length} interviewee segments`);
            return intervieweeSegments.map(s => s.text).join(' ');
          }
        }
        
        // If no clear speaker pattern found, return original transcript
        // This is normal for many transcripts that don't use speaker labels
        return transcript;
      };

      // NEW: Parse transcript into interviewer question → interviewee answer pairs
      // This allows us to find questions similar to the user's query and return the actual answer
      interface QAPair {
        question: string;
        answer: string;
        questionSpeaker: string;
        answerSpeaker: string;
        answerSpeakerFullName?: string; // Full name of the speaker (for multi-narrator interviews)
        index: number; // Original position in transcript for follow-up detection
      }
      
      const parseQuestionAnswerPairs = (transcript: string, narratorName: string, interviewerInitials?: string): QAPair[] => {
        if (!transcript || !narratorName) return [];
        
        // Handle multiple narrators (e.g., "Sachiye Okamoto, Miho Shiroishi" or "Name1 - Name2")
        // Split by comma, " - ", " and ", or look for "Narrators:" in transcript
        const narratorSeparators = /[,\-–—]|\s+and\s+/i;
        const narratorNames = narratorName.split(narratorSeparators)
          .map(n => n.trim())
          .filter(n => n.length > 0 && !n.match(/^(Interview|Segment|Part)/i));
        
        // Collect initials for ALL narrators and build mapping from initials to full name
        const allInitials: string[] = [];
        const allFirstNames: string[] = [];
        const intervieweePatterns: RegExp[] = [];
        const initialsToNameMap: Record<string, string> = {};
        
        for (const name of narratorNames) {
          const initials = getInitials(name);
          const firstName = name.split(/\s+/)[0];
          
          allInitials.push(...initials);
          allFirstNames.push(firstName);
          
          // Map each initials variant to the full name
          initials.forEach(init => {
            initialsToNameMap[init.toUpperCase()] = name;
          });
          initialsToNameMap[firstName.toUpperCase()] = name;
          
          intervieweePatterns.push(
            ...initials.map(init => new RegExp(`^${init}$`, 'i')),
            new RegExp(`^${firstName}$`, 'i'),
            new RegExp(`^${name}$`, 'i')
          );
        }
        
        // For backwards compatibility, use the first narrator's initials
        const initials = allInitials;
        
        // Interviewer patterns
        const interviewerPatternsList = ['I', 'Interviewer', 'Q', 'Int'];
        if (interviewerInitials) {
          interviewerPatternsList.push(interviewerInitials);
        }
        
        if (narratorNames.length > 1) {
          console.log(`    Multi-narrator interview detected: ${narratorNames.join(', ')}`);
          console.log(`    Interviewee initials: ${allInitials.join(', ')}`);
          console.log(`    Initials mapping: ${JSON.stringify(initialsToNameMap)}`);
        }
        
        // Split transcript into segments by speaker
        // Pattern matches speaker labels like "TI:", "JN:", "Interviewer:", etc.
        // The transcript is often continuous text without newlines, so we look for
        // patterns like " TI: " or the label appearing after certain punctuation
        // Match: space/start + 1-4 uppercase letters + colon + space
        const speakerPattern = /(?:^|\s|[.!?])([A-Z]{1,4}):\s+/g;
        
        const segments: { speaker: string; text: string; isInterviewee: boolean; isInterviewer: boolean }[] = [];
        let match;
        
        const matches: { index: number; speaker: string; fullMatch: string }[] = [];
        while ((match = speakerPattern.exec(transcript)) !== null) {
          // Skip matches that are part of metadata headers (like "Interviewer: Tom Ikeda")
          // by checking if this looks like a real speaker turn (not followed by a name)
          const afterMatch = transcript.substring(match.index + match[0].length, match.index + match[0].length + 30);
          const looksLikeMetadata = /^[A-Z][a-z]+\s+[A-Z][a-z]+/.test(afterMatch) && 
                                    (match[1] === 'Interviewer' || match[1] === 'Narrator');
          
          if (!looksLikeMetadata) {
            matches.push({
              index: match.index,
              speaker: match[1],
              fullMatch: match[0]
            });
          }
        }
        
        // If the simple pattern didn't find enough matches, try a more permissive one
        if (matches.length < 2) {
          const altPattern = /\b([A-Z]{2}):\s+/g;
          matches.length = 0; // Clear and retry
          while ((match = altPattern.exec(transcript)) !== null) {
            matches.push({
              index: match.index,
              speaker: match[1],
              fullMatch: match[0]
            });
          }
        }
        
        console.log(`    Speaker matches found: ${matches.length}`);
        if (matches.length > 0 && matches.length <= 20) {
          console.log(`    Speakers: ${matches.slice(0, 10).map(m => m.speaker).join(', ')}${matches.length > 10 ? '...' : ''}`);
        }
        
        // Extract segments
        for (let i = 0; i < matches.length; i++) {
          const current = matches[i];
          const nextIndex = i + 1 < matches.length ? matches[i + 1].index : transcript.length;
          const textStart = current.index + current.fullMatch.length;
          const text = transcript.substring(textStart, nextIndex).trim();
          
          const speaker = current.speaker;
          const isInterviewee = intervieweePatterns.some(p => p.test(speaker)) ||
                               initials.includes(speaker.toUpperCase());
          const isInterviewer = interviewerPatternsList.some(p => p.toUpperCase() === speaker.toUpperCase());
          
          if (text.length > 0) {
            segments.push({ speaker, text, isInterviewee, isInterviewer: isInterviewer || (!isInterviewee && segments.some(s => s.isInterviewee)) });
          }
        }
        
        console.log(`    Segments: ${segments.length} (interviewee: ${segments.filter(s => s.isInterviewee).length}, interviewer: ${segments.filter(s => s.isInterviewer).length})`);
        
        // Build Q&A pairs: find interviewer questions followed by interviewee answers
        const qaPairs: QAPair[] = [];
        
        for (let i = 0; i < segments.length - 1; i++) {
          const current = segments[i];
          const next = segments[i + 1];
          
          // Look for interviewer segment that contains a question (ends with ?)
          if (current.isInterviewer && current.text.includes('?') && next.isInterviewee) {
            // Extract the question part (might be multiple sentences, get the question)
            const questionMatch = current.text.match(/[^.!?]*\?/g);
            if (questionMatch) {
              const question = questionMatch.join(' ').trim();
              // Look up the full name for multi-narrator interviews
              const fullName = initialsToNameMap[next.speaker.toUpperCase()] || undefined;
              // Clean the answer text to remove boilerplate
              const cleanedAnswer = cleanTranscriptBoilerplate(next.text);
              qaPairs.push({
                question,
                answer: cleanedAnswer,
                questionSpeaker: current.speaker,
                answerSpeaker: next.speaker,
                answerSpeakerFullName: fullName,
                index: qaPairs.length // Track original position for follow-up detection
              });
            }
          }
        }
        
        return qaPairs;
      };
      
      // Find the best matching Q&A pair for a user query using keyword matching with synonyms
      // Returns the answer if a good match is found, null otherwise
      const findMatchingAnswer = (userQuery: string, qaPairs: QAPair[]): { answer: string; matchedQuestion: string; score: number } | null => {
        if (qaPairs.length === 0) return null;
        
        // Normalize and extract keywords from user query
        const normalizeText = (text: string) => text.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const stopWords = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'is', 'was', 'are', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'can', 'what', 'how', 'why', 'when', 'where', 'who', 'which', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'like', 'about', 'there', 'here', 'this', 'that', 'these', 'those', 'i', 'me', 'my']);
        
        // Synonym groups for common terms in camp-related questions
        const synonymGroups: string[][] = [
          ['daily', 'day', 'everyday', 'typical', 'routine', 'usual', 'normal', 'regular'],
          ['life', 'live', 'living', 'lifestyle', 'lives'],
          ['camp', 'camps', 'incarceration', 'concentration', 'internment', 'manzanar', 'tule', 'jerome', 'heart', 'mountain', 'topaz', 'poston', 'gila', 'minidoka', 'amache', 'rohwer'],
          ['food', 'eat', 'eating', 'meal', 'meals', 'cafeteria', 'mess', 'dinner', 'breakfast', 'lunch'],
          ['school', 'education', 'class', 'classes', 'learn', 'learning', 'teacher', 'teachers'],
          ['work', 'job', 'jobs', 'working', 'employment'],
          ['family', 'families', 'parents', 'mother', 'father', 'siblings', 'brother', 'sister'],
          ['morning', 'wake', 'waking', 'sunrise', 'dawn'],
          ['night', 'evening', 'sleep', 'sleeping', 'bedtime'],
          ['friend', 'friends', 'friendship', 'friendships', 'social'],
          ['feel', 'feeling', 'feelings', 'felt', 'emotion', 'emotions'],
          ['remember', 'memory', 'memories', 'recall', 'recollect'],
          ['first', 'initial', 'beginning', 'start', 'arrive', 'arrived', 'arrival'],
        ];
        
        // Build a map from word to its synonym group
        const synonymMap = new Map<string, Set<string>>();
        for (const group of synonymGroups) {
          const groupSet = new Set(group);
          for (const word of group) {
            synonymMap.set(word, groupSet);
          }
        }
        
        // Check if two words are synonyms or related
        const areRelated = (word1: string, word2: string): boolean => {
          // Exact match
          if (word1 === word2) return true;
          // Substring match (handles plurals, verb forms)
          if (word1.includes(word2) || word2.includes(word1)) return true;
          // Synonym match
          const synonyms1 = synonymMap.get(word1);
          if (synonyms1 && synonyms1.has(word2)) return true;
          return false;
        };
        
        const getKeywords = (text: string): string[] => {
          return normalizeText(text).split(' ').filter(w => w.length > 2 && !stopWords.has(w));
        };
        
        const userKeywords = getKeywords(userQuery);
        if (userKeywords.length === 0) return [];
        
        const allMatches: { answer: string; matchedQuestion: string; score: number; index: number; isFollowUp?: boolean }[] = [];
        const userNormalized = normalizeText(userQuery);
        
        for (const pair of qaPairs) {
          const questionKeywords = getKeywords(pair.question);
          
          // Count matching keywords (using synonym matching)
          let matchCount = 0;
          for (const userWord of userKeywords) {
            for (const questionWord of questionKeywords) {
              if (areRelated(userWord, questionWord)) {
                matchCount++;
                break;
              }
            }
          }
          
          // Calculate score as percentage of user keywords matched
          const score = matchCount / userKeywords.length;
          
          // Also check if the question contains key phrases from user query
          const questionNormalized = normalizeText(pair.question);
          
          // Boost score if question contains similar phrasing
          let phraseBoost = 0;
          const userPhrases = userNormalized.match(/\b\w+\s+\w+\b/g) || [];
          for (const phrase of userPhrases) {
            if (questionNormalized.includes(phrase)) {
              phraseBoost += 0.2;
            }
          }
          
          const totalScore = Math.min(score + phraseBoost, 1);
          
          // Lowered threshold to 30% to catch more semantic matches
          if (totalScore >= 0.30) {
            allMatches.push({
              answer: pair.answer,
              matchedQuestion: pair.question,
              score: totalScore,
              index: pair.index
            });
          }
        }
        
        // Sort by score descending and return top matches (up to 3)
        allMatches.sort((a, b) => b.score - a.score);
        let topMatches = allMatches.slice(0, 3);
        
        // Include follow-up questions: if a high-scoring Q&A pair has a sequential follow-up
        // in the original transcript, include it even if its score is lower
        const matchedIndices = new Set(topMatches.map(m => m.index));
        const followUps: typeof allMatches = [];
        
        for (const match of topMatches) {
          // Look for the Q&A pair that immediately follows this one in the original transcript
          const followUpIndex = match.index + 1;
          if (!matchedIndices.has(followUpIndex)) {
            // Find the follow-up Q&A pair
            const followUpPair = qaPairs.find(p => p.index === followUpIndex);
            if (followUpPair) {
              // Check if this follow-up was in our allMatches (even with low score)
              const existingMatch = allMatches.find(m => m.index === followUpIndex);
              if (existingMatch) {
                followUps.push({ ...existingMatch, isFollowUp: true });
                matchedIndices.add(followUpIndex);
                console.log(`    + Including follow-up (index ${followUpIndex}): "${existingMatch.matchedQuestion.substring(0, 50)}..."`);
              } else {
                // Include it anyway as a contextual follow-up with a minimal score
                followUps.push({
                  answer: followUpPair.answer,
                  matchedQuestion: followUpPair.question,
                  score: 0.1, // Low score but included for context
                  index: followUpPair.index,
                  isFollowUp: true
                });
                matchedIndices.add(followUpIndex);
                console.log(`    + Including contextual follow-up (index ${followUpIndex}): "${followUpPair.question.substring(0, 50)}..."`);
              }
            }
          }
        }
        
        // Merge follow-ups with top matches, maintaining order by original index
        const finalMatches = [...topMatches, ...followUps];
        finalMatches.sort((a, b) => a.index - b.index); // Sort by transcript order
        
        if (finalMatches.length > 0) {
          console.log(`  Found ${topMatches.length} matching Q&A pairs (+${followUps.length} follow-ups):`);
          finalMatches.forEach((m, i) => {
            const marker = (m as any).isFollowUp ? ' [follow-up]' : '';
            console.log(`    ${i+1}. (score: ${m.score.toFixed(2)}${marker}): "${m.matchedQuestion.substring(0, 60)}..."`);
          });
        }
        
        return finalMatches;
      };

      // 4. Construct prompt with context
      // Send FULL transcript for context (helps AI understand what's being discussed)
      // But also extract interviewee-only text to ensure quotes come from there
      
      // NEW: First, try to find matching Q&A pairs for each source
      // Store ALL matched answers (multiple per source) to use later
      const matchedAnswersMap = new Map<number, { answer: string; matchedQuestion: string; score: number }[]>();
      
      console.log(`\n--- STAGE 0: QUESTION MATCHING ---`);
      console.log(`Looking for interviewer questions similar to: "${message}"`);
      
      sources.forEach((s, i) => {
        const transcript = (s as any).transcriptText;
        const interviewerInitials = (s as any).interviewerInitials;
        const narrator = s.narrator || 'Unknown';
        
        if (transcript && transcript.length > 50) {
          console.log(`  Source ${i + 1} (${narrator}): Parsing Q&A pairs...`);
          const qaPairs = parseQuestionAnswerPairs(transcript, narrator, interviewerInitials);
          console.log(`    Found ${qaPairs.length} Q&A pairs`);
          
          if (qaPairs.length > 0) {
            const matches = findMatchingAnswer(message, qaPairs);
            if (matches.length > 0) {
              matchedAnswersMap.set(i, matches);
              matches.forEach((match, idx) => {
                console.log(`    ✓ MATCH ${idx + 1}: "${match.matchedQuestion.substring(0, 50)}..."`);
                console.log(`      Answer: "${match.answer.substring(0, 60)}..."`);
              });
            }
          }
        }
      });
      
      const totalMatches = Array.from(matchedAnswersMap.values()).reduce((sum, arr) => sum + arr.length, 0);
      console.log(`  Total matched answers: ${totalMatches} across ${matchedAnswersMap.size} sources`);
      
      const contextText = sources.map((s, i) => {
        const transcript = (s as any).transcriptText;
        const interviewerInitials = (s as any).interviewerInitials; // e.g., "TI" for Tom Ikeda
        const hasTranscript = transcript && transcript.length > 50;
        const narrator = s.narrator || 'Unknown';
        
        // Handle multiple narrators for initials display
        const narratorSeparators = /[,\-–—]|\s+and\s+/i;
        const narratorNames = narrator.split(narratorSeparators)
          .map((n: string) => n.trim())
          .filter((n: string) => n.length > 0 && !n.match(/^(Interview|Segment|Part)/i));
        const initials = narratorNames.flatMap((name: string) => getInitials(name));
        
        // Check if we have pre-matched answers for this source (can be multiple)
        const matchedAnswers = matchedAnswersMap.get(i) || [];
        
        // Extract only the interviewee's lines for quoting (now with dynamic interviewer initials)
        const intervieweeOnly = hasTranscript ? extractIntervieweeLines(transcript, narrator, interviewerInitials) : '';
        const hasFilteredTranscript = intervieweeOnly && intervieweeOnly.length > 30;
        
        // Build matched answer section if we found matches (can show multiple quotes)
        let matchedAnswerSection = '';
        if (matchedAnswers.length > 0) {
          matchedAnswerSection = '\n⭐ SUGGESTED QUOTES (interviewer asked similar questions - use these!):\n';
          matchedAnswers.forEach((match, idx) => {
            matchedAnswerSection += `\nSuggested Quote ${idx + 1} (from question: "${match.matchedQuestion.substring(0, 80)}..."):\n"${match.answer}"\n`;
          });
          matchedAnswerSection += '\n(IMPORTANT: Include ALL of these suggested quotes if they are relevant to the question! Each one provides valuable perspective.)';
        }
        
        return `SOURCE ${i + 1}:
INTERVIEWEE (narrator): ${narrator}
Interviewee's initials: ${initials.join(', ')}
Segment Title: ${s.title}
Topic: ${s.description || 'N/A'}${matchedAnswerSection}
${hasTranscript ? `FULL TRANSCRIPT (for context - interviewer questions help you understand what's being discussed):\n"${transcript}"` : 'No transcript available.'}
${hasFilteredTranscript ? `\nINTERVIEWEE'S WORDS ONLY (your quotes MUST come from this text):\n"${intervieweeOnly}"` : ''}`;
      }).join("\n\n---\n\n");

      // Check how many sources have transcripts
      const sourcesWithTranscripts = sources.filter((s: any) => s.transcriptText && s.transcriptText.length > 50).length;
      
      // ========== STAGE 1: RELEVANCE SCORING ==========
      // Quick pass to score each source's relevance to the question
      // This filters out irrelevant sources before expensive quote extraction
      
      interface RelevanceScore {
        source: number;
        score: number;
        reason: string;
      }
      
      let relevanceScores: RelevanceScore[] = [];
      
      if (sources.length > 0 && sourcesWithTranscripts > 0) {
        console.log("=== STAGE 1: Relevance Scoring ===");
        
        // Build a condensed view for relevance scoring (cheaper than full transcripts)
        const condensedSources = sources.map((s, i) => {
          const transcript = (s as any).transcriptText;
          const hasTranscript = transcript && transcript.length > 50;
          // Use first 500 chars of transcript for quick relevance check
          const preview = hasTranscript ? transcript.substring(0, 500) + '...' : 'No transcript';
          
          return `SOURCE ${i + 1}:
Narrator: ${s.narrator || 'Unknown'}
Title: ${s.title}
Topic: ${s.description || 'N/A'}
Preview: "${preview}"`;
        }).join("\n\n");
        
        const relevancePrompt = `You are scoring the relevance of interview sources to a user's question.

USER'S QUESTION: "${message}"

Rate each source's relevance on a scale of 1-10:
- 10: Directly discusses the EXACT topic the user asked about
- 7-9: Discusses closely related aspects of the topic
- 4-6: Tangentially related or discusses the general subject area
- 1-3: Not relevant to the user's question

BE STRICT: Only score 7+ if the source DIRECTLY addresses what the user is asking.
For example, if the user asks "What was it like arriving at camp?" - only sources discussing ARRIVAL should score 7+, not general camp life.

Return ONLY a JSON array with this format (no other text):
[{"source": 1, "score": 8, "reason": "Discusses first impressions upon arriving at camp"}, {"source": 2, "score": 3, "reason": "About pre-war life, not camp arrival"}]

SOURCES TO EVALUATE:

${condensedSources}`;

        try {
          const relevanceCompletion = await openai.chat.completions.create({
            model: "gpt-3.5-turbo",
            messages: [
              { role: "system", content: relevancePrompt },
              { role: "user", content: "Score the relevance of each source." }
            ],
            temperature: 0.3,
            max_tokens: 500
          });
          
          const relevanceResponse = relevanceCompletion.choices[0]?.message?.content || "[]";
          console.log("Relevance scores raw:", relevanceResponse);
          
          try {
            // Try to parse JSON, handling potential markdown code blocks
            let jsonStr = relevanceResponse.trim();
            if (jsonStr.startsWith("```")) {
              jsonStr = jsonStr.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
            }
            relevanceScores = JSON.parse(jsonStr);
            
            // Log the scores
            for (const rs of relevanceScores) {
              console.log(`  Source ${rs.source}: score=${rs.score}, reason="${rs.reason}"`);
            }
          } catch (parseError) {
            console.log("Failed to parse relevance scores, using all sources");
            // Default to moderate scores if parsing fails
            relevanceScores = sources.map((_, i) => ({ source: i + 1, score: 5, reason: "Parse error" }));
          }
        } catch (error) {
          console.log("Relevance scoring failed, using all sources");
          relevanceScores = sources.map((_, i) => ({ source: i + 1, score: 5, reason: "API error" }));
        }
      }
      
      // BOOST: Increase relevance scores for sources with matched interviewer questions
      // These are highly valuable because the interviewer already asked a similar question
      for (const [sourceIdx, matchedAnswers] of matchedAnswersMap) {
        const existingScore = relevanceScores.find(rs => rs.source === sourceIdx + 1);
        if (existingScore && matchedAnswers.length > 0) {
          // Use the best match score for boosting
          const bestMatchScore = Math.max(...matchedAnswers.map(m => m.score));
          const boost = Math.min(3, bestMatchScore * 3); // Boost based on match quality
          const newScore = Math.min(10, existingScore.score + boost);
          console.log(`  Boosting source ${sourceIdx + 1} from ${existingScore.score} to ${newScore} (${matchedAnswers.length} matched Q&A pairs)`);
          existingScore.score = newScore;
          existingScore.reason = `${existingScore.reason} [MATCHED: ${matchedAnswers.length} interviewer question(s)]`;
        }
      }
      
      // Filter to relevant sources (score >= 4) - be inclusive since search already filtered
      const RELEVANCE_THRESHOLD = 4;
      const highRelevanceSources = sources.filter((_, i) => {
        const score = relevanceScores.find(rs => rs.source === i + 1)?.score || 0;
        return score >= RELEVANCE_THRESHOLD;
      });
      
      // Map original indices to scores for later use
      const sourceRelevanceMap = new Map<number, RelevanceScore>();
      for (const rs of relevanceScores) {
        sourceRelevanceMap.set(rs.source - 1, rs); // Convert to 0-indexed
      }
      
      console.log(`High relevance sources: ${highRelevanceSources.length} of ${sources.length}`);
      
      // Use high-relevance sources if available, otherwise fall back to all sources
      const sourcesToProcess = highRelevanceSources.length > 0 ? highRelevanceSources : sources;
      
      // Rebuild context text with only high-relevance sources
      const filteredContextText = sourcesToProcess.map((s, i) => {
        const transcript = (s as any).transcriptText;
        const interviewerInitials = (s as any).interviewerInitials;
        const hasTranscript = transcript && transcript.length > 50;
        const narrator = s.narrator || 'Unknown';
        
        // Handle multiple narrators for initials display
        const narratorSeparators = /[,\-–—]|\s+and\s+/i;
        const narratorNames = narrator.split(narratorSeparators)
          .map((n: string) => n.trim())
          .filter((n: string) => n.length > 0 && !n.match(/^(Interview|Segment|Part)/i));
        const initials = narratorNames.flatMap((name: string) => getInitials(name));
        const narratorInfo = (s as any).narratorInfo;
        
        // Extract only the interviewee's lines for quoting
        const intervieweeOnly = hasTranscript ? extractIntervieweeLines(transcript, narrator, interviewerInitials) : '';
        const hasFilteredTranscript = intervieweeOnly && intervieweeOnly.length > 30;
        
        // Find relevance info for this source
        const originalIdx = sources.indexOf(s);
        const relevanceInfo = sourceRelevanceMap.get(originalIdx);
        const relevanceNote = relevanceInfo ? `\nRELEVANCE: Score ${relevanceInfo.score}/10 - ${relevanceInfo.reason}` : '';
        
        // Check if we have pre-matched answers for this source (can be multiple)
        const matchedAnswers = matchedAnswersMap.get(originalIdx) || [];
        let matchedAnswerSection = '';
        if (matchedAnswers.length > 0) {
          matchedAnswerSection = '\n⭐ SUGGESTED QUOTES (from matching interviewer questions - use these!):\n';
          matchedAnswers.forEach((match, idx) => {
            matchedAnswerSection += `\nQuote ${idx + 1} (Q: "${match.matchedQuestion.substring(0, 60)}..."):\n"${match.answer}"\n`;
          });
          matchedAnswerSection += '\n(PRIORITY: Use ALL of these quotes if they are relevant! Include multiple quotes from the same person - each adds value.)';
        }
        
        // Build narrator bio section
        const narratorBioSection = narratorInfo?.bio 
          ? `\nNARRATOR BIO: ${narratorInfo.bio}` 
          : '';
        
        return `SOURCE ${i + 1}:
INTERVIEWEE (narrator): ${narrator}
Interviewee's initials: ${initials.join(', ')}${narratorBioSection}
Segment Title: ${s.title}
Topic: ${s.description || 'N/A'}${relevanceNote}${matchedAnswerSection}
${hasTranscript ? `FULL TRANSCRIPT (for context - interviewer questions help you understand what's being discussed):\n"${transcript}"` : 'No transcript available.'}
${hasFilteredTranscript ? `\nINTERVIEWEE'S WORDS ONLY (your quotes MUST come from this text):\n"${intervieweeOnly}"` : ''}`;
      }).join("\n\n---\n\n");
      
      // ========== STAGE 2: QUOTE EXTRACTION ==========
      
      const systemPrompt = `You are a quote extractor for the Densho Digital Repository of Japanese American oral histories.

YOUR TASK: Find quotes that help answer the user's question. Prioritize quotes that are directly relevant, but also include quotes that provide helpful context or related insights.

USER'S QUESTION: "${message}"

⭐ PRIORITY: SUGGESTED QUOTES
Some sources may include "⭐ SUGGESTED QUOTES" - answers to questions the interviewer already asked that are SIMILAR to the user's question. 
- If a source has SUGGESTED QUOTES, USE THEM as your quotes for that source
- A source may have MULTIPLE suggested quotes - you can use more than one quote from the same person if they address different aspects of the question
- These are the BEST possible quotes because they directly answer similar questions
- Only ignore a SUGGESTED QUOTE if it's completely off-topic from what the user asked

HOW TO USE THE TRANSCRIPTS:
Each source may include:
1. ⭐ SUGGESTED QUOTE - A pre-matched answer to a similar interviewer question. USE THIS FIRST if available!
2. FULL TRANSCRIPT - Contains both interviewer questions and interviewee responses. Use this to UNDERSTAND THE CONTEXT.
3. INTERVIEWEE'S WORDS ONLY - Contains only the interviewee's responses. Your quotes MUST come from this section (or the SUGGESTED QUOTE).

The interviewer's questions help you understand what topic the interviewee is responding to, but you should NEVER include interviewer questions in your quotes.

QUOTE SELECTION GUIDANCE:
- BEST: ⭐ SUGGESTED QUOTES (interviewer asked a similar question - use these!)
- GREAT: Other quotes that directly answer the user's question with specific details
- GOOD: Quotes that relate to the topic and provide valuable firsthand perspective
- ACCEPTABLE: Quotes that touch on the broader theme and give insight into the experience
- USE NONE ONLY IF: The source truly has nothing related to the question's topic area

IMPORTANT: Users want to hear from survivors. Try to find at least 2-3 meaningful quotes across the sources. Only use NONE if a source is genuinely off-topic.

MULTIPLE QUOTES FROM SAME SOURCE: If a source has multiple suggested quotes that are ALL relevant to the user's question, include ALL of them - don't just pick one! Each quote may reveal a different aspect of the answer. When in doubt, include more quotes rather than fewer.

RESPONSE FORMAT - Use this EXACT format for EACH source:
[SOURCE 1 QUOTE]: "A detailed 2-4 sentence quote from the INTERVIEWEE'S WORDS ONLY section"
[SOURCE 1 RELEVANCE]: One sentence explaining how this quote relates to the user's question
[SOURCE 1 NARRATOR]: One sentence introducing who this narrator is based on their bio (e.g., "Mary was a Nisei woman who grew up in Los Angeles and was incarcerated at Manzanar.")

If a source has MULTIPLE relevant suggested quotes, include additional quotes:
[SOURCE 1 QUOTE 2]: "A second quote from the same person"
[SOURCE 1 RELEVANCE 2]: Explanation of how this quote adds to the answer
[SOURCE 1 QUOTE 3]: "A third quote if relevant"
[SOURCE 1 RELEVANCE 3]: Explanation

[SOURCE 2 QUOTE]: "Another quote from the INTERVIEWEE'S WORDS ONLY section"
[SOURCE 2 RELEVANCE]: One sentence explaining the connection to the question
[SOURCE 2 NARRATOR]: One sentence about who this narrator is

[SOURCE 3 QUOTE]: "Quote from third source"
[SOURCE 3 RELEVANCE]: Explanation of relevance
[SOURCE 3 NARRATOR]: Brief narrator introduction

[ANSWER]: Answer the user's question in 2-3 sentences, synthesizing insights from the quotes. If the quotes don't directly answer but provide related perspectives, explain what the quotes reveal about the topic.

RULES:
1. TRY TO FIND QUOTES: Only use NONE if a source is truly unrelated. Related perspectives are valuable!
2. Quotes should be 2-4 sentences - long enough to tell a story or convey real meaning
3. Pick quotes with specific details, emotions, or vivid descriptions
4. **CRITICAL**: Quotes MUST be EXACT text that appears in that source's "INTERVIEWEE'S WORDS ONLY" section. NEVER mix up quotes between sources. Each source's quote must come from THAT source's transcript only.
5. If a source has NO relevant content at all, write: [SOURCE X QUOTE]: NONE and [SOURCE X RELEVANCE]: Not related to this topic
6. The [ANSWER] section should help the user understand what they learned from the quotes
7. For [NARRATOR]: Write a brief, humanizing introduction based on the NARRATOR BIO. Include their background, where they were from, and any relevant details about their experience. If no bio is available, just use their name.
8. **INCLUDE ALL RELEVANT QUOTES**: If a source has 2 or 3 suggested quotes that ALL answer the question, include ALL of them! Use [SOURCE X QUOTE 2] and [SOURCE X QUOTE 3] for additional quotes from the same source. This is REQUIRED when multiple relevant quotes exist.
9. NEVER fabricate or paraphrase quotes. Use the EXACT words from the transcript.

${sourcesToProcess.length > 0 ? `SOURCES TO SEARCH (${sourcesToProcess.length} high-relevance sources):\n\n${filteredContextText}` : `No highly relevant interview transcripts were found for this specific question.

Please respond with:
[ANSWER]: I couldn't find interview quotes that directly answer "${message}". However, I can share some context: [provide 2-3 sentences of historical background about the topic]. 

You might try asking about specific aspects like:
- Daily life in the camps
- Experiences arriving at or leaving camp
- Food, school, or work in the camps
- Military service (442nd, 100th Battalion)
- Family experiences during incarceration`}
`;

      // 5. Call OpenAI
      const completion = await openai.chat.completions.create({
        model: "gpt-3.5-turbo",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: message }
        ],
      });

      const aiResponse = completion.choices[0]?.message?.content || "I couldn't generate a response.";
      
      console.log("AI Response:", aiResponse);

      // Helper function to remove interviewer questions from the start of quotes
      // Returns empty string if the entire quote appears to be an interviewer question
      const cleanInterviewerQuestions = (quote: string): string => {
        if (!quote) return quote;
        
        // First, clean up any transcript boilerplate (segment markers, copyright notices)
        let cleaned = cleanTranscriptBoilerplate(quote);
        
        // Pattern 1: Remove questions at the start (ends with ?)
        // e.g., "What were your feelings about leaving camp? Happy, adventurous..."
        // Keep trying to remove leading questions until none remain
        let prevLength = 0;
        while (cleaned.length !== prevLength) {
          prevLength = cleaned.length;
          // Match question at start: anything ending with ? followed by space and more content
          // Use [\s\S] instead of . with s flag for multiline matching
          const questionMatch = cleaned.match(/^([^?]+\?)\s+([\s\S]+)$/);
          if (questionMatch && questionMatch[2] && questionMatch[2].length > 20) {
            // Only remove if the remaining content is substantial
            cleaned = questionMatch[2].trim();
          }
        }
        
        // Pattern 2: Remove common interviewer prefixes
        // e.g., "I: What was it like? MKN: It was amazing..."
        const prefixPatterns = [
          /^[A-Z]{1,3}:\s*[^:]+\?\s*/,  // "I: Question? " or "TI: Question? "
          /^Interviewer:\s*[^:]+\?\s*/i,  // "Interviewer: Question? "
          /^Q:\s*[^:]+\?\s*/i,  // "Q: Question? "
        ];
        
        for (const pattern of prefixPatterns) {
          cleaned = cleaned.replace(pattern, '').trim();
        }
        
        // Pattern 3: Remove speaker labels at the start of the response
        // e.g., "MKN: It was amazing" -> "It was amazing"
        cleaned = cleaned.replace(/^[A-Z]{1,4}:\s*/, '').trim();
        
        // NEW Pattern 4: Check if the quote is entirely/mostly a question (interviewer question slipped through)
        // If the quote ends with ? and doesn't have substantial non-question content, it's likely an interviewer question
        const trimmedQuote = cleaned.trim();
        if (trimmedQuote.endsWith('?')) {
          // Count how much of the quote is questions vs statements
          const sentences = trimmedQuote.split(/(?<=[.?!])\s+/);
          const questionSentences = sentences.filter(s => s.trim().endsWith('?'));
          const statementSentences = sentences.filter(s => !s.trim().endsWith('?') && s.trim().length > 10);
          
          // If mostly questions and no substantial statements, this is likely an interviewer question
          if (questionSentences.length >= sentences.length * 0.7 && statementSentences.length === 0) {
            console.log(`  Rejected quote as interviewer question: "${trimmedQuote.substring(0, 60)}..."`);
            return ''; // Return empty to indicate invalid quote
          }
        }
        
        // NEW Pattern 5: Detect common interviewer question phrases at the start
        // These are phrases interviewers commonly use, not interviewees
        const interviewerPhrases = [
          /^(So |And |I mean,? |Can you |Could you |Would you |Do you |Did you |What |How |Why |When |Where |Tell me )/i
        ];
        
        // Only reject if the quote is short AND starts with interviewer phrase AND ends with ?
        if (trimmedQuote.length < 200 && trimmedQuote.endsWith('?')) {
          for (const phrase of interviewerPhrases) {
            if (phrase.test(trimmedQuote)) {
              // Check if this looks like a question without a response
              const hasStatementAfter = /\?\s+[A-Z][^?]+[.!]/.test(trimmedQuote);
              if (!hasStatementAfter) {
                console.log(`  Rejected likely interviewer question: "${trimmedQuote.substring(0, 60)}..."`);
                return ''; // Return empty to indicate invalid quote
              }
            }
          }
        }
        
        // Pattern 6: If quote starts with lowercase after cleaning, capitalize it
        if (cleaned.length > 0 && cleaned[0] === cleaned[0].toLowerCase() && cleaned[0].match(/[a-z]/)) {
          cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
        }
        
        return cleaned;
      };

      // 6. Parse AI response to extract quotes, relevance explanations, and narrator summaries for each filtered source
      // Now supports MULTIPLE quotes per source
      const extractedQuotesMap = new Map<number, string[]>(); // Map original source index to array of quotes
      const relevanceExplanationsMap = new Map<number, string[]>(); // Map original source index to array of relevance explanations
      const narratorSummariesMap = new Map<number, string>(); // Map original source index to narrator summary
      
      // Helper to deduplicate quotes - keeps only the longer version when one quote contains another
      const deduplicateQuotes = (quotes: string[]): string[] => {
        if (quotes.length <= 1) return quotes;
        
        const result: string[] = [];
        const normalizedQuotes = quotes.map(q => q.toLowerCase().replace(/\s+/g, ' ').trim());
        
        for (let i = 0; i < quotes.length; i++) {
          let isSubset = false;
          const norm1 = normalizedQuotes[i];
          
          for (let j = 0; j < quotes.length; j++) {
            if (i === j) continue;
            const norm2 = normalizedQuotes[j];
            
            // Check if quote i is contained in quote j (making j the longer/better version)
            // Use first 50 chars to handle minor differences in truncation
            const snippet1 = norm1.substring(0, 50);
            const snippet2 = norm2.substring(0, 50);
            
            if (norm2.includes(snippet1) && quotes[j].length > quotes[i].length) {
              isSubset = true;
              break;
            }
            // Also check if they start the same way (same quote, different lengths)
            if (snippet1 === snippet2 && quotes[j].length > quotes[i].length) {
              isSubset = true;
              break;
            }
          }
          
          if (!isSubset) {
            result.push(quotes[i]);
          }
        }
        
        return result;
      };
      
      // Helper to check if an answer is substantive enough to display as a quote
      const isSubstantiveAnswer = (answer: string): boolean => {
        if (!answer) return false;
        const trimmed = answer.trim();
        
        // Minimum length check (at least 20 characters)
        if (trimmed.length < 20) return false;
        
        // Word count check (at least 5 words)
        const words = trimmed.split(/\s+/).filter(w => w.length > 0);
        if (words.length < 5) return false;
        
        // Filter out trivial responses (simple affirmations, clarifications, etc.)
        const trivialPatterns = [
          /^(yes|no|yeah|yep|nope|uh-huh|mm-hmm|right|okay|ok|pardon me|excuse me|huh|what|sure|maybe|i see|i think so|i guess|i don't know|i'm not sure)\.?$/i,
          /^(pardon|pardon me)\??$/i,
          /^(that's right|that's correct|exactly|correct|absolutely)\.?$/i,
        ];
        
        for (const pattern of trivialPatterns) {
          if (pattern.test(trimmed)) return false;
        }
        
        return true;
      };
      
      // Store matched interviewer questions, full answers, and speaker names for each source (from Q&A matching stage)
      // Filter out trivial/short answers that aren't meaningful as standalone quotes
      const matchedQuestionsMap = new Map<number, string[]>();
      const matchedFullAnswersMap = new Map<number, string[]>(); // Full answers for "see more" feature
      const matchedSpeakersMap = new Map<number, string[]>(); // Speaker names for multi-narrator interviews
      for (const [sourceIdx, matches] of matchedAnswersMap) {
        // Filter to only substantive answers
        const substantiveMatches = matches.filter(m => isSubstantiveAnswer(m.answer));
        
        if (substantiveMatches.length > 0) {
          matchedQuestionsMap.set(sourceIdx, substantiveMatches.map(m => m.matchedQuestion));
          matchedFullAnswersMap.set(sourceIdx, substantiveMatches.map(m => m.answer));
          matchedSpeakersMap.set(sourceIdx, substantiveMatches.map(m => m.answerSpeakerFullName || ''));
          
          if (substantiveMatches.length < matches.length) {
            console.log(`  Filtered ${matches.length - substantiveMatches.length} trivial answers from source ${sourceIdx + 1}`);
          }
        }
      }
      
      // Helper to check if a quote appears in a transcript (stricter validation)
      const quoteExistsInTranscript = (quote: string, transcript: string): boolean => {
        if (!quote || !transcript) return false;
        // Normalize both for comparison (remove extra whitespace, lowercase)
        const normalizeText = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').replace(/[^\w\s]/g, '');
        const normalizedQuote = normalizeText(quote);
        const normalizedTranscript = normalizeText(transcript);
        
        // STRICTER CHECK 1: Look for at least one 5+ word phrase from the quote in the transcript
        const quoteWords = normalizedQuote.split(' ').filter(w => w.length > 2);
        let foundLongPhrase = false;
        
        // Check if any 5-word sequence from the quote appears in the transcript
        for (let i = 0; i <= quoteWords.length - 5; i++) {
          const phrase = quoteWords.slice(i, i + 5).join(' ');
          if (normalizedTranscript.includes(phrase)) {
            foundLongPhrase = true;
            break;
          }
        }
        
        // STRICTER CHECK 2: For shorter quotes, require 85% word match AND at least one 3-word phrase
        if (!foundLongPhrase) {
          // Check for 3-word phrase
          let found3WordPhrase = false;
          for (let i = 0; i <= quoteWords.length - 3; i++) {
            const phrase = quoteWords.slice(i, i + 3).join(' ');
            if (normalizedTranscript.includes(phrase)) {
              found3WordPhrase = true;
              break;
            }
          }
          
          if (!found3WordPhrase) {
            console.log(`    Quote validation: No phrase match found`);
            return false;
          }
          
          // Also check word match percentage (stricter: 85%)
          const significantWords = quoteWords.filter(w => w.length > 4);
          if (significantWords.length > 0) {
            let matchCount = 0;
            for (const word of significantWords) {
              if (normalizedTranscript.includes(word)) matchCount++;
            }
            const matchPercent = matchCount / significantWords.length;
            if (matchPercent < 0.85) {
              console.log(`    Quote validation: Only ${(matchPercent * 100).toFixed(0)}% word match (need 85%)`);
              return false;
            }
          }
        }
        
        return true;
      };
      
      for (let i = 1; i <= sourcesToProcess.length; i++) {
        const originalIdx = sources.indexOf(sourcesToProcess[i - 1]);
        const currentSource = sourcesToProcess[i - 1];
        const transcript = (currentSource as any).transcriptText || '';
        const narrator = currentSource.narrator || '';
        
        // Initialize arrays for this source's multiple quotes
        const quotesForSource: string[] = [];
        const relevancesForSource: string[] = [];
        
        // Extract PRIMARY quote: [SOURCE X QUOTE]
        const quoteRegex = new RegExp(`\\[SOURCE ${i} QUOTE\\]:\\s*"([^"]+)"`, 'i');
        const simpleQuoteRegex = /\[QUOTE\]:\s*"([^"]+)"/i;
        let match = aiResponse.match(quoteRegex);
        if (!match && i === 1) {
          match = aiResponse.match(simpleQuoteRegex);
        }
        
        if (match && match[1] && match[1].toUpperCase() !== 'NONE' && !match[1].toLowerCase().includes('no relevant')) {
          const cleanedQuote = cleanInterviewerQuestions(match[1].trim());
          console.log(`Quote ${i}.1 cleaned: "${match[1].substring(0, 50)}..." -> "${cleanedQuote ? cleanedQuote.substring(0, 50) + '...' : '(REJECTED)'}"`);
          
          const quoteValid = quoteExistsInTranscript(cleanedQuote, transcript);
          if (!quoteValid) {
            console.log(`  ⚠️ Quote ${i}.1 REJECTED: doesn't match source transcript`);
          } else if (cleanedQuote && cleanedQuote.length > 10) {
            quotesForSource.push(cleanedQuote);
          }
        }
        
        // Extract ADDITIONAL quotes: [SOURCE X QUOTE 2], [SOURCE X QUOTE 3], etc.
        for (let q = 2; q <= 5; q++) {
          const additionalQuoteRegex = new RegExp(`\\[SOURCE ${i} QUOTE ${q}\\]:\\s*"([^"]+)"`, 'i');
          const additionalMatch = aiResponse.match(additionalQuoteRegex);
          
          if (additionalMatch && additionalMatch[1] && additionalMatch[1].toUpperCase() !== 'NONE') {
            const cleanedQuote = cleanInterviewerQuestions(additionalMatch[1].trim());
            console.log(`Quote ${i}.${q} cleaned: "${additionalMatch[1].substring(0, 50)}..." -> "${cleanedQuote ? cleanedQuote.substring(0, 50) + '...' : '(REJECTED)'}"`);
            
            const quoteValid = quoteExistsInTranscript(cleanedQuote, transcript);
            if (!quoteValid) {
              console.log(`  ⚠️ Quote ${i}.${q} REJECTED: doesn't match source transcript`);
            } else if (cleanedQuote && cleanedQuote.length > 10) {
              quotesForSource.push(cleanedQuote);
            }
          }
        }
        
        // Store all quotes for this source
        // If AI quotes are missing or were rejected, fall back to matched Q&A answers
        const matchedAnswers = matchedAnswersMap.get(originalIdx) || [];
        
        if (quotesForSource.length > 0 && originalIdx !== -1) {
          // We have valid AI quotes - use them, but fill in gaps from matched answers
          // Ensure we have at least as many quotes as matched answers
          while (quotesForSource.length < matchedAnswers.length) {
            const nextMatchIdx = quotesForSource.length;
            if (matchedAnswers[nextMatchIdx]) {
              quotesForSource.push(matchedAnswers[nextMatchIdx].answer);
              console.log(`  Quote ${i}.${nextMatchIdx + 1} filled from matched Q&A`);
            }
          }
          // Deduplicate - keep only longer version when quotes overlap
          const dedupedQuotes = deduplicateQuotes(quotesForSource);
          if (dedupedQuotes.length < quotesForSource.length) {
            console.log(`  Source ${i}: Deduplicated ${quotesForSource.length} -> ${dedupedQuotes.length} quotes`);
          }
          extractedQuotesMap.set(originalIdx, dedupedQuotes);
          console.log(`  Source ${i} total quotes: ${dedupedQuotes.length}`);
        } else if (matchedAnswers.length > 0 && originalIdx !== -1) {
          // No valid AI quotes - use matched answers directly as quotes
          const matchedQuotesFromAnswers = matchedAnswers.map(m => m.answer);
          // Deduplicate - keep only longer version when quotes overlap
          const dedupedQuotes = deduplicateQuotes(matchedQuotesFromAnswers);
          if (dedupedQuotes.length < matchedQuotesFromAnswers.length) {
            console.log(`  Source ${i}: Deduplicated ${matchedQuotesFromAnswers.length} -> ${dedupedQuotes.length} quotes`);
          }
          extractedQuotesMap.set(originalIdx, dedupedQuotes);
          console.log(`  Source ${i}: Using ${dedupedQuotes.length} quotes from matched Q&A (AI quotes rejected/missing)`);
        }
        
        // Extract PRIMARY relevance: [SOURCE X RELEVANCE]
        const relevanceRegex = new RegExp(`\\[SOURCE ${i} RELEVANCE\\]:\\s*([^\\[\\n]+)`, 'i');
        const simpleRelevanceRegex = /\[RELEVANCE\]:\s*([^\[\n]+)/i;
        let relevanceMatch = aiResponse.match(relevanceRegex);
        if (!relevanceMatch && i === 1) {
          relevanceMatch = aiResponse.match(simpleRelevanceRegex);
        }
        
        if (relevanceMatch && relevanceMatch[1]) {
          const relevanceExplanation = relevanceMatch[1].trim();
          if (!relevanceExplanation.toLowerCase().includes('not relevant')) {
            relevancesForSource.push(relevanceExplanation);
            console.log(`Relevance ${i}.1: "${relevanceExplanation.substring(0, 60)}..."`);
          }
        }
        
        // Extract ADDITIONAL relevance explanations: [SOURCE X RELEVANCE 2], etc.
        for (let q = 2; q <= 5; q++) {
          const additionalRelevanceRegex = new RegExp(`\\[SOURCE ${i} RELEVANCE ${q}\\]:\\s*([^\\[\\n]+)`, 'i');
          const additionalRelMatch = aiResponse.match(additionalRelevanceRegex);
          
          if (additionalRelMatch && additionalRelMatch[1]) {
            relevancesForSource.push(additionalRelMatch[1].trim());
            console.log(`Relevance ${i}.${q}: "${additionalRelMatch[1].trim().substring(0, 60)}..."`);
          }
        }
        
        if (relevancesForSource.length > 0 && originalIdx !== -1) {
          relevanceExplanationsMap.set(originalIdx, relevancesForSource);
        }
        
        // Match [SOURCE X NARRATOR]: ... patterns (only one per source)
        const narratorRegex = new RegExp(`\\[SOURCE ${i} NARRATOR\\]:\\s*([^\\[\\n]+)`, 'i');
        const simpleNarratorRegex = /\[NARRATOR\]:\s*([^\[\n]+)/i;
        let narratorMatch = aiResponse.match(narratorRegex);
        if (!narratorMatch && i === 1) {
          narratorMatch = aiResponse.match(simpleNarratorRegex);
        }
        
        // Extract narrator summary - VALIDATE it mentions the correct narrator
        if (narratorMatch && narratorMatch[1] && originalIdx !== -1) {
          const narratorSummary = narratorMatch[1].trim();
          
          // Validate that the summary mentions the correct narrator's name
          const narratorFirstName = narrator.split(' ')[0]?.toLowerCase() || '';
          const narratorLastName = narrator.split(' ').slice(-1)[0]?.toLowerCase() || '';
          const summaryLower = narratorSummary.toLowerCase();
          
          const mentionsCorrectNarrator = 
            summaryLower.includes(narratorFirstName) || 
            summaryLower.includes(narratorLastName) ||
            summaryLower.includes(narrator.toLowerCase());
          
          if (mentionsCorrectNarrator) {
            narratorSummariesMap.set(originalIdx, narratorSummary);
            console.log(`Narrator ${i}: "${narratorSummary.substring(0, 60)}..."`);
          } else {
            console.log(`  ⚠️ Narrator summary ${i} REJECTED: mentions wrong narrator (expected ${narrator})`);
          }
        }
      }
      
      // Extract answer message - look for [ANSWER] first, then fall back to [CONTEXT]
      let contextMessage = '';
      // Try [ANSWER] first (new format)
      const answerMatch = aiResponse.match(/\[ANSWER\]:\s*([\s\S]+?)(?=\[SOURCE|\n\n|$)/i);
      if (answerMatch) {
        contextMessage = answerMatch[1].trim();
      }
      
      // Fall back to [CONTEXT] (old format)
      if (!contextMessage) {
        const contextMatch = aiResponse.match(/\[CONTEXT\]:\s*([\s\S]+?)(?=\[SOURCE|\n\n|$)/i);
        if (contextMatch) {
          contextMessage = contextMatch[1].trim();
        }
      }
      
      // If no structured context found, strip out the structured parts and use the rest
      if (!contextMessage) {
        let cleanedResponse = aiResponse
          // Standard format [SOURCE X ...] including numbered variants like [SOURCE 1 QUOTE 2]
          .replace(/\[SOURCE \d+ QUOTE(?: \d+)?\]:\s*"[^"]*"/gi, '')
          .replace(/\[SOURCE \d+ QUOTE(?: \d+)?\]:\s*NONE/gi, '')
          .replace(/\[SOURCE \d+ RELEVANCE(?: \d+)?\]:[^\[\n]*/gi, '')
          .replace(/\[SOURCE \d+ NARRATOR(?: \d+)?\]:[^\[\n]*/gi, '')
          // Simple format [QUOTE], [RELEVANCE], [NARRATOR]
          .replace(/\[QUOTE\]:\s*"[^"]*"/gi, '')
          .replace(/\[QUOTE\]:\s*NONE/gi, '')
          .replace(/\[RELEVANCE\]:[^\[\n]*/gi, '')
          .replace(/\[NARRATOR\]:[^\[\n]*/gi, '')
          .replace(/\[ANSWER\]:/gi, '')
          .replace(/\[CONTEXT\]:/gi, '')
          .trim();
        
        // If something meaningful remains, use it
        if (cleanedResponse.length > 10) {
          contextMessage = cleanedResponse;
        }
      }
      
      // Final fallback - if we have quotes but no context, provide a default
      const hasAnyQuotes = extractedQuotesMap.size > 0;
      let displayMessage = contextMessage || (hasAnyQuotes ? '' : "I found some related interview segments above.");
      
      // Extra safety: ensure no structured patterns remain in display message
      displayMessage = displayMessage
        // Standard format [SOURCE X ...] including numbered variants like [SOURCE 1 QUOTE 2], [SOURCE 1 NARRATOR 2]
        // Also handle quotes with trailing narrator attribution like: "quote" - George Maeda
        .replace(/\[SOURCE \d+ QUOTE(?: \d+)?\]:\s*"[^"]*"(?:\s*-\s*[A-Z][a-zA-Z\s.]+)?/gi, '')
        .replace(/\[SOURCE \d+ QUOTE(?: \d+)?\]:\s*NONE/gi, '')
        .replace(/\[SOURCE \d+ RELEVANCE(?: \d+)?\]:[^\[\n]*/gi, '')
        .replace(/\[SOURCE \d+ NARRATOR(?: \d+)?\]:[^\[\n]*/gi, '')
        // Simple format [QUOTE], [RELEVANCE], [NARRATOR]
        .replace(/\[QUOTE\]:\s*"[^"]*"(?:\s*-\s*[A-Z][a-zA-Z\s.]+)?/gi, '')
        .replace(/\[QUOTE\]:\s*NONE/gi, '')
        .replace(/\[RELEVANCE\]:[^\[\n]*/gi, '')
        .replace(/\[NARRATOR\]:[^\[\n]*/gi, '')
        .replace(/\[ANSWER\]:\s*/gi, '')
        .replace(/\[CONTEXT\]:\s*/gi, '')
        // Clean up standalone narrator attributions (lines like "- George Maeda")
        .replace(/^\s*-\s*[A-Z][a-zA-Z\s.]+\s*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')  // Clean up extra newlines
        .trim();

      // 7. Save the CLEAN display message to database (not the raw AI response)
      await storage.createMessage(convId, "assistant", displayMessage || "See the interview clips above.");

      // 8. Return response with quotes and relevance attached to sources
      // Sort sources by relevance score (highest first)
      const sourcesWithMeta = sources.map((s, idx) => {
        const relevanceInfo = sourceRelevanceMap.get(idx);
        const narratorInfo = (s as any).narratorInfo;
        const quotes = extractedQuotesMap.get(idx) || [];
        const explanations = relevanceExplanationsMap.get(idx) || [];
        const rawMatchedQuestions = matchedQuestionsMap.get(idx) || [];
        const rawMatchedFullAnswers = matchedFullAnswersMap.get(idx) || [];
        const rawMatchedSpeakers = matchedSpeakersMap.get(idx) || [];
        
        // Align questions/answers/speakers with the actual quotes
        // Each quote may come from AI extraction OR Q&A matching - we need to find the right question
        const alignedQuestions: string[] = [];
        const alignedFullAnswers: string[] = [];
        const alignedSpeakers: string[] = [];
        
        for (const quote of quotes) {
          // Try to find the matching Q&A pair for this quote by checking if quote is contained in answer
          let foundMatch = false;
          for (let i = 0; i < rawMatchedFullAnswers.length; i++) {
            // Check if quote is a substring of the full answer OR vice versa (handles truncation)
            const fullAnswer = rawMatchedFullAnswers[i];
            if (fullAnswer && (fullAnswer.includes(quote.substring(0, 50)) || quote.includes(fullAnswer.substring(0, 50)))) {
              alignedQuestions.push(rawMatchedQuestions[i] || '');
              alignedFullAnswers.push(fullAnswer);
              alignedSpeakers.push(rawMatchedSpeakers[i] || '');
              foundMatch = true;
              break;
            }
          }
          // If no match found, use empty values
          if (!foundMatch) {
            alignedQuestions.push('');
            alignedFullAnswers.push('');
            alignedSpeakers.push('');
          }
        }
        
        // For multi-narrator interviews, get all narrator bios from the source
        // (these are fetched in densho.ts when enriching results)
        const source = s as any;
        const allNarratorBios = source.allNarratorBios || null;
        const isMultiNarrator = allNarratorBios && allNarratorBios.length > 1;
        
        // Debug: log narrator info for all sources
        console.log(`  Source ${idx + 1} narrator: ${source.narrator}`);
        console.log(`    allNarratorBios present: ${!!source.allNarratorBios}`);
        if (source.allNarratorBios) {
          console.log(`    allNarratorBios: ${JSON.stringify(source.allNarratorBios.map((b: any) => b.name))}`);
        }
        
        if (isMultiNarrator) {
          console.log(`  ** Multi-narrator interview detected: ${source.narrator}`);
          console.log(`    Bios available: ${allNarratorBios.map((b: any) => b.name).join(', ')}`);
          console.log(`    Speakers for quotes: ${alignedSpeakers.join(', ')}`);
        }
        
        return {
          source: s,
          idx,
          relevanceScore: relevanceInfo?.score || 0,
          relevanceReason: relevanceInfo?.reason || null,
          // Support multiple quotes - join them with separator for backwards compatibility
          // Also keep first quote in extractedQuote for backwards compatibility
          extractedQuote: quotes.length > 0 ? quotes[0] : null,
          extractedQuotes: quotes.length > 0 ? quotes : null, // Array of all quotes
          matchedFullAnswers: quotes.length > 0 ? alignedFullAnswers : null, // Full answers aligned with quotes (same length)
          relevanceExplanation: explanations.length > 0 ? explanations[0] : null,
          relevanceExplanations: explanations.length > 0 ? explanations : null, // Array of all explanations
          matchedQuestions: quotes.length > 0 ? alignedQuestions : null, // Questions aligned with quotes (same length, may have empty strings)
          quoteSpeakers: quotes.length > 0 ? alignedSpeakers : null, // Speakers aligned with quotes (same length)
          narratorBio: narratorInfo?.bio || null,
          allNarratorBios: allNarratorBios, // Array of {name, bio} for multi-narrator interviews
          narratorSummary: narratorSummariesMap.get(idx) || null
        };
      });
      
      // Sort by relevance score descending
      sourcesWithMeta.sort((a, b) => b.relevanceScore - a.relevanceScore);
      
      res.json({
        message: displayMessage,
        conversationId: convId,
        sources: sourcesWithMeta.map(({ source: s, relevanceScore, relevanceReason, extractedQuote, extractedQuotes, matchedFullAnswers, relevanceExplanation, relevanceExplanations, matchedQuestions, quoteSpeakers, narratorBio, allNarratorBios, narratorSummary }) => ({
          id: s.id,
          title: s.title,
          description: s.description,
          url: s.links?.html,
          narrator: s.narrator,
          narratorBio,
          narratorSummary,
          narratorImgUrl: s.narratorInfo?.imgUrl, // Narrator profile photo for fallback
          allNarratorBios, // Array of {name, bio} for multi-narrator interviews
          videoUrl: s.videoUrl,
          duration: s.duration,
          thumbnailUrl: s.thumbnailUrl || s.links?.img || s.links?.thumb,
          transcriptText: (s as any).transcriptText || null,
          extractedQuote, // AI-extracted relevant quote (first one, for backwards compatibility)
          extractedQuotes, // All AI-extracted relevant quotes
          matchedQuestions, // Interviewer questions that led to these quotes
          matchedFullAnswers, // Full answers from Q&A matching for "see more" feature
          quoteSpeakers, // Speaker names for each quote (multi-narrator interviews)
          relevanceScore, // 1-10 relevance score  
          relevanceReason, // Brief reason from Stage 1 scoring
          relevanceExplanation, // Detailed explanation (first one, for backwards compatibility)
          relevanceExplanations // All explanations for each quote
        }))
      });

    } catch (error) {
      console.error("Chat error:", error);
      res.status(500).json({ message: "Failed to process chat message" });
    }
  });

  return httpServer;
}
