-- The user can pause one agent without stopping the others.
ALTER TABLE "autopilot_settings" ADD COLUMN "pausedAgents" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
