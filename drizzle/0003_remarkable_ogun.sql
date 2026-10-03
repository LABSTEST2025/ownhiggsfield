CREATE TABLE "provider_models" (
	"id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"provider_model_id" text NOT NULL,
	"label" text NOT NULL,
	"modality" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"price_micro_usd" bigint,
	"raw_pricing" jsonb,
	"first_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"provider_id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"synced_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "provider_models" ADD CONSTRAINT "provider_models_provider_id_providers_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("provider_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_models_provider_model_unique" ON "provider_models" USING btree ("provider_id","provider_model_id");--> statement-breakpoint
CREATE INDEX "provider_models_active_modality_idx" ON "provider_models" USING btree ("is_active","modality");