ALTER TABLE "generations" ALTER COLUMN "billed" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "generations" ALTER COLUMN "billed" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "generations" ADD COLUMN "favorite" boolean DEFAULT false NOT NULL;