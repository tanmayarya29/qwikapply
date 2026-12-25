-- Which part of government an opening is in: central, banking, railway, research, psu or state.
ALTER TABLE "gov_jobs" ADD COLUMN "sector" TEXT NOT NULL DEFAULT 'central';
