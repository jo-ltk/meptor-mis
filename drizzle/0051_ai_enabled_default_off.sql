-- AI assistant is opt-in: new organisation_settings rows start with AI off.
-- Existing rows keep their current value (an explicit admin choice is respected);
-- the deployment-level AI_ASSISTANT_ENABLED=on gate also applies in code.
ALTER TABLE "organisation_settings" ALTER COLUMN "ai_enabled" SET DEFAULT false;
