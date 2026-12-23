-- Multi-Agent Scope & Routing Engine (Item 1)
-- Adds AgentScope enum and typed routing columns to AgentConfiguration.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AgentScope') THEN
    CREATE TYPE "AgentScope" AS ENUM ('WORKSPACE', 'TRIGGER_KEYWORDS', 'SENDERS');
  END IF;
END
$$;

ALTER TABLE "AgentConfiguration"
  ADD COLUMN IF NOT EXISTS "scopeType" "AgentScope" NOT NULL DEFAULT 'WORKSPACE',
  ADD COLUMN IF NOT EXISTS "triggerKeywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "keywordMatchMode" TEXT NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS "senderEmails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 100;
