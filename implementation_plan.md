# QwikApply v2 — AI-Powered Autonomous Job Application Agent

> An agentic AI system that automates the entire job application lifecycle: resume tailoring → account creation → form filling → OTP verification → application tracking → status monitoring → company intelligence.

---

## System Architecture (Updated)

```mermaid
graph TB
    subgraph "Frontend — Next.js Dashboard"
        UI[Premium Dashboard]
        Kanban[Application Pipeline]
        Intel[Company Intelligence]
        Config[Smart Configuration]
        Alerts[Real-time Alerts]
    end

    subgraph "Notification Layer"
        WA[WhatsApp Business API]
        Email[Email Notifications]
        Push[Web Push]
    end

    subgraph "API Gateway — NestJS"
        API[REST + WebSocket + GraphQL]
        Auth[Auth + Gmail Provisioning]
        AdaptiveRL[Adaptive Rate Limiter]
    end

    subgraph "Multi-Agent Orchestrator — Supervisor Pattern"
        Supervisor[Supervisor Agent<br/>Routes & Decides]
        SM[State Machine Engine]
        HITL[HITL Controller]
        
        subgraph "Specialized Agents"
            ResumeAgent[Resume Tailor]
            FormAgent[Form Filler]
            MatchAgent[Job Matcher]
            PageAgent[Page Analyzer]
            ScraperAgent[Scraper Agent]
            StatusAgent[Status Checker]
            QAAgent[Q&A Learner]
        end
    end

    subgraph "Scraping Engine"
        JobScraper[Job Site Scraper]
        CompanyScraper[Company Intel Scraper]
        CareerMonitor[Career Page Monitor]
        AlertEngine[Job Alert Engine]
    end

    subgraph "Browser Automation"
        BrowserPool[Browser Pool<br/>Adaptive Rate Control]
        Stealth[Stealth + Fingerprint]
        Sessions[Persistent Sessions]
    end

    subgraph "Data Layer"
        PG[(PostgreSQL)]
        Redis[(Redis Cluster)]
        S3[(MinIO — Files)]
        ES[(Elasticsearch<br/>Job Search)]
    end

    UI --> API
    WA --> HITL
    Email --> HITL
    API --> Supervisor
    Supervisor --> SM
    Supervisor --> HITL
    Supervisor --> ResumeAgent
    Supervisor --> FormAgent
    Supervisor --> MatchAgent
    Supervisor --> PageAgent
    Supervisor --> ScraperAgent
    Supervisor --> StatusAgent
    Supervisor --> QAAgent
    ScraperAgent --> JobScraper
    ScraperAgent --> CompanyScraper
    ScraperAgent --> CareerMonitor
    CareerMonitor --> AlertEngine
    Supervisor --> BrowserPool
    BrowserPool --> Stealth
    BrowserPool --> Sessions
    AdaptiveRL --> BrowserPool
    Supervisor --> PG
    Supervisor --> Redis
    JobScraper --> ES
```

---

## Tech Stack

| Layer | Technology | Rationale |
|---|---|---|
| **Frontend** | Next.js 15 + React 19 | SSR, App Router, great DX |
| **Styling** | Vanilla CSS + CSS Variables | Full control, premium design |
| **Backend API** | NestJS (Node.js) | SOLID by design, DI, modular |
| **Job Queue** | BullMQ + Redis | Fault-tolerant, retries, scheduling |
| **Database** | PostgreSQL + Prisma ORM | Relational integrity, migrations |
| **Search** | Elasticsearch | Full-text job search, fuzzy matching |
| **Cache** | Redis Cluster | Rate limit counters, sessions, hot data |
| **AI Engine** | Google Gemini 2.5 Pro | Agentic, multimodal, tool-use |
| **Agent Framework** | Custom (LangGraph-inspired) | Supervisor + ReAct + HITL patterns |
| **Browser** | Playwright + Patchright | Stealth CDP automation |
| **Email** | Gmail API OAuth2 | OTP, alerts, notifications |
| **Notifications** | WhatsApp Business API + Email | HITL triggers, event alerts |
| **File Storage** | MinIO (S3-compatible) | Resume versions, screenshots |
| **Monitoring** | Bull Board + Prometheus + Grafana | Queue health, metrics |
| **Deployment** | Docker Compose → Kubernetes | Scale, auto-heal |

---

## 1. Multi-Agent Architecture (Supervisor + ReAct)

### Why Supervisor + ReAct Hybrid?

- **Supervisor Agent** (Gemini) acts as the brain — routes tasks, makes high-level decisions
- Each **Specialized Agent** uses **ReAct loops** (Think → Act → Observe) for its domain
- **HITL Controller** pauses execution and notifies user via WhatsApp/Email when human input is needed

```mermaid
graph TD
    Task[New Task] --> Sup[Supervisor Agent]
    Sup -->|classify| Router{Task Type?}
    
    Router -->|apply| FormAgent[Form Filler<br/>ReAct Loop]
    Router -->|tailor| ResumeAgent[Resume Tailor<br/>ReAct Loop]
    Router -->|scrape| ScraperAgent[Scraper<br/>ReAct Loop]
    Router -->|unknown question| QAAgent[Q&A Agent]
    Router -->|needs human| HITL[HITL Controller]
    
    FormAgent -->|stuck/captcha| HITL
    QAAgent -->|new question| HITL
    
    HITL -->|WhatsApp msg| User[User]
    HITL -->|Email| User
    User -->|reply| HITL
    HITL -->|resume| Sup
    
    FormAgent -->|success| Sup
    ResumeAgent -->|success| Sup
    Sup -->|update state| SM[State Machine]
```

### Agent Definitions

| Agent | Pattern | Tools Available |
|---|---|---|
| **Supervisor** | Router/Planner | All agent dispatchers, state machine, HITL trigger |
| **Job Matcher** | ReAct | Job search API, synonym DB, experience mapper |
| **Resume Tailor** | ReAct | Gemini (generate), ATS validator, PDF renderer |
| **Page Analyzer** | ReAct | Screenshot tool, DOM parser, Gemini vision |
| **Form Filler** | ReAct | Browser actions, Q&A bank lookup, field mapper |
| **Q&A Learner** | ReAct + HITL | Resume RAG, user prompt (via WhatsApp/Email) |
| **Scraper Agent** | ReAct | Browser pool, data extractors, Elasticsearch |
| **Status Checker** | ReAct | Browser login, email parser, status extractor |

### HITL Flow (Human-in-the-Loop)

Triggers that pause automation and notify user:

| Trigger | Channel | User Action |
|---|---|---|
| CAPTCHA detected | WhatsApp + Email (screenshot) | User solves, replies with answer |
| New unknown question | WhatsApp | User types answer → saved to Q&A bank |
| Account creation needs phone OTP | WhatsApp | User forwards OTP code |
| Bot detection / account flagged | Email (detailed) | User reviews, decides continue/stop |
| Daily digest | Email | User reviews applied jobs |
| Interview invite detected | WhatsApp (urgent) | User takes action |

---

## 2. Adaptive Per-Site Rate Limiting

### Rate Limit Engine

```typescript
interface SiteRateConfig {
  siteId: string;              // 'linkedin' | 'workday' | 'greenhouse' | 'custom:*'
  maxActionsPerHour: number;   // e.g., 8 for LinkedIn
  maxAppsPerDay: number;       // e.g., 20 for LinkedIn
  cooldownMinutes: number;     // pause between actions
  delayRange: [number, number]; // [minMs, maxMs] between clicks
  adaptiveMode: boolean;       // auto-adjust based on signals
}
```

**Adaptive behavior:**
- If a site returns 429/rate-limit response → automatically halve the rate for 2 hours
- If CAPTCHA frequency increases → reduce rate by 30% and increase delays
- For **new/unknown sites** → start with conservative defaults (5 apps/day, 3-8s delays) and gradually increase if no blocks detected
- Per-site counters stored in Redis with TTL-based sliding windows
- User can override defaults per site in the config panel

**Pre-configured profiles:**

| Site | Apps/Day | Action Delay | Cooldown |
|---|---|---|---|
| LinkedIn Easy Apply | 15-25 | 2-5s | 3-8 min between apps |
| Workday | 8-12 | 3-7s | 5-15 min |
| Greenhouse | 10-15 | 2-6s | 4-10 min |
| Unknown/New | 5 (start) | 4-8s | 10-20 min |

---

## 3. Gmail Provisioning & Configuration

### Two Paths

```mermaid
graph TD
    Start[Gmail Setup] --> Choice{User Choice}
    Choice -->|Create New| Create[Agent Creates Gmail]
    Choice -->|Use Existing| Existing[User Provides Credentials]
    
    Create --> GForm[Fill Google Signup Form]
    GForm --> PhoneOTP[Phone Verification<br/>User provides OTP via WhatsApp]
    PhoneOTP --> Recovery[Set Recovery Options]
    Recovery --> OAuth[Setup OAuth2 Tokens]
    
    Existing --> IDPass[User enters email + password]
    IDPass --> TwoFA{2FA Enabled?}
    TwoFA -->|Yes| AppPass[Guide: Create App Password]
    TwoFA -->|No| OAuth2[OAuth2 Flow]
    AppPass --> OAuth
    OAuth2 --> OAuth
    
    OAuth --> Store[Encrypt & Store Tokens]
    Store --> Ready[Gmail Ready ✓]
```

**Path A — Create New Gmail (Agent-Assisted):**
1. Agent opens Google signup in stealth browser
2. Fills name, generates username suggestions
3. Sets secure password (stored encrypted)
4. **Phone verification** → sends screenshot to user via WhatsApp → user provides OTP
5. Configures recovery email (user's primary)
6. Completes OAuth2 consent flow
7. Stores refresh token encrypted (AES-256-GCM) in vault

**Path B — Use Existing Gmail:**
1. User provides email address
2. OAuth2 consent flow (one-time browser popup)
3. Agent gets `gmail.readonly` + `gmail.send` scopes
4. Stores refresh token encrypted
5. No password stored — tokens only

**Gmail Agent Capabilities:**
- Read OTPs from verification emails (polling + regex)
- Subscribe to job alert emails from career sites
- Parse interview invites / rejection emails
- Forward important notifications to user's primary email
- Send daily digest summaries

---

## 4. Company Intelligence Engine

### Background Scraping Pipeline

```mermaid
graph LR
    Sources[Data Sources] --> Scraper[Scraper Workers]
    Scraper --> Process[Data Processor]
    Process --> DB[(Company DB)]
    DB --> Cards[Intel Cards on Dashboard]
    
    Sources --> |Crunchbase/LinkedIn| FundingData[Funding & Size]
    Sources --> |Glassdoor/levels.fyi| CompData[Compensation]
    Sources --> |layoffs.fyi| LayoffData[Layoffs/Stability]
    Sources --> |Yahoo Finance| StockData[Stock Performance]
    Sources --> |Career Pages| JobData[Open Roles]
```

### Company Profile Schema

```typescript
interface CompanyIntel {
  name: string;
  domain: string;
  
  // Categorization
  size: 'startup' | 'small' | 'mid' | 'large' | 'enterprise';
  employeeCount: number;
  foundedYear: number;
  age: 'new(<2yr)' | 'growing(2-5yr)' | 'established(5-15yr)' | 'mature(15+yr)';
  
  // Stability Signals
  stabilityScore: number;       // 0-100 computed score
  recentLayoffs: boolean;
  layoffCount?: number;
  layoffDate?: Date;
  hiringTrend: 'growing' | 'stable' | 'shrinking';
  
  // Financial
  fundingStage?: string;        // Series A/B/C/IPO
  totalFunding?: number;
  stockTicker?: string;
  stockPrice?: number;
  stockChange30d?: number;      // % change
  
  // Compensation (scraped from levels.fyi / Glassdoor)
  compensationData: {
    role: string;
    level: string;
    baseSalary: { p25: number; p50: number; p75: number };
    totalComp: { p25: number; p50: number; p75: number };
  }[];
  
  // Meta
  careerPageUrl?: string;
  glassdoorRating?: number;
  lastScrapedAt: Date;
}
```

### Data Sources & Scraping Schedule

| Source | Data | Frequency | Method |
|---|---|---|---|
| LinkedIn company page | Size, industry, about | Weekly | Stealth browser |
| levels.fyi | Compensation by role/level | Weekly | API/scrape |
| Glassdoor | Ratings, reviews, salary | Weekly | Scrape |
| layoffs.fyi | Recent layoffs | Daily | RSS + scrape |
| Crunchbase | Funding, investors, stage | Weekly | API (free tier) |
| Yahoo Finance | Stock price, trends | Daily | API (free) |
| Company career page | New jobs | Every 6 hours | Configurable |

---

## 5. Career Page Monitoring & Job Alerts

### User Configuration

```typescript
interface CareerMonitorConfig {
  companyName: string;
  careerPageUrl: string;       // User provides one-time
  keywords: string[];          // "SDE", "Backend", "Python"
  checkFrequency: '6h' | '12h' | '24h';
  alertVia: ('email' | 'whatsapp' | 'dashboard')[];
  autoApply: boolean;          // Auto-trigger application flow
}
```

### Flow

1. User adds company career page URL once
2. Agent scrapes the page on schedule, extracts job listings
3. **Diff engine** compares with previous scrape → identifies new jobs
4. Matches new jobs against user's keywords + experience
5. **Alert**: Sends notification via configured channel
6. If `autoApply: true` → automatically triggers the application pipeline
7. Also subscribes to email job alerts from the career page (if available) → Gmail agent parses these

---

## 6. Premium Dashboard Design

### Design System

- **Theme**: Dark mode primary (deep navy `#0a0e1a`) with vibrant accents
- **Typography**: Inter (headings) + JetBrains Mono (data/stats)
- **Accent Colors**: Electric blue `#3b82f6`, Emerald `#10b981`, Amber `#f59e0b`, Rose `#f43f5e`
- **Effects**: Glassmorphism cards, subtle glow on hover, smooth 300ms transitions
- **Layout**: Responsive grid, sidebar navigation, command palette (⌘K)

### Dashboard Pages

#### 6.1 Home — Mission Control
```
┌─────────────────────────────────────────────────────────┐
│  QwikApply                              🔔  ⚙️  👤    │
├──────┬──────────────────────────────────────────────────┤
│      │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌────────┐│
│  📊  │  │ Applied  │ │Screening│ │Interview│ │ Offers ││
│ Home │  │   147    │ │   23    │ │    8    │ │   2    ││
│      │  └─────────┘ └─────────┘ └─────────┘ └────────┘│
│  📋  │                                                  │
│ Apps │  ┌──────────────────────┐ ┌─────────────────────┐│
│      │  │  Application Velocity│ │  Response Rate      ││
│  🏢  │  │  📈 Chart (30 days) │ │  📊 By Platform     ││
│ Intel│  └──────────────────────┘ └─────────────────────┘│
│      │                                                  │
│  📄  │  ┌──────────────────────────────────────────────┐│
│Resume│  │  Recent Activity Feed (real-time)            ││
│      │  │  • Applied to Google SDE III — 2 min ago     ││
│  ⚙️  │  │  • Resume tailored for Meta — 15 min ago    ││
│Config│  │  • Status: Amazon moved to Interview — 1h   ││
│      │  └──────────────────────────────────────────────┘│
│  📈  │                                                  │
│Stats │  ┌──────────────────────────────────────────────┐│
│      │  │  Agent Status: 🟢 Active | Queue: 3 pending ││
│  🔔  │  │  Today: 12 applied | Rate: LinkedIn 15/25   ││
│Alerts│  └──────────────────────────────────────────────┘│
└──────┴──────────────────────────────────────────────────┘
```

#### 6.2 Applications — Kanban Pipeline
- Columns: `Matched` → `Resume Tailored` → `Applying` → `Applied` → `Screening` → `Interview` → `Offer` → `Rejected`
- Drag-and-drop cards with company logo, role, date, match score
- Filter by platform, date range, status, company
- Bulk actions (pause, retry, archive)

#### 6.3 Company Intelligence
- Searchable grid of company cards with:
  - Logo, name, size badge, stability score (colored ring)
  - Funding stage, stock trend sparkline
  - Glassdoor rating, comp range for user's target role
  - Layoff warning badge (if recent)
  - "Monitor" toggle to watch career page
- Detailed company modal with full intel + open roles

#### 6.4 Resume Lab
- Master resume viewer/editor
- Side-by-side: Original vs. Tailored for specific JD
- Deviation meter (% changed from original)
- ATS score gauge (0-100)
- Version history with diff view

#### 6.5 Configuration
- Role preferences (keywords, synonyms, experience mapping)
- Platform accounts & rate limits (sliders)
- Gmail connection status
- WhatsApp integration
- Career page monitoring list
- Q&A Bank editor (auto-learned + manual entries)
- Automation schedule (active hours, days, max daily limit)

#### 6.6 Analytics
- Application funnel chart (conversion rates per stage)
- Best performing resume versions
- Response time by company size
- Platform comparison (LinkedIn vs Workday success rates)
- Weekly/monthly trends

---

## 7. Fault Tolerance & System Design

### Job Queue Architecture

```mermaid
graph TD
    API[API Server] -->|add job| Queue[BullMQ Queues]
    Queue --> |priority routing| Q1[apply-linkedin]
    Queue --> Q2[apply-workday]
    Queue --> Q3[scrape-companies]
    Queue --> Q4[check-status]
    Queue --> Q5[tailor-resume]
    
    Q1 --> W1[Worker Pool 1<br/>concurrency: 3]
    Q2 --> W2[Worker Pool 2<br/>concurrency: 2]
    Q3 --> W3[Worker Pool 3<br/>concurrency: 5]
    Q4 --> W4[Worker Pool 4<br/>concurrency: 3]
    Q5 --> W5[Worker Pool 5<br/>concurrency: 4]
    
    W1 & W2 & W3 & W4 & W5 --> Monitor[Bull Board + Prometheus]
    
    W1 & W2 -->|failure| DLQ[Dead Letter Queue]
    DLQ -->|alert| Email[User Notification]
```

### Resilience Patterns

| Pattern | Implementation |
|---|---|
| **Retry + Backoff** | Exponential: 3 attempts, 30s → 2min → 10min |
| **Circuit Breaker** | Per-site: open after 5 failures in 10min, half-open after 30min |
| **Dead Letter Queue** | Failed jobs after max retries → DLQ → user notified |
| **Stalled Job Recovery** | BullMQ auto-detects stalled workers, re-queues jobs |
| **Graceful Shutdown** | `SIGTERM` → finish current job → drain queue → exit |
| **Idempotency** | Dedup by `jobId = hash(userId + jobUrl)` → no duplicate applications |
| **Health Checks** | `/health` endpoint, worker heartbeats, Redis ping |
| **Auto-Scaling** | K8s HPA on queue depth metric |

### Caching Strategy

| Data | Cache | TTL | Invalidation |
|---|---|---|---|
| Company intel | Redis | 24h | On re-scrape |
| Job listings | Redis + ES | 6h | On new scrape |
| User Q&A bank | Redis | Session | On user edit |
| Rate limit counters | Redis | Sliding window | Auto-expire |
| Browser sessions | Redis | 7d | On logout/ban |
| Resume parsed JSON | Redis | Until re-upload | Manual |

---

## 8. Database Schema (Key Tables)

```sql
-- Users & Auth
users (id, email, name, created_at)
gmail_configs (user_id, type[new|existing], oauth_tokens_encrypted, status)
whatsapp_configs (user_id, phone, webhook_verified)

-- Resumes
resumes (id, user_id, type[master|tailored], content_json, pdf_url, ats_score, deviation_pct, target_job_id)

-- Job Hunting
job_preferences (user_id, keywords[], synonyms[], experience_level, locations[], salary_range, platforms[])
job_listings (id, company_id, title, url, platform, description, requirements[], scraped_at)
job_applications (id, user_id, job_id, resume_id, status, platform_account_id, applied_at, state_machine_state)
application_timeline (id, application_id, status, timestamp, details_json)

-- Company Intelligence
companies (id, name, domain, size, employee_count, founded_year, stability_score, funding_stage, 
           stock_ticker, glassdoor_rating, career_page_url, last_scraped_at)
company_compensation (company_id, role, level, base_p25, base_p50, base_p75, total_p25, total_p50, total_p75)
company_layoffs (company_id, date, count, source_url)

-- Automation
platform_accounts (id, user_id, platform, credentials_encrypted, browser_profile_id, status)
browser_sessions (id, platform_account_id, cookies_encrypted, fingerprint_json, last_used)
qa_bank (id, user_id, question_hash, question_text, answer_text, source[resume|user|learned], times_used)

-- Monitoring
career_monitors (id, user_id, company_id, career_url, keywords[], frequency, auto_apply, last_checked)
scrape_results (id, monitor_id, jobs_found, new_jobs, scraped_at)
automation_logs (id, user_id, agent, action, status, details_json, timestamp)

-- Rate Limiting
site_rate_configs (id, site_id, max_actions_hour, max_apps_day, delay_range, adaptive_mode)
rate_limit_events (site_id, user_id, event_type, timestamp)  -- for adaptive learning
```

---

## Implementation Phases (Updated)

### Phase 1: Foundation (Week 1-3)
- [ ] Monorepo setup: Next.js + NestJS + Docker Compose + PostgreSQL + Redis
- [ ] Prisma schema + migrations
- [ ] User auth (JWT + Google OAuth)
- [ ] Resume upload + parsing (PDF/DOCX → structured JSON)
- [ ] BullMQ infrastructure + Bull Board
- [ ] Base dashboard shell (dark theme, sidebar, routing)

### Phase 2: AI Agent Core (Week 4-6)
- [ ] Gemini API integration + structured tool-use
- [ ] Supervisor Agent (task router + state machine)
- [ ] Job Matching Agent (synonym expansion, experience mapping)
- [ ] Resume Tailoring Agent (deviation control, ATS scoring)
- [ ] Q&A Bank with RAG from resume context

### Phase 3: Browser Automation (Week 7-9)
- [ ] Playwright/Patchright stealth setup + browser pool
- [ ] Adaptive rate limiter engine (per-site, Redis-backed)
- [ ] LinkedIn Easy Apply automation flow
- [ ] Workday application flow
- [ ] Greenhouse application flow
- [ ] Human-like interaction patterns
- [ ] Session persistence + credential vault

### Phase 4: Gmail & Notifications (Week 10-11)
- [ ] Gmail OAuth2 flow (existing account)
- [ ] Gmail creation assistant (new account)
- [ ] OTP extraction service
- [ ] WhatsApp Business API webhook integration
- [ ] HITL controller (pause → notify → resume)
- [ ] Email/WhatsApp notification templates

### Phase 5: Company Intelligence (Week 12-14)
- [ ] Company scraper workers (LinkedIn, Glassdoor, levels.fyi, layoffs.fyi, Yahoo Finance)
- [ ] Company profile aggregator + stability score algorithm
- [ ] Career page monitor + diff engine
- [ ] Job alert subscription (email parsing)
- [ ] Elasticsearch index for job search
- [ ] Company intel API endpoints

### Phase 6: Premium Dashboard (Week 15-17)
- [ ] Mission Control homepage (stats, velocity chart, activity feed)
- [ ] Kanban application pipeline (drag-drop, filters)
- [ ] Company Intelligence browser (cards, detail modals)
- [ ] Resume Lab (side-by-side, deviation meter, ATS gauge)
- [ ] Configuration panel (rate limits, platforms, Q&A bank)
- [ ] Analytics page (funnels, trends, comparisons)
- [ ] Real-time updates via WebSocket
- [ ] Command palette (⌘K)

### Phase 7: Status Tracking & Auto-Heal (Week 18-19)
- [ ] Daily status checker (login to portals, read status)
- [ ] Email-based status detection (rejection/interview parsing)
- [ ] Application timeline with full audit trail
- [ ] Circuit breaker + auto-recovery
- [ ] Prometheus metrics + Grafana dashboards
- [ ] Stalled job detection + dead letter queue alerts

### Phase 8: Hardening & Launch (Week 20)
- [ ] Load testing (100 concurrent jobs)
- [ ] Security audit (credential encryption, token storage)
- [ ] Kubernetes manifests + Helm charts
- [ ] CI/CD pipeline
- [ ] User onboarding wizard
- [ ] Documentation + README

---

## User Review Required

> [!IMPORTANT]
> **Agent Architecture Choice**: I'm recommending a **Supervisor + ReAct hybrid** rather than pure ReAct. The Supervisor routes tasks and handles orchestration, while each specialized agent runs ReAct loops for its domain. This gives us the best of both worlds — structured routing + flexible reasoning. Does this align with your vision?

> [!WARNING]
> **WhatsApp Business API** requires a verified Meta Business account and costs ~$0.005-0.08 per conversation. Alternative: We could use **Telegram Bot API** (free, simpler) as the HITL channel instead. Which do you prefer?

> [!IMPORTANT]
> **Gmail Account Creation** via automation is against Google's ToS and is technically very hard (Google's signup has aggressive bot detection). I recommend making "use existing Gmail" the primary path and offering the creation flow as best-effort with heavy HITL. Agree?

## Open Questions

1. **WhatsApp vs Telegram for HITL?** WhatsApp has cost + Meta business verification overhead. Telegram is free and has a simpler bot API. Or support both?

2. **Company Intelligence Scope**: Should we scrape ALL companies proactively, or only companies the user selects / that match their job preferences? Proactive = more infra cost but richer data.

3. **Elasticsearch**: For the job search index — is this overkill for a single-user MVP? We could start with PostgreSQL full-text search (`tsvector`) and add ES later.

4. **Budget Comfort**: With scraping, AI calls, and notifications, estimated monthly costs:
   - Gemini API: ~$30-50/month (heavy usage)
   - Residential Proxies: ~$20-40/month  
   - WhatsApp API: ~$5-15/month
   - Hosting (VPS): ~$20-40/month
   - **Total: ~$75-145/month** — acceptable?

5. **Single-user or Multi-user?** (Still open from v1) This fundamentally changes data isolation, auth, and billing architecture.
