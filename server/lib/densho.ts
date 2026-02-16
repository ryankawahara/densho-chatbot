import axios from "axios";
import OpenAI from "openai";

const DENSHO_SEARCH_URL = "https://ddr.densho.org/api/0.2/search/";
const DENSHO_OBJECT_URL = "https://ddr.densho.org/api/0.2/";

// Initialize OpenAI for LLM fallback search
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export interface DenshoCreator {
  namepart: string;
  role: string;
  oh_id?: number;
}

export interface DenshoIAMeta {
  id: string;
  files?: {
    mp4?: {
      url: string;
      length?: string;
    };
  };
}

export interface DenshoItem {
  id: string;
  title: string;
  description: string;
  links: { html: string; json: string; img: string; thumb: string };
  creators: DenshoCreator[];
  model: string;
  format?: string;
  extent?: string; // Duration like "00:03:44"
  ia_meta?: DenshoIAMeta;
  transcript_path?: string; // Path to transcript file
  transcript?: string; // Full transcript text (from densho-vocab or file)
  img?: string; // Direct image URL from API (better quality than links.thumb)
}

export interface NarratorInfo {
  id: string;
  displayName: string;
  bio: string;
  birthDate?: string;
  deathDate?: string;
  birthLocation?: string;
  imgUrl?: string;
}

export interface TranscriptData {
  text: string;
  interviewerName?: string;
  interviewerInitials?: string;
}

export interface EnrichedDenshoItem extends DenshoItem {
  narrator?: string;
  narratorInfo?: NarratorInfo; // Rich narrator biographical info
  allNarratorBios?: Array<{name: string; bio: string}>; // For multi-narrator interviews
  videoUrl?: string;
  duration?: string;
  transcriptText?: string; // Actual transcript content
  interviewerInitials?: string; // Interviewer initials extracted from transcript (e.g., "TI")
  thumbnailUrl?: string; // Best available thumbnail
}

// Clean up segment markers, copyright notices, and other boilerplate from transcript text
// This is exported so it can be used in routes.ts for quote cleanup too
export function cleanTranscriptBoilerplate(text: string): string {
  if (!text) return text;
  
  return text
    // Remove segment markers like "<Begin Segment 19>" and "<End Segment 19>"
    .replace(/<Begin Segment \d+>/gi, '')
    .replace(/<End Segment \d+>/gi, '')
    // Remove copyright notices (at end of quotes/segments)
    .replace(/\s*-?\s*Copyright\s*©?\s*&copy;?\s*\d{4}[^.]*\.\s*All Rights Reserved\.?/gi, '')
    // Remove Densho ID markers
    .replace(/Densho ID:\s*[a-z0-9-]+/gi, '')
    // Clean up multiple spaces and trim
    .replace(/\s+/g, ' ')
    .trim();
}

// Common stop words to filter out
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'by', 'from', 'as', 'is', 'was', 'are', 'were', 'been', 'be', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'must',
  'shall', 'can', 'need', 'dare', 'ought', 'used', 'what', 'which', 'who', 'whom',
  'this', 'that', 'these', 'those', 'am', 'it', 'its', 'they', 'them', 'their',
  'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'how', 'why',
  'when', 'where', 'there', 'here', 'like', 'about', 'into', 'through', 'during',
  'before', 'after', 'above', 'below', 'between', 'under', 'again', 'further',
  'then', 'once', 'all', 'each', 'every', 'both', 'few', 'more', 'most', 'other',
  'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too',
  'very', 'just', 'also', 'now', 'tell', 'me', 'know', 'think', 'feel', 'get'
]);

// Common question patterns mapped to optimized Densho search terms
// These handle natural language questions users are likely to ask
const QUESTION_PATTERNS: Array<{ pattern: RegExp; searchTerms: string[] }> = [
  // ===== MILITARY SERVICE (expanded) =====
  // 442nd Regimental Combat Team
  { pattern: /442|four.*forty.*second|regimental combat team/i, 
    searchTerms: ['442nd', '442nd Regimental Combat Team', 'Go for Broke', 'combat team'] },
  
  // 100th Infantry Battalion
  { pattern: /100th|hundredth.*battalion|one.*hundredth/i, 
    searchTerms: ['100th Infantry Battalion', '100th Battalion', 'Purple Heart Battalion'] },
  
  // Military Intelligence Service
  { pattern: /military intelligence|MIS|linguist|interpreter|translat/i, 
    searchTerms: ['Military Intelligence Service', 'MIS', 'linguist', 'interpreter'] },
  
  // Volunteering/Enlisting
  { pattern: /volunteer.*army|volunteer.*military|enlist|join.*army|join.*military|sign.*up.*army/i, 
    searchTerms: ['volunteering army', 'enlistment', 'joining military', 'volunteer military'] },
  
  // Draft resistance
  { pattern: /draft resist|refuse.*draft|heart mountain fair play|fair play committee/i, 
    searchTerms: ['draft resistance', 'Fair Play Committee', 'draft resisters', 'refusing draft'] },
  
  // General military service
  { pattern: /military service|army|soldier|serve.*country|fight.*war|combat|war.*service/i, 
    searchTerms: ['military service', 'army', 'soldier', 'serving country', 'war service'] },
  
  // Veterans
  { pattern: /veteran|after.*war|return.*war|came.*back.*war/i, 
    searchTerms: ['veteran', 'returning from war', 'after the war', 'postwar'] },
  
  // ===== ARRIVAL & FIRST IMPRESSIONS =====
  { pattern: /arrive|arrival|arriving|first.*camp|when.*got.*camp|getting.*camp|enter.*camp/i, 
    searchTerms: ['first impressions camp', 'going to camp', 'removal', 'trip to camp', 'entering camp'] },
  
  // ===== DAILY LIFE =====
  { pattern: /daily life|everyday|typical day|day.*like|routine|average day/i, 
    searchTerms: ['daily life', 'camp life', 'typical day', 'routine'] },
  
  // ===== FOOD & MEALS =====
  { pattern: /food|eat|meal|mess hall|hungry|cook|dinner|breakfast|lunch/i, 
    searchTerms: ['mess hall', 'food camp', 'meals', 'eating camp'] },
  
  // ===== WORK & JOBS =====
  { pattern: /work|job|employ|labor|wage|paid|career|occupation/i, 
    searchTerms: ['work camp', 'employment', 'jobs camp', 'labor', 'occupation'] },
  
  // ===== EDUCATION =====
  { pattern: /school|education|learn|teach|class|student|teacher|college|university/i, 
    searchTerms: ['school camp', 'education', 'students', 'camp school', 'teachers'] },
  
  // ===== HOUSING & CONDITIONS =====
  { pattern: /living condition|barrack|housing|room|where.*live|quarters|dust|weather|cold|hot/i, 
    searchTerms: ['barracks', 'living conditions', 'housing', 'living quarters', 'dust storms'] },
  
  // ===== FAMILY =====
  { pattern: /family|parent|mother|father|sibling|brother|sister|children|kid|grandparent|issei.*parent/i, 
    searchTerms: ['family', 'parents', 'children camp', 'family separation', 'Issei parents'] },
  
  // ===== LEAVING CAMP =====
  { pattern: /leave|leaving|left.*camp|after.*camp|return|resettle|release|closure/i, 
    searchTerms: ['leaving camp', 'resettlement', 'return home', 'release from camp', 'camp closure'] },
  
  // ===== BEFORE CAMP / PRE-WAR =====
  { pattern: /before.*camp|before.*war|pre.*war|growing up|childhood|life before|where.*from/i, 
    searchTerms: ['pre-war', 'before camp', 'childhood', 'growing up', 'pre-war life'] },
  
  // ===== FEELINGS & EMOTIONS =====
  { pattern: /feel|felt|emotion|react|scared|afraid|angry|sad|happy|shame|embarrass|proud/i, 
    searchTerms: ['feelings', 'reactions', 'emotions', 'impact', 'shame', 'pride'] },
  
  // ===== EXECUTIVE ORDER 9066 =====
  { pattern: /why.*camp|executive order|9066|reason|cause|forced|how.*happen/i, 
    searchTerms: ['Executive Order 9066', 'removal', 'forced removal', 'reasons for incarceration'] },
  
  // ===== PEARL HARBOR =====
  { pattern: /pearl harbor|attack|december 7|japan.*attack|day.*infamy/i, 
    searchTerms: ['Pearl Harbor', 'December 7', 'attack', 'aftermath Pearl Harbor'] },
  
  // ===== DISCRIMINATION & RACISM =====
  { pattern: /discriminat|racis|prejudice|hate|treatment|treated|hostil/i, 
    searchTerms: ['discrimination', 'racism', 'prejudice', 'treatment', 'hostility'] },
  
  // ===== ASSEMBLY CENTERS =====
  { pattern: /assembly center|temporary|santa anita|tanforan|pomona|puyallup|fairground|racetrack/i, 
    searchTerms: ['assembly center', 'Santa Anita', 'Tanforan', 'temporary detention'] },
  
  // ===== FRIENDS & SOCIAL =====
  { pattern: /friend|social|communit|neighbor|relationship|dating|romance|marriage/i, 
    searchTerms: ['friends camp', 'community', 'social life', 'relationships', 'dating'] },
  
  // ===== RECREATION & ACTIVITIES =====
  { pattern: /fun|play|sport|baseball|recreation|activit|hobby|dance|music|art|garden/i, 
    searchTerms: ['recreation', 'sports', 'baseball', 'activities camp', 'gardens', 'arts'] },
  
  // ===== HEALTH & MEDICAL =====
  { pattern: /health|sick|hospital|doctor|medical|ill|disease|death|died|born|birth|baby/i, 
    searchTerms: ['health', 'hospital', 'medical', 'illness camp', 'birth', 'death'] },
  
  // ===== RELIGION =====
  { pattern: /religion|church|buddhist|christian|faith|worship|temple|minister|priest/i, 
    searchTerms: ['religion camp', 'church', 'Buddhist temple', 'faith', 'worship'] },
  
  // ===== LOYALTY QUESTIONNAIRE =====
  { pattern: /loyalty|questionnaire|no.?no|yes.?yes|question 27|question 28|registration/i, 
    searchTerms: ['loyalty questionnaire', 'no-no', 'question 27 28', 'loyalty', 'registration'] },
  
  // ===== RESISTANCE & PROTEST =====
  { pattern: /resist|protest|refuse|strike|riot|manzanar riot|uprising/i, 
    searchTerms: ['resistance', 'protest', 'strike', 'riot', 'Manzanar riot'] },
  
  // ===== REDRESS =====
  { pattern: /redress|apolog|reparation|compensation|civil liberties|reagan/i, 
    searchTerms: ['redress', 'reparations', 'Civil Liberties Act', 'apology', 'Reagan'] },
  
  // ===== RENUNCIATION & TULE LAKE =====
  { pattern: /renunc|renounc|segregation|segregat|disloyal|tule lake segreg/i, 
    searchTerms: ['renunciation', 'segregation', 'Tule Lake segregation', 'disloyal'] },
  
  // ===== JAPAN / REPATRIATION =====
  { pattern: /japan.*go|go.*japan|repatri|sent.*japan|kibei|born.*japan/i, 
    searchTerms: ['repatriation', 'Japan', 'Kibei', 'returning to Japan'] },
  
  // ===== PROPERTY & BUSINESS =====
  { pattern: /property|business|lost|store|farm|land|belongings|possessions|sold/i, 
    searchTerms: ['property loss', 'business', 'farm', 'possessions', 'economic loss'] },
  
  // ===== TERMINOLOGY =====
  { pattern: /internment|concentration camp|incarceration|imprisoned|imprison/i, 
    searchTerms: ['incarceration', 'concentration camp', 'imprisonment'] },
  
  // ===== GUARDS & SECURITY =====
  { pattern: /guard|fence|barbed wire|watchtower|soldier.*camp|security|escape/i, 
    searchTerms: ['guards', 'barbed wire', 'watchtower', 'security', 'fence'] },
  
  // ===== COMMUNICATION =====
  { pattern: /letter|mail|news|newspaper|communicate|contact|censor/i, 
    searchTerms: ['letters', 'mail', 'newspaper', 'communication', 'censorship'] },
  
  // ===== IDENTITY =====
  { pattern: /identity|american|citizen|patriot|loyal.*america|what.*mean.*japanese/i, 
    searchTerms: ['identity', 'citizenship', 'American', 'patriotism', 'loyalty'] },
  
  // ===== GENERATIONS =====
  { pattern: /issei|nisei|sansei|yonsei|first generation|second generation|third generation/i, 
    searchTerms: ['Issei', 'Nisei', 'Sansei', 'generations'] },
  
  // ===== MEMORY & SILENCE =====
  { pattern: /remember|memory|memories|talk.*about|silent|silence|didn.*talk|never.*talk|secret/i, 
    searchTerms: ['memories', 'silence', 'talking about camp', 'remembering'] },
  
  // ===== LEGACY & LESSONS =====
  { pattern: /legacy|lesson|learn.*from|important.*today|never.*forget|happen.*again/i, 
    searchTerms: ['legacy', 'lessons', 'never forget', 'importance'] },
  
  // ===== SPECIFIC CAMPS =====
  { pattern: /manzanar/i, searchTerms: ['Manzanar'] },
  { pattern: /tule lake/i, searchTerms: ['Tule Lake'] },
  { pattern: /heart mountain/i, searchTerms: ['Heart Mountain'] },
  { pattern: /poston/i, searchTerms: ['Poston'] },
  { pattern: /topaz/i, searchTerms: ['Topaz'] },
  { pattern: /minidoka/i, searchTerms: ['Minidoka'] },
  { pattern: /rohwer/i, searchTerms: ['Rohwer'] },
  { pattern: /jerome/i, searchTerms: ['Jerome'] },
  { pattern: /gila river/i, searchTerms: ['Gila River'] },
  { pattern: /amache|granada/i, searchTerms: ['Amache', 'Granada'] },
  
  // ===== GEOGRAPHIC =====
  { pattern: /california|los angeles|san francisco|seattle|portland|hawaii/i, 
    searchTerms: ['California', 'Los Angeles', 'San Francisco', 'Seattle', 'Hawaii'] },
  { pattern: /west coast|pacific coast/i, 
    searchTerms: ['West Coast', 'Pacific Coast', 'exclusion zone'] },
];

// Japanese American history-related term expansions
// These expand user queries to terms Densho actually uses in their descriptions
const TERM_EXPANSIONS: Record<string, string[]> = {
  'camp': ['incarceration', 'camp'],
  'camps': ['incarceration', 'concentration camp'],
  'internment': ['incarceration', 'concentration camp'],
  'family': ['parents', 'children', 'mother', 'father', 'siblings'],
  'remember': ['memories', 'recollections'],
  'first': ['first impressions', 'initial'],
  'conditions': ['living conditions', 'barracks', 'housing'],
  'barracks': ['living conditions', 'housing'],
  'japanese': ['Japanese American', 'Nikkei'],
  'issei': ['Issei', 'first generation'],
  'nisei': ['Nisei', 'second generation'],
  'sansei': ['Sansei', 'third generation'],
};

// Extract meaningful search terms from a query
function extractSearchTerms(query: string): string[] {
  const words = query.toLowerCase()
    .replace(/[^\w\s]/g, '') // Remove punctuation
    .split(/\s+/)
    .filter(word => word.length > 2 && !STOP_WORDS.has(word));
  
  // Add expanded terms for better search coverage
  const expanded: string[] = [...words];
  for (const word of words) {
    if (TERM_EXPANSIONS[word]) {
      expanded.push(...TERM_EXPANSIONS[word]);
    }
  }
  
  return Array.from(new Set(expanded)); // Remove duplicates
}

// HTTP headers for Densho API requests
const DENSHO_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/json",
  "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://ddr.densho.org/",
  "Origin": "https://ddr.densho.org"
};

// Search directly for segments (which contain transcript text)
async function searchSegments(searchTerms: string): Promise<DenshoItem[]> {
  const response = await axios.get(DENSHO_SEARCH_URL, {
    headers: DENSHO_HEADERS,
    params: {
      fulltext: searchTerms,
      models: 'segment',  // Search specifically for segments with transcripts
      limit: 20
    }
  });
  return response.data.objects || [];
}

// Fallback: search all content types
async function searchAll(searchTerms: string): Promise<DenshoItem[]> {
  const response = await axios.get(DENSHO_SEARCH_URL, {
    headers: DENSHO_HEADERS,
    params: {
      fulltext: searchTerms,
      limit: 30
    }
  });
  return response.data.objects || [];
}

// Extract parent interview ID from segment ID
// e.g., "ddr-densho-1001-29-3" -> "ddr-densho-1001-29"
function getInterviewIdFromSegment(segmentId: string): string | null {
  // Segment ID format: ddr-{repo}-{collection}-{interview}-{segment}
  // We need to strip the last number (segment number)
  const parts = segmentId.split('-');
  if (parts.length >= 5) {
    // Remove the last part (segment number)
    parts.pop();
    return parts.join('-');
  }
  return null;
}

// Helper to extract initials from a full name
// e.g., "Tom Ikeda" -> "TI", "Mary Kay Nakano" -> "MKN"
function getInitialsFromName(name: string): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/);
  return parts.map(p => p[0]?.toUpperCase() || '').join('');
}

// Fetch transcript HTML from the Densho API
// Path: /api/0.2/{interview-id}/files/ -> find transcript file -> download URL
async function fetchTranscriptForSegment(segmentId: string): Promise<TranscriptData | null> {
  try {
    // Get the parent interview ID
    const interviewId = getInterviewIdFromSegment(segmentId);
    if (!interviewId) {
      console.log(`  Could not extract interview ID from segment: ${segmentId}`);
      return null;
    }
    
    // Get files list for the interview
    const filesUrl = `${DENSHO_OBJECT_URL}${interviewId}/files/`;
    console.log(`  Fetching files from: ${filesUrl}`);
    
    const filesResponse = await axios.get(filesUrl, { headers: DENSHO_HEADERS, timeout: 10000 });
    const files = filesResponse.data.objects || filesResponse.data || [];
    
    if (!Array.isArray(files) || files.length === 0) {
      console.log(`  No files found for interview ${interviewId}`);
      return null;
    }
    
    // Find transcript file that matches this segment
    // Transcript files have IDs like: ddr-densho-1001-29-3-transcript-{hash}
    const transcriptFile = files.find((f: any) => {
      const fileId = f.id || '';
      return fileId.startsWith(segmentId) && fileId.includes('transcript');
    });
    
    if (!transcriptFile) {
      console.log(`  No transcript file found matching segment ${segmentId}`);
      // Log available files for debugging
      const fileIds = files.map((f: any) => f.id).slice(0, 5);
      console.log(`  Available files (first 5): ${fileIds.join(', ')}`);
      return null;
    }
    
    console.log(`  Found transcript file: ${transcriptFile.id}`);
    
    // Get the transcript file details to find download URL
    const transcriptUrl = `${DENSHO_OBJECT_URL}${transcriptFile.id}/`;
    console.log(`  Fetching transcript details: ${transcriptUrl}`);
    
    const transcriptResponse = await axios.get(transcriptUrl, { headers: DENSHO_HEADERS, timeout: 10000 });
    const transcriptData = transcriptResponse.data;
    
    // Get the download URL
    const downloadUrl = transcriptData.download || transcriptData.links?.download;
    if (!downloadUrl) {
      console.log(`  No download URL in transcript file`);
      return null;
    }
    
    console.log(`  Downloading transcript from: ${downloadUrl}`);
    
    // Download the actual transcript HTML
    const htmlResponse = await axios.get(downloadUrl, { 
      headers: { ...DENSHO_HEADERS, "Accept": "text/html" },
      timeout: 15000
    });
    
    // Parse HTML to extract transcript text
    let html = htmlResponse.data;
    
    // Extract interviewer name from the HTML metadata before stripping tags
    // Look for pattern like "Interviewer: Tom Ikeda" in the header
    // Handle various HTML formats: may have <br>, &nbsp;, or other tags/entities
    let interviewerName: string | undefined;
    let interviewerInitials: string | undefined;
    
    // Try multiple patterns to extract interviewer name
    const interviewerPatterns = [
      /Interviewer:\s*([A-Za-z][A-Za-z\s.]+?)\s*(?:<|Location|Date|$)/i,
      /Interviewer:\s*<[^>]*>\s*([A-Za-z][A-Za-z\s.]+?)\s*(?:<|Location|Date|$)/i,
      /Interviewer[:\s]+([A-Za-z]+\s+[A-Za-z]+)/i,
    ];
    
    for (const pattern of interviewerPatterns) {
      const match = html.match(pattern);
      if (match && match[1]) {
        interviewerName = match[1].trim().replace(/\s+/g, ' ');
        // Make sure it looks like a name (at least 2 words, reasonable length)
        if (interviewerName.split(' ').length >= 2 && interviewerName.length <= 50) {
          interviewerInitials = getInitialsFromName(interviewerName);
          console.log(`  Extracted interviewer: "${interviewerName}" -> initials: "${interviewerInitials}"`);
          break;
        }
      }
    }
    
    if (!interviewerInitials) {
      console.log(`  Could not extract interviewer from transcript metadata`);
    }
    
    // Remove script and style tags
    html = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
    html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
    
    // Extract text from the body or main content
    // Look for common transcript containers
    let textContent = '';
    
    // Try to find the main content area
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) {
      textContent = bodyMatch[1];
    } else {
      textContent = html;
    }
    
    // Convert HTML to text
    textContent = textContent
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')  // Remove remaining HTML tags
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&mdash;/g, '—')
      .replace(/&ndash;/g, '–')
      .replace(/\s+/g, ' ')
      .trim();
    
    // Filter out boilerplate detection patterns (skip entire transcript if it's boilerplate)
    const boilerplatePatterns = [
      /To view this video please enable JavaScript/i,
      /Creative Commons Attribution/i,
      /This work is licensed under/i,
      /National Park Service/i,
    ];
    
    for (const pattern of boilerplatePatterns) {
      if (pattern.test(textContent.substring(0, 200))) {
        console.log(`  Transcript appears to be boilerplate, skipping`);
        return null;
      }
    }
    
    // Clean up segment markers and copyright notices from transcript text
    textContent = cleanTranscriptBoilerplate(textContent);
    
    if (textContent.length > 50) {
      console.log(`  Transcript extracted: ${textContent.length} chars`);
      return {
        text: textContent,
        interviewerName,
        interviewerInitials
      };
    }
    
    console.log(`  Transcript too short: ${textContent.length} chars`);
    return null;
  } catch (error: any) {
    console.log(`  Transcript fetch failed: ${error.message || error}`);
    return null;
  }
}

// Cache for narrator info to avoid repeated API calls
const narratorCache = new Map<number, NarratorInfo | null>();

// Fetch narrator biographical information from Densho API
async function fetchNarratorInfo(ohId: number): Promise<NarratorInfo | null> {
  // Check cache first
  if (narratorCache.has(ohId)) {
    return narratorCache.get(ohId) || null;
  }
  
  try {
    const url = `https://ddr.densho.org/api/0.2/narrator/${ohId}/`;
    console.log(`  Fetching narrator info: ${url}`);
    const response = await axios.get(url, { headers: DENSHO_HEADERS, timeout: 5000 });
    const data = response.data;
    
    if (!data || !data.display_name) {
      narratorCache.set(ohId, null);
      return null;
    }
    
    const narratorInfo: NarratorInfo = {
      id: data.id,
      displayName: data.display_name,
      bio: data.bio || '',
      birthDate: data.b_date?.split('T')[0], // Extract just the date part
      deathDate: data.d_date?.split('T')[0],
      birthLocation: data.birth_location,
      imgUrl: data.links?.img || data.links?.thumb
    };
    
    console.log(`  Narrator: ${narratorInfo.displayName} - "${narratorInfo.bio.substring(0, 60)}..."`);
    narratorCache.set(ohId, narratorInfo);
    return narratorInfo;
  } catch (error: any) {
    console.log(`  Narrator fetch failed for oh_id ${ohId}: ${error.message || error}`);
    narratorCache.set(ohId, null);
    return null;
  }
}

// Get detailed segment info including video URL and transcript
async function getSegmentDetails(segmentId: string): Promise<(DenshoItem & { transcriptText?: string; interviewerInitials?: string }) | null> {
  try {
    const url = `${DENSHO_OBJECT_URL}${segmentId}/`;
    console.log(`Fetching segment details: ${url}`);
    const response = await axios.get(url, { headers: DENSHO_HEADERS });
    const data = response.data;
    
    const hasVideo = !!data.ia_meta?.files?.mp4?.url;
    
    // Clean up the description - extract just the topic part before boilerplate text
    let topic = data.description || '';
    // Remove HTML tags
    topic = topic.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    
    // Remove common boilerplate patterns
    const boilerplatePatterns = [
      'This interview was conducted',
      'This material is based upon work assisted by a grant',
      '(This material is based upon work',
      'This oral history interview',
    ];
    
    for (const pattern of boilerplatePatterns) {
      const cutoff = topic.indexOf(pattern);
      if (cutoff > 0) {
        topic = topic.substring(0, cutoff).trim();
      }
    }
    
    // Try to fetch the actual transcript (now returns TranscriptData with interviewer info)
    console.log(`  Attempting to fetch transcript for segment ${segmentId}...`);
    const transcriptData = await fetchTranscriptForSegment(segmentId);
    
    const transcriptText = transcriptData?.text;
    const interviewerInitials = transcriptData?.interviewerInitials;
    
    console.log(`  Segment ${segmentId}: topic="${topic.substring(0, 60)}...", transcript=${transcriptText ? `${transcriptText.length} chars` : 'NO'}, interviewer=${interviewerInitials || 'unknown'}, video=${hasVideo ? 'YES' : 'no'}`);
    
    return { ...data, description: topic, transcriptText, interviewerInitials };
  } catch (error) {
    console.error(`Error fetching segment ${segmentId}:`, error);
    return null;
  }
}

// Match query against known question patterns and return optimized search terms
function getSearchTermsForQuery(query: string): string[] {
  const matchedTerms: string[] = [];
  
  for (const { pattern, searchTerms } of QUESTION_PATTERNS) {
    if (pattern.test(query)) {
      matchedTerms.push(...searchTerms);
    }
  }
  
  return matchedTerms;
}

// LLM-based search term generation (fallback when algorithmic approach fails)
async function generateSearchTermsWithLLM(query: string): Promise<string[]> {
  console.log(`[LLM Fallback] Generating search terms for: "${query}"`);
  
  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-3.5-turbo", // Fast and cheap
      messages: [
        {
          role: "system",
          content: `You are a search query optimizer for the Densho Digital Repository, an archive of Japanese American oral history interviews about WWII incarceration.

Your task: Convert the user's question into 3-5 optimized search queries that will find relevant interview segments.

CONTEXT - Common topics in the archive:
- Camp life: daily life, barracks, mess hall, food, work, school, recreation
- Specific camps: Manzanar, Tule Lake, Heart Mountain, Poston, Topaz, Minidoka, etc.
- Before camp: pre-war life, childhood, family background
- Removal: Executive Order 9066, evacuation, assembly centers, trip to camp
- First impressions: arriving at camp, first day, initial reactions
- Family: parents (Issei), children (Nisei/Sansei), siblings, separation
- Military: 442nd, 100th Battalion, MIS, volunteering, draft resistance
- Loyalty questionnaire: question 27/28, no-no boys, registration
- After camp: leaving camp, resettlement, return home
- Discrimination: racism, prejudice, treatment
- Redress: reparations, Civil Liberties Act, apology

RESPONSE FORMAT: Return ONLY a JSON array of 3-5 search strings, nothing else.
Example: ["442nd military service", "volunteering army", "combat experience"]`
        },
        {
          role: "user",
          content: query
        }
      ],
      temperature: 0.3, // Low temperature for consistent results
      max_tokens: 150
    });

    const response = completion.choices[0]?.message?.content || "[]";
    console.log(`[LLM Fallback] Raw response: ${response}`);
    
    // Parse the JSON array
    try {
      const searchTerms = JSON.parse(response);
      if (Array.isArray(searchTerms) && searchTerms.length > 0) {
        console.log(`[LLM Fallback] Generated terms: ${searchTerms.join(', ')}`);
        return searchTerms.map(t => String(t).trim()).filter(t => t.length > 0);
      }
    } catch (parseError) {
      // If JSON parsing fails, try to extract terms from the response
      const matches = response.match(/"([^"]+)"/g);
      if (matches) {
        const terms = matches.map(m => m.replace(/"/g, '').trim()).filter(t => t.length > 0);
        console.log(`[LLM Fallback] Extracted terms: ${terms.join(', ')}`);
        return terms;
      }
    }
    
    console.log(`[LLM Fallback] Failed to parse response, using empty array`);
    return [];
  } catch (error: any) {
    console.error(`[LLM Fallback] Error: ${error.message || error}`);
    return [];
  }
}

export async function searchDensho(query: string): Promise<EnrichedDenshoItem[]> {
  console.log(`\n========== DENSHO SEARCH START ==========`);
  console.log(`Original query: "${query}"`);
  
  try {
    // STEP 1: Match against known question patterns
    const patternMatches = getSearchTermsForQuery(query);
    console.log(`Pattern matches: ${patternMatches.length > 0 ? patternMatches.join(', ') : 'none'}`);
    
    // STEP 2: Extract key terms from the query (traditional approach)
    const keyTerms = extractSearchTerms(query);
    console.log(`Extracted key terms: ${keyTerms.join(', ')}`);
    
    // Build search strategies - prioritize pattern matches, then fall back to extracted terms
    let searchStrategies: string[] = [];
    
    if (patternMatches.length > 0) {
      // Use pattern-matched terms first (these are optimized for Densho's indexing)
      searchStrategies = [
        ...patternMatches.slice(0, 5),  // Top 5 pattern-matched terms
        keyTerms.slice(0, 3).join(' '), // Fallback to extracted terms
      ];
    } else {
      // No pattern match - use traditional term extraction
      const originalWords = query.toLowerCase()
        .replace(/[^\w\s]/g, '')
        .split(/\s+/)
        .filter(w => w.length > 2);
      
      searchStrategies = [
        keyTerms.slice(0, 4).join(' '),           // First 4 expanded key terms
        originalWords.slice(0, 4).join(' '),       // Original words (without expansion)
        keyTerms.slice(0, 2).join(' '),           // First 2 key terms (broader)
        keyTerms[0] || 'japanese american'        // Single term or fallback
      ];
    }
    
    // Remove duplicates and empty strings
    searchStrategies = searchStrategies.filter((s, i, arr) => s && s.trim() && arr.indexOf(s) === i);
    
    console.log(`Search strategies: ${searchStrategies.join(' | ')}`);
    
    // STEP 1: Search directly for segments (these have transcript text)
    let segments: DenshoItem[] = [];
    
    for (const searchTerms of searchStrategies) {
      console.log(`Searching segments for: "${searchTerms}"`);
      segments = await searchSegments(searchTerms);
      console.log(`  -> Found ${segments.length} segments`);
      if (segments.length >= 3) break; // Need at least 3 good results
    }
    
    // STEP 2: If not enough segments, try general search and filter
    if (segments.length < 3) {
      console.log("Not enough segments, trying general search...");
      for (const searchTerms of searchStrategies) {
        console.log(`General search for: "${searchTerms}"`);
        const allResults = await searchAll(searchTerms);
        const newSegments = allResults.filter(item => item.model === 'segment');
        console.log(`  -> Found ${newSegments.length} segments from ${allResults.length} total results`);
        // Merge with existing, avoiding duplicates
        const existingIds = new Set(segments.map(s => s.id));
        for (const seg of newSegments) {
          if (!existingIds.has(seg.id)) {
            segments.push(seg);
            existingIds.add(seg.id);
          }
        }
        if (segments.length >= 5) break;
      }
    }
    
    // STEP 3: LLM FALLBACK - If still not enough segments, use AI to generate better search terms
    if (segments.length < 2) {
      console.log("=== ALGORITHMIC SEARCH INSUFFICIENT, TRYING LLM FALLBACK ===");
      const llmSearchTerms = await generateSearchTermsWithLLM(query);
      
      if (llmSearchTerms.length > 0) {
        const existingIds = new Set(segments.map(s => s.id));
        
        for (const searchTerm of llmSearchTerms) {
          console.log(`[LLM Search] Searching for: "${searchTerm}"`);
          
          // Try segment search first
          const segmentResults = await searchSegments(searchTerm);
          console.log(`  -> Found ${segmentResults.length} segments`);
          
          for (const seg of segmentResults) {
            if (!existingIds.has(seg.id)) {
              segments.push(seg);
              existingIds.add(seg.id);
            }
          }
          
          // If still not enough, try general search
          if (segments.length < 3) {
            const allResults = await searchAll(searchTerm);
            const newSegments = allResults.filter(item => item.model === 'segment');
            console.log(`  -> Found ${newSegments.length} segments from general search`);
            
            for (const seg of newSegments) {
              if (!existingIds.has(seg.id)) {
                segments.push(seg);
                existingIds.add(seg.id);
              }
            }
          }
          
          if (segments.length >= 5) {
            console.log(`[LLM Search] Found enough segments, stopping`);
            break;
          }
        }
        
        console.log(`[LLM Search] Final segment count: ${segments.length}`);
      }
    }
    
    // STEP 4: Pre-rank segments by keyword relevance
    // Score segments by how well their title/description matches the query
    const scoreSegmentRelevance = (segment: DenshoItem, queryStr: string): number => {
      // Extract meaningful words from query (filter out stop words)
      const queryWords = queryStr.toLowerCase()
        .replace(/[^\w\s]/g, '')
        .split(/\s+/)
        .filter(w => w.length > 2 && !STOP_WORDS.has(w));
      
      const titleLower = (segment.title || '').toLowerCase();
      const descLower = (segment.description || '').toLowerCase();
      
      let score = 0;
      for (const word of queryWords) {
        // Title matches are worth more
        if (titleLower.includes(word)) score += 3;
        if (descLower.includes(word)) score += 1;
      }
      
      // Bonus for segments with longer descriptions (likely more detailed)
      if (descLower.length > 100) score += 1;
      
      return score;
    };
    
    // Score and sort segments
    const scoredSegments = segments.map(seg => ({
      segment: seg,
      score: scoreSegmentRelevance(seg, query)
    }));
    
    scoredSegments.sort((a, b) => b.score - a.score);
    
    console.log("Pre-ranked segments:");
    for (const { segment, score } of scoredSegments.slice(0, 5)) {
      console.log(`  Score ${score}: ${segment.title}`);
    }
    
    // Take top 5 highest-scoring segments
    const topSegments = scoredSegments.slice(0, 5).map(s => s.segment);
    console.log(`Processing ${topSegments.length} segments for details...`);
    
    // Fetch full details for each segment (includes video URL, topic, and transcript)
    const enrichedResults: EnrichedDenshoItem[] = [];
    
    for (const seg of topSegments) {
      const details = await getSegmentDetails(seg.id);
      if (!details) continue;
      
      // Extract ALL narrators from creators (some interviews have multiple narrators)
      const narratorCreators = details.creators?.filter((c: DenshoCreator) => c.role === "narrator") || [];
      
      // Combine narrator names for multi-narrator interviews
      const narrator = narratorCreators.map((c: DenshoCreator) => c.namepart).join(', ');
      
      // Debug logging for narrator detection
      console.log(`  Narrator creators found: ${narratorCreators.length}`);
      if (narratorCreators.length > 0) {
        console.log(`    Names: ${narratorCreators.map((c: DenshoCreator) => c.namepart).join(', ')}`);
        console.log(`    IDs: ${narratorCreators.map((c: DenshoCreator) => c.oh_id || 'no-id').join(', ')}`);
      }
      
      if (narratorCreators.length > 1) {
        console.log(`  ** MULTI-NARRATOR INTERVIEW DETECTED: ${narrator}`);
      }
      
      // Fetch narrator biographical info for ALL narrators
      let narratorInfo: NarratorInfo | null = null;
      let allNarratorBios: Array<{name: string; bio: string}> | null = null;
      
      if (narratorCreators.length > 1) {
        // Multi-narrator interview - fetch bios for all
        const biosPromises = narratorCreators
          .filter((c: DenshoCreator) => c.oh_id)
          .map(async (c: DenshoCreator) => {
            const info = await fetchNarratorInfo(c.oh_id!);
            return info ? { name: c.namepart, bio: info.bio } : null;
          });
        const bios = await Promise.all(biosPromises);
        allNarratorBios = bios.filter((b): b is {name: string; bio: string} => b !== null);
        
        // Use first narrator's info as primary
        if (allNarratorBios.length > 0) {
          narratorInfo = { 
            id: '', 
            displayName: allNarratorBios[0].name, 
            bio: allNarratorBios[0].bio 
          };
        }
        console.log(`    Fetched ${allNarratorBios.length} narrator bios`);
      } else {
        // Single narrator - fetch their bio
        const narratorWithId = narratorCreators.find((c: DenshoCreator) => c.oh_id);
        if (narratorWithId?.oh_id) {
          narratorInfo = await fetchNarratorInfo(narratorWithId.oh_id);
        }
      }
      
      // Get video URL
      const videoUrl = details.ia_meta?.files?.mp4?.url;
      
      // Get thumbnail - prefer img from API (better quality), fallback to links.thumb
      const thumbnailUrl = details.img || details.links?.img || details.links?.thumb;
      
      enrichedResults.push({
        ...details,
        narrator,
        narratorInfo: narratorInfo || undefined,
        allNarratorBios: allNarratorBios || undefined, // Array for multi-narrator interviews
        videoUrl,
        thumbnailUrl,
        duration: details.extent,
        transcriptText: details.transcriptText || undefined,
        interviewerInitials: details.interviewerInitials || undefined
      } as EnrichedDenshoItem);
    }
    
    // Log results summary
    console.log(`\n--- SEARCH RESULTS SUMMARY ---`);
    for (const r of enrichedResults) {
      console.log(`  ${r.narrator || 'Unknown'}: "${r.title}"`);
      console.log(`    Topic: ${r.description?.substring(0, 60) || 'N/A'}...`);
      console.log(`    Transcript: ${r.transcriptText ? `YES (${r.transcriptText.length} chars)` : 'NO'}`);
      console.log(`    Interviewer: ${r.interviewerInitials || 'unknown'}`);
      console.log(`    Video: ${r.videoUrl ? 'YES' : 'no'}`);
      console.log(`    Thumbnail: ${r.thumbnailUrl || 'none'}`);
    }
    console.log(`========== DENSHO SEARCH END ==========\n`);
    
    return enrichedResults;
  } catch (error) {
    console.error("========== DENSHO SEARCH ERROR ==========");
    console.error("Densho API error:", error);
    return [];
  }
}
