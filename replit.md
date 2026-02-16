# Densho Explorer

## Overview

Densho Explorer is a full-stack web application that provides an interactive AI-powered chatbot for exploring Japanese American history. Users can have conversations with an "AI Historian" that answers questions using data from the Densho Digital Repository API. The app supports multiple conversation threads with persistent history, renders AI responses in markdown, and displays source citations from the Densho archive.

The stack is a monorepo with a React frontend (Vite + TypeScript) and an Express backend, connected to a PostgreSQL database via Drizzle ORM. The AI integration uses OpenAI (via Replit AI Integrations) to generate responses grounded in Densho Digital Repository search results.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend (`client/`)
- **Framework**: React 18 with TypeScript, bundled by Vite
- **Routing**: `wouter` (lightweight alternative to React Router) with two main routes: `/` (Home) and `/chat/:id` (Chat)
- **State Management**: TanStack React Query for server state (conversations, messages)
- **UI Components**: shadcn/ui (new-york style) built on Radix UI primitives with Tailwind CSS
- **Styling**: Tailwind CSS with CSS variables for theming. Uses a warm, historical color palette (slate, stone, indigo tones). Custom fonts: DM Sans (sans-serif) and Lora (serif)
- **Key Libraries**: `react-markdown` for rendering AI markdown responses, `framer-motion` for message animations, `date-fns` for date formatting, `lucide-react` for icons
- **Path Aliases**: `@/` maps to `client/src/`, `@shared/` maps to `shared/`

### Backend (`server/`)
- **Framework**: Express.js on Node.js with TypeScript (run via `tsx`)
- **API Design**: RESTful JSON API under `/api/` prefix. Route definitions are shared between client and server via `shared/routes.ts` with Zod schemas for validation
- **AI Integration**: OpenAI client configured with Replit AI Integrations environment variables (`AI_INTEGRATIONS_OPENAI_API_KEY`, `AI_INTEGRATIONS_OPENAI_BASE_URL`). Used for generating contextual responses about Japanese American history
- **External API**: Densho Digital Repository API (`https://ddr.densho.org/api/0.2/search/`) for searching historical records. The server searches Densho for relevant content, then passes results as context to the LLM
- **Dev vs Prod**: In development, Vite dev server runs as middleware with HMR. In production, the client is pre-built and served as static files from `dist/public`

### Database
- **ORM**: Drizzle ORM with PostgreSQL dialect
- **Connection**: `node-postgres` (pg) Pool using `DATABASE_URL` environment variable
- **Schema** (`shared/models/chat.ts`): Two tables:
  - `conversations` — id (serial PK), title (text), created_at (timestamp)
  - `messages` — id (serial PK), conversation_id (FK to conversations with cascade delete), role (text: "user" or "assistant"), content (text), created_at (timestamp)
- **Schema Push**: Use `npm run db:push` (drizzle-kit push) to sync schema to database
- **Migrations**: Output directory is `./migrations`

### Storage Layer
- `server/storage.ts` re-exports from `server/replit_integrations/chat/storage.ts`
- The chat storage implements CRUD operations for conversations and messages using Drizzle queries
- Interface-based design (`IChatStorage`) for potential swapping of storage implementations

### Replit Integrations (`server/replit_integrations/`)
Pre-built integration modules that ship with the project:
- **chat/**: Chat storage and routes (conversation/message CRUD + AI chat endpoint)
- **audio/**: Voice recording, playback, speech-to-text, and text-to-speech via OpenAI
- **image/**: Image generation via `gpt-image-1` model
- **batch/**: Batch processing utility with rate limiting and retries for bulk LLM operations

### API Endpoints
- `GET /api/conversations` — List all conversations
- `POST /api/conversations` — Create a new conversation
- `GET /api/conversations/:id` — Get conversation with all messages
- `POST /api/chat` — Send a message (includes conversationId and message text). Server searches Densho API, sends context + message to OpenAI, stores both user and assistant messages, returns response with sources

### Build Process (`script/build.ts`)
- Client: Built with Vite, output to `dist/public`
- Server: Built with esbuild, bundling selected dependencies (allowlist) for faster cold starts. Output as `dist/index.cjs`
- Production start: `node dist/index.cjs`

### Key Scripts
- `npm run dev` — Development server with hot reload
- `npm run build` — Production build (client + server)
- `npm start` — Run production build
- `npm run db:push` — Push schema changes to database
- `npm run check` — TypeScript type checking

## External Dependencies

### Required Environment Variables
- `DATABASE_URL` — PostgreSQL connection string (must be provisioned)
- `AI_INTEGRATIONS_OPENAI_API_KEY` — OpenAI API key (via Replit AI Integrations)
- `AI_INTEGRATIONS_OPENAI_BASE_URL` — OpenAI base URL (via Replit AI Integrations)

### External APIs
- **Densho Digital Repository API** (`https://ddr.densho.org/api/0.2/search/`) — Public API for searching Japanese American historical records. Queried with fulltext search, returns segments with titles, descriptions, and links
- **OpenAI API** (via Replit AI Integrations proxy) — Used for chat completions to generate historically-informed responses, speech-to-text, text-to-speech, and image generation

### Database
- **PostgreSQL** — Primary data store for conversations and messages. Connected via `node-postgres` Pool through Drizzle ORM

### Key NPM Dependencies
- Frontend: React, Vite, TanStack React Query, wouter, shadcn/ui (Radix primitives), Tailwind CSS, react-markdown, framer-motion, date-fns
- Backend: Express, Drizzle ORM, OpenAI SDK, axios, Zod, connect-pg-simple
- Shared: Zod for schema validation, drizzle-zod for schema-to-validation bridging